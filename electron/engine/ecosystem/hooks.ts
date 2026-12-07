import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, open } from 'node:fs/promises'
import path from 'node:path'
import type { CommandCompletion, PermissionMode } from '../contracts.js'
import { OutputBuffer, headTail } from '../core/context.js'
import { dangerousCommand } from '../core/permissions.js'
import { missing, readJSON, serialQueue, writeJSON } from '../storage/files.js'
import { runCommand } from '../tools/run_command.js'
import type { HookConfig, HookEntry, HookEvent, HookLog, HookSnapshot } from './types.js'

export const hookEvents = ['post_edit', 'pre_command', 'turn_finish'] as const
const DEFAULT_TIMEOUT = 15_000
const MAX_TIMEOUT = 600_000
const emptyConfig: HookConfig = { enabled: true, hooks: {} }

function object(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error('Expected a hooks configuration object.')
}

function hookEvent(event: HookEvent) {
  if (!hookEvents.includes(event)) throw new Error('Invalid hook event.')
  return event
}

function normalizedHook(value: unknown, id: string): HookEntry {
  const hook = typeof value === 'string' ? { command: value } : object(value)
  if (typeof hook.command !== 'string' || !hook.command.trim() || hook.command.includes('\0') || hook.command.length > 24_000) {
    throw new Error('Enter a valid shell command for this hook.')
  }
  if (hook.enabled !== undefined && typeof hook.enabled !== 'boolean') throw new Error('enabled must be a boolean.')
  if (hook.timeoutMs !== undefined && (typeof hook.timeoutMs !== 'number' || !Number.isSafeInteger(hook.timeoutMs) ||
      hook.timeoutMs < 1 || hook.timeoutMs > MAX_TIMEOUT)) {
    throw new Error(`timeoutMs must be an integer from 1 to ${MAX_TIMEOUT}.`)
  }
  return {
    id: typeof hook.id === 'string' && /^[\w-]{1,100}$/.test(hook.id) ? hook.id : id,
    command: hook.command,
    enabled: hook.enabled !== false,
    timeoutMs: hook.timeoutMs as number | undefined,
  }
}

export function parseHookConfig(raw: unknown): HookConfig {
  const config = object(raw)
  if (config.enabled !== undefined && typeof config.enabled !== 'boolean') throw new Error('enabled must be a boolean.')
  const source = config.hooks === undefined ? config : object(config.hooks)
  const hooks: HookConfig['hooks'] = {}
  for (const event of hookEvents) {
    const value = source[event]
    if (value === undefined) continue
    hooks[event] = (Array.isArray(value) ? value : [value]).map((entry, index) => normalizedHook(entry,
      `${event}-${createHash('sha256').update(JSON.stringify(entry) + index).digest('hex').slice(0, 12)}`))
    if (new Set(hooks[event].map(({ id }) => id)).size !== hooks[event].length) throw new Error(`Duplicate ${event} hook IDs.`)
  }
  return { enabled: config.enabled !== false, hooks }
}

export interface HookContext {
  root: string
  mode: PermissionMode
  signal: AbortSignal
  sessionId?: string
  turnId?: string
  file?: string
  command?: string
  outcome?: 'completed' | 'failed' | 'aborted'
}

export class Hooks {
  readonly path: string
  readonly logPath: string
  readonly #changed: () => void
  readonly #onLog: (log: HookLog) => void
  readonly #queue = serialQueue()
  readonly #shutdown = new AbortController()
  readonly #finishing = new Set<Promise<unknown>>()

  constructor(directory: string, changed = () => {}, onLog: (log: HookLog) => void = () => {}) {
    this.path = path.join(directory, 'hooks.json')
    this.logPath = path.join(directory, 'hook-events.jsonl')
    this.#changed = changed
    this.#onLog = onLog
  }

  async #read() {
    return parseHookConfig(await readJSON(this.path) ?? emptyConfig)
  }

  async ensureFile() {
    return this.#queue(async () => {
      const handle = await open(this.path, 'r').catch((error: unknown) => {
        if (!missing(error)) throw error
        return undefined
      })
      if (handle) await handle.close()
      else await writeJSON(this.path, emptyConfig)
      return this.path
    })
  }

  async #recent() {
    const file = await open(this.logPath, 'r').catch((error: unknown) => {
      if (!missing(error)) throw error
      return undefined
    })
    if (!file) return []
    try {
      const { size } = await file.stat()
      const start = Math.max(0, size - 32 * 1024)
      const buffer = Buffer.alloc(size - start)
      await file.read(buffer, 0, buffer.length, start)
      return buffer.toString('utf8').split('\n').slice(start ? 1 : 0).flatMap((line) => {
        try {
          const item = JSON.parse(line) as HookLog
          return item && hookEvents.includes(item.event) && Number.isFinite(Date.parse(item.time)) &&
            ['passed', 'failed', 'timed-out', 'stopped'].includes(item.status) ? [item] : []
        } catch { return [] }
      }).slice(-15).reverse()
    } finally {
      await file.close()
    }
  }

  async snapshot(): Promise<HookSnapshot> {
    const recent = await this.#recent().catch(() => [])
    try {
      return { path: this.path, config: await this.#read(), recent }
    } catch (error) {
      return { path: this.path, config: { ...emptyConfig, enabled: false }, recent, error: message(error) }
    }
  }

  #mutate(update: (config: HookConfig) => void) {
    return this.#queue(async () => {
      const config = await this.#read()
      update(config)
      await writeJSON(this.path, config)
      this.#changed()
      return this.snapshot()
    })
  }

  setEnabled(enabled: boolean) {
    return this.#mutate((config) => { config.enabled = enabled === true })
  }

  save(event: HookEvent, input: unknown) {
    return this.#mutate(({ hooks }) => {
      const id = randomUUID()
      const entries = hooks[hookEvent(event)] ??= []
      entries.push({ ...normalizedHook(input, id), id })
    })
  }

  setHookEnabled(event: HookEvent, id: string, enabled: boolean) {
    return this.#mutate(({ hooks }) => {
      const hook = hooks[hookEvent(event)]?.find((item) => item.id === id)
      if (!hook) throw new Error('Hook no longer exists.')
      hook.enabled = enabled === true
    })
  }

  remove(event: HookEvent, id: string) {
    return this.#mutate(({ hooks }) => { hooks[hookEvent(event)] = (hooks[event] ?? []).filter((hook) => hook.id !== id) })
  }

  async #record(log: HookLog) {
    try {
      await mkdir(path.dirname(this.logPath), { recursive: true, mode: 0o700 })
      await appendFile(this.logPath, `${JSON.stringify(log)}\n`, { mode: 0o600 })
    } catch { /* Hook diagnostics must not stop the primary operation. */ }
    try { this.#onLog(log) } catch { /* The renderer may already be closed. */ }
  }

  finish(context: Omit<HookContext, 'signal'>) {
    if (context.mode === 'plan' || this.#shutdown.signal.aborted) return
    const task = this.run('turn_finish', { ...context, signal: this.#shutdown.signal })
    this.#finishing.add(task)
    void task.then(() => this.#finishing.delete(task), () => this.#finishing.delete(task))
  }

  async dispose() {
    this.#shutdown.abort()
    await Promise.allSettled(this.#finishing)
  }

  async run(event: HookEvent, context: HookContext): Promise<{ ran: boolean; blocked?: string }> {
    if (context.mode === 'plan' || context.signal.aborted) return { ran: false }
    const logBase = {
      event,
      ...(context.sessionId ? { sessionId: context.sessionId } : {}),
      ...(context.turnId ? { turnId: context.turnId } : {}),
    }
    let config: HookConfig
    try {
      config = await this.#read()
    } catch (error) {
      await this.#record({ ...logBase, time: new Date().toISOString(), hookId: 'config', status: 'failed', exitCode: null, stderr: message(error) })
      return event === 'pre_command' ? { ran: false, blocked: 'The pre-command policy could not be read. Execution was blocked.' } : { ran: false }
    }
    if (!config.enabled) return { ran: false }
    let ran = false
    for (const hook of config.hooks[event] ?? []) {
      if (!hook.enabled || context.signal.aborted) continue
      ran = true
      const stderr = new OutputBuffer()
      let completed: CommandCompletion | undefined
      let failure: string | undefined
      try {
        if (dangerousCommand(hook.command)) throw new Error('Blocked by the destructive system command rule.')
        const result = await runCommand(hook.command, context.root, context.signal, (stream, text) => {
          if (stream === 'stderr') stderr.append(text)
        }, hook.timeoutMs ?? DEFAULT_TIMEOUT, {
          protectedPath: path.dirname(this.path),
          env: {
            ZCODE_PROJECT_DIR: context.root,
            ZCODE_FILE_PATH: context.file ?? '',
            ZCODE_COMMAND: context.command ?? '',
            ZCODE_SESSION_ID: context.sessionId ?? '',
            ZCODE_TURN_ID: context.turnId ?? '',
            ZCODE_HOOK_EVENT: event,
            ZCODE_TURN_STATUS: context.outcome ?? '',
          },
          onComplete: (result) => { completed = result },
        })
        failure = result.error
      } catch (error) {
        failure = message(error)
      }
      const detail = headTail(stderr.text().trim() || failure || '', 6000)
      await this.#record({
        ...logBase, time: new Date().toISOString(), hookId: hook.id,
        status: completed?.outcome ?? (context.signal.aborted ? 'stopped' : 'failed'),
        exitCode: completed?.exitCode ?? null,
        ...(detail ? { stderr: detail } : {}),
      })
      if (event === 'pre_command' && failure) {
        return { ran, blocked: `pre_command hook blocked this command: ${detail || failure}` }
      }
    }
    return { ran }
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
