import { createReadStream } from 'node:fs'
import { appendFile, mkdir, open } from 'node:fs/promises'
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
  readonly usagePath: string
  readonly summaryPath: string
  readonly #now: () => Date
  readonly #queue = serialQueue()
  #state?: TokenSummary

  constructor(directory: string, now = () => new Date()) {
    this.usagePath = path.join(directory, 'token-usage.jsonl')
    this.summaryPath = path.join(directory, 'token-summary.json')
    this.#now = now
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
    await mkdir(path.dirname(this.usagePath), { recursive: true, mode: 0o700 })
    await (await open(this.usagePath, 'a', 0o600)).close()
    const reader = createInterface({ input: createReadStream(this.usagePath), crlfDelay: Infinity })
    for await (const line of reader) {
      if (!line) continue
      let entry
      try {
        entry = JSON.parse(line) as UsageEntry
      } catch {
        // A partial entry after a crash cannot contribute exact counts.
        continue
      }
      if (entry?.app === 'zcode') this.#apply(next, entry)
    }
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
      const timestamp = this.#now().toISOString()
      const entry: UsageEntry = { timestamp, app: 'zcode', ...input }
      await appendFile(this.usagePath, `${JSON.stringify(entry)}\n`, { mode: 0o600, flush: true })
      if (dateOf(new Date(timestamp)) !== state.today.date) {
        const current = await this.#current()
        await writeJSON(this.summaryPath, current)
        return structuredClone(current)
      }
      this.#apply(state, entry)
      state.updatedAt = timestamp
      await writeJSON(this.summaryPath, state)
      return structuredClone(state)
    })
  }
}
