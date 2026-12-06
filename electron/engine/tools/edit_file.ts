import { createTwoFilesPatch } from 'diff'

interface Match {
  start: number
  end: number
  line: number
}

export function diffStatistics(diff: string) {
  let additions = 0
  let deletions = 0
  let inHunk = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@ ')) inHunk = true
    if (!inHunk) continue
    if (line.startsWith('+')) additions++
    else if (line.startsWith('-')) deletions++
  }
  return { additions, deletions }
}

export function unifiedDiff(file: string, before: string | null, after: string | null) {
  const originalFile = before === null ? '/dev/null' : `a/${file}`
  const updatedFile = after === null ? '/dev/null' : `b/${file}`
  const patch = createTwoFilesPatch(originalFile, updatedFile, before ?? '', after ?? '', '', '', { context: 3, timeout: 500 })
  if (patch !== undefined) return patch

  // An adversarial pair of files can exceed Myers' search budget. Emit a
  // single valid replacement hunk with the shared prefix and suffix removed.
  const oldLines = (before ?? '').match(/[^\n]*\n|[^\n]+$/g) ?? []
  const newLines = (after ?? '').match(/[^\n]*\n|[^\n]+$/g) ?? []
  let start = 0
  let end = 0
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++
  while (end + start < oldLines.length && end + start < newLines.length &&
    oldLines[oldLines.length - 1 - end] === newLines[newLines.length - 1 - end]) end++
  const removed = oldLines.slice(start, oldLines.length - end)
  const added = newLines.slice(start, newLines.length - end)
  const format = (prefix: string, lines: string[]) => lines.map((line) => (
    prefix + (line.endsWith('\n') ? line : line + '\n\\ No newline at end of file\n')
  )).join('')
  const range = (count: number) => `${count ? start + 1 : start},${count}`
  return `--- ${originalFile}\n+++ ${updatedFile}\n@@ -${range(removed.length)} +${range(added.length)} @@\n${format('-', removed)}${format('+', added)}`
}

function linesOf(text: string) {
  let offset = 0
  return text.split(/\r?\n/).map((text, index) => {
    const start = offset
    offset += text.length + 1
    return { text, start, line: index + 1 }
  })
}

function choose(matches: Match[], file: string): Match | undefined {
  if (matches.length > 1) {
    throw new Error(`Ambiguous edit in ${file} at lines ${matches.slice(0, 20).map(({ line }) => line).join(', ')}. Include more surrounding lines in old_text.`)
  }
  return matches[0]
}

function exactMatches(source: string, snippet: string) {
  const result: Match[] = []
  let cursor = 0
  let line = 1
  let lineCursor = 0
  while (result.length < 21 && cursor < source.length) {
    const start = source.indexOf(snippet, cursor)
    if (start === -1) break
    let newline = source.indexOf('\n', lineCursor)
    while (newline >= 0 && newline < start) {
      line++
      lineCursor = newline + 1
      newline = source.indexOf('\n', lineCursor)
    }
    result.push({ start, end: start + snippet.length, line })
    cursor = start + 1
  }
  return result
}

function fuzzyMatches(source: string, snippet: string, anchored: boolean) {
  const actual = linesOf(source)
  const expected = snippet.split('\n').map((line) => line.trim())
  const last = expected.length - 1
  const normalized = actual.map(({ text }) => text.trim())
  const matches: Match[] = []
  if (anchored && (last < 2 || !expected[0] || !expected[last])) return matches
  // The next matching end anchor bounds the block. A second eligible end
  // before the next start is ambiguous and must be disambiguated by the model.
  const firstAnchor = expected[0]
  const lastAnchor = expected[last]
  const anchors: number[] = []
  if (anchored) {
    for (let i = 0; i < normalized.length; i++) if (normalized[i] === firstAnchor || normalized[i] === lastAnchor) anchors.push(i)
  }
  const add = (start: number, end: number) => {
    matches.push({ start: actual[start].start, end: actual[end].start + actual[end].text.length, line: actual[start].line })
  }
  if (anchored) {
    for (let i = 0; i < anchors.length - 1 && matches.length < 21; i++) {
      const start = anchors[i]
      if (normalized[start] !== firstAnchor) continue
      for (let j = i + 1; j < Math.min(i + 3, anchors.length); j++) {
        const end = anchors[j]
        if (normalized[end] === lastAnchor) add(start, end)
        if (normalized[end] === firstAnchor) break
      }
    }
  } else {
    for (let start = 0; start + last < actual.length && matches.length < 21; start++) {
      if (expected.every((line, offset) => line === normalized[start + offset])) add(start, start + last)
    }
  }
  return matches
}

function withIndentation(current: string, oldText: string, replacement: string, matchLines: boolean) {
  const indent = (text: string) => text.match(/^[\t ]*/)?.[0] ?? ''
  const actual = current.split('\n')
  const expected = oldText.split('\n')
  const targetIndents = new Map<string, string>()
  const ambiguous = new Set<string>()
  const remember = (oldLine: string, actualLine: string) => {
    if (!oldLine.trim() || !actualLine.trim()) return
    const old = indent(oldLine)
    const target = indent(actualLine)
    const previous = targetIndents.get(old)
    if (previous !== undefined && previous !== target) ambiguous.add(old)
    else targetIndents.set(old, target)
  }
  if (matchLines) {
    expected.forEach((line, index) => remember(line, actual[index]))
  } else {
    remember(expected[0], actual[0])
    remember(expected.at(-1)!, actual.at(-1)!)
  }
  for (const indent of ambiguous) targetIndents.delete(indent)
  const prefixes = [...targetIndents.keys()].sort((a, b) => b.length - a.length)
  return replacement.split('\n').map((line) => {
    if (!line.trim()) return line
    const oldIndent = indent(line)
    const prefix = prefixes.find((candidate) => oldIndent.startsWith(candidate))
    return prefix === undefined ? line : targetIndents.get(prefix) + line.slice(prefix.length)
  }).join('\n')
}

export function editText(file: string, source: string, oldText: string, newText: string) {
  if (!oldText.trim()) throw new Error('old_text must contain non-whitespace text.')
  const lineEnding = source.includes('\r\n') ? '\r\n' : '\n'
  const expected = oldText.replace(/\r\n/g, '\n')
  const replacementText = newText.replace(/\r\n/g, '\n')
  const exact = choose(exactMatches(source, expected.replace(/\n/g, lineEnding)), file)
  if (exact) {
    // An exact snippet may start after the target line's indentation. Carry
    // that indentation into subsequent replacement lines when matching blocks.
    const startOfLine = exact.start === 0 ? 0 : source.lastIndexOf('\n', exact.start - 1) + 1
    const prefix = source.slice(startOfLine, exact.start)
    const replacement = /^[\t ]+$/.test(prefix) && !expected.includes('\n')
      ? replacementText.replace(/\n(?=[^\n])/g, '\n' + prefix) : replacementText
    const updated = source.slice(0, exact.start) + replacement.replace(/\n/g, lineEnding) + source.slice(exact.end)
    return { updated, level: 'exact' as const, diff: unifiedDiff(file, source, updated) }
  }
  const normalized = source.replace(/\r\n/g, '\n')
  const keepTrailingNewline = expected.endsWith('\n')
  const snippet = keepTrailingNewline ? expected.slice(0, -1) : expected
  const match = choose(fuzzyMatches(normalized, snippet, false), file)
  const location = match ?? choose(fuzzyMatches(normalized, snippet, true), file)
  if (!location) throw new Error(`No match in ${file}. Read the file and include current surrounding lines in old_text.`)
  const end = location.end + (keepTrailingNewline && normalized[location.end] === '\n' ? 1 : 0)
  const replacement = withIndentation(normalized.slice(location.start, location.end), snippet, replacementText, Boolean(match))
  const insert = (index: number) => lineEnding === '\n' ? index : sourceOffset(source, index)
  const updated = source.slice(0, insert(location.start)) + replacement.replace(/\n/g, lineEnding) + source.slice(insert(end))
  return { updated, level: match ? 'whitespace' as const : 'anchors' as const, diff: unifiedDiff(file, source, updated) }
}

function sourceOffset(source: string, normalized: number) {
  let offset = 0
  for (let index = 0; index < normalized; index++, offset++) {
    if (source[offset] === '\r' && source[offset + 1] === '\n') offset++
  }
  return offset
}
