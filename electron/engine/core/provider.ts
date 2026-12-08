import { randomUUID } from 'node:crypto'
import { redactSecrets } from '../safety/redaction.js'
import { headTail } from './context.js'
import { aborted, EngineError } from './errors.js'

export interface ProviderConnection {
  baseURL: string
  apiKey?: string
  reasoning?: { parameter: string; values?: Record<string, string | number | boolean> }
}

export interface ProviderUsage {
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheReadTokens: number
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}
export interface ToolSchema {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export type UserContent = string | (
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } }
)[]
export type ProviderMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: UserContent }
  | { role: 'assistant'; content: string | null; reasoning_content?: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

interface CompletionInput {
  connection: ProviderConnection
  model: string
  messages: ProviderMessage[]
  tools?: ToolSchema[]
  thinking?: string
  signal: AbortSignal
  onDelta?: (type: 'reasoning' | 'text', delta: string) => void
  onToolDelta?: () => void
  onUsage?: (usage: ProviderUsage) => void
  onRequest?: () => void
  fetcher?: typeof fetch
  idleTimeoutMs?: number
  maxTokens?: number
  maxRetries?: number
  retryBaseMs?: number
}

export function endpoint(base: string, route: 'models' | 'chat/completions'): URL {
  try {
    const url = new URL(base)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
      throw new Error('Invalid URL')
    }
    url.pathname = `${url.pathname.replace(/\/+$/, '').replace(/\/(?:models|chat\/completions)$/i, '')}/${route}`
    return url
  } catch {
    throw new EngineError('base-url', '请输入有效的 HTTP 或 HTTPS Base URL。', 'Enter a valid HTTP or HTTPS Base URL.')
  }
}

function assertCredentialTransport(connection: ProviderConnection, url: URL) {
  if (connection.apiKey && url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new EngineError('provider-tls', '提供方凭据只会发送到 HTTPS 或本机回环端点。', 'Provider credentials require HTTPS or a loopback endpoint.')
  }
}

function requestHeaders(connection: ProviderConnection, streaming: boolean) {
  return {
    Accept: streaming ? 'text/event-stream, application/json' : 'application/json',
    'Content-Type': 'application/json',
    ...(connection.apiKey ? { Authorization: `Bearer ${connection.apiKey}` } : {}),
  }
}

function cleanError(text: string, key?: string) {
  const safe = redactSecrets(text, key ? [key] : undefined)
  return headTail(safe.replace(/[\r\n\t]+/g, ' '), 640)
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined
  const seconds = Number(header.trim())
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 15_000)
  const timestamp = Date.parse(header)
  if (Number.isFinite(timestamp)) return Math.min(Math.max(0, timestamp - Date.now()), 15_000)
  return undefined
}

async function waitRetry(ms: number, signal: AbortSignal) {
  if (ms <= 0) return
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    const onAbort = () => {
      clearTimeout(timer)
      reject(aborted())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function failure(status: number, raw: string, key?: string) {
  const labels: Record<number, [string, string, string]> = {
    401: ['unauthorized', 'API 密钥无效或已过期。', 'The API key is invalid or has expired.'],
    403: ['forbidden', 'API 密钥没有端点或模型访问权限。', 'The API key cannot access this endpoint or model.'],
    404: ['not-found', '找不到端点或模型，请检查 Base URL 和模型 ID。', 'Endpoint or model not found. Check the Base URL and model ID.'],
    429: ['rate-limit', '提供方限流或用量已达上限。', 'The provider rate limit or quota was reached.'],
  }
  const [code, zh, en] = labels[status] ?? ['provider', '提供方请求失败。', 'The provider request failed.']
  const detail = raw && (!labels[status] || status === 404) ? ` ${cleanError(raw, key)}` : ''
  return new EngineError(code, `${zh}（HTTP ${status}）${detail}`, `${en} (HTTP ${status})${detail}`, status)
}

function timeout() {
  return new EngineError('timeout', '模型请求超时，请检查网络或稍后重试。', 'The model request timed out. Check the network or retry.')
}

function networkError(error?: unknown, key?: string) {
  const raw = error instanceof Error
    ? [error.message, (error as { cause?: { code?: string; message?: string } }).cause?.code, (error as { cause?: { message?: string } }).cause?.message]
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .join(' · ')
    : ''
  const detail = raw ? ` (${cleanError(raw, key).slice(0, 160)})` : ''
  return new EngineError(
    'network',
    `无法连接到提供方或连接已断开，请检查网络与 Base URL。${detail}`,
    `The provider connection failed or was interrupted. Check your network and the Base URL.${detail}`,
  )
}

function isRetryableTransportError(error: unknown): boolean {
  if (!error || error instanceof EngineError || error instanceof SyntaxError) return false
  if (error instanceof Error) {
    const cause = (error as { cause?: { code?: string; message?: string } }).cause
    const combined = `${error.name} ${error.message} ${cause?.code ?? ''} ${cause?.message ?? ''}`.toLowerCase()
    if (/abort/.test(combined)) return false
    return /fetch failed|econnreset|etimedout|econnrefused|epipe|enotfound|eai_again|socket|other side closed|terminated|network|premature close|und_err/.test(combined)
  }
  return false
}

function protocolError(key?: string, raw = '') {
  const detail = raw ? ` ${cleanError(raw, key)}` : ''
  return new EngineError('protocol', `提供方返回了不完整或无效的模型响应。${detail}`, `The provider returned an incomplete or invalid model response.${detail}`)
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function tokenCount(...values: unknown[]): number | undefined {
  return values.find((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
}

function usageFields(value: unknown): Partial<ProviderUsage> {
  const raw = object(value)
  const fields = {
    inputTokens: tokenCount(raw.prompt_tokens, raw.input_tokens),
    outputTokens: tokenCount(raw.completion_tokens, raw.output_tokens),
    reasoningTokens: tokenCount(object(raw.completion_tokens_details).reasoning_tokens, object(raw.output_tokens_details).reasoning_tokens, raw.reasoning_tokens),
    cacheReadTokens: tokenCount(object(raw.prompt_tokens_details).cached_tokens, object(raw.input_tokens_details).cached_tokens, raw.prompt_cache_hit_tokens, raw.cache_read_input_tokens),
  }
  return Object.fromEntries(Object.entries(fields).filter(([, count]) => count !== undefined))
}

function string(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function textOf(value: unknown) {
  return Array.isArray(value) ? value.map((part) => string(object(part).text)).join('') : string(value)
}

async function readBody(response: Response, maxBytes: number) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value.subarray(0, maxBytes - size), { stream: true })
      size += value.length
    }
    return text + decoder.decode()
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function responseError(text: string) {
  try {
    const value = object(JSON.parse(text))
    const error = object(value.error)
    const detail = string(error.message) || string(value.message) || string(value.error) || text
    const field = string(error.param) || string(value.param)
    return field ? `${detail} (${field})` : detail
  } catch {
    return text
  }
}

async function* sse(response: Response, refresh: () => void) {
  const reader = response.body?.getReader()
  if (!reader) throw protocolError()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (!done) refresh()
      buffer += done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        if (line === '' && data.length > 0) {
          yield data.join('\n')
          data = []
          size = 0
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''))
          size += line.length
        }
        if (size > 2 * 1024 * 1024) throw protocolError()
        newline = buffer.indexOf('\n')
      }
      if (buffer.length > 2 * 1024 * 1024) throw protocolError()
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function reasoningOptions(input: CompletionInput, url: URL): [string, unknown] | undefined {
  const effort = input.thinking
  if (!effort || effort === 'default') return
  const configured = input.connection.reasoning
  if (configured && /^[a-z][a-z0-9_]*$/i.test(configured.parameter) &&
      !['model', 'messages', 'stream', 'tools', 'stream_options', 'max_tokens'].includes(configured.parameter)) {
    return [configured.parameter, configured.values?.[effort] ?? effort]
  }
  if (/(?:^|\.)dashscope(?:-intl)?\.aliyuncs\.com$/i.test(url.hostname)) return ['enable_thinking', effort !== 'none']
  return ['reasoning_effort', effort]
}

export async function complete(input: CompletionInput) {
  const { connection, signal } = input
  const url = endpoint(connection.baseURL, 'chat/completions')
  assertCredentialTransport(connection, url)
  const fetcher = input.fetcher ?? fetch
  const reasoning = reasoningOptions(input, url)
  const controller = new AbortController()
  const combined = AbortSignal.any([signal, controller.signal])
  let idleTimer: ReturnType<typeof setTimeout>
  const refresh = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => controller.abort(timeout()), input.idleTimeoutMs ?? 120_000)
    idleTimer.unref?.()
  }
  const hardTimer = setTimeout(() => controller.abort(timeout()), 10 * 60_000)
  hardTimer.unref?.()
  refresh()

  let receivedUsage: Partial<ProviderUsage> | undefined
  let text = ''
  let thought = ''
  let finished = false
  let finishReason = ''
  const calls = new Map<number, ToolCall>()
  let payloadBytes = 0
  function consume(raw: unknown) {
    const chunk = object(raw)
    if (chunk.usage && typeof chunk.usage === 'object') {
      const fields = usageFields(chunk.usage)
      if (Object.keys(fields).length) receivedUsage = { ...receivedUsage, ...fields }
    }
    if (chunk.error) {
      const error = object(chunk.error)
      const status = Number(error.status ?? error.status_code ?? error.code)
      const detail = string(error.message) || string(chunk.error)
      throw status >= 400 && status < 600 ? failure(status, detail, connection.apiKey) : protocolError(connection.apiKey, detail)
    }
    if (!Array.isArray(chunk.choices)) return
    const choice = object(chunk.choices.find((item) => [0, undefined].includes(object(item).index as number | undefined)))
    if (typeof choice.finish_reason === 'string') {
      finishReason = choice.finish_reason
      finished = true
    }
    const delta = object(choice.delta ?? choice.message)
    const reasonDelta = textOf(delta.reasoning_content ?? delta.reasoning)
    if (reasonDelta) {
      thought += reasonDelta
      input.onDelta?.('reasoning', reasonDelta)
    }
    const textDelta = textOf(delta.content)
    if (textDelta) {
      text += textDelta
      input.onDelta?.('text', textDelta)
    }
    const fragments = Array.isArray(delta.tool_calls) ? delta.tool_calls : []
    if (fragments.length) input.onToolDelta?.()
    for (const [position, fragment] of fragments.entries()) {
      const part = object(fragment)
      const idx = typeof part.index === 'number' && Number.isSafeInteger(part.index) ? part.index : position
      const existing = calls.get(idx) ?? { id: '', type: 'function', function: { name: '', arguments: '' } }
      const id = string(part.id)
      if (id && id !== existing.id) existing.id += id
      const fn = object(part.function)
      const name = string(fn.name)
      if (name && name !== existing.function.name) existing.function.name += name
      if (typeof fn.arguments === 'string') existing.function.arguments += fn.arguments
      else if (fn.arguments && typeof fn.arguments === 'object') existing.function.arguments += JSON.stringify(fn.arguments)
      calls.set(idx, existing)
    }
  }

  try {
    let includeUsage = true
    let includeReasoning = Boolean(reasoning)
    let tokenParameter = 'max_tokens'
    const maxRetries = Math.max(0, Math.min(input.maxRetries ?? 0, 5))
    const retryBaseMs = Math.max(10, input.retryBaseMs ?? 400)
    let transientRetries = 0
    let response: Response
    const sendRequest = async (): Promise<Response> => {
      while (true) {
        input.onRequest?.()
        let res: Response
        try {
          res = await fetcher(url, {
            method: 'POST',
            redirect: 'error',
            signal: combined,
            headers: requestHeaders(connection, true),
            body: JSON.stringify({
              model: input.model,
              messages: input.messages,
              stream: true,
              ...(input.tools?.length ? { tools: input.tools } : {}),
              ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
              ...(includeReasoning && reasoning ? { [reasoning[0]]: reasoning[1] } : {}),
              ...(input.maxTokens ? { [tokenParameter]: input.maxTokens } : {}),
            }),
          })
        } catch (fetchErr) {
          if (signal.aborted || controller.signal.aborted) throw fetchErr
          if (isRetryableTransportError(fetchErr) && transientRetries < maxRetries) {
            const backoff = Math.min(retryBaseMs * (2 ** transientRetries), 10_000)
            transientRetries++
            await waitRetry(backoff, combined)
            refresh()
            continue
          }
          throw fetchErr
        }
        refresh()
        if (res.ok) return res
        const raw = responseError(await readBody(res, 32_000))
        if (res.status === 400 || res.status === 422) {
          const unsupported = /unsupported|not support|not (?:allowed|permitted|recognized)|unrecognized|unknown|unexpected|invalid|extra|illegal|不支持|未知|无效/i.test(raw)
          const key = reasoning?.[0]
          if (unsupported && includeReasoning && key && raw.toLowerCase().includes(key.toLowerCase())) {
            includeReasoning = false
            continue
          }
          if (input.maxTokens && tokenParameter === 'max_tokens' && /max_tokens/i.test(raw) && /max_completion_tokens/i.test(raw)) {
            tokenParameter = 'max_completion_tokens'
            continue
          }
          if (unsupported && includeUsage && /stream_options|include_usage/i.test(raw)) {
            includeUsage = false
            continue
          }
        }
        if ([408, 429, 500, 502, 503, 504].includes(res.status) && transientRetries < maxRetries) {
          const backoff = retryAfterMs(res.headers.get('retry-after')) ?? Math.min(retryBaseMs * (2 ** transientRetries), 10_000)
          transientRetries++
          await waitRetry(backoff, combined)
          refresh()
          continue
        }
        throw failure(res.status, raw, connection.apiKey)
      }
    }

    while (true) {
      response = await sendRequest()
      try {
        if (response.headers.get('content-type')?.includes('application/json')) {
          const raw: unknown = JSON.parse(await readBody(response, 8 * 1024 * 1024))
          consume(raw)
          finished ||= Array.isArray(object(raw).choices) && Boolean(text || thought || calls.size)
        } else {
          for await (const payload of sse(response, refresh)) {
            if (payload.trim() === '[DONE]') {
              finished = true
              break
            }
            payloadBytes += payload.length
            if (payloadBytes > 8 * 1024 * 1024) throw protocolError()
            consume(JSON.parse(payload) as unknown)
          }
        }
        if (!finished && !text && !thought && calls.size === 0 && !signal.aborted && !controller.signal.aborted && transientRetries < maxRetries) {
          const backoff = Math.min(retryBaseMs * (2 ** transientRetries), 10_000)
          transientRetries++
          await waitRetry(backoff, combined)
          refresh()
          continue
        }
        break
      } catch (streamErr) {
        // Retry if the stream dropped before delivering any visible text/reasoning/tool delta.
        const noVisibleOutput = !text && !thought && calls.size === 0
        if (
          noVisibleOutput &&
          !signal.aborted &&
          !controller.signal.aborted &&
          isRetryableTransportError(streamErr) &&
          transientRetries < maxRetries
        ) {
          const backoff = Math.min(retryBaseMs * (2 ** transientRetries), 10_000)
          transientRetries++
          await waitRetry(backoff, combined)
          refresh()
          continue
        }
        throw streamErr
      }
    }
    combined.throwIfAborted()
    if (!finished) throw protocolError()
    const unique = new Set<string>()
    const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => {
      if (!call.id || unique.has(call.id)) call.id = `call_${randomUUID().replaceAll('-', '')}`
      unique.add(call.id)
      call.function.arguments = call.function.arguments.trim() || '{}'
      return call
    })
    return { text, reasoning: thought, toolCalls, finishReason }
  } catch (error) {
    if (signal.aborted) throw aborted()
    if (controller.signal.aborted) throw timeout()
    if (error instanceof EngineError) throw error
    if (error instanceof SyntaxError) throw protocolError()
    throw networkError(error, connection.apiKey)
  } finally {
    clearTimeout(idleTimer!)
    clearTimeout(hardTimer)
    if (receivedUsage) input.onUsage?.({ inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, ...receivedUsage })
  }
}

export async function modelsFor(connection: ProviderConnection, fetcher = fetch) {
  const url = endpoint(connection.baseURL, 'models')
  assertCredentialTransport(connection, url)
  const signal = AbortSignal.timeout(15_000)
  try {
    const response = await fetcher(url, {
      redirect: 'error',
      headers: requestHeaders(connection, false),
      signal,
    })
    const body = await readBody(response, 2 * 1024 * 1024)
    if (!response.ok) throw failure(response.status, responseError(body), connection.apiKey)
    const decoded: unknown = JSON.parse(body)
    const items = Array.isArray(decoded) ? decoded : object(decoded).data ?? object(decoded).models
    if (!Array.isArray(items)) throw protocolError()
    return {
      status: response.status,
      models: [...new Set(items.map((item) => (
        typeof item === 'string' ? item : string(object(item).id ?? object(item).name)
      ).trim()).filter(Boolean))].slice(0, 500),
    }
  } catch (error) {
    if (error instanceof EngineError) throw error
    if (signal.aborted) throw timeout()
    if (error instanceof SyntaxError) throw protocolError()
    throw networkError()
  }
}
