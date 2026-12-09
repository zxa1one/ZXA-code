import { opendir, stat } from 'node:fs/promises'
import path from 'node:path'
import { headTail } from '../core/context.js'
import { EngineError } from '../core/errors.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import { documentFormat, MAX_DOCUMENT_BYTES, readDocumentText } from './document-text.js'
import { decodeText, ignored, protectedWorkspaceEntry, readState, resolveTarget, workspaceRoot } from './workspace.js'

const INDEX_TTL = 3000
const MAX_INDEX_ENTRIES = 30_000
const RESULT_LIMIT = 12

async function indexWorkspace(root: string) {
  const entries: string[] = []
  const folders = ['.']
  let visited = 0
  for (let index = 0; index < folders.length && visited < MAX_INDEX_ENTRIES; index++) {
    const relative = folders[index]
    try {
      const directory = await resolveTarget(root, relative)
      for await (const entry of await opendir(directory)) {
        if (visited++ >= MAX_INDEX_ENTRIES) break
        if (ignored.has(entry.name) || protectedWorkspaceEntry(entry.name) || entry.name === 'dist-electron') continue
        const target = path.join(relative, entry.name).replace(/\\/g, '/')
        if (entry.isFile()) entries.push(target)
        else if (entry.isDirectory()) folders.push(target)
      }
    } catch (error) {
      if (relative === '.') throw error
      // A nested directory may have been removed or made unreadable.
    }
  }
  return entries.sort()
}

function rank(candidate: string, query: string) {
  if (!query) return candidate.length
  const full = candidate.toLowerCase()
  const name = path.basename(full)
  if (name === query) return 0
  if (name.startsWith(query)) return 100 + name.length
  const match = name.indexOf(query)
  if (match !== -1) return 300 + match
  const pathMatch = full.indexOf(query)
  if (pathMatch !== -1) return 500 + pathMatch
  let cursor = 0
  let gap = 0
  for (const character of query) {
    const index = full.indexOf(character, cursor)
    if (index < 0) return Infinity
    gap += index - cursor
    cursor = index + 1
  }
  return 800 + gap + full.length / 1000
}

export class WorkspaceFiles {
  readonly #indexes = new Map<string, { expires: number; entries: Promise<string[]> }>()

  async search(directory: string, input: string) {
    if (typeof input !== 'string' || input.length > 128) throw new Error('Invalid file search query.')
    const root = await workspaceRoot(directory)
    let index = this.#indexes.get(root)
    if (!index || index.expires <= Date.now()) {
      if (!index && this.#indexes.size >= 8) {
        const oldest = this.#indexes.keys().next().value
        if (oldest !== undefined) this.#indexes.delete(oldest)
      }
      const next = { expires: Infinity, entries: indexWorkspace(root) }
      index = next
      this.#indexes.set(root, next)
      void next.entries.then(() => { next.expires = Date.now() + INDEX_TTL }, () => {
        if (this.#indexes.get(root) === next) this.#indexes.delete(root)
      })
    }
    const query = input.toLowerCase().trim()
    return (await index.entries)
      .map((file) => ({ file, score: rank(file, query) }))
      .filter(({ score }) => Number.isFinite(score))
      .sort((a, b) => a.score - b.score)
      .slice(0, RESULT_LIMIT)
      .map(({ file }) => file)
  }
}

export async function resolveWorkspaceFile(root: string, input: string) {
  const file = await resolveTarget(root, input)
  if (!(await stat(file)).isFile()) {
    throw new EngineError('workspace-file', '目标不是文件。', 'The target is not a file.')
  }
  return file
}

export async function referenceContext(root: string, references: string[], signal: AbortSignal) {
  const context: string[] = []
  const limit = Math.min(12_000, Math.floor(32_000 / references.length))
  for (const selected of references) {
    signal.throwIfAborted()
    const label = `Workspace file ${JSON.stringify(selected)}`
    // An invalid or stale reference contributes only its label. The model can
    // resolve the path again with its normal workspace tools.
    try {
      const file = await resolveWorkspaceFile(root, selected)
      const format = documentFormat(selected)
      const contents = await readState(file, format ? MAX_DOCUMENT_BYTES : undefined)
      if (!contents) throw new Error('Missing file')
      const excerpt = format
        ? sanitizeToolOutput('workspace-file', label, await readDocumentText(contents.bytes, format, selected, limit, signal)).content
        : headTail(decodeText(contents.bytes), limit)
      context.push(`${label}\n${excerpt}`)
    } catch (error) {
      signal.throwIfAborted()
      const detail = error instanceof EngineError && error.details.code.startsWith('attachment-')
        ? error.details.en : 'No readable text excerpt.'
      context.push(`${label}\n[${detail}]`)
    }
  }
  signal.throwIfAborted()
  return context.join('\n\n')
}
