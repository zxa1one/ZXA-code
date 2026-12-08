import { MAX_EDIT_BYTES } from './workspace.js'

interface Hunk {
  anchor: string
  before: string[]
  after: { text: string; sourceOffset?: number }[]
  eof: boolean
}

type PatchFile =
  | { kind: 'add'; path: string; content: string }
  | { kind: 'update'; path: string; hunks: Hunk[] }
  | { kind: 'delete'; path: string }

const begin = '*** Begin Patch'
const end = '*** End Patch'
const eof = '*** End of File'
const fileHeader = /^\*\*\* (Add|Update|Delete) File: (.+)$/
const hunkHeader = /^@@(?: (.*))?$/

function parseHunks(lines: string[], file: string) {
  const hunks: Hunk[] = []
  let current: Hunk | undefined
  let changed = false
  let replacementOffset: number | undefined
  let lastMarker = ''
  for (const line of lines) {
    const header = hunkHeader.exec(line)
    if (header) {
      if (current && !changed) throw new Error(`Empty update hunk in ${file}.`)
      current = { anchor: header[1] ?? '', before: [], after: [], eof: false }
      hunks.push(current)
      if (hunks.length > 128) throw new Error(`Too many hunks in ${file}.`)
      changed = false
      replacementOffset = undefined
      lastMarker = ''
      continue
    }
    if (!current || current.eof) throw new Error(`Expected an update hunk in ${file}.`)
    if (line === eof) {
      current.eof = true
      continue
    }
    const marker = line[0]
    if (marker !== '+' && marker !== '-' && marker !== ' ') throw new Error(`Invalid update line in ${file}.`)
    if (marker === ' ') replacementOffset = undefined
    else if (marker === '-' && lastMarker !== '-') replacementOffset = current.before.length
    if (marker !== '+') current.before.push(line.slice(1))
    if (marker !== '-') {
      const offset = marker === ' ' ? current.before.length - 1 : replacementOffset
      current.after.push({ text: line.slice(1), sourceOffset: offset !== undefined && offset < current.before.length ? offset : undefined })
      if (marker === '+' && replacementOffset !== undefined) replacementOffset++
    }
    changed ||= marker !== ' '
    lastMarker = marker
  }
  if (!hunks.length || !changed) throw new Error(`Empty update hunk in ${file}.`)
  return hunks
}

export function parsePatch(patch: string): PatchFile[] {
  if (Buffer.byteLength(patch) > MAX_EDIT_BYTES) throw new Error('Patch exceeds the 4 MiB limit.')
  const lines = patch.replaceAll('\r\n', '\n').split('\n')
  while (lines.at(-1) === '') lines.pop()
  if (lines[0] !== begin || lines.at(-1) !== end) throw new Error('Use *** Begin Patch and *** End Patch to enclose the patch.')
  const files: PatchFile[] = []
  const paths = new Set<string>()
  for (let index = 1; index < lines.length - 1;) {
    const header = fileHeader.exec(lines[index++])
    if (!header) throw new Error('Expected an Add File, Update File, or Delete File header.')
    const [, kind, file] = header
    if (!file.trim() || /[\x00-\x1f]/.test(file) || paths.has(file)) throw new Error(`Invalid or repeated patch path: ${file}`)
    paths.add(file)
    const start = index
    while (index < lines.length - 1 && !fileHeader.test(lines[index])) index++
    const body = lines.slice(start, index)
    if (kind === 'Add') {
      if (body.some((line) => !line.startsWith('+'))) throw new Error(`Every Add File line must start with + in ${file}.`)
      files.push({ kind: 'add', path: file, content: body.length ? body.map((line) => line.slice(1)).join('\n') + '\n' : '' })
    } else if (kind === 'Update') {
      files.push({ kind: 'update', path: file, hunks: parseHunks(body, file) })
    } else {
      if (body.length) throw new Error(`Delete File must have an empty body in ${file}.`)
      files.push({ kind: 'delete', path: file })
    }
    if (files.length > 64) throw new Error('A patch may modify at most 64 files.')
  }
  if (!files.length) throw new Error('The patch must modify at least one file.')
  return files
}

function findHunk(lines: string[], hunk: Hunk, cursor: number, file: string) {
  if (hunk.anchor) {
    const anchor = lines.indexOf(hunk.anchor, cursor)
    if (anchor < 0 || lines.indexOf(hunk.anchor, anchor + 1) !== -1) {
      throw new Error(`Missing or ambiguous patch anchor in ${file}: ${hunk.anchor}`)
    }
    cursor = anchor + 1
  }
  if (!hunk.before.length) {
    if (hunk.eof) return lines.length
    if (cursor === lines.length || hunk.anchor) return cursor
    throw new Error(`Provide exact context or an end-of-file marker for the insertion in ${file}.`)
  }
  const last = lines.length - hunk.before.length
  if (hunk.eof && last >= cursor && hunk.before.every((line, index) => lines[last + index] === line)) return last
  let selected = -1
  if (!hunk.eof) {
    // Track the longest shared prefix/suffix of the hunk to avoid rescanning
    // long repeated blocks for every potential start line.
    const prefix = new Uint32Array(hunk.before.length)
    for (let index = 1, matched = 0; index < hunk.before.length; index++) {
      while (matched && hunk.before[index] !== hunk.before[matched]) matched = prefix[matched - 1]
      if (hunk.before[index] === hunk.before[matched]) matched++
      prefix[index] = matched
    }
    for (let index = cursor, matched = 0; index < lines.length; index++) {
      while (matched && lines[index] !== hunk.before[matched]) matched = prefix[matched - 1]
      if (lines[index] === hunk.before[matched]) matched++
      if (matched !== hunk.before.length) continue
      const start = index - matched + 1
      if (selected >= 0) throw new Error(`Ambiguous patch hunk in ${file} at lines ${selected + 1} and ${start + 1}.`)
      selected = start
      matched = prefix[matched - 1]
    }
  }
  if (selected < 0) throw new Error(`Patch context did not match ${file} after line ${cursor}.`)
  return selected
}

export function patchText(file: PatchFile, original: string | null): string | null {
  if (file.kind === 'add') {
    if (original !== null) throw new Error(`Cannot add a file that already exists: ${file.path}`)
    return file.content
  }
  if (original === null) throw new Error(`Patch target does not exist: ${file.path}`)
  if (file.kind === 'delete') return null
  const newline = original.includes('\r\n') ? '\r\n' : '\n'
  const trailing = original.endsWith('\n') || !original
  const source = original.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const lines = source.map((line) => line.replace(/\r?\n$/, ''))
  const updated: { text: string; ending: string }[] = []
  let cursor = 0
  for (const hunk of file.hunks) {
    const start = findHunk(lines, hunk, cursor, file.path)
    for (let index = cursor; index < start; index++) {
      updated.push({ text: lines[index], ending: source[index].slice(lines[index].length) })
    }
    const ending = start < source.length ? source[start].slice(lines[start].length) || newline : newline
    for (const { text, sourceOffset } of hunk.after) {
      const offset = sourceOffset === undefined ? undefined : start + sourceOffset
      updated.push({ text, ending: offset === undefined ? ending : source[offset].slice(lines[offset].length) })
    }
    cursor = start + hunk.before.length
  }
  for (let index = cursor; index < lines.length; index++) {
    updated.push({ text: lines[index], ending: source[index].slice(lines[index].length) })
  }
  return updated.map(({ text, ending }, index) =>
    text + (index === updated.length - 1 && !trailing ? '' : ending || newline)).join('')
}
