import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import type { ModelRef, PermissionMode } from '../contracts.js'
import type { PermissionAction, PermissionCeiling, PermissionEngine } from '../safety/permission-engine.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import { EngineError } from './errors.js'
import { headTail } from './context.js'
import type { HttpRequestBudget } from './request-budget.js'
import { complete } from './provider.js'
import type { ProviderConnection, ProviderMessage, ProviderUsage } from './provider.js'
import { listDir, readFileLines, searchText } from '../tools/read.js'
import { projectRules } from '../tools/project-workflow.js'
import { resolveTarget } from '../tools/workspace.js'
import path from 'node:path'

export interface SubAgentConfig {
  enabled: boolean
  maxConcurrency: number
  maxRequestsPerTask: number
  maxTokensPerTask: number
  maxDepth: number
  defaultModel?: ModelRef
}

export const DEFAULT_SUBAGENT_CONFIG: SubAgentConfig = {
  enabled: false,
  maxConcurrency: 3,
  maxRequestsPerTask: 8,
  maxTokensPerTask: 32_000,
  maxDepth: 1,
}

export type SubAgentTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
export type SubAgentRole = 'explore' | 'review' | 'test-plan'
const roleInstructions: Record<SubAgentRole, string> = {
  explore: 'Locate relevant code and explain how it works with file and line evidence.',
  review: 'Look for concrete regressions, missing edge cases, and incorrect behavior. Report findings first.',
  'test-plan': 'Identify existing tests, exact proposed commands, and gaps. State that you did not run tests.',
}

export interface SubAgentTaskRecord {
  id: string
  parentSessionId?: string
  title: string
  role?: SubAgentRole
  prompt: string
  directory: string
  modelId: string
  depth: number
  status: SubAgentTaskStatus
  createdAt: number
  startedAt?: number
  finishedAt?: number
  requestsUsed: number
  tokensUsed: number
  summary?: string
  error?: string
}

export interface SubAgentRunInput {
  title: string
  role?: SubAgentRole
  prompt: string
  directory: string
  parentSessionId?: string
  parentMode: PermissionMode
  parentCeiling?: PermissionCeiling
  depth?: number
  modelId: string
  connection: ProviderConnection
  maxRequests?: number
  maxTokens?: number
  parentBudget?: HttpRequestBudget
  approved?: boolean
  onUsage?: (usage: ProviderUsage) => Promise<void>
  signal?: AbortSignal
  fetcher?: typeof fetch
}

function tightenCeiling(parentMode: PermissionMode, parentCeiling?: PermissionCeiling): PermissionCeiling {
  // Sub-agents inherit parent restrictions and tighten to read-only workspace inspection by default.
  const allowed = new Set<PermissionAction>(['file:read'])
  if (parentCeiling) {
    for (const action of [...allowed]) {
      if (!parentCeiling.allowedActions.has(action)) allowed.delete(action)
    }
  }
  return {
    allowedActions: allowed,
    allowNetwork: false,
    allowShell: false,
    allowWrite: parentMode === 'plan' ? false : false,
  }
}

export class SubAgentRuntime {
  #config: SubAgentConfig = { ...DEFAULT_SUBAGENT_CONFIG }
  readonly #tasks = new Map<string, SubAgentTaskRecord>()
  readonly #controllers = new Map<string, AbortController>()
  #runningCount = 0
  readonly #waiters: Array<() => void> = []

  readonly #permissions?: PermissionEngine

  constructor(permissions?: PermissionEngine) {
    this.#permissions = permissions
  }

  getConfig(): SubAgentConfig {
    return { ...this.#config }
  }

  updateConfig(patch: Partial<SubAgentConfig>): SubAgentConfig {
    if (typeof patch.enabled === 'boolean') this.#config.enabled = patch.enabled
    if (typeof patch.maxConcurrency === 'number' && Number.isFinite(patch.maxConcurrency)) {
      this.#config.maxConcurrency = Math.max(1, Math.min(8, Math.floor(patch.maxConcurrency)))
    }
    if (typeof patch.maxRequestsPerTask === 'number' && Number.isFinite(patch.maxRequestsPerTask)) {
      this.#config.maxRequestsPerTask = Math.max(1, Math.min(30, Math.floor(patch.maxRequestsPerTask)))
    }
    if (typeof patch.maxTokensPerTask === 'number' && Number.isFinite(patch.maxTokensPerTask)) {
      this.#config.maxTokensPerTask = Math.max(2000, Math.min(200_000, Math.floor(patch.maxTokensPerTask)))
    }
    if (typeof patch.maxDepth === 'number' && Number.isFinite(patch.maxDepth)) {
      // Hard cap recursion depth at 2 to prevent infinite recursive spawning.
      this.#config.maxDepth = Math.max(1, Math.min(2, Math.floor(patch.maxDepth)))
    }
    if (patch.defaultModel !== undefined) {
      this.#config.defaultModel = patch.defaultModel
    }
    return this.getConfig()
  }

  listTasks(): SubAgentTaskRecord[] {
    return [...this.#tasks.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100)
  }

  cancel(taskId: string): boolean {
    const controller = this.#controllers.get(taskId)
    if (!controller) return false
    controller.abort(new EngineError('aborted', '子智能体任务已取消。', 'Sub-agent task cancelled.'))
    return true
  }

  cancelAll(): void {
    for (const controller of this.#controllers.values()) {
      controller.abort(new EngineError('aborted', '子智能体任务已取消。', 'Sub-agent task cancelled.'))
    }
  }

  async #acquireSlot(signal: AbortSignal): Promise<void> {
    while (this.#runningCount >= this.#config.maxConcurrency) {
      signal.throwIfAborted()
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const idx = this.#waiters.indexOf(wakeup)
          if (idx >= 0) this.#waiters.splice(idx, 1)
          reject(new EngineError('aborted', '子智能体任务已取消。', 'Sub-agent task cancelled.'))
        }
        const wakeup = () => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        }
        signal.addEventListener('abort', onAbort, { once: true })
        this.#waiters.push(wakeup)
      })
    }
    signal.throwIfAborted()
    this.#runningCount++
  }

  #releaseSlot(): void {
    this.#runningCount = Math.max(0, this.#runningCount - 1)
    const next = this.#waiters.shift()
    if (next) next()
  }

  async runTask(input: SubAgentRunInput): Promise<SubAgentTaskRecord> {
    if (!this.#config.enabled) {
      throw new EngineError('subagent-disabled', '子智能体功能默认关闭，请在「设置 → 子智能体」中手动启用。', 'Sub-agent runtime is disabled by default. Enable it in Settings → Sub-agents.')
    }
    const depth = input.depth ?? 1
    if (depth > this.#config.maxDepth) {
      throw new EngineError(
        'subagent-recursion',
        `已达到子智能体最大递归深度（${this.#config.maxDepth}），禁止继续递归派生。`,
        `Sub-agent maximum recursion depth (${this.#config.maxDepth}) exceeded.`,
      )
    }

    if (this.#permissions) {
      const check = this.#permissions.evaluate({
        mode: input.parentMode,
        action: 'subagent:spawn',
        resource: input.title,
        sessionId: input.parentSessionId,
        projectRoot: input.directory,
        source: 'subagent',
        ceiling: input.parentCeiling,
      })
      if (check.decision === 'deny' || (check.decision === 'ask' && !input.approved)) {
        throw new EngineError('subagent-denied', `权限中心拒绝创建子智能体：${check.reason}`, `Permission engine denied sub-agent spawn: ${check.reason}`)
      }
    }

    const ceiling = tightenCeiling(input.parentMode, input.parentCeiling)
    const normalizedDir = await realpath(input.directory).catch(() => path.resolve(input.directory))
    const id = randomUUID()
    const controller = new AbortController()
    const combined = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal
    const record: SubAgentTaskRecord = {
      id,
      parentSessionId: input.parentSessionId,
      title: input.title.trim().slice(0, 120) || 'Sub-agent task',
      role: input.role ?? 'explore',
      prompt: input.prompt,
      directory: normalizedDir,
      modelId: input.modelId,
      depth,
      status: 'queued',
      createdAt: Date.now(),
      requestsUsed: 0,
      tokensUsed: 0,
    }
    if (this.#tasks.size >= 200) {
      for (const [oldId, old] of this.#tasks.entries()) {
        if (old.status !== 'running' && old.status !== 'queued') {
          this.#tasks.delete(oldId)
          if (this.#tasks.size < 180) break
        }
      }
    }
    this.#tasks.set(id, record)
    this.#controllers.set(id, controller)

    const requestBudget = Math.min(input.maxRequests ?? this.#config.maxRequestsPerTask, this.#config.maxRequestsPerTask)
    const tokenBudget = Math.min(input.maxTokens ?? this.#config.maxTokensPerTask, this.#config.maxTokensPerTask)

    let acquired = false
    try {
      await this.#acquireSlot(combined)
      acquired = true
      record.status = 'running'
      record.startedAt = Date.now()
      const knownRules = new Set<string>()
      const guidance = await projectRules(normalizedDir, '.', knownRules, combined, input.connection.apiKey)
      const messages: ProviderMessage[] = [
        {
          role: 'system',
          content: [
            'You are a sandboxed read-only Z Engine Sub-Agent.',
            `Workspace: ${JSON.stringify(input.directory)}.`,
            'You may only inspect workspace files using list_dir, read_file, and search_text. You cannot modify files, execute commands, spawn sub-agents, or access credentials.',
            roleInstructions[input.role ?? 'explore'],
            'Return a concise, evidence-backed summary for the parent agent.',
            guidance,
          ].filter(Boolean).join('\n'),
        },
        { role: 'user', content: input.prompt },
      ]
      const tools = [
        {
          type: 'function' as const,
          function: {
            name: 'list_dir',
            description: 'List files inside the workspace.',
            parameters: { type: 'object', properties: { path: { type: 'string' }, depth: { type: 'integer' } }, additionalProperties: false },
          },
        },
        {
          type: 'function' as const,
          function: {
            name: 'read_file',
            description: 'Read numbered lines of a workspace file.',
            parameters: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, required: ['path'], additionalProperties: false },
          },
        },
        {
          type: 'function' as const,
          function: {
            name: 'search_text',
            description: 'Search text inside the workspace.',
            parameters: { type: 'object', properties: { path: { type: 'string' }, query: { type: 'string' } }, required: ['query'], additionalProperties: false },
          },
        },
      ]

      let finalAnswer = ''
      while (record.requestsUsed < requestBudget) {
        combined.throwIfAborted()
        if (record.tokensUsed >= tokenBudget) {
          finalAnswer = finalAnswer || `Sub-agent reached its token budget (${tokenBudget}).`
          break
        }
        const allowTools = record.requestsUsed < requestBudget - 1 && (!input.parentBudget || input.parentBudget.remaining > 2)
        let roundUsage: ProviderUsage | undefined
        const result = await complete({
          connection: input.connection,
          model: input.modelId,
          messages,
          tools: allowTools ? tools : undefined,
          signal: combined,
          fetcher: input.fetcher,
          maxRetries: 2,
          maxTokens: tokenBudget - record.tokensUsed,
          onRequest: () => {
            if (record.requestsUsed >= requestBudget) {
              throw new EngineError('request-limit', '子智能体请求预算已用完。', 'The sub-agent request budget is exhausted.')
            }
            input.parentBudget?.consume(1)
            record.requestsUsed++
          },
          onUsage: (usage) => { roundUsage = usage },
        })
        if (roundUsage) {
          record.tokensUsed += roundUsage.inputTokens + roundUsage.outputTokens
          await input.onUsage?.(roundUsage)
        }
        if (!result.toolCalls.length || !allowTools || record.requestsUsed >= requestBudget ||
            (input.parentBudget && input.parentBudget.remaining <= 1)) {
          finalAnswer = result.text || finalAnswer
          break
        }
        messages.push({ role: 'assistant', content: result.text || null, tool_calls: result.toolCalls })
        for (const call of result.toolCalls) {
          let toolOut = ''
          try {
            const args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>
            if (!ceiling.allowedActions.has('file:read')) {
              throw new Error('Permission ceiling denies workspace read.')
            }
            if (call.function.name === 'list_dir') {
              const p = typeof args.path === 'string' ? args.path : '.'
              const d = typeof args.depth === 'number' ? Math.max(1, Math.min(4, args.depth)) : 2
              toolOut = await listDir(normalizedDir, p, d, combined)
            } else if (call.function.name === 'read_file') {
              const p = typeof args.path === 'string' ? args.path : ''
              const resolved = await resolveTarget(normalizedDir, p)
              const rel = path.relative(normalizedDir, resolved)
              const start = typeof args.start_line === 'number' ? Math.max(1, args.start_line) : 1
              const end = typeof args.end_line === 'number' ? Math.min(start + 200, args.end_line) : start + 199
              toolOut = await readFileLines(normalizedDir, rel, start, end, combined)
            } else if (call.function.name === 'search_text') {
              const q = typeof args.query === 'string' ? args.query : ''
              const p = typeof args.path === 'string' ? args.path : '.'
              toolOut = await searchText({ root: normalizedDir, directory: p, query: q, regex: false, limit: 30 }, combined)
            } else {
              throw new Error(`Tool ${call.function.name} is not permitted for sub-agents.`)
            }
            const queriedPath = typeof args.path === 'string' ? args.path : '.'
            const scope = call.function.name === 'read_file' ? path.dirname(queriedPath) : queriedPath
            const scoped = await projectRules(normalizedDir, scope, knownRules, combined, input.connection.apiKey)
            if (scoped) toolOut = scoped + '\n\n' + toolOut
          } catch (error) {
            toolOut = `Error: ${error instanceof Error ? error.message : String(error)}`
          }
          const sanitized = sanitizeToolOutput('workspace-file', `subagent:${call.function.name}`, toolOut)
          messages.push({ role: 'tool', tool_call_id: call.id, content: headTail(sanitized.content, 6000) })
        }
      }
      record.status = 'completed'
      record.summary = sanitizeToolOutput('plugin-result', `subagent:${record.title}`, finalAnswer).content
      record.finishedAt = Date.now()
      return { ...record }
    } catch (error) {
      record.status = combined.aborted ? 'cancelled' : 'failed'
      record.error = error instanceof Error ? error.message : String(error)
      record.finishedAt = Date.now()
      throw error
    } finally {
      if (acquired) this.#releaseSlot()
      this.#controllers.delete(id)
    }
  }

  async runBatch(tasks: SubAgentRunInput[]): Promise<{ results: Array<{ title: string; status: SubAgentTaskStatus; summary?: string; error?: string }> }> {
    const settled = await Promise.allSettled(tasks.map((task) => this.runTask(task)))
    return {
      results: settled.map((item, idx) => {
        if (item.status === 'fulfilled') {
          return { title: item.value.title, status: item.value.status, summary: item.value.summary }
        }
        return {
          title: tasks[idx].title,
          status: 'failed',
          error: item.reason instanceof Error ? item.reason.message : String(item.reason),
        }
      }),
    }
  }
}
