import { createHash } from 'node:crypto'
import { readdir, realpath, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { readJSON, serialQueue, writeJSON } from '../storage/files.js'
import { decodeText, inside, readState, resolveTarget } from '../tools/workspace.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'

export interface KnowledgeBaseDocument {
  relativePath: string
  mtimeMs: number
  size: number
  tokens: string[]
  excerpt: string
  vector?: number[]
}

interface StoredWorkspaceIndex {
  version: 1
  workspaceRoot: string
  updatedAt: number
  documents: Record<string, KnowledgeBaseDocument>
}

export interface KnowledgeWorkspaceSummary {
  workspaceRoot: string
  documentCount: number
  updatedAt: number
}

export interface KnowledgeSearchHit {
  relativePath: string
  score: number
  snippet: string
}

export type SemanticEmbedder = (text: string) => Promise<number[]>

const IGNORED_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'dist-electron', 'build', 'release', '.next', '.nuxt', '.venv', 'venv', '__pycache__', 'coverage',
])
const INDEXABLE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.mdx', '.txt', '.py', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.cpp', '.h', '.css', '.scss', '.html', '.yml', '.yaml', '.toml', '.sql', '.sh',
])
const MAX_FILE_BYTES = 256 * 1024
const MAX_FILES_PER_WORKSPACE = 800

export function tokenize(text: string): string[] {
  const tokens: string[] = []
  const lower = text.toLowerCase()
  for (const match of lower.matchAll(/[a-z0-9_]{2,}|[\u4e00-\u9fff]+/g)) {
    const word = match[0]
    if (/^[\u4e00-\u9fff]+$/.test(word)) {
      for (let i = 0; i < word.length; i++) {
        tokens.push(word[i])
        if (i + 1 < word.length) tokens.push(word.slice(i, i + 2))
      }
    } else {
      tokens.push(word)
    }
  }
  return tokens
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  if (!normA || !normB) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function workspaceIndexId(root: string): string {
  return createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 24)
}

export class LocalKnowledgeBase {
  readonly baseDir: string
  readonly #queue = serialQueue()
  #enabled = false
  #embedder?: SemanticEmbedder

  constructor(engineDirectory: string) {
    this.baseDir = path.join(engineDirectory, 'knowledge-base')
  }

  isEnabled(): boolean {
    return this.#enabled
  }

  setEnabled(enabled: boolean): void {
    this.#enabled = Boolean(enabled)
  }

  setSemanticEmbedder(embedder?: SemanticEmbedder): void {
    this.#embedder = embedder
  }

  #indexPath(workspaceRoot: string): string {
    return path.join(this.baseDir, `${workspaceIndexId(workspaceRoot)}.json`)
  }

  async #loadIndex(workspaceRoot: string): Promise<StoredWorkspaceIndex | undefined> {
    const resolved = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
    const stored = await readJSON<StoredWorkspaceIndex>(this.#indexPath(resolved)).catch(() => undefined)
    return stored && stored.version === 1 ? stored : undefined
  }

  async #walkWorkspace(root: string): Promise<string[]> {
    const rootReal = await realpath(root)
    const files: string[] = []
    const walk = async (dir: string) => {
      if (files.length >= MAX_FILES_PER_WORKSPACE) return
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (files.length >= MAX_FILES_PER_WORKSPACE) break
        if (entry.name.startsWith('.') && entry.name !== '.github') continue
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue
          await walk(path.join(dir, entry.name))
          continue
        }
        if (!entry.isFile()) continue
        const ext = path.extname(entry.name).toLowerCase()
        if (!INDEXABLE_EXTS.has(ext)) continue
        const full = path.join(dir, entry.name)
        const real = await realpath(full).catch(() => undefined)
        if (!real || !inside(rootReal, real)) continue
        files.push(path.relative(rootReal, real))
      }
    }
    await walk(rootReal)
    return files
  }

  async indexWorkspace(workspaceRoot: string, options?: { rebuild?: boolean }): Promise<KnowledgeWorkspaceSummary & { indexed: number; skipped: number; removed: number }> {
    return this.#queue(async () => {
      const rootReal = await realpath(workspaceRoot)
      const previous = options?.rebuild ? undefined : await this.#loadIndex(rootReal)
      const prevDocs = previous?.documents ?? {}
      const nextDocs: Record<string, KnowledgeBaseDocument> = {}
      const relFiles = await this.#walkWorkspace(rootReal)
      let indexed = 0
      let skipped = 0

      for (const rel of relFiles) {
        let resolved: string
        try {
          // Enforce workspace.ts boundary & credential file protection (blocks .env, secrets, external symlinks)
          resolved = await resolveTarget(rootReal, rel)
        } catch {
          continue
        }
        const info = await stat(resolved).catch(() => undefined)
        if (!info || !info.isFile() || info.size > MAX_FILE_BYTES) continue
        const existing = prevDocs[rel]
        if (existing && existing.mtimeMs === info.mtimeMs && existing.size === info.size) {
          nextDocs[rel] = existing
          skipped++
          continue
        }
        const state = await readState(resolved, MAX_FILE_BYTES).catch(() => undefined)
        if (!state) continue
        let text: string
        try {
          text = decodeText(state.bytes)
        } catch {
          continue
        }
        const sanitized = sanitizeToolOutput('knowledge-base', rel, text).content
        const tokens = tokenize(`${rel}\n${sanitized}`).slice(0, 4000)
        const vector = this.#embedder ? await this.#embedder(sanitized.slice(0, 4000)).catch(() => undefined) : undefined
        nextDocs[rel] = {
          relativePath: rel,
          mtimeMs: info.mtimeMs,
          size: info.size,
          tokens,
          excerpt: sanitized.slice(0, 1200),
          ...(vector ? { vector } : {}),
        }
        indexed++
      }

      const removed = Object.keys(prevDocs).filter((rel) => !(rel in nextDocs)).length
      const updatedAt = Date.now()
      const stored: StoredWorkspaceIndex = {
        version: 1,
        workspaceRoot: rootReal,
        updatedAt,
        documents: nextDocs,
      }
      await writeJSON(this.#indexPath(rootReal), stored)
      return {
        workspaceRoot: rootReal,
        documentCount: Object.keys(nextDocs).length,
        updatedAt,
        indexed,
        skipped,
        removed,
      }
    })
  }

  async status(workspaceRoot: string): Promise<KnowledgeWorkspaceSummary | null> {
    const stored = await this.#loadIndex(workspaceRoot)
    if (!stored) return null
    return {
      workspaceRoot: stored.workspaceRoot,
      documentCount: Object.keys(stored.documents).length,
      updatedAt: stored.updatedAt,
    }
  }

  async removeWorkspace(workspaceRoot: string): Promise<void> {
    await this.#queue(async () => {
      const resolved = await realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot))
      await rm(this.#indexPath(resolved), { force: true })
    })
  }

  async search(workspaceRoot: string, query: string, limit = 5): Promise<KnowledgeSearchHit[]> {
    const stored = await this.#loadIndex(workspaceRoot)
    if (!stored) return []
    const docs = Object.values(stored.documents)
    if (!docs.length) return []
    const queryTokens = tokenize(query)
    if (!queryTokens.length) return []

    const queryVector = this.#embedder ? await this.#embedder(query).catch(() => undefined) : undefined
    const N = docs.length
    const avgLen = docs.reduce((sum, doc) => sum + doc.tokens.length, 0) / Math.max(1, N)
    const df = new Map<string, number>()
    for (const term of new Set(queryTokens)) {
      let count = 0
      for (const doc of docs) {
        if (doc.tokens.includes(term)) count++
      }
      df.set(term, count)
    }

    const k1 = 1.5
    const b = 0.75
    const scored: KnowledgeSearchHit[] = []
    for (const doc of docs) {
      const tf = new Map<string, number>()
      for (const token of doc.tokens) {
        tf.set(token, (tf.get(token) ?? 0) + 1)
      }
      let bm25 = 0
      for (const term of queryTokens) {
        const freq = tf.get(term) ?? 0
        if (!freq) continue
        const docFreq = df.get(term) ?? 0
        const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5))
        bm25 += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (doc.tokens.length / Math.max(1, avgLen)))))
      }
      let semantic = 0
      if (queryVector && doc.vector) {
        semantic = Math.max(0, cosineSimilarity(queryVector, doc.vector)) * 5
      }
      const total = bm25 + semantic
      if (total > 0) {
        scored.push({
          relativePath: doc.relativePath,
          score: Number(total.toFixed(4)),
          snippet: doc.excerpt.slice(0, 480),
        })
      }
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(1, Math.min(20, limit)))
  }

  async contextSnippet(workspaceRoot: string, query: string, maxChars = 4000): Promise<string> {
    if (!this.#enabled || !query.trim()) return ''
    const hits = await this.search(workspaceRoot, query, 4)
    if (!hits.length) return ''
    const chunks: string[] = []
    let used = 0
    for (const hit of hits) {
      const block = `### ${hit.relativePath}\n${hit.snippet}`
      if (used + block.length > maxChars) break
      chunks.push(block)
      used += block.length
    }
    return chunks.length ? `Local knowledge base context (workspace-only):\n\n${chunks.join('\n\n')}` : ''
  }
}
