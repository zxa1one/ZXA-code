import { assemblePromptText } from '../composer.js'
import type { ChatMessage, ToolMessagePart } from '../contracts.js'
import type { StoredTurn } from '../storage/sessions.js'
import { defaultContextTokens, estimateTextTokens, headTail } from './context.js'
import type { ProviderMessage, UserContent } from './provider.js'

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
  if (part.category === 'edit') return headTail(part.name + ' ' + part.filePath + ' (' + state + ')', 320)
  if (part.category === 'explore') return headTail(part.name + ' ' + part.targetPath + ' (' + state + ')', 320)
  if (part.category === 'command' && part.exitCode != null) return 'run_command (exit ' + part.exitCode + ', ' + state + ')'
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

export function selectToolGroups(groups: ProviderMessage[][], budget: number): ProviderMessage[] {
  const selected: ProviderMessage[][] = []
  for (let index = groups.length - 1; index >= 0 && budget >= 64; index--) {
    const group = groups[index]
    const [request, ...responses] = group
    if (request?.role !== 'assistant') continue
    const fixedCost = estimateTextTokens(JSON.stringify({ ...request, reasoning_content: undefined, content: null })) + 16 + responses.length * 16
    if (fixedCost >= budget) break
    const space = budget - fixedCost
    const reasoning = request.reasoning_content
      ? clipped(request.reasoning_content, Math.min(1024, Math.floor(space * 0.22))) : undefined
    const content = request.content ? clipped(request.content, Math.floor(space * 0.12)) || null : null
    const perResult = Math.max(8, Math.floor((space - estimateTextTokens(reasoning ?? '') - estimateTextTokens(content ?? '')) /
      Math.max(1, responses.length)))
    const compacted = [
      { ...request, content, ...(request.reasoning_content !== undefined ? { reasoning_content: reasoning ?? '' } : {}) },
      ...responses.map((message) => message.role === 'tool' ? { ...message, content: clipped(message.content, Math.min(request.tool_calls?.some((tool) => tool.id === message.tool_call_id && tool.function.name === 'read_skill') ? 9600 : 2400, perResult)) } : message),
    ]
    const size = estimateTextTokens(JSON.stringify(compacted))
    if (size > budget) break
    selected.unshift(compacted)
    budget -= size
  }
  return selected.flat()
}
