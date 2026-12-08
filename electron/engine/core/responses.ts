import type { ProviderMessage, ToolSchema } from './provider.js'

export interface ResponseReasoning {
  type: 'reasoning'
  id: string
  encrypted_content: string
  summary: []
}

function historicalArguments(value: string) {
  try {
    const decoded: unknown = JSON.parse(value)
    return decoded && typeof decoded === 'object' && !Array.isArray(decoded) ? value : '{}'
  } catch {
    // Compaction can elide the middle of an argument. Responses requires a JSON string.
    return '{}'
  }
}

export function responsesInput(messages: ProviderMessage[]) {
  return messages.flatMap((message): Record<string, unknown>[] => {
    switch (message.role) {
      case 'tool':
        return [{ type: 'function_call_output', call_id: message.tool_call_id, output: message.content }]
      case 'assistant':
        return [
          ...(message.response_reasoning ?? []).map((item) => ({ ...item })),
          ...(message.content ? [{ role: 'assistant', content: message.content }] : []),
          ...(message.tool_calls ?? []).map(({ id, function: fn }) => ({
            type: 'function_call', call_id: id, name: fn.name, arguments: historicalArguments(fn.arguments),
          })),
        ]
      case 'system':
        return [{ role: 'system', content: message.content }]
      case 'user':
        return [{ role: 'user', content: typeof message.content === 'string' ? message.content :
          message.content.map((part) => {
            switch (part.type) {
              case 'text': return { type: 'input_text', text: part.text }
              case 'image_url': return { type: 'input_image', image_url: part.image_url.url, detail: 'auto' }
              case 'file': return { type: 'input_file', ...part.file }
            }
          }),
        }]
    }
  })
}

export function responsesTools(tools: ToolSchema[]) {
  return tools.map(({ function: definition }) => ({ type: 'function', ...definition, strict: false }))
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function string(value: unknown) { return typeof value === 'string' ? value : '' }

export function responsesStream(emit: (event: unknown) => void) {
  const calls = new Map<number, { id: string; name: string; args: string; announced: boolean }>()
  const reasoning = new Map<number, ResponseReasoning>()
  const textParts = new Set<string>()
  const summaryParts = new Set<string>()

  function text(index: number, part: number, delta: unknown) {
    if (!string(delta)) return
    textParts.add(`${index}:${part}`)
    emit({ choices: [{ delta: { content: delta } }] })
  }

  function summary(index: number, part: number, delta: unknown) {
    if (!string(delta)) return
    summaryParts.add(`${index}:${part}`)
    emit({ choices: [{ delta: { reasoning_content: delta } }] })
  }

  function functionItem(item: Record<string, unknown>, index: number, done: boolean) {
    const call = calls.get(index) ?? { id: '', name: '', args: '', announced: false }
    call.id = string(item.call_id) || call.id
    call.name = string(item.name) || call.name
    if (typeof item.arguments === 'string' && (done || !call.args)) call.args = item.arguments
    calls.set(index, call)
    if (!call.announced) {
      call.announced = true
      // Mark the step as tool-producing before a possible disconnect. Partial calls are
      // never executable since the outer completion requires a terminal response.
      emit({ choices: [{ delta: { tool_calls: [{ index }] } }] })
    }
  }

  function outputItem(item: Record<string, unknown>, index: number, done: boolean) {
    if (item.type === 'function_call') functionItem(item, index, done)
    if (!done) return
    if (item.type === 'message' && Array.isArray(item.content)) {
      item.content.forEach((value, part) => {
        const body = record(value)
        if (textParts.has(`${index}:${part}`)) return
        text(index, part, body.type === 'refusal' ? body.refusal : body.text)
      })
    }
    if (item.type === 'reasoning') {
      if (Array.isArray(item.summary)) item.summary.forEach((value, part) => {
        if (!summaryParts.has(`${index}:${part}`)) summary(index, part, record(value).text)
      })
      const id = string(item.id)
      const encrypted = string(item.encrypted_content)
      if (id && encrypted) reasoning.set(index, { type: 'reasoning', id, encrypted_content: encrypted, summary: [] })
    }
  }

  function completed(response: Record<string, unknown>, status: string) {
    if (Array.isArray(response.output)) response.output.forEach((item, index) => outputItem(record(item), index, true))
    const reason = string(record(response.incomplete_details).reason)
    if (status === 'incomplete' && reason !== 'max_output_tokens' && reason !== 'content_filter') {
      emit({ error: { message: reason || 'Responses API returned an incomplete response.' }, usage: response.usage })
      return
    }
    if (status === 'failed' || status === 'cancelled' || response.error) {
      emit({ error: response.error ?? { message: `Responses API returned status ${status}.` }, usage: response.usage })
      return
    }
    const toolCalls = [...calls].map(([index, call]) => ({
      index, id: call.id, function: { name: call.name, arguments: call.args },
    }))
    emit({
      usage: response.usage,
      choices: [{
        finish_reason: status === 'incomplete' ? reason === 'content_filter' ? reason : 'length' : toolCalls.length ? 'tool_calls' : 'stop',
        delta: toolCalls.length ? { tool_calls: toolCalls } : {},
      }],
    })
  }

  return {
    consume(raw: unknown) {
      const event = record(raw)
      const index = typeof event.output_index === 'number' ? event.output_index : 0
      switch (event.type) {
        case 'response.output_text.delta':
        case 'response.refusal.delta':
          text(index, Number(event.content_index ?? 0), event.delta)
          break
        case 'response.output_text.done':
        case 'response.refusal.done': {
          const part = Number(event.content_index ?? 0)
          if (!textParts.has(`${index}:${part}`)) text(index, part, event.text ?? event.refusal)
          break
        }
        case 'response.reasoning_summary_text.delta':
          summary(index, Number(event.summary_index ?? 0), event.delta)
          break
        case 'response.reasoning_summary_text.done': {
          const part = Number(event.summary_index ?? 0)
          if (!summaryParts.has(`${index}:${part}`)) summary(index, part, event.text)
          break
        }
        case 'response.function_call_arguments.delta':
        case 'response.function_call_arguments.done': {
          const previous = calls.get(index)?.args ?? ''
          functionItem({
            call_id: event.call_id, name: event.name,
            arguments: event.type.endsWith('.done') && typeof event.arguments === 'string'
              ? event.arguments : previous + string(event.delta),
          }, index, true)
          break
        }
        case 'response.output_item.added':
        case 'response.output_item.done':
          outputItem(record(event.item), index, event.type.endsWith('.done'))
          break
        case 'response.completed':
        case 'response.incomplete':
        case 'response.failed':
        case 'response.cancelled':
          completed(record(event.response), String(event.type).slice('response.'.length))
          break
        case 'error':
          emit({ error: event.error ?? event })
          break
        default: {
          const status = string(event.status)
          if (event.object === 'response' && ['completed', 'incomplete', 'failed', 'cancelled'].includes(status)) completed(event, status)
          else if (event.error) emit({ error: event.error })
        }
      }
    },
    reasoning: () => [...reasoning.entries()].sort(([a], [b]) => a - b).map(([, item]) => item),
  }
}
