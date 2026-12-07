import { constants } from 'node:fs'
import { open, opendir } from 'node:fs/promises'
import path from 'node:path'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { headTail, OutputBuffer } from '../core/context.js'
import { decodeText, ignored, inside, linuxWorkspaceDescriptor, protectedWorkspaceEntry, readState, resolvePathWithScope, resolveTarget } from './workspace.js'

const FILE_SCAN_LIMIT = 2 * 1024 * 1024

export async function listDir(
  root: string,
  relative: string,
  depth: number,
  signal: AbortSignal,
  verifyDescriptor = false,
  allowOutside = false,
) {
  const { file: directory, outsideWorkspace } = await resolvePathWithScope(root, relative, { allowOutside })
  const baseRoot = outsideWorkspace ? directory : root
  const lines: string[] = []
  async function visit(current: string, level: number) {
    signal.throwIfAborted()
    if (lines.length >= 400) return
    const entries = []
    const handle = verifyDescriptor ? await open(current, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW) : undefined
    try {
      const dirPath = handle ? await linuxWorkspaceDescriptor(baseRoot, current, handle.fd) : current
      for await (const entry of await opendir(dirPath)) {
        signal.throwIfAborted()
        if (!ignored.has(entry.name) && !protectedWorkspaceEntry(entry.name)) entries.push(entry)
        if (entries.length >= 400) break
      }
      if (handle) await linuxWorkspaceDescriptor(baseRoot, current, handle.fd)
    } finally {
      await handle?.close()
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (lines.length >= 400) return
      lines.push(`${'  '.repeat(level)}${entry.name}${entry.isDirectory() ? '/' : entry.isSymbolicLink() ? '@' : ''}`)
      if (entry.isDirectory() && level + 1 < depth) {
        const nextPath = path.join(current, entry.name)
        const resolved = outsideWorkspace
          ? (await resolvePathWithScope(baseRoot, nextPath, { allowOutside: true })).file
          : await resolveTarget(root, path.relative(root, nextPath))
        await visit(resolved, level + 1)
      }
    }
  }
  await visit(directory, 0)
  const header = inside(root, directory) ? `${path.relative(root, directory) || '.'}/` : `${directory}/`
  return headTail([header, ...lines, ...(lines.length >= 400 ? ['[… 400 entry limit …]'] : [])].join('\n'))
}

export async function readFileLines(
  root: string,
  relative: string,
  start: number,
  end: number,
  signal: AbortSignal,
  verifyDescriptor = false,
  allowOutside = false,
) {
  const { file, outsideWorkspace } = await resolvePathWithScope(root, relative, { allowOutside })
  const state = await readState(file, 16 * 1024 * 1024, verifyDescriptor && !outsideWorkspace ? root : undefined)
  signal.throwIfAborted()
  if (!state) throw new Error(`File not found: ${relative}`)
  const lines = decodeText(state.bytes).split(/\r?\n/)
  const last = Math.min(end, start + 399, lines.length)
  const output = new OutputBuffer()
  for (let index = start; index <= last; index++) output.append(`${index} | ${headTail(lines[index - 1], 8000)}\n`)
  const label = inside(root, file) ? path.relative(root, file) : file
  return [`${label} (${lines.length} lines)`, output.text(), last < lines.length ? `[… continue at line ${last + 1} …]` : ''].join('\n').trimEnd()
}

interface SearchInput {
  root: string
  directory: string
  query: string
  regex: boolean
  limit: number
  allowOutside?: boolean
}

async function search({ root, directory, query, regex, limit, allowOutside = false }: SearchInput) {
  const pattern = regex ? new RegExp(query, 'u') : null
  const start = await resolvePathWithScope(root, directory, { allowOutside })
  const files = [start.file]
  const results: string[] = []
  let cursor = 0
  let scanned = 0
  let bytesRead = 0
  const budget = 48 * 1024 * 1024
  while (cursor < files.length && scanned < 5000 && bytesRead < budget && results.length < limit) {
    const current = files[cursor++]
    for await (const entry of await opendir(current)) {
      if (ignored.has(entry.name) || protectedWorkspaceEntry(entry.name) || entry.isSymbolicLink()) continue
      const candidate = path.join(current, entry.name)
      if (entry.isDirectory() && files.length < 5000) files.push(candidate)
      if (!entry.isFile()) continue
      scanned++
      let file
      try {
        const resolved = start.outsideWorkspace
          ? (await resolvePathWithScope(start.file, candidate, { allowOutside: true })).file
          : await resolveTarget(root, path.relative(root, candidate))
        file = await readState(resolved, FILE_SCAN_LIMIT)
      } catch {
        if (scanned >= 5000) break
        continue
      }
      if (!file) continue
      bytesRead += file.bytes.length
      let lines: string[]
      try {
        lines = decodeText(file.bytes).split(/\r?\n/)
      } catch {
        if (bytesRead >= budget) break
        continue
      }
      for (const [index, line] of lines.entries()) {
        const offset = pattern ? line.search(pattern) : line.indexOf(query)
        if (offset < 0) continue
        const context = line.slice(Math.max(0, offset - 120), offset + 480)
        const label = inside(root, candidate) ? path.relative(root, candidate) : candidate
        results.push(`${label}:${index + 1}: ${offset > 120 ? '…' : ''}${context}`)
        if (results.length >= limit) break
      }
      if (scanned >= 5000 || bytesRead >= budget || results.length >= limit) break
    }
  }
  const bounded = results.length === limit || scanned >= 5000 || bytesRead >= budget || files.length >= 5000
  return headTail(`${results.join('\n') || 'No matches.'}${bounded ? '\n[… search limit reached …]' : ''}`)
}

// Isolate regular-expression execution and disk traversal from Electron's event loop.
if (!isMainThread && workerData?.zcodeSearch) {
  void search(workerData.zcodeSearch as SearchInput).then(
    (result) => parentPort?.postMessage({ result }),
    (error: Error) => parentPort?.postMessage({ error: error.message }),
  )
}

export function searchText(input: SearchInput, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { zcodeSearch: input } })
    const timer = setTimeout(() => finish(new Error('Search timed out. Narrow the search directory or expression.')), 10_000)
    const stop = () => finish(signal.reason as Error)
    signal.addEventListener('abort', stop, { once: true })
    let settled = false
    function finish(error: Error | null, result = '') {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      void worker.terminate().catch(() => undefined)
      if (error) reject(error)
      else resolve(result)
    }
    worker.once('message', (message: { error?: string; result?: string }) => {
      finish(message.error ? new Error(message.error) : null, message.result)
    })
    worker.once('error', finish)
    worker.once('exit', () => finish(new Error('Search ended before returning a result.')))
  })
}
