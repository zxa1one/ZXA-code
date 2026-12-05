const API_BASE = (import.meta.env.VITE_OPENCODE_API_BASE as string | undefined)?.replace(
  /\/+$/,
  '',
) || '/opencode-api'

const LOCAL_BRIDGE_BASE = '/local-api/opencode'

export const ALIYUN_INTEGRATION_ID = 'alibaba-cn'
export const ALIYUN_PROVIDER_ID = 'alibaba-cn'
export const OPENCODE_DEFAULT_PORT = 4096

export function getDesktopBridge(): ZCodeBridge | null {
  if (typeof window === 'undefined') return null
  return window.zcode?.isElectron ? window.zcode : null
}

export function isDesktopRuntime() {
  return Boolean(getDesktopBridge())
}

export class EngineApiError extends Error {
  status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'EngineApiError'
    this.status = status
  }
}

export interface EngineHealth {
  version: string
  pid: number
  hostname?: string | null
  urls: string[]
  paths: { tmp: string }
  capabilities?: { persistentPty?: boolean | null } | null
}

export interface EngineLocation {
  directory: string
  project: {
    id: string
    directory: string
    canonical: string
  }
}

export interface EngineProject {
  id: string
  canonical: string
  icon?: { url: string } | null
  time: { created: number; updated: number; active?: number }
  sandboxes?: Array<{ directory: string; branch?: string }>
}

export interface EngineModelRef {
  id: string
  providerID: string
  variant?: string
}

export interface EngineSessionInfo {
  id: string
  parentID?: string
  projectID: string
  agent?: string
  model?: EngineModelRef
  cost?: number
  outcome?: 'succeeded' | 'failed' | 'interrupted'
  time: {
    created: number
    updated: number
    busy?: number
    idle?: number
    viewed?: number
    archived?: number
  }
  title?: string
  location: { directory: string }
  permissions?: EnginePermissionRule[]
}

export interface EnginePermissionRule {
  action: string
  resource: string
  effect: 'allow' | 'deny' | 'ask'
}

export interface EnginePermissionRequest {
  id: string
  sessionID: string
  action: string
  resources: string[]
  save?: string[]
  metadata?: Record<string, unknown>
  source?: { type: 'tool'; messageID: string; id: string }
  message?: string
}

export interface EngineModelVariant {
  id: string
  settings?: Record<string, unknown>
}

export interface EngineModelInfo {
  id: string
  modelID: string
  providerID: string
  name: string
  family?: string
  type?: string
  capabilities?: {
    tools?: boolean
    input?: string[]
    output?: string[]
  }
  variants?: EngineModelVariant[]
  limit?: { context?: number; input?: number; output?: number }
  status?: string
  enabled?: boolean
  time?: { released?: number }
  cost?: Array<Record<string, unknown>>
}

export interface EngineProviderInfo {
  id: string
  canonical?: string
  integrationID?: string
  name: string
  activation: 'auto' | 'enabled' | 'disabled'
  package?: string
  settings?: { baseURL?: string; [key: string]: unknown }
  headers?: Record<string, string>
}

export interface EngineIntegration {
  id: string
  name: string
  methods: Array<Record<string, unknown>>
  connections: Array<{
    type: string
    id: string
    label?: string
    method?: string
  }>
}

export interface EngineSessionSummary extends EngineSessionInfo {}

export interface EngineToolContent {
  type: string
  text?: string
  path?: string
  [key: string]: unknown
}

export type EngineMessagePart =
  | { type: 'text'; text: string; native?: unknown }
  | { type: 'reasoning'; text: string; time?: { created: number; completed?: number } }
  | {
      type: 'tool'
      id: string
      name: string
      executed?: boolean
      state:
        | { status: 'streaming'; input: string }
        | { status: 'running'; input: Record<string, unknown>; metadata?: Record<string, unknown> }
        | {
            status: 'completed'
            input: Record<string, unknown>
            content: EngineToolContent[]
            metadata?: Record<string, unknown>
          }
        | {
            status: 'error'
            input: Record<string, unknown>
            error?: EngineStructuredError
            content?: EngineToolContent[]
          }
      time?: { created: number; ran?: number; completed?: number }
    }

export interface EngineStructuredError {
  message?: string
  name?: string
  data?: Record<string, unknown>
  [key: string]: unknown
}

export interface EngineUserMessage {
  id: string
  type: 'user'
  time: { created: number }
  text: string
  files?: Array<{ name?: string; mime?: string; data?: string }>
  agents?: unknown[]
  skills?: unknown[]
  metadata?: Record<string, unknown>
}

export interface EngineAssistantMessage {
  id: string
  type: 'assistant'
  time: {
    created: number
    firstToken?: number
    streamed?: number
    completed?: number
  }
  agent?: string
  model?: EngineModelRef
  content: EngineMessagePart[]
  finish?: string
  error?: EngineStructuredError
  cost?: number
}

export type EngineMessage = EngineUserMessage | EngineAssistantMessage

export interface EngineEventBase {
  id: string
  created?: number
  metadata?: Record<string, unknown>
  location?: unknown
}

export type EngineEvent =
  | (EngineEventBase & {
      type: 'session.execution.started'
      data: { sessionID: string }
    })
  | (EngineEventBase & {
      type: 'session.execution.succeeded'
      data: { sessionID: string }
    })
  | (EngineEventBase & {
      type: 'session.execution.failed'
      data: { sessionID: string; error?: EngineStructuredError }
    })
  | (EngineEventBase & {
      type: 'session.execution.interrupted'
      data: { sessionID: string }
    })
  | (EngineEventBase & {
      type: 'session.idle'
      data: { sessionID: string }
    })
  | (EngineEventBase & {
      type: 'session.status'
      data: { sessionID: string; status?: { type?: string } }
    })
  | (EngineEventBase & {
      type: 'session.text.started'
      data: { sessionID: string; assistantMessageID: string; ordinal: number }
    })
  | (EngineEventBase & {
      type: 'session.text.delta'
      data: {
        sessionID: string
        assistantMessageID: string
        ordinal: number
        delta: string
      }
    })
  | (EngineEventBase & {
      type: 'session.text.ended'
      data: {
        sessionID: string
        assistantMessageID: string
        ordinal: number
        text: string
      }
    })
  | (EngineEventBase & {
      type: 'session.reasoning.started'
      data: { sessionID: string; assistantMessageID: string; ordinal: number }
    })
  | (EngineEventBase & {
      type: 'session.reasoning.delta'
      data: {
        sessionID: string
        assistantMessageID: string
        ordinal: number
        delta: string
      }
    })
  | (EngineEventBase & {
      type: 'session.reasoning.ended'
      data: {
        sessionID: string
        assistantMessageID: string
        ordinal: number
        text: string
      }
    })
  | (EngineEventBase & {
      type: 'session.tool.input.started'
      data: {
        sessionID: string
        assistantMessageID: string
        id: string
        name: string
      }
    })
  | (EngineEventBase & {
      type: 'session.tool.input.delta'
      data: {
        sessionID: string
        assistantMessageID: string
        id: string
        delta: string
      }
    })
  | (EngineEventBase & {
      type: 'session.tool.input.ended'
      data: {
        sessionID: string
        assistantMessageID: string
        id: string
        text: string
      }
    })
  | (EngineEventBase & {
      type: 'session.tool.called'
      data: {
        sessionID: string
        assistantMessageID: string
        id: string
        input: Record<string, unknown>
        executed: boolean
      }
    })
  | (EngineEventBase & {
      type: 'session.tool.success'
      data: {
        sessionID: string
        assistantMessageID: string
        id: string
        content?: EngineToolContent[]
        executed?: boolean
      }
    })
  | (EngineEventBase & {
      type: 'session.tool.failed'
      data: {
        sessionID: string
        assistantMessageID: string
        id: string
        error?: EngineStructuredError
        content?: EngineToolContent[]
        executed?: boolean
      }
    })
  | (EngineEventBase & {
      type: 'permission.asked'
      data: EnginePermissionRequest
    })
  | (EngineEventBase & {
      type: 'permission.replied'
      data: { sessionID: string; requestID: string; reply?: string }
    })
  | (EngineEventBase & {
      type: string
      data: Record<string, unknown>
    })

interface EngineResponse<T> {
  data: T
}

interface Page<T> {
  data: T[]
  cursor?: { next?: string | null; previous?: string | null } | null
}

function pathWithDirectory(path: string, directory?: string) {
  const url = new URL(path, 'http://zcode.local')
  if (directory) url.searchParams.set('location[directory]', directory)
  return `${url.pathname}${url.search}`
}

function withDirectory(path: string, directory?: string) {
  return `${API_BASE}${pathWithDirectory(path, directory)}`
}

function desktopErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return message
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
    .trim()
}

function parsePayload<T>(
  status: number,
  contentType: string,
  text: string,
): T {
  if (contentType.includes('text/html')) {
    throw new EngineApiError(
      'The local engine returned the web UI instead of JSON. Check the engine URL and password.',
      status,
    )
  }

  let payload: unknown = null
  if (status !== 204 && text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = text
    }
  }

  if (status < 200 || status >= 300) {
    const payloadMessage =
      payload && typeof payload === 'object' && 'message' in payload
        ? String((payload as { message?: unknown }).message)
        : ''
    const message = payloadMessage || `Engine request failed (${status})`
    throw new EngineApiError(message, status)
  }

  return payload as T
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  directory?: string,
): Promise<T> {
  const bridge = getDesktopBridge()
  const requestPath = pathWithDirectory(path, directory)

  if (bridge) {
    const method = (init.method || 'GET').toUpperCase()
    let body: string | undefined
    if (typeof init.body === 'string') body = init.body
    else if (init.body != null) body = JSON.stringify(init.body)

    try {
      const result = await bridge.engine.request({ path: requestPath, method, body })
      return parsePayload<T>(result.status, result.contentType, result.text)
    } catch (error) {
      if (error instanceof EngineApiError) throw error
      throw new EngineApiError(
        desktopErrorMessage(error) || 'Unable to reach the local engine',
      )
    }
  }

  let response: Response
  try {
    response = await fetch(withDirectory(path, directory), {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    })
  } catch (error) {
    throw new EngineApiError(
      error instanceof Error ? error.message : 'Unable to reach the local engine',
    )
  }

  const text = response.status === 204 ? '' : await response.text()
  return parsePayload<T>(
    response.status,
    response.headers.get('content-type') ?? '',
    text,
  )
}

function post<T>(path: string, body?: unknown, directory?: string) {
  return request<T>(
    path,
    {
      method: 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    directory,
  )
}

function patch<T>(path: string, body?: unknown, directory?: string) {
  return request<T>(
    path,
    {
      method: 'PATCH',
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    directory,
  )
}

export const opencodeApi = {
  async health(): Promise<EngineHealth> {
    return request<EngineHealth>('/api/info')
  },

  async getLocation(): Promise<EngineLocation> {
    return request<EngineLocation>('/api/location')
  },

  async listProjects(): Promise<EngineProject[]> {
    return request<EngineProject[]>('/api/project')
  },

  async listSessions(limit = 60): Promise<EngineSessionSummary[]> {
    const result = await request<Page<EngineSessionSummary>>(
      `/api/session?limit=${limit}&order=desc`,
    )
    return result.data
  },

  async activeSessions(): Promise<Record<string, unknown>> {
    const result = await request<EngineResponse<Record<string, unknown>>>(
      '/api/session/active',
    )
    return result.data
  },

  async getSession(sessionID: string): Promise<EngineSessionInfo> {
    const result = await request<EngineResponse<EngineSessionInfo>>(
      `/api/session/${encodeURIComponent(sessionID)}`,
    )
    return result.data
  },

  async listMessages(sessionID: string): Promise<EngineMessage[]> {
    const result = await request<Page<EngineMessage>>(
      `/api/session/${encodeURIComponent(sessionID)}/message?limit=200&order=asc`,
    )
    return result.data
  },

  async createSession(input: {
    title?: string
    agent?: string
    model?: EngineModelRef
    directory: string
    permissions?: EnginePermissionRule[]
    metadata?: Record<string, unknown>
  }): Promise<EngineSessionInfo> {
    const result = await post<EngineResponse<EngineSessionInfo>>('/api/session', {
      title: input.title,
      agent: input.agent,
      model: input.model,
      location: { directory: input.directory },
      permissions: input.permissions,
      metadata: input.metadata,
    })
    return result.data
  },

  async switchAgent(sessionID: string, agent: string): Promise<void> {
    await post(`/api/session/${encodeURIComponent(sessionID)}/agent`, { agent })
  },

  async switchModel(sessionID: string, model: EngineModelRef): Promise<void> {
    await post(`/api/session/${encodeURIComponent(sessionID)}/model`, { model })
  },

  async updateSessionPermissions(
    sessionID: string,
    permissions: EnginePermissionRule[],
  ): Promise<void> {
    await patch(`/api/session/${encodeURIComponent(sessionID)}`, { permissions })
  },

  async prompt(
    sessionID: string,
    input: {
      text: string
      files?: Array<{ uri: string; name?: string; description?: string }>
      messageID?: string
    },
  ): Promise<{ id: string }> {
    const result = await post<EngineResponse<{ id: string }>>(
      `/api/session/${encodeURIComponent(sessionID)}/prompt`,
      {
        id: input.messageID,
        text: input.text,
        files: input.files,
      },
    )
    return result.data
  },

  async interrupt(sessionID: string): Promise<void> {
    await post(`/api/session/${encodeURIComponent(sessionID)}/interrupt`)
  },

  async deleteSession(sessionID: string): Promise<void> {
    await request(`/api/session/${encodeURIComponent(sessionID)}`, { method: 'DELETE' })
  },

  async listPermissions(sessionID: string): Promise<EnginePermissionRequest[]> {
    const result = await request<EngineResponse<EnginePermissionRequest[]>>(
      `/api/session/${encodeURIComponent(sessionID)}/permission`,
    )
    return result.data
  },

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: 'once' | 'always' | 'reject',
    message?: string,
  ): Promise<void> {
    await post(
      `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(
        requestID,
      )}/reply`,
      { decision, message },
    )
  },

  async listModels(directory?: string): Promise<EngineModelInfo[]> {
    const result = await request<EngineResponse<EngineModelInfo[]>>(
      '/api/model',
      {},
      directory,
    )
    return result.data
  },

  async getDefaultModel(directory?: string): Promise<EngineModelInfo | null> {
    const result = await request<EngineResponse<EngineModelInfo | null>>(
      '/api/model/default',
      {},
      directory,
    )
    return result.data
  },

  async listProviders(directory?: string): Promise<EngineProviderInfo[]> {
    const result = await request<EngineResponse<EngineProviderInfo[]>>(
      '/api/provider',
      {},
      directory,
    )
    return result.data
  },

  async listIntegrations(): Promise<EngineIntegration[]> {
    const result = await request<EngineResponse<EngineIntegration[]>>('/api/integration')
    return result.data
  },

  async connectIntegrationKey(integrationID: string, key: string, label?: string) {
    await post(`/api/integration/${encodeURIComponent(integrationID)}/connect/key`, {
      key,
      label,
    })
  },

  async reloadConfig(): Promise<void> {
    await post('/api/location/reload')
  },

  async syncAliyunConfig(config: {
    baseUrl: string
    models: string[]
    label?: string
  }): Promise<{ configFile?: string }> {
    const providerPatch = normalizeAliyunProviderPatch(config)
    const bridge = getDesktopBridge()

    if (bridge) {
      const result = await bridge.config.update({
        providers: { [ALIYUN_PROVIDER_ID]: providerPatch },
      })
      return { configFile: result.path }
    }

    const response = await fetch(`${LOCAL_BRIDGE_BASE}/aliyun`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        baseUrl: config.baseUrl,
        models: config.models,
        label: config.label,
      }),
    })
    const payload = (await response.json().catch(() => null)) as
      | { ok?: boolean; error?: string; configFile?: string }
      | null
    if (!response.ok || !payload?.ok) {
      throw new EngineApiError(
        payload?.error ?? '本地配置桥接不可用（仅在 Vite 开发服务器中启用）',
        response.status,
      )
    }
    return { configFile: payload.configFile }
  },
}

export type LocalConfigPatch = Partial<
  Record<'providers' | 'mcp' | 'skills', unknown>
>

export const localConfigApi = {
  async read(): Promise<{ path: string; data: Record<string, unknown> }> {
    const bridge = getDesktopBridge()
    if (!bridge) {
      throw new EngineApiError('本地配置读取仅在 Z code 桌面版中可用')
    }
    return bridge.config.read()
  },

  async update(
    patch: LocalConfigPatch,
  ): Promise<{ path: string; data: Record<string, unknown> }> {
    const bridge = getDesktopBridge()
    if (!bridge) {
      throw new EngineApiError('本地配置写入仅在 Z code 桌面版中可用')
    }
    return bridge.config.update(patch)
  },
}

function modelDisplayName(modelId: string) {
  return modelId
    .split(/[-_/]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function normalizeAliyunProviderPatch(config: {
  baseUrl: string
  models: string[]
  label?: string
}) {
  const baseUrl = config.baseUrl.trim().replace(/\/+$/, '')
  const models = [...new Set(config.models.map((model) => model.trim()).filter(Boolean))].slice(
    0,
    40,
  )
  const modelConfig =
    models.length > 0
      ? Object.fromEntries(
          models.map((modelId) => [
            modelId,
            { name: modelDisplayName(modelId), modelID: modelId },
          ]),
        )
      : null

  return {
    name: config.label?.trim() || '阿里云百炼 / Coding Plan',
    ...(baseUrl ? { settings: { baseURL: baseUrl } } : {}),
    ...(modelConfig ? { models: modelConfig } : {}),
  }
}


function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export async function probeAliyunModel(directory: string) {
  const models = await opencodeApi.listModels(directory)
  const model = models.find(
    (item) =>
      item.enabled !== false &&
      (item.providerID === ALIYUN_PROVIDER_ID ||
        `${item.family ?? ''} ${item.name}`.toLowerCase().includes('qwen')),
  )
  if (!model) {
    throw new EngineApiError('本地引擎中没有可用的阿里云百炼 / Qwen 模型')
  }

  const variant =
    model.variants?.find((item) => item.id === 'none')?.id ??
    model.variants?.find((item) => item.id === 'low')?.id

  const created = await opencodeApi.createSession({
    title: 'Z code connectivity check',
    agent: 'build',
    model: {
      id: model.id,
      providerID: model.providerID,
      variant,
    },
    directory,
    permissions: [{ action: '*', resource: '*', effect: 'deny' }],
    metadata: { client: 'z-code', purpose: 'connectivity-check' },
  })

  try {
    await opencodeApi.prompt(created.id, {
      text: 'Connectivity check. Reply with exactly OK. Do not call any tools.',
    })

    let outcome: string | undefined
    let lastError: unknown

    for (let attempt = 0; attempt < 60; attempt += 1) {
      await sleep(500)
      const current = await opencodeApi.getSession(created.id)
      outcome = current.outcome
      if (outcome) break
      if (current.time.idle && current.time.idle > current.time.created) {
        outcome = 'succeeded'
        break
      }
    }

    if (!outcome) {
      throw new EngineApiError('模型响应超时（30 秒）')
    }
    if (outcome !== 'succeeded') {
      const messages = await opencodeApi.listMessages(created.id).catch(() => [])
      const assistant = [...messages].reverse().find((message) => message.type === 'assistant')
      lastError =
        assistant && 'error' in assistant && assistant.error
          ? assistant.error
          : `会话执行结束状态：${outcome}`
      throw new EngineApiError(formatProbeError(lastError))
    }

    return {
      ok: true,
      modelName: model.name,
      message: `模型已响应 · ${model.name}`,
    }
  } finally {
    await opencodeApi.deleteSession(created.id).catch(() => undefined)
  }
}

function formatProbeError(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  return typeof error === 'string' ? error : '模型连通性测试失败'
}

export function subscribeToEngineEvents({
  onOpen,
  onError,
  onEvent,
}: {
  onOpen: () => void
  onError: () => void
  onEvent: (event: EngineEvent) => void
}): () => void {
  const bridge = getDesktopBridge()

  if (bridge) {
    let active = true
    const unsubscribeEvent = bridge.engine.onEvent((event) => {
      if (!active || !event || typeof event !== 'object') return
      const candidate = event as EngineEvent
      if (typeof candidate.type === 'string' && candidate.data) onEvent(candidate)
    })
    const unsubscribeStatus = bridge.engine.onStatus((status) => {
      if (!active) return
      if (status.status === 'connected') onOpen()
      if (status.status === 'offline') onError()
    })
    void bridge.engine
      .status()
      .then((status) => {
        if (active && status.status === 'connected') onOpen()
      })
      .catch(() => {
        // The health monitor will surface a readable error.
      })

    return () => {
      active = false
      unsubscribeEvent()
      unsubscribeStatus()
    }
  }

  const source = new EventSource(`${API_BASE}/api/event`)

  source.onopen = () => onOpen()
  source.onerror = () => onError()
  source.onmessage = (message) => {
    try {
      const event = JSON.parse(message.data) as EngineEvent
      if (event && typeof event.type === 'string' && event.data) onEvent(event)
    } catch {
      // Heartbeats and malformed events are ignored.
    }
  }

  return () => source.close()
}
