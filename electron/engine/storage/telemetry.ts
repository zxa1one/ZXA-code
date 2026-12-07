import { createReadStream } from 'node:fs'
import { appendFile, mkdir, open, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { TokenCounts, TokenSummary } from '../contracts.js'
import type { ProviderUsage } from '../core/provider.js'
import { serialQueue, writeJSON } from './files.js'

export interface UsageEntry extends ProviderUsage {
  timestamp: string
  app: 'zcode'
  sessionId: string
  messageId: string
  provider: string
  model: string
}

const periods = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' })
function dateOf(date: Date) {
  const parts = Object.fromEntries(periods.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

function zero(): TokenCounts {
  return { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, totalTokens: 0 }
}

function increment(counts: TokenCounts, entry: UsageEntry) {
  counts.inputTokens += entry.inputTokens
  counts.outputTokens += entry.outputTokens
  counts.reasoningTokens += entry.reasoningTokens
  counts.cacheReadTokens += entry.cacheReadTokens
  counts.totalTokens += entry.inputTokens + entry.outputTokens
}

export class Telemetry {
  readonly summaryPath: string
  readonly #directory: string
  readonly #legacyPath: string
  readonly #now: () => Date
  readonly #queue = serialQueue()
  #state?: TokenSummary

  constructor(directory: string, now = () => new Date()) {
    this.#directory = directory
    this.#legacyPath = path.join(directory, 'token-usage.jsonl')
    this.summaryPath = path.join(directory, 'token-summary.json')
    this.#now = now
  }

  #fileForMonth(month: string) {
    return path.join(this.#directory, `token-usage-${month}.jsonl`)
  }

  get usagePath(): string {
    return this.#fileForMonth(dateOf(this.#now()).slice(0, 7))
  }

  #apply(summary: TokenSummary, entry: UsageEntry) {
    const at = new Date(entry.timestamp)
    if (!Number.isFinite(at.valueOf()) || !entry.model || !entry.provider) return
    if (['inputTokens', 'outputTokens', 'reasoningTokens', 'cacheReadTokens'].some((field) => {
      const value = entry[field as keyof ProviderUsage]
      return !Number.isSafeInteger(value) || value < 0
    })) return
    const date = dateOf(at)
    if (date === summary.today.date) increment(summary.today, entry)
    if (date.startsWith(summary.month.month + '-')) increment(summary.month, entry)
    const key = `${entry.provider}/${entry.model}`
    increment(summary.byModel[key] ??= zero(), entry)
  }

  async #scanFile(file: string, summary: TokenSummary) {
    const reader = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
    for await (const line of reader) {
      if (!line) continue
      let entry
      try {
        entry = JSON.parse(line) as UsageEntry
      } catch {
        // A partial entry after a crash cannot contribute exact counts.
        continue
      }
      if (entry?.app === 'zcode') this.#apply(summary, entry)
    }
  }

  async #current(): Promise<TokenSummary> {
    const now = this.#now()
    const date = dateOf(now)
    const month = date.slice(0, 7)
    if (this.#state?.today.date === date) return this.#state
    const next: TokenSummary = {
      updatedAt: now.toISOString(),
      today: { date, ...zero() },
      month: { month, ...zero() },
      byModel: {},
    }
    const monthlyFile = this.#fileForMonth(month)
    await mkdir(this.#directory, { recursive: true, mode: 0o700 })
    await (await open(monthlyFile, 'a', 0o600)).close()
    // Read legacy single-file log if present so pre-rotation history remains visible.
    if (await stat(this.#legacyPath).then((info) => info.isFile(), () => false)) {
      await this.#scanFile(this.#legacyPath, next)
    }
    await this.#scanFile(monthlyFile, next)
    this.#state = next
    return next
  }

  summary() {
    return this.#queue(async () => {
      const current = await this.#current()
      await writeJSON(this.summaryPath, current)
      return structuredClone(current)
    })
  }

  record(input: Omit<UsageEntry, 'timestamp' | 'app'>) {
    return this.#queue(async () => {
      const state = await this.#current()
      const at = this.#now()
      const timestamp = at.toISOString()
      const date = dateOf(at)
      const monthlyFile = this.#fileForMonth(date.slice(0, 7))
      const entry: UsageEntry = { timestamp, app: 'zcode', ...input }
      await appendFile(monthlyFile, `${JSON.stringify(entry)}\n`, { mode: 0o600, flush: true })
      if (date !== state.today.date) {
        const current = await this.#current()
        await writeJSON(this.summaryPath, current)
        return structuredClone(current)
      }
      this.#apply(state, entry)
      state.updatedAt = timestamp
      await writeJSON(this.summaryPath, state)
      void this.#notifyTokenTracker()
      return structuredClone(state)
    })
  }

  async #notifyTokenTracker() {
    const trackerDir = path.join(homedir(), '.tokentracker', 'tracker')
    if (await stat(trackerDir).then((info) => info.isDirectory(), () => false)) {
      await writeFile(path.join(trackerDir, 'notify.signal'), `${Date.now()}\n`, { mode: 0o600 }).catch(() => {})
    }
  }
}
