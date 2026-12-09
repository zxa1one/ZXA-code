import { assemblePromptText } from '../composer.js'
import type { ChatMessage, ToolMessagePart } from '../contracts.js'
import type { StoredTurn } from '../storage/sessions.js'
import { defaultContextTokens, estimateTextTokens, headTail } from './context.js'
import type { ProviderMessage, UserContent } from './provider.js'
import { isWebTool } from './permissions.js'
import { redactSecrets } from '../safety/redaction.js'

export interface TurnHandoff {
  request: string
  answer: string
  progress: string[]
}

export function contextWindow(value?: number) {
  return value !== undefined && Number.isFinite(value) && value >= 1 ? Math.floor(value) : defaultContextTokens
}

export function userTokens(content: UserContent) {
  if (typeof content === 'string') return estimateTextTokens(content)
  return content.reduce((sum, item) => sum + (item.type === 'text' ? estimateTextTokens(item.text) : 2048), 0)
}

export function requestInputBudget(capacity: number) {
  // The provider's tokenizer is authoritative. Leave room for estimation error and completion.
  return Math.max(1, Math.min(120_000, Math.floor(capacity * 0.75)))
}

export function toolProgress(part: ToolMessagePart) {
  const state = part.status === 'streaming' || part.status === 'running'
    ? 'interrupted, verify current state before retrying'
    : part.status === 'error' ? 'failed' : 'completed'
  if (part.category === 'edit') {
    const files = part.files?.map(({ filePath }) => filePath).join(', ') || part.filePath
    return headTail(part.name + ' ' + files + ' (' + state + ')', 320)
  }
  if (part.category === 'explore') return headTail(part.name + ' ' + part.targetPath + ' (' + state + ')', 320)
  if (part.category === 'web') return headTail(part.name + ' ' + part.label + ' (' + state + ')', 320)
  if (part.category === 'command' && part.exitCode != null) {
    const command = headTail(redactSecrets(part.command ?? 'run_command'), 240)
    return `${command} (exit ${part.exitCode}, ${part.outcome ?? state})`
  }
  return headTail(part.name + ' (' + state + ')', 320)
}

export function summarizeToolProgress(progress: string[][], count: number, budget: number): ProviderMessage[] {
  if (count <= 0 || budget < 48) return []
  const recent = [...new Set(progress.slice(0, count).flat())].slice(-12)
  if (!recent.length) return []
  const content = clipped('Earlier tool activity for this request (observations only):\n' + recent.join('\n'), budget - 8)
  return content ? [{ role: 'assistant', content }] : []
}

export function handoffFor(user: ChatMessage | undefined, assistant: ChatMessage | undefined, fallback?: ProviderMessage[]): TurnHandoff {
  const original = fallback?.find((message) => message.role === 'user')
  const request = user ? [
    assemblePromptText(user.content, user.pastes),
    user.references?.length ? 'Referenced files: ' + user.references.join(', ') : '',
    user.attachments?.length ? 'Attachments: ' + user.attachments.join(', ') : '',
  ].filter(Boolean).join('\n') : original?.role === 'user'
    ? typeof original.content === 'string' ? original.content : original.content.map((item) =>
      item.type === 'text' ? item.text : '[attachment]').join('\n')
    : ''
  const final = fallback?.findLast((message) => message.role === 'assistant' && !message.tool_calls?.length && message.content)
  const answer = assistant?.content.trim() || (final?.role === 'assistant' ? final.content ?? '' : '')
  const tools = (assistant?.parts ?? []).filter((part) => part.type === 'tool')
  const progress = [...new Set(tools.slice(-16).map(toolProgress))].slice(-8)
  if (!tools.length && fallback) {
    const names = fallback.flatMap((message) =>
      message.role === 'assistant' ? (message.tool_calls ?? []).map((call) => call.function.name) : [])
    progress.push(...[...new Set(names)].slice(0, 8))
  }
  if (assistant?.checkpoint === 'reverted') progress.push('The recorded file changes were reverted.')
  if (assistant?.status === 'streaming') progress.push('Interrupted before a final response. Verify completed and in-flight effects before continuing.')
  if (assistant?.parts?.some((part) => part.type === 'notice' && part.id === 'stopped')) progress.push('The user stopped this turn.')
  if (assistant?.status === 'error') progress.push('The turn ended with an error. Verify state before continuing.')
  return { request: headTail(request, 16_000), answer: headTail(answer, 16_000), progress }
}

export function historyHandoffs(turns: StoredTurn[], messages: ChatMessage[], currentId: string) {
  const visible = new Map(messages.map((message, index) => [message.id, { message, index }]))
  const completed = new Set(turns.map(({ turnId }) => turnId))
  const handoffs = turns.map((turn, index) => {
    const assistant = visible.get(turn.turnId)?.message
    const handoff = turn.handoff && assistant?.checkpoint !== 'reverted'
      ? turn.handoff
      : handoffFor(visible.get(turn.messageId)?.message, assistant, turn.messages)
    const position = visible.get(turn.turnId)?.index ?? visible.get(turn.messageId)?.index ?? index - turns.length
    return { position, handoff }
  })
  for (let index = 1; index < messages.length; index++) {
    const assistant = messages[index]
    const user = messages[index - 1]
    if (assistant.id !== currentId && assistant.role === 'assistant' && user.role === 'user' && !completed.has(assistant.id)) {
      handoffs.push({ position: index, handoff: handoffFor(user, assistant) })
    }
  }
  return handoffs.sort((a, b) => a.position - b.position).map(({ handoff }) => handoff)
}

function clipped(text: string, budget: number) {
  if (estimateTextTokens(text) <= budget) return text
  if (budget < 48) return ''
  let size = Math.min(text.length, Math.floor(text.length * budget / estimateTextTokens(text)))
  while (size > 80) {
    const excerpt = headTail(text, size)
    if (estimateTextTokens(excerpt) <= budget) return excerpt
    size = Math.floor(size * 0.8)
  }
  return ''
}

function keywords(query: string) {
  const words = query.toLowerCase().slice(0, 4000).match(/[\p{Script=Han}]{2,}|[a-z0-9_./-]{4,}/gu) ?? []
  return [...new Set(words.flatMap((word) => /^\p{Script=Han}/u.test(word)
    ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2)) : [word]))].slice(0, 32)
}

export function selectHistory(handoffs: TurnHandoff[], budget: number, query = '') {
  const terms = keywords(query)
  const entries = handoffs.map((entry, index) => ({ entry, index, score: 0 }))
  const recent = entries.splice(Math.max(0, entries.length - 8)).reverse()
  for (const item of entries) {
    const searchable = (item.entry.request + '\n' + item.entry.answer + '\n' + item.entry.progress.join('\n')).toLowerCase()
    item.score = terms.filter((term) => searchable.includes(term)).length
  }
  entries.sort((a, b) => b.score - a.score || b.index - a.index)
  const selected: { index: number; messages: ProviderMessage[] }[] = []
  let remaining = Math.floor(budget)
  for (const { entry, index } of [...recent, ...entries]) {
    if (remaining < 24) break
    // A single long turn cannot consume the whole history allocation.
    const share = Math.min(remaining - 16, Math.max(96, Math.floor(budget / 6)), 3000)
    const request = clipped(entry.request, Math.floor(share * 0.52))
    const answer = clipped(entry.answer, Math.floor(share * 0.48))
    const available = share - estimateTextTokens(request) - estimateTextTokens(answer)
    const progress = entry.progress.length && available >= 24
      ? clipped('Recorded tool activity (historical data): ' + entry.progress.join('; '), available) : ''
    const messages: ProviderMessage[] = []
    if (request) messages.push({ role: 'user', content: request })
    if (answer || progress) messages.push({ role: 'assistant', content: [answer, progress].filter(Boolean).join('\n\n') })
    const cost = messages.reduce((sum, message) => sum + 8 + estimateTextTokens(String(message.content ?? '')), 0)
    if (cost > remaining || !messages.length) continue
    remaining -= cost
    selected.push({ index, messages })
  }
  return {
    messages: selected.sort((a, b) => a.index - b.index).flatMap((item) => item.messages),
    included: selected.length,
    total: handoffs.length,
    tokens: Math.floor(budget) - remaining,
  }
}

/**
 * Cache-stable compaction of the in-turn tool transcript.
 *
 * The transcript is append-only until it crosses the high watermark, so the serialized
 * request prefix is byte-identical between steps and upstream prompt caches keep hitting.
 * Crossing the watermark drops the oldest groups in ONE batch (freeing at least
 * `1 - TOOL_CONTEXT_TARGET` of the budget) instead of sliding one group per step.
 */
export const TOOL_CONTEXT_HIGH_WATER = 0.9
export const TOOL_CONTEXT_TARGET = 0.5
// Fixed caps keep compaction deterministic: the same groups always render identical bytes,
// no matter how much budget happens to be left on the current step.
const ASSISTANT_CONTENT_CAP = 640
const REASONING_CAP = 1024
const TOOL_RESULT_CAP = 2400
const TOOL_RESULT_CAP_LARGE = 9600
const TOOL_CALL_ARGUMENT_CAP = 2000

function messageTokens(message: ProviderMessage) {
  return 8 + estimateTextTokens(JSON.stringify(message))
}

export function toolGroupsTokens(groups: ProviderMessage[][]) {
  return groups.flat().reduce((sum, message) => sum + messageTokens(message), 0)
}

function compactGroup(group: ProviderMessage[], factor = 1): ProviderMessage[] {
  const [request, ...responses] = group
  if (request?.role !== 'assistant') return group
  const cap = (limit: number) => Math.max(64, Math.floor(limit * factor))
  // Responses reasoning is authenticated opaque data. Keep whole items or omit them.
  const opaque = request.response_reasoning?.filter((item) => estimateTextTokens(item.encrypted_content) <= cap(8000))
  const compacted: ProviderMessage = {
    ...request,
    content: request.content ? clipped(request.content, cap(ASSISTANT_CONTENT_CAP)) || null : null,
    ...(request.response_reasoning ? { response_reasoning: opaque?.length ? opaque : undefined } : {}),
    ...(request.reasoning_content !== undefined ? { reasoning_content: clipped(request.reasoning_content, cap(REASONING_CAP)) } : {}),
    ...(request.tool_calls
      ? {
          tool_calls: request.tool_calls.map((call) => ({
            ...call,
            function: { ...call.function, arguments: clipped(call.function.arguments, cap(TOOL_CALL_ARGUMENT_CAP)) || '{}' },
          })),
        }
      : {}),
  }
  return [
    compacted,
    ...responses.map((message) => {
      if (message.role !== 'tool') return message
      const name = request.tool_calls?.find((tool) => tool.id === message.tool_call_id)?.function.name ?? ''
      return { ...message, content: clipped(message.content, cap(name === 'read_skill' || isWebTool(name) ? TOOL_RESULT_CAP_LARGE : TOOL_RESULT_CAP)) }
    }),
  ]
}

// A single oversized group can still exceed the budget after the fixed caps; halve the caps
// deterministically until it fits, then drop the oldest groups as a last resort.
function fitToBudget(groups: ProviderMessage[][], budget: number): ProviderMessage[][] {
  let current = groups
  let factor = 1
  while (toolGroupsTokens(current) > budget && factor > 0.0625) {
    factor /= 2
    current = groups.map((group) => compactGroup(group, factor))
  }
  while (current.length > 1 && toolGroupsTokens(current) > budget) current = current.slice(1)
  return current
}

export interface ToolContextPlan {
  messages: ProviderMessage[]
  /** Retained groups, so the caller can keep the prefix stable between steps. */
  groups: ProviderMessage[][]
  /** Groups kept in the request transcript. */
  retained: number
  /** Groups collapsed into the progress summary. */
  dropped: number
  /** True only on the step that performed the batch compaction. */
  compacted: boolean
  tokens: number
}

export function planToolContext(groups: ProviderMessage[][], budget: number): ToolContextPlan {
  if (budget < 64 || !groups.length) {
    return { messages: [], groups: [], retained: 0, dropped: groups.length, compacted: groups.length > 0, tokens: 0 }
  }
  const total = toolGroupsTokens(groups)
  const highWater = Math.max(1, Math.floor(budget * TOOL_CONTEXT_HIGH_WATER))
  if (total <= highWater) {
    return { messages: groups.flat(), groups, retained: groups.length, dropped: 0, compacted: false, tokens: total }
  }
  const target = Math.max(1, Math.floor(budget * TOOL_CONTEXT_TARGET))
  // One batch: drop the oldest groups until the retained transcript fits the target.
  let cut = 0
  let retainedTokens = total
  while (cut < groups.length - 1 && retainedTokens > target) {
    retainedTokens -= toolGroupsTokens([groups[cut]])
    cut++
  }
  const retained = fitToBudget(groups.slice(cut).map((group) => compactGroup(group)), budget)
  return {
    messages: retained.flat(),
    groups: retained,
    retained: retained.length,
    dropped: groups.length - retained.length,
    compacted: true,
    tokens: toolGroupsTokens(retained),
  }
}

export function selectToolGroups(groups: ProviderMessage[][], budget: number): ProviderMessage[] {
  return planToolContext(groups, budget).messages
}

/**
 * Previous-turn handoffs share a fixed slice of the request budget. Using one coefficient for
 * every step keeps `previous.messages` byte-identical across the whole turn, which is a
 * prerequisite for prefix caching.
 */
export const HISTORY_SHARE = 0.55
export const HISTORY_CAP = 12_000

export function previousMessages(handoffs: TurnHandoff[], available: number, query = '') {
  return selectHistory(handoffs, Math.min(HISTORY_CAP, Math.max(0, Math.floor(available * HISTORY_SHARE))), query)
}
