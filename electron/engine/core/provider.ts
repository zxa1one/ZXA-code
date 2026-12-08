import { randomUUID } from 'node:crypto'
import { Agent, fetch as isolatedFetch } from 'undici/index.js'
import { redactSecrets } from '../safety/redaction.js'
import { headTail } from './context.js'
import { aborted, EngineError } from './errors.js'
import type { ProviderProtocol } from '../contracts.js'
import { responsesInput, responsesStream, responsesTools } from './responses.js'
import type { ResponseReasoning } from './responses.js'

export interface ProviderConnection {
  baseURL: string
  apiKey?: string
  protocol?: ProviderProtocol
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
  | { role: 'assistant'; content: string | null; reasoning_content?: string; tool_calls?: ToolCall[]; response_reasoning?: ResponseReasoning[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface ProviderRetry {
  attempt: number
  maxRetries: number
  delayMs: number
  reason: string
}

export interface CompletionInput {
  connection: ProviderConnection
  model: string
  messages: ProviderMessage[]
  tools?: ToolSchema[]
  thinking?: string
  signal: AbortSignal
  onDelta?: (type: 'reasoning' | 'text', delta: string) => void
  onToolDelta?: () => void
  // The second argument is only present when the provider reports a valid cache count and input total.
  onUsage?: (usage: ProviderUsage, reportedCacheReadTokens?: number) => void
  onRequest?: () => void
  onRetry?: (info: ProviderRetry) => void
  onReconnect?: () => void
  onAttemptReset?: (keepText: boolean) => void
  continuationPrefix?: string
  /** Stable conversation key so upstreams can reuse their prompt cache across steps. */
  promptCacheKey?: string
  fetcher?: typeof fetch
  idleTimeoutMs?: number
  maxTokens?: number
  maxRetries?: number
  retryBaseMs?: number
}

export function endpoint(base: string, route: 'models' | 'chat/completions' | 'responses'): URL {
  try {
    const url = new URL(base)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
      throw new Error('Invalid URL')
    }
    const basePath = url.pathname.replace(/\/+$/, '')
    const prefix = basePath.replace(/\/(?:models|chat\/completions|responses)$/i, '')
    url.pathname = `${prefix || (url.hostname === 'api.openai.com' || route === 'responses' && !basePath ? '/v1' : '')}/${route}`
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

export function redactProviderError(text: string, key?: string) {
  const known = key ? text.replaceAll(key, '[REDACTED]') : text
  const fields = known.replace(/(["']?\b(?:authorization|api[_-]?key|[\w-]*token)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|(?:Bearer|Basic)\s+[^\s,;}]+|[^\s,;}]+)/gi, '$1[REDACTED]')
  return headTail(redactSecrets(fields).replace(/[\r\n\t]+/g, ' '), 640)
}

const cleanError = redactProviderError
const transientStatuses = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 529])
const completionDeadlineMs = 10 * 60_000
const streamReset = /stream was reset|\b(?:internal[_ -]error|rst[_ -]stream|goaway|server[_ -]error)\b/i
const unsupportedResponses = new Map<string, number>()

function prefersResponses(input: CompletionInput, url: URL) {
  if (input.connection.protocol === 'chat-completions') return false
  if (input.connection.protocol === 'responses') return true
  const basePath = new URL(input.connection.baseURL).pathname.replace(/\/+$/, '')
  if (/\/responses$/i.test(basePath) || url.hostname === 'api.openai.com') return true
  return !/deepseek|dashscope|aliyuncs|zhipu|bigmodel|moonshot/i.test(url.hostname) &&
    /(?:^|\/)(?:gpt-(?!3\.5|[\w.-]*realtime)|o[134](?:-|$)|codex-)/i.test(input.model)
}

function responseEndpointUnsupported(status: number, detail: string) {
  if ([404, 405, 501].includes(status)) return true
  if (![400, 422].includes(status)) return false
  return /\b(?:unsupported_endpoint|unsupported_api|method_not_allowed|not_implemented)\b/i.test(detail) ||
    (/(?:\/responses|responses api|responses endpoint|responses is)/i.test(detail) &&
      /unsupported|not supported|not implemented|unrecognized|unknown|incompatible|does not support|不支持/i.test(detail))
}

function rememberUnsupported(url: URL, model: string, detail: string) {
  if (unsupportedResponses.size >= 256) {
    const oldest = unsupportedResponses.keys().next().value
    if (oldest !== undefined) unsupportedResponses.delete(oldest)
  }
  const modelSpecific = /(?:model|deployment)[_ ]not[_ ]found|(?:this|the) model.{0,40}(?:not support|unsupported)|(?:not supported|unsupported) for (?:this|the) model/i.test(detail)
  unsupportedResponses.set(modelSpecific ? `${url.href}\n${model}` : url.href, Date.now() + 30 * 60_000)
}

export function isRecoverableProviderFailure(error: unknown): boolean {
  if (!(error instanceof EngineError)) return false
  const { code, status } = error.details
  return ['timeout', 'network', 'stream-interrupted', 'rate-limit', 'provider-transient'].includes(code) ||
    (status !== undefined && transientStatuses.has(status))
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header?.trim()) return undefined
  const seconds = Number(header.trim())
  if (Number.isFinite(seconds)) return seconds >= 0 ? Math.min(seconds * 1000, completionDeadlineMs) : undefined
  const timestamp = Date.parse(header)
  if (Number.isFinite(timestamp)) return Math.min(Math.max(0, timestamp - Date.now()), completionDeadlineMs)
  return undefined
}

// Race reads as well as fetch: custom fetchers and detached streams may ignore abort.
function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    const done = () => signal.removeEventListener('abort', cancel)
    operation.then((value) => { done(); resolve(value) }, (error: unknown) => { done(); reject(error) })
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
  })
}

async function waitRetry(ms: number, signal: AbortSignal) {
  signal.throwIfAborted()
  if (ms <= 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await abortable(new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) }), signal)
  } finally {
    clearTimeout(timer)
  }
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

function transportDetails(error: Error) {
  const cause = object(error.cause)
  return [cause.code ?? object(error).code, error.message, cause.message].filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).join(' · ')
}

function networkError(error?: unknown, key?: string) {
  const raw = error instanceof Error ? transportDetails(error) : ''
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
    const combined = `${error.name} ${transportDetails(error)}`.toLowerCase()
    if (error.name === 'AbortError') return false
    return streamReset.test(combined) || /fetch failed|econnreset|etimedout|econnrefused|epipe|enotfound|eai_again|socket|other side closed|terminated|network|connection lost|premature close|und_err/.test(combined)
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

async function readBody(response: Response, maxBytes: number, signal?: AbortSignal, refresh?: () => void) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  try {
    while (size < maxBytes) {
      const { done, value } = await (signal ? abortable(reader.read(), signal) : reader.read())
      if (done) break
      refresh?.()
      text += decoder.decode(value.subarray(0, maxBytes - size), { stream: true })
      size += value.length
    }
    return text + decoder.decode()
  } finally {
    void reader.cancel().catch(() => undefined)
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

async function* sse(response: Response, signal: AbortSignal, refresh: () => void) {
  const reader = response.body?.getReader()
  if (!reader) throw protocolError()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal)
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
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function reasoningOptions(input: CompletionInput, url: URL, effort = input.thinking): [string, unknown] | undefined {
  if (!effort || effort === 'default') return
  const configured = input.connection.reasoning
  if (configured && /^[a-z][a-z0-9_]*$/i.test(configured.parameter) &&
      !['model', 'messages', 'stream', 'tools', 'stream_options', 'max_tokens'].includes(configured.parameter)) {
    return [configured.parameter, configured.values?.[effort] ?? effort]
  }
  if (/(?:^|\.)dashscope(?:-intl)?\.aliyuncs\.com$/i.test(url.hostname)) return ['enable_thinking', effort !== 'none']
  return ['reasoning_effort', effort]
}

function streamInterrupted() {
  return new EngineError('stream-interrupted', '模型响应在完成前断开。', 'The model stream disconnected before completion.')
}

function embeddedError(raw: unknown, key?: string) {
  const error = object(raw)
  const status = Number(error.status ?? error.status_code ?? error.code)
  const detail = string(error.message) || string(raw)
  const classifier = `${string(error.code)} ${string(error.type)} ${detail}`
  if (streamReset.test(classifier)) {
    const safe = cleanError(detail || classifier, key)
    return new EngineError('provider-transient', `模型响应中断：${safe}`, `The model stream was interrupted: ${safe}`, status || undefined)
  }
  if (status === 429 || transientStatuses.has(status)) return failure(status, detail, key)
  if (status >= 500 && status < 600) {
    const safe = cleanError(detail, key)
    return new EngineError('provider-transient', `提供方暂时不可用（HTTP ${status}）。 ${safe}`, `The provider is temporarily unavailable (HTTP ${status}). ${safe}`, status)
  }
  if (status >= 400 && status < 500) return failure(status, detail, key)
  if (/\b(?:429|5\d\d)\b|overload|rate[\s_-]*limit|too many requests|server[\s_-]*error|temporarily unavailable/i.test(classifier)) {
    const safe = cleanError(detail, key)
    return new EngineError('provider-transient', `提供方暂时不可用。 ${safe}`, `The provider is temporarily unavailable. ${safe}`)
  }
  return protocolError(key, detail)
}

function rejectsReasoningField(raw: string, key: string) {
  const field = `(?:parameter|field|argument|property|参数|字段)`
  const name = `["'\u0060]?${key}["'\u0060]?`
  const unsupported = '(?:unsupported|unknown|unrecognized|unexpected|extra)'
  return new RegExp(`${unsupported}\\s+(?:${field}\\s*)?[:=]?\\s*${name}(?![\\w])|${name}\\s*(?:${field}\\s*)?(?:is\\s+)?(?:not supported|not recognized|not permitted|not allowed|不支持)|(?:does not support|不支持)\\s+(?:the\\s+)?(?:${field}\\s+)?${name}(?![\\w])|${field}\\s+${name}\\s+(?:is\\s+)?${unsupported}|extra inputs? (?:are )?not permitted`, 'i').test(raw)
}

function rejectsReasoningValue(raw: string, value: unknown) {
  return /\benum\b|(?:allowed|supported|permitted) values|\bone of\b|literal_error|invalid.{0,24}value|value.{0,24}(?:invalid|unsupported|not supported)|枚举|取值/i.test(raw) ||
    ((typeof value === 'string' || typeof value === 'number') && raw.toLowerCase().includes(String(value).toLowerCase()) &&
      /invalid|not support|unsupported|not allowed|not permitted|not recognized|unrecognized|unknown|不支持|无效/i.test(raw))
}

export async function complete(input: CompletionInput) {
  const { connection, signal } = input
  const responsesURL = endpoint(connection.baseURL, 'responses')
  const prefersNative = prefersResponses(input, responsesURL)
  const chatURL = endpoint(prefersNative ? responsesURL.href : connection.baseURL, 'chat/completions')
  assertCredentialTransport(connection, chatURL)
  const nativeUnavailableUntil = Math.max(unsupportedResponses.get(responsesURL.href) ?? 0,
    unsupportedResponses.get(`${responsesURL.href}\n${input.model}`) ?? 0)
  let native = prefersNative && nativeUnavailableUntil <= Date.now()
  const fetcher = input.fetcher ?? fetch
  const maxRetries = Number.isFinite(input.maxRetries) ? Math.min(6, Math.max(0, Math.trunc(input.maxRetries!))) : 5
  const retryBaseMs = Number.isFinite(input.retryBaseMs) ? Math.max(10, input.retryBaseMs!) : 400
  const deadline = new AbortController()
  const turnSignal = AbortSignal.any([signal, deadline.signal])
  const hardTimer = setTimeout(() => deadline.abort(timeout()), completionDeadlineMs)
  let retries = 0
  let continuations = 0
  let requestCount = 0
  let reconnecting = false
  let prefix = input.continuationPrefix ?? ''
  let thinking = input.thinking
  let reasoning = reasoningOptions(input, chatURL)
  const reasoningModel = /(?:^|\/)(?:gpt-[56]|o[134](?:-|$)|codex-)/i.test(input.model)
  let nativeReasoning = reasoningModel || Boolean(thinking && thinking !== 'default')
  let nativeSummary = nativeReasoning
  let nativeEncrypted = nativeReasoning
  let includeUsage = true
  let cacheKey = input.promptCacheKey
  let tokenParameter = 'max_tokens'

  try {
    while (true) {
      turnSignal.throwIfAborted()
      input.onRequest?.()
      // Connection: close alone may still use an idle pooled socket for this request.
      const fresh = requestCount++ > 0
      const dispatcher = fresh && !input.fetcher ? new Agent({ connections: 1, pipelining: 0 }) : undefined
      const attemptController = new AbortController()
      const attemptSignal = AbortSignal.any([turnSignal, attemptController.signal])
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      const refresh = () => {
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => attemptController.abort(timeout()), input.idleTimeoutMs ?? 120_000)
      }
      refresh()
      let response: Response | undefined
      let receivedUsage: Partial<ProviderUsage> | undefined
      let text = ''
      let thought = ''
      let finished = false
      let finishReason = ''
      let validData = false
      let malformedSse = false
      const calls = new Map<number, ToolCall>()
      const continuationRule = 'Continue the preceding assistant answer exactly where it was interrupted. Output only the missing continuation, with no restart, recap, repeated text, or tool calls.'
      let pending = ''
      let checkOverlap = Boolean(prefix)
      const appendText = (delta: string) => {
        if (!delta) return
        text += delta
        input.onDelta?.('text', delta)
      }
      const flushText = () => {
        if (!checkOverlap || !pending) return
        checkOverlap = false
        // Bounded exact overlap detection; preserve the model’s whitespace at the seam.
        let size = Math.min(prefix.length, pending.length, 1024)
        while (size >= 8 && !prefix.endsWith(pending.slice(0, size))) size--
        const overlap = pending.startsWith(prefix) ? prefix.length : size >= 8 ? size : 0
        appendText(pending.slice(overlap))
        pending = ''
      }
      const consume = (raw: unknown) => {
        attemptSignal.throwIfAborted()
        const chunk = object(raw)
        if (chunk.usage && typeof chunk.usage === 'object') {
          const fields = usageFields(chunk.usage)
          if (Object.keys(fields).length) {
            validData = true
            receivedUsage = { ...receivedUsage, ...fields }
          }
        }
        if (chunk.error) throw embeddedError(chunk.error, connection.apiKey)
        if (!Array.isArray(chunk.choices)) return
        const choice = object(chunk.choices.find((item) => [0, undefined].includes(object(item).index as number | undefined)))
        if (!Object.keys(choice).length) return
        validData ||= Boolean(choice.delta || choice.message || choice.finish_reason)
        if (typeof choice.finish_reason === 'string' && choice.finish_reason) {
          finishReason = choice.finish_reason
          finished = true
        }
        const delta = object(choice.delta ?? choice.message)
        const reasonDelta = textOf(delta.reasoning_content ?? delta.reasoning)
        if (reasonDelta && !prefix) {
          thought += reasonDelta
          input.onDelta?.('reasoning', reasonDelta)
        }
        const textDelta = textOf(delta.content)
        if (checkOverlap) {
          pending += textDelta
          if (pending.length >= Math.min(prefix.length, 1024)) flushText()
        } else appendText(textDelta)
        const fragments = Array.isArray(delta.tool_calls) ? delta.tool_calls : []
        if (prefix && fragments.length) throw protocolError()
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
        if (validData && reconnecting) {
          reconnecting = false
          input.onReconnect?.()
        }
      }

      const nativeStream = native ? responsesStream(consume) : undefined
      let retry: ProviderRetry | undefined
      try {
        const url = native ? responsesURL : chatURL
        const messages: ProviderMessage[] = prefix
          ? [...input.messages, { role: 'assistant', content: prefix }, { role: 'user', content: continuationRule }]
          : input.messages
        const tools = !prefix && input.tools?.length ? input.tools : undefined
        const effort = thinking && thinking !== 'default' ? thinking : undefined
        const body = native ? {
          model: input.model, input: responsesInput(messages), stream: true, store: false,
          ...(tools ? { tools: responsesTools(tools) } : {}),
          ...(nativeReasoning && (effort || nativeSummary) ? {
            reasoning: { ...(effort ? { effort } : {}), ...(nativeSummary ? { summary: 'auto' } : {}) },
          } : {}),
          ...(nativeEncrypted ? { include: ['reasoning.encrypted_content'] } : {}),
          ...(input.maxTokens ? { max_output_tokens: input.maxTokens } : {}),
          ...(cacheKey ? { prompt_cache_key: cacheKey } : {}),
        } : {
          model: input.model,
          messages: messages.map((message) => {
            if (message.role !== 'assistant' || !message.response_reasoning) return message
            const { response_reasoning, ...chat } = message
            return chat
          }),
          stream: true,
          ...(tools ? { tools } : {}),
          ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
          ...(cacheKey ? { prompt_cache_key: cacheKey } : {}),
          ...(reasoning ? { [reasoning[0]]: reasoning[1] } : {}),
          ...(input.maxTokens ? { [tokenParameter]: input.maxTokens } : {}),
        }
        const request = {
          method: 'POST', redirect: 'error' as const, signal: attemptSignal,
          headers: { ...requestHeaders(connection, true), ...(fresh ? { Connection: 'close' } : {}) },
          body: JSON.stringify(body),
          ...(dispatcher ? { dispatcher } : {}),
        }
        response = await abortable(dispatcher ? isolatedFetch(url, request) as unknown as Promise<Response>
          : fetcher(url, request), attemptSignal)
        refresh()
        if (!response.ok) {
          const raw = responseError(await readBody(response, 32_000, attemptSignal, refresh))
          if (native && responseEndpointUnsupported(response.status, raw)) {
            rememberUnsupported(responsesURL, input.model, raw)
            native = false
            thinking = input.thinking
            cacheKey = input.promptCacheKey
            reasoning = reasoningOptions(input, chatURL)
            continue
          }
          if (response.status === 400 || response.status === 422) {
            // A relay that rejects `prompt_cache_key` simply loses the explicit cache hint.
            if (cacheKey && raw.toLowerCase().includes('prompt_cache_key') &&
                /unsupported|not support|not (?:allowed|permitted|recognized)|unrecognized|unknown|unexpected|invalid|extra|illegal|不支持|未知|无效/i.test(raw)) {
              cacheKey = undefined
              continue
            }
            if (native) {
              const downgrade = thinking === 'max' ? 'xhigh' : thinking === 'xhigh' ? 'high' : undefined
              if (nativeReasoning && downgrade && /reasoning|effort/i.test(raw) && rejectsReasoningValue(raw, thinking)) {
                thinking = downgrade
                continue
              }
              if (nativeSummary && (rejectsReasoningField(raw, 'summary') || /reasoning\.summary|reasoning summary/i.test(raw))) {
                nativeSummary = false
                continue
              }
              if (nativeEncrypted && /encrypted_content|\binclude\b/i.test(raw)) {
                nativeEncrypted = false
                continue
              }
              if (nativeReasoning && (rejectsReasoningField(raw, 'reasoning') ||
                  /(?:reasoning|effort).{0,60}(?:not supported|unsupported)/i.test(raw))) {
                nativeReasoning = false
                continue
              }
              throw failure(response.status, raw, connection.apiKey)
            }
            const [key, value] = reasoning ?? []
            if (key) {
              const mentionsField = raw.toLowerCase().includes(key.toLowerCase())
              const namesRequestedLevel = value === thinking && (thinking === 'max' || thinking === 'xhigh') &&
                new RegExp(`(?:^|[^\\w-])${thinking}(?=$|[^\\w-])`, 'i').test(raw)
              const rejectsValue = rejectsReasoningValue(raw, value)
              const downgrade = thinking === 'max' ? 'xhigh' : thinking === 'xhigh' ? 'high' : undefined
              if (typeof value !== 'boolean' && downgrade && (mentionsField || namesRequestedLevel) && rejectsValue) {
                thinking = downgrade
                reasoning = reasoningOptions(input, url, downgrade)
                continue
              }
              if (mentionsField && rejectsReasoningField(raw, key) && !rejectsValue) {
                reasoning = undefined
                continue
              }
            }
            if (input.maxTokens && tokenParameter === 'max_tokens' && /max_tokens/i.test(raw) && /max_completion_tokens/i.test(raw)) {
              tokenParameter = 'max_completion_tokens'
              continue
            }
            if (includeUsage && /stream_options|include_usage/i.test(raw) && /unsupported|not support|not (?:allowed|permitted|recognized)|unrecognized|unknown|unexpected|invalid|extra|illegal|不支持|未知|无效/i.test(raw)) {
              includeUsage = false
              continue
            }
          }
          throw failure(response.status, raw, connection.apiKey)
        }
        if (response.headers.get('content-type')?.includes('application/json')) {
          const raw: unknown = JSON.parse(await readBody(response, 8 * 1024 * 1024, attemptSignal, refresh))
          if (nativeStream) nativeStream.consume(raw)
          else {
            consume(raw)
            finished ||= validData && Array.isArray(object(raw).choices)
          }
        } else {
          let payloadBytes = 0
          for await (const payload of sse(response, attemptSignal, refresh)) {
            const frame = payload.trim()
            if (!frame) continue
            if (frame === '[DONE]') { if (!nativeStream) finished = true; break }
            payloadBytes += payload.length
            if (payloadBytes > 8 * 1024 * 1024) throw protocolError()
            let decoded: unknown
            try { decoded = JSON.parse(frame) } catch { malformedSse = true; continue }
            if (nativeStream) {
              nativeStream.consume(decoded)
              if (finished) break
            } else consume(decoded)
          }
        }
        turnSignal.throwIfAborted()
        if (!validData) {
          if (!finished && !malformedSse) throw streamInterrupted()
          throw protocolError()
        }
        if (!finished) throw streamInterrupted()
      } catch (error) {
        turnSignal.throwIfAborted()
        if (native && !text && !pending && !thought && !calls.size && error instanceof EngineError &&
            responseEndpointUnsupported(error.details.status ?? 400, error.details.en)) {
          rememberUnsupported(responsesURL, input.model, error.details.en)
          native = false
          thinking = input.thinking
          cacheKey = input.promptCacheKey
          reasoning = reasoningOptions(input, chatURL)
          continue
        }
        const transport = isRetryableTransportError(error)
        const idle = attemptController.signal.aborted
        const canRetry = idle || transport || isRecoverableProviderFailure(error)
        // A finish marker settles the reply. Dropping only the optional trailing usage is safe.
        if (!(validData && finished && (idle || transport))) {
          flushText()
          const continuesAnswer = !calls.size && Boolean(prefix || text)
          if (!canRetry || retries >= maxRetries || (continuesAnswer && continuations >= 2)) {
            if (idle) throw timeout()
            if (error instanceof EngineError) throw error
            if (error instanceof SyntaxError) throw protocolError()
            throw networkError(error, connection.apiKey)
          }
          if (continuesAnswer) { prefix += text; continuations++ }
          if (text || thought || calls.size) input.onAttemptReset?.(continuesAnswer)
          const backoff = Math.min(retryBaseMs * 2 ** retries, 10_000)
          const delayMs = retryAfterMs(response?.headers.get('retry-after') ?? null) ?? Math.round(backoff * (0.5 + 0.5 * Math.random()))
          const reason = idle ? 'IDLE_TIMEOUT' : error instanceof EngineError
            ? error.details.status ? `HTTP ${error.details.status}` : error.details.code
            : error instanceof Error ? transportDetails(error) || 'network' : 'network'
          retry = { attempt: ++retries, maxRetries, delayMs, reason: cleanError(reason, connection.apiKey) }
        }
      } finally {
        clearTimeout(idleTimer)
        if (retry) attemptController.abort()
        if (dispatcher) void dispatcher.destroy().catch(() => undefined)
        if (receivedUsage) {
          const { inputTokens, cacheReadTokens } = receivedUsage
          const reportedCacheReadTokens = inputTokens !== undefined && inputTokens > 0 &&
            cacheReadTokens !== undefined && cacheReadTokens <= inputTokens ? cacheReadTokens : undefined
          input.onUsage?.({ inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, ...receivedUsage }, reportedCacheReadTokens)
        }
      }
      if (retry) {
        reconnecting = true
        input.onRetry?.(retry)
        await waitRetry(retry.delayMs, turnSignal)
        continue
      }
      flushText()
      turnSignal.throwIfAborted()
      const unique = new Set<string>()
      const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => {
        if (!call.id || unique.has(call.id)) call.id = `call_${randomUUID().replaceAll('-', '')}`
        unique.add(call.id)
        call.function.arguments = call.function.arguments.trim() || '{}'
        return call
      })
      return { text: prefix + text, reasoning: thought, toolCalls, finishReason, responseReasoning: nativeStream?.reasoning() }
    }
  } catch (error) {
    if (signal.aborted) throw aborted()
    if (deadline.signal.aborted) throw timeout()
    if (error instanceof EngineError) throw error
    throw networkError(error, connection.apiKey)
  } finally {
    clearTimeout(hardTimer)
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
