import { create } from 'zustand'
import { defaultAliyunProviderConfig, permissionModes } from '../data/uiConfig'
import { truncateTitle } from '../lib/format'
import {
  EngineApiError,
  getDesktopBridge,
  opencodeApi,
  subscribeToEngineEvents,
} from '../services/opencode'
import type {
  EngineEvent,
  EngineMessage,
  EngineModelInfo,
  EnginePermissionRequest,
  EnginePermissionRule,
  EngineProviderInfo,
  EngineSessionInfo,
} from '../services/opencode'
import type {
  AliyunProviderConfig,
  ChatMessage,
  ChatMessagePart,
  ChatSession,
  EngineStatus,
  GeneralPreferences,
  GitHubStatus,
  GroupByMode,
  ModelOption,
  PendingPermission,
  PermissionModeId,
  Project,
  PullRequestSummary,
  SettingsPageId,
  SidebarRows,
} from '../types'

const PREFERENCES_KEY = 'opencode.desktop.preferences.v1'
const PROVIDER_CONFIG_KEY = 'opencode.desktop.aliyun-provider.v2'
const LEGACY_PROVIDER_CONFIG_KEY = 'opencode.desktop.aliyun-provider.v1'
const USER_PROJECTS_KEY = 'zcode.desktop.user-projects.v1'
const LEGACY_PROJECT_KEYS = [
  'opencode.desktop.projects',
  'opencode.desktop.projects.v1',
  'zcode.desktop.projects',
  'zcode.desktop.projects.v1',
  'opencode.desktop.default-projects',
]

function loadUserProjects(): Project[] {
  if (typeof window === 'undefined') return []
  try {
    for (const key of LEGACY_PROJECT_KEYS) window.localStorage.removeItem(key)
    const raw = window.localStorage.getItem(USER_PROJECTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (project): project is Project =>
          Boolean(project) &&
          typeof project === 'object' &&
          typeof (project as Project).id === 'string' &&
          typeof (project as Project).path === 'string' &&
          typeof (project as Project).name === 'string',
      )
      .map((project) => ({ ...project, branch: project.branch ?? '' }))
  } catch {
    return []
  }
}

function persistUserProjects(projects: Project[]) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(USER_PROJECTS_KEY, JSON.stringify(projects))
  } catch {
    // Projects remain available in memory.
  }
}

const defaultPreferences: GeneralPreferences = {
  defaultEditor: 'vscode',
  startupBehavior: 'restore',
  timeFormat: '24h',
  language: 'zh-CN',
  defaultPermissionMode: 'ask',
  defaultModelId: '',
  defaultThinkingId: '',
  sidebarGroupBy: 'project',
  sidebarRows: 'one-line',
  showPullRequests: true,
  showInMenuBar: true,
  confirmFileChanges: true,
  confirmCommands: true,
  confirmDestructiveActions: true,
  themeMode: 'dark',
  accentColor: '#6B6CEB',
  backgroundOpacity: 100,
  vibrancy: false,
  fontScale: 'standard',
  radiusStyle: 'standard',
  chatWidth: 'standard',
  motionPreference: 'full',
  showChatDino: true,
  hiddenModelIds: [],
}

let initializationStarted = false
let healthTimer: number | null = null
let eventCleanup: (() => void) | null = null
let healthCheckInFlight = false
let dataRefreshPromise: Promise<void> | null = null
let sessionRefreshTimer: number | null = null

function loadPreferences(): GeneralPreferences {
  if (typeof window === 'undefined') return defaultPreferences
  try {
    const raw = window.localStorage.getItem(PREFERENCES_KEY)
    if (!raw) return defaultPreferences
    const parsed = JSON.parse(raw) as Partial<GeneralPreferences>
    const opacity =
      typeof parsed.backgroundOpacity === 'number'
        ? Math.min(100, Math.max(65, Math.round(parsed.backgroundOpacity)))
        : defaultPreferences.backgroundOpacity
    return {
      ...defaultPreferences,
      ...parsed,
      language: parsed.language === 'en' ? 'en' : 'zh-CN',
      themeMode:
        parsed.themeMode === 'system' ||
        parsed.themeMode === 'light' ||
        parsed.themeMode === 'dark'
          ? parsed.themeMode
          : defaultPreferences.themeMode,
      accentColor:
        typeof parsed.accentColor === 'string' &&
        /^#[0-9a-f]{6}$/i.test(parsed.accentColor)
          ? parsed.accentColor.toUpperCase()
          : defaultPreferences.accentColor,
      backgroundOpacity: opacity,
      vibrancy: Boolean(parsed.vibrancy),
      fontScale:
        parsed.fontScale === 'compact' ||
        parsed.fontScale === 'standard' ||
        parsed.fontScale === 'comfortable' ||
        parsed.fontScale === 'large'
          ? parsed.fontScale
          : defaultPreferences.fontScale,
      radiusStyle:
        parsed.radiusStyle === 'sharp' ||
        parsed.radiusStyle === 'standard' ||
        parsed.radiusStyle === 'rounded'
          ? parsed.radiusStyle
          : defaultPreferences.radiusStyle,
      chatWidth:
        parsed.chatWidth === 'compact' ||
        parsed.chatWidth === 'standard' ||
        parsed.chatWidth === 'wide'
          ? parsed.chatWidth
          : defaultPreferences.chatWidth,
      motionPreference:
        parsed.motionPreference === 'reduced' ? 'reduced' : 'full',
      showChatDino: parsed.showChatDino !== false,
      hiddenModelIds: Array.isArray(parsed.hiddenModelIds)
        ? parsed.hiddenModelIds.filter((id): id is string => typeof id === 'string')
        : [],
    }
  } catch {
    return defaultPreferences
  }
}

function loadProviderConfig(): AliyunProviderConfig {
  if (typeof window === 'undefined') return defaultAliyunProviderConfig
  try {
    window.localStorage.removeItem(LEGACY_PROVIDER_CONFIG_KEY)
    const raw = window.localStorage.getItem(PROVIDER_CONFIG_KEY)
    if (!raw) return defaultAliyunProviderConfig
    const parsed = JSON.parse(raw) as Partial<AliyunProviderConfig>
    return {
      ...defaultAliyunProviderConfig,
      ...parsed,
      // Secrets belong to the local engine credential store, never this cache.
      apiKey: '',
      modelIds: Array.isArray(parsed.modelIds)
        ? parsed.modelIds.filter((modelId): modelId is string => typeof modelId === 'string')
        : [],
    }
  } catch {
    return defaultAliyunProviderConfig
  }
}

function persistPreferences(preferences: GeneralPreferences) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences))
  } catch {
    // Preferences remain available in memory.
  }
}

function persistProviderConfig(config: AliyunProviderConfig) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      PROVIDER_CONFIG_KEY,
      JSON.stringify({ ...config, apiKey: '' }),
    )
  } catch {
    // The in-memory configuration remains usable.
  }
}

function formatEngineError(error: unknown) {
  if (error instanceof EngineApiError) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  if (typeof error === 'string' && error.trim()) return error
  return '本地引擎返回了未知错误'
}

function variantLabel(variantID: string) {
  const labels: Record<string, string> = {
    none: 'Off',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    max: 'Max',
    xhigh: 'Max+',
    default: 'Default',
  }
  return labels[variantID.toLowerCase()] ?? variantID
}

function modelCategory(model: EngineModelInfo, provider?: EngineProviderInfo) {
  const modelName = `${model.family ?? ''} ${model.name}`.toLowerCase()
  const haystack =
    `${provider?.id ?? model.providerID} ${provider?.name ?? ''} ${model.family ?? ''} ${model.name}`.toLowerCase()

  if (haystack.includes('deepseek')) return 'deepseek' as const
  if (haystack.includes('glm') || haystack.includes('zhipu')) return 'zhipu' as const
  if (haystack.includes('kimi') || haystack.includes('moonshot')) return 'kimi' as const
  if (haystack.includes('minimax')) return 'minimax' as const
  if (haystack.includes('anthropic') || haystack.includes('claude')) {
    return 'anthropic' as const
  }
  if (haystack.includes('gemini') || haystack.includes('google')) return 'google' as const
  if (haystack.includes('openai') || modelName.includes('gpt-') || modelName.includes('o1-')) {
    return 'openai' as const
  }
  if (
    haystack.includes('alibaba') ||
    haystack.includes('aliyun') ||
    haystack.includes('qwen') ||
    haystack.includes('bailian') ||
    haystack.includes('dashscope')
  ) {
    return 'aliyun' as const
  }
  return 'custom' as const
}

function compactNumber(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`
  return String(value)
}

function modelDescription(model: EngineModelInfo, category: ModelOption['category']) {
  const items: string[] = []
  if (model.limit?.context) items.push(`上下文 ${compactNumber(model.limit.context)}`)
  if (model.capabilities?.tools) items.push('工具调用')
  if (model.capabilities?.input?.includes('image')) items.push('图像输入')
  if (category === 'custom' && model.providerID) items.push(model.providerID)
  return items.join(' · ') || '本地模型'
}

function normaliseModel(
  model: EngineModelInfo,
  providers: EngineProviderInfo[],
): ModelOption {
  const provider = providers.find((item) => item.id === model.providerID)
  const category = modelCategory(model, provider)
  const variants = model.variants ?? []
  const preferredVariant =
    ['high', 'medium', 'max', 'xhigh', 'low', 'none', 'default'].find((id) =>
      variants.some((variant) => variant.id === id),
    ) ??
    variants[0]?.id ??
    ''

  return {
    id: `${model.providerID}/${model.id}`,
    modelID: model.id,
    providerID: model.providerID,
    provider: provider?.name ?? model.providerID,
    category,
    name: model.name,
    description: modelDescription(model, category),
    thinkingOptions: variants.map((variant) => ({
      id: variant.id,
      label: variantLabel(variant.id),
    })),
    defaultThinkingId: preferredVariant,
    contextLimit: model.limit?.context,
    supportsTools: Boolean(model.capabilities?.tools),
    supportsImages: Boolean(model.capabilities?.input?.includes('image')),
  }
}

function projectNameFromDirectory(directory: string) {
  const segments = directory.split('/').filter(Boolean)
  return segments[segments.length - 1] ?? directory
}

function createUserProject(directory: string, name?: string): Project {
  const normalized = directory.replace(/\/+$/, '') || directory
  return {
    id: `project:${normalized}`,
    name: name?.trim() || projectNameFromDirectory(normalized),
    path: normalized,
    branch: '',
  }
}

function normalizeProjectPath(directory: string) {
  return directory.replace(/\/+$/, '') || '/'
}

function normaliseSessions(
  sessions: EngineSessionInfo[],
  previousSessions: ChatSession[],
  runningSessionIds: string[],
  projects: Project[],
): ChatSession[] {
  const previous = new Map(previousSessions.map((session) => [session.id, session]))
  const projectByPath = new Map(
    projects.map((project) => [normalizeProjectPath(project.path), project.id]),
  )
  const running = new Set(runningSessionIds)
  return sessions
    .map((session) => {
      const old = previous.get(session.id)
      const directory = session.location?.directory ?? old?.directory ?? ''
      return {
        id: session.id,
        projectId:
          projectByPath.get(normalizeProjectPath(directory)) ??
          old?.projectId ??
          session.projectID,
        title: session.title?.trim() || old?.title || 'New chat',
        updatedAt: session.time.updated || session.time.created,
        directory,
        messages: old?.messages ?? [],
        messagesLoaded: old?.messagesLoaded ?? false,
        busy: running.has(session.id) || old?.busy || false,
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

function toolContentToText(content: Array<Record<string, unknown>> | undefined) {
  if (!content?.length) return ''
  return content
    .map((item) => {
      if (typeof item.text === 'string') return item.text
      if (typeof item.path === 'string') return item.path
      try {
        return JSON.stringify(item, null, 2)
      } catch {
        return String(item)
      }
    })
    .filter(Boolean)
    .join('\n\n')
}

function findModelLabel(
  models: ModelOption[],
  modelRef: { providerID: string; id: string } | undefined,
) {
  if (!modelRef) return undefined
  return (
    models.find(
      (model) =>
        model.providerID === modelRef.providerID && model.modelID === modelRef.id,
    )?.name ?? `${modelRef.providerID}/${modelRef.id}`
  )
}

function engineMessageToChatMessage(
  message: EngineMessage,
  models: ModelOption[],
): ChatMessage | null {
  if (message.type === 'user') {
    const typed = message as EngineMessage & {
      files?: Array<{ name?: string }>
    }
    return {
      id: message.id,
      role: 'user',
      content: message.text,
      createdAt: message.time.created,
      status: 'complete',
      attachments: typed.files
        ?.map((file) => file.name)
        .filter((name): name is string => Boolean(name)),
    }
  }

  if (message.type === 'assistant') {
    const parts: ChatMessagePart[] = []
    message.content.forEach((part, index) => {
      if (part.type === 'text') {
        parts.push({ id: `${message.id}:text:${index}`, type: 'text', text: part.text })
        return
      }
      if (part.type === 'reasoning') {
        parts.push({
          id: `${message.id}:reasoning:${index}`,
          type: 'reasoning',
          text: part.text,
          complete: true,
        })
        return
      }
      if (part.type === 'tool') {
        const state = part.state
        parts.push({
          id: `${message.id}:tool:${part.id}`,
          type: 'tool',
          toolCallId: part.id,
          name: part.name,
          status:
            state.status === 'completed'
              ? 'completed'
              : state.status === 'error'
                ? 'error'
                : state.status === 'running'
                  ? 'running'
                  : 'streaming',
          input: state.input,
          content:
            state.status === 'completed' || state.status === 'error'
              ? toolContentToText(state.content as Array<Record<string, unknown>> | undefined)
              : undefined,
          error:
            state.status === 'error'
              ? formatEngineError(state.error)
              : undefined,
        })
      }
    })

    if (message.error) {
      parts.push({
        id: `${message.id}:error`,
        type: 'error',
        message: formatEngineError(message.error),
      })
    }

    if (parts.length === 0) return null
    const content = parts
      .filter((part): part is Extract<ChatMessagePart, { type: 'text' }> => part.type === 'text')
      .map((part) => part.text)
      .join('\n\n')

    return {
      id: message.id,
      role: 'assistant',
      content,
      createdAt: message.time.created,
      status: message.error ? 'error' : 'complete',
      parts,
      modelName: findModelLabel(models, message.model),
    }
  }

  return null
}

async function loadModelCatalog(directory: string) {
  let catalog: {
    modelInfo: EngineModelInfo[]
    defaultModel: EngineModelInfo | null
    providerInfo: EngineProviderInfo[]
  } = { modelInfo: [], defaultModel: null, providerInfo: [] }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [modelInfo, defaultModel, providerInfo] = await Promise.all([
      opencodeApi.listModels(directory),
      opencodeApi.getDefaultModel(directory).catch(() => null),
      opencodeApi.listProviders(directory).catch(() => [] as EngineProviderInfo[]),
    ])
    catalog = { modelInfo, defaultModel, providerInfo }
    if (modelInfo.length > 0) return catalog
    if (attempt < 2) {
      await new Promise((resolve) => window.setTimeout(resolve, 700 * (attempt + 1)))
    }
  }

  return catalog
}

function permissionRulesForMode(mode: PermissionModeId): EnginePermissionRule[] {
  if (mode === 'ask') {
    return [
      { action: 'edit', resource: '*', effect: 'ask' },
      { action: 'shell', resource: '*', effect: 'ask' },
    ]
  }
  if (mode === 'auto') {
    return [
      { action: 'edit', resource: '*', effect: 'allow' },
      { action: 'shell', resource: '*', effect: 'ask' },
    ]
  }
  if (mode === 'plan') return []
  return [{ action: '*', resource: '*', effect: 'allow' }]
}

function agentForMode(mode: PermissionModeId) {
  return mode === 'plan' ? 'plan' : 'build'
}

function partsText(parts: ChatMessagePart[] | undefined) {
  return (parts ?? [])
    .filter((part): part is Extract<ChatMessagePart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n')
}

interface AppState {
  engineStatus: EngineStatus
  engineVersion: string | null
  engineError: string | null
  engineInitialized: boolean
  modelsLoading: boolean
  sessionsLoading: boolean
  messagesLoading: boolean

  projects: Project[]
  sessions: ChatSession[]
  models: ModelOption[]
  permissionModes: typeof permissionModes
  engineBaseUrl: string | null
  githubStatus: GitHubStatus | null
  githubLoading: boolean
  pullRequests: PullRequestSummary[]
  pullRequestsLoading: boolean
  activeSessionId: string | null
  sessionHistory: Array<string | null>
  historyIndex: number
  selectedProjectId: string
  selectedModelId: string
  selectedThinkingLevel: string
  favoriteModelIds: string[]
  permissionMode: PermissionModeId
  runningSessionIds: string[]
  pendingPermissions: Record<string, PendingPermission[]>
  sidebarGroupBy: GroupByMode
  sidebarRows: SidebarRows
  showPullRequests: boolean
  showSettledChats: boolean
  sidebarOpen: boolean
  rightPanelOpen: boolean
  searchOpen: boolean
  settingsMode: boolean
  settingsPage: SettingsPageId
  preferences: GeneralPreferences
  providerConfig: AliyunProviderConfig
  projectCreateOpen: boolean
  lastError: string | null

  initializeEngine: () => void
  refreshEngineHealth: () => Promise<void>
  retryEngine: () => Promise<void>
  refreshEngineData: () => Promise<void>
  refreshModels: (directory?: string) => Promise<void>
  refreshSessions: () => Promise<void>
  dismissError: () => void
  newChat: () => void
  addProjectDirectory: (directory: string, name?: string) => void
  chooseProjectDirectory: () => Promise<void>
  createProject: (name: string, parentDirectory: string) => Promise<void>
  openProjectCreate: () => void
  closeProjectCreate: () => void
  openSession: (sessionId: string) => Promise<void>
  goBack: () => void
  goForward: () => void
  sendMessage: (
    content: string,
    files?: Array<{ name: string; uri: string }>,
  ) => Promise<void>
  replyPermission: (
    requestID: string,
    decision: 'once' | 'always' | 'reject',
  ) => Promise<void>
  handleEngineEvent: (event: EngineEvent) => void
  setSelectedProject: (projectId: string) => void
  setSelectedModel: (modelId: string) => void
  setSelectedThinkingLevel: (level: string) => void
  toggleFavoriteModel: (modelId: string) => void
  setPermissionMode: (mode: PermissionModeId) => void
  setDefaultPermissionMode: (mode: PermissionModeId) => void
  setDefaultModel: (modelId: string, thinkingId: string) => void
  hideModel: (modelId: string) => void
  restoreModel: (modelId: string) => void
  restoreAllHiddenModels: () => void
  removeProject: (projectId: string) => void
  clearCachedSessions: () => void
  refreshGitHubStatus: () => Promise<void>
  connectGitHub: (token: string) => Promise<void>
  disconnectGitHub: () => Promise<void>
  refreshPullRequests: (directory?: string) => Promise<void>
  openPullRequest: (url: string) => Promise<void>
  openGitHubRepo: (directory?: string) => Promise<void>
  setSidebarGroupBy: (groupBy: GroupByMode) => void
  setSidebarRows: (rows: SidebarRows) => void
  setShowPullRequests: (show: boolean) => void
  setShowSettledChats: (show: boolean) => void
  toggleSidebar: () => void
  toggleRightPanel: () => void
  openSearch: () => void
  closeSearch: () => void
  openSettings: (page?: SettingsPageId) => void
  closeSettings: () => void
  setSettingsPage: (page: SettingsPageId) => void
  updatePreferences: (patch: Partial<GeneralPreferences>) => void
  saveProviderConfig: (config: AliyunProviderConfig) => void
}

export const useAppStore = create<AppState>((set, get) => {
  const startHealthMonitor = () => {
    if (healthTimer !== null) return
    healthTimer = window.setInterval(() => {
      void get().refreshEngineHealth()
    }, 5000)
  }

  const ensureEventStream = () => {
    if (eventCleanup) return
    eventCleanup = subscribeToEngineEvents({
      onOpen: () => {
        const wasOffline = get().engineStatus === 'offline'
        set({ engineStatus: 'online', engineError: null })
        if (wasOffline && get().engineInitialized) {
          void get().refreshEngineData()
        }
      },
      onError: () => {
        set({ engineError: '事件流已断开，正在尝试重连…' })
        void get().refreshEngineHealth()
      },
      onEvent: (event) => get().handleEngineEvent(event),
    })
  }

  const selectAvailableModel = (
    models: ModelOption[],
    preferredID: string,
    defaultModel: EngineModelInfo | null,
    preferredThinking: string,
  ) => {
    const defaultKey = defaultModel ? `${defaultModel.providerID}/${defaultModel.id}` : ''
    const model =
      models.find((item) => item.id === preferredID) ??
      models.find((item) => item.id === defaultKey) ??
      models.find((item) => item.category === 'aliyun') ??
      models[0]

    if (!model) return { selectedModelId: '', selectedThinkingLevel: '' }
    const thinking =
      model.id === preferredID &&
      model.thinkingOptions.some((option) => option.id === preferredThinking)
        ? preferredThinking
        : model.thinkingOptions.some((option) => option.id === model.defaultThinkingId)
          ? model.defaultThinkingId
          : model.thinkingOptions[0]?.id ?? ''

    return { selectedModelId: model.id, selectedThinkingLevel: thinking }
  }

  const normalizeFavorites = (models: ModelOption[], selectedModelId: string) => {
    const current = get().favoriteModelIds.filter((id) =>
      models.some((model) => model.id === id),
    )
    if (current.length > 0) return current
    const next: string[] = []
    if (selectedModelId) next.push(selectedModelId)
    const deepSeek = models.find(
      (model) => model.category === 'deepseek' && !next.includes(model.id),
    )
    if (deepSeek) next.push(deepSeek.id)
    if (next.length === 0 && models[0]) next.push(models[0].id)
    return next
  }

  const loadSessionData = async (sessionId: string) => {
    set({ messagesLoading: true })
    try {
      const [messages, permissions] = await Promise.all([
        opencodeApi.listMessages(sessionId),
        opencodeApi.listPermissions(sessionId).catch(() => [] as EnginePermissionRequest[]),
      ])
      if (get().activeSessionId !== sessionId) return
      const models = get().models
      const chatMessages = messages
        .map((message) => engineMessageToChatMessage(message, models))
        .filter((message): message is ChatMessage => Boolean(message))

      set((state) => ({
        sessions: state.sessions.map((session) =>
          session.id === sessionId
            ? { ...session, messages: chatMessages, messagesLoaded: true }
            : session,
        ),
        pendingPermissions: {
          ...state.pendingPermissions,
          [sessionId]: permissions.map((request) => ({
            id: request.id,
            sessionID: request.sessionID,
            action: request.action,
            resources: request.resources,
            save: request.save,
            message: request.message,
            createdAt: Date.now(),
          })),
        },
      }))
    } catch (error) {
      set({ lastError: formatEngineError(error) })
    } finally {
      if (get().activeSessionId === sessionId) set({ messagesLoading: false })
    }
  }

  const navigateToSession = (sessionId: string | null, pushHistory: boolean) => {
    const state = get()
    const session = sessionId
      ? state.sessions.find((item) => item.id === sessionId)
      : undefined

    let sessionHistory = state.sessionHistory
    let historyIndex = state.historyIndex
    if (pushHistory) {
      sessionHistory = [...state.sessionHistory.slice(0, state.historyIndex + 1), sessionId]
      historyIndex = sessionHistory.length - 1
    }

    set({
      activeSessionId: sessionId,
      selectedProjectId: session?.projectId ?? state.selectedProjectId,
      sessionHistory,
      historyIndex,
      searchOpen: false,
      settingsMode: false,
      messagesLoading: false,
    })

    if (sessionId) void loadSessionData(sessionId)
  }

  const initialPreferences = loadPreferences()
  const initialProjects = loadUserProjects()

  const syncEngineBaseUrl = () => {
    const bridge = getDesktopBridge()
    if (!bridge) {
      set({ engineBaseUrl: 'http://127.0.0.1:4096' })
      return
    }
    void bridge.engine
      .status()
      .then((status) => set({ engineBaseUrl: status.baseUrl }))
      .catch(() => undefined)
  }

  return {
    engineStatus: 'checking',
    engineVersion: null,
    engineError: null,
    engineInitialized: false,
    modelsLoading: false,
    sessionsLoading: false,
    messagesLoading: false,

    projects: initialProjects,
    sessions: [],
    models: [],
    permissionModes,
    engineBaseUrl: null,
    githubStatus: null,
    githubLoading: false,
    pullRequests: [],
    pullRequestsLoading: false,
    activeSessionId: null,
    sessionHistory: [null],
    historyIndex: 0,
    selectedProjectId: initialProjects[0]?.id ?? '',
    selectedModelId: '',
    selectedThinkingLevel: '',
    favoriteModelIds: [],
    permissionMode: initialPreferences.defaultPermissionMode,
    runningSessionIds: [],
    pendingPermissions: {},
    sidebarGroupBy: initialPreferences.sidebarGroupBy,
    sidebarRows: initialPreferences.sidebarRows,
    showPullRequests: initialPreferences.showPullRequests,
    showSettledChats: true,
    sidebarOpen: true,
    rightPanelOpen: false,
    searchOpen: false,
    settingsMode: false,
    settingsPage: 'general',
    preferences: initialPreferences,
    providerConfig: loadProviderConfig(),
    projectCreateOpen: false,
    lastError: null,

    initializeEngine: () => {
      if (initializationStarted) return
      initializationStarted = true
      ensureEventStream()
      startHealthMonitor()
      syncEngineBaseUrl()

      set({ engineStatus: 'checking', engineError: null })
      void (async () => {
        try {
          const health = await opencodeApi.health()
          set({
            engineStatus: 'online',
            engineVersion: health.version,
            engineError: null,
          })
          await get().refreshEngineData()
        } catch (error) {
          set({
            engineStatus: 'offline',
            engineError: formatEngineError(error),
          })
        }
      })()
    },

    refreshEngineHealth: async () => {
      if (healthCheckInFlight) return
      healthCheckInFlight = true
      try {
        const wasOffline = get().engineStatus === 'offline'
        const health = await opencodeApi.health()
        set({
          engineStatus: 'online',
          engineVersion: health.version,
          engineError: null,
        })
        syncEngineBaseUrl()
        ensureEventStream()
        if (!get().engineInitialized || wasOffline) {
          await get().refreshEngineData()
        }
      } catch (error) {
        set({
          engineStatus: 'offline',
          engineError: formatEngineError(error),
        })
      } finally {
        healthCheckInFlight = false
      }
    },

    retryEngine: async () => {
      set({ engineStatus: 'checking', engineError: null })
      try {
        const health = await opencodeApi.health()
        set({
          engineStatus: 'online',
          engineVersion: health.version,
          engineError: null,
        })
        ensureEventStream()
        startHealthMonitor()
        await get().refreshEngineData()
      } catch (error) {
        set({
          engineStatus: 'offline',
          engineError: formatEngineError(error),
        })
      }
    },

    refreshEngineData: async () => {
      if (dataRefreshPromise) return dataRefreshPromise
      dataRefreshPromise = (async () => {
        set({ sessionsLoading: true, modelsLoading: true })
        try {
          const sessionItems = await opencodeApi.listSessions()
          const projects = get().projects
          const previousSelectedProjectId = get().selectedProjectId
          const selectedProject =
            projects.find((project) => project.id === previousSelectedProjectId) ??
            projects[0]

          const oldRunning = get().runningSessionIds
          const sessions = normaliseSessions(
            sessionItems,
            get().sessions,
            oldRunning,
            projects,
          )
          const activeSessionId = get().activeSessionId

          set((state) => ({
            sessions,
            selectedProjectId: selectedProject?.id ?? '',
            activeSessionId:
              activeSessionId && sessions.some((session) => session.id === activeSessionId)
                ? activeSessionId
                : null,
            sessionsLoading: false,
            engineInitialized: true,
            favoriteModelIds: state.favoriteModelIds,
          }))

          if (!selectedProject) {
            set({ models: [], modelsLoading: false })
            return
          }

          const { modelInfo, defaultModel, providerInfo } = await loadModelCatalog(
            selectedProject.path,
          )
          const models = modelInfo
            .filter((model) => model.enabled !== false && (!model.type || model.type === 'chat'))
            .map((model) => normaliseModel(model, providerInfo))
          const state = get()
          const visibleModels = models.filter(
            (model) => !state.preferences.hiddenModelIds.includes(model.id),
          )
          const selection = selectAvailableModel(
            visibleModels,
            state.selectedModelId || state.preferences.defaultModelId,
            defaultModel,
            state.selectedThinkingLevel || state.preferences.defaultThinkingId,
          )

          set({
            models,
            ...selection,
            favoriteModelIds: normalizeFavorites(visibleModels, selection.selectedModelId),
            modelsLoading: false,
          })
        } catch (error) {
          set({
            engineStatus: 'offline',
            engineError: formatEngineError(error),
            lastError: formatEngineError(error),
            sessionsLoading: false,
            modelsLoading: false,
          })
        } finally {
          dataRefreshPromise = null
        }
      })()
      return dataRefreshPromise
    },

    refreshModels: async (directory) => {
      const state = get()
      const selectedProject =
        state.projects.find((project) => project.id === state.selectedProjectId) ??
        state.projects[0]
      const targetDirectory = directory ?? selectedProject?.path
      if (!targetDirectory) return
      set({ modelsLoading: true })
      try {
        const { modelInfo, defaultModel, providerInfo } =
          await loadModelCatalog(targetDirectory)
        const models = modelInfo
          .filter((model) => model.enabled !== false && (!model.type || model.type === 'chat'))
          .map((model) => normaliseModel(model, providerInfo))
        const current = get()
        const visibleModels = models.filter(
          (model) => !current.preferences.hiddenModelIds.includes(model.id),
        )
        const selection = selectAvailableModel(
          visibleModels,
          current.selectedModelId || current.preferences.defaultModelId,
          defaultModel,
          current.selectedThinkingLevel || current.preferences.defaultThinkingId,
        )
        set({
          models,
          ...selection,
          favoriteModelIds: normalizeFavorites(visibleModels, selection.selectedModelId),
          modelsLoading: false,
        })
      } catch (error) {
        set({ lastError: formatEngineError(error), modelsLoading: false })
      }
    },

    refreshSessions: async () => {
      try {
        const sessionsRaw = await opencodeApi.listSessions()
        const projects = get().projects
        const sessions = normaliseSessions(
          sessionsRaw,
          get().sessions,
          get().runningSessionIds,
          projects,
        )
        set((state) => ({
          sessions,
          activeSessionId:
            state.activeSessionId &&
            sessions.some((session) => session.id === state.activeSessionId)
              ? state.activeSessionId
              : null,
        }))
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    dismissError: () => set({ lastError: null }),

    addProjectDirectory: (directory, name) => {
      const project = createUserProject(directory, name)
      const existing = get().projects.find(
        (item) => normalizeProjectPath(item.path) === normalizeProjectPath(project.path),
      )
      if (existing) {
        set({
          selectedProjectId: existing.id,
          settingsMode: false,
          searchOpen: false,
        })
        void get().refreshModels(existing.path)
        return
      }

      const projects = [...get().projects, project].sort((a, b) =>
        a.name.localeCompare(b.name, get().preferences.language),
      )
      persistUserProjects(projects)
      set({
        projects,
        selectedProjectId: project.id,
        settingsMode: false,
        searchOpen: false,
      })
      void get().refreshModels(project.path)
      void get().refreshSessions()
    },

    chooseProjectDirectory: async () => {
      const bridge = getDesktopBridge()
      const language = get().preferences.language
      if (!bridge) {
        const directory = window.prompt(
          language === 'en'
            ? 'Enter the full path of a local project folder'
            : '请输入本地项目文件夹的完整路径',
        )
        if (directory?.trim()) get().addProjectDirectory(directory.trim())
        return
      }
      try {
        const directory = await bridge.selectDirectory({
          title: language === 'en' ? 'Add local project folder' : '添加本地项目文件夹',
        })
        if (directory) get().addProjectDirectory(directory)
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    createProject: async (name, parentDirectory) => {
      const trimmedName = name.trim()
      if (!trimmedName) {
        throw new Error(
          get().preferences.language === 'en'
            ? 'Project name is required'
            : '请填写项目名称',
        )
      }
      if (!parentDirectory.trim()) {
        throw new Error(
          get().preferences.language === 'en'
            ? 'Choose a parent folder'
            : '请选择父文件夹',
        )
      }
      if (trimmedName.length > 80 || /[/\\:\0]/.test(trimmedName)) {
        throw new Error(
          get().preferences.language === 'en'
            ? 'Project names cannot contain slashes, colons, or control characters'
            : '项目名称不能包含斜杠、冒号或控制字符',
        )
      }
      const bridge = getDesktopBridge()
      if (!bridge?.projects) {
        const directory = window.prompt(
          get().preferences.language === 'en'
            ? `Enter the full path for the new project “${trimmedName}”`
            : `请输入新项目「${trimmedName}」的完整路径`,
          `${parentDirectory.replace(/\/+$/, '')}/${trimmedName}`,
        )
        if (directory?.trim()) get().addProjectDirectory(directory.trim(), trimmedName)
        return
      }
      const directory = await bridge.projects.create({
        name: trimmedName,
        parentDirectory: parentDirectory.trim(),
      })
      get().addProjectDirectory(directory, trimmedName)
    },

    openProjectCreate: () => set({ projectCreateOpen: true, settingsMode: false }),
    closeProjectCreate: () => set({ projectCreateOpen: false }),

    newChat: () => {
      const {
        activeSessionId,
        sessions,
        selectedProjectId,
        sessionHistory,
        historyIndex,
      } = get()
      const activeProject = sessions.find((session) => session.id === activeSessionId)?.projectId
      const nextHistory =
        activeSessionId === null
          ? sessionHistory
          : [...sessionHistory.slice(0, historyIndex + 1), null]
      set({
        activeSessionId: null,
        sessionHistory: nextHistory,
        historyIndex: activeSessionId === null ? historyIndex : nextHistory.length - 1,
        selectedProjectId: activeProject ?? selectedProjectId,
        searchOpen: false,
        settingsMode: false,
        messagesLoading: false,
      })
    },

    openSession: async (sessionId) => {
      if (get().activeSessionId === sessionId) return
      navigateToSession(sessionId, true)
    },

    goBack: () => {
      const { historyIndex, sessionHistory } = get()
      if (historyIndex <= 0) return
      const nextIndex = historyIndex - 1
      set({ historyIndex: nextIndex })
      navigateToSession(sessionHistory[nextIndex] ?? null, false)
    },

    goForward: () => {
      const { historyIndex, sessionHistory } = get()
      if (historyIndex >= sessionHistory.length - 1) return
      const nextIndex = historyIndex + 1
      set({ historyIndex: nextIndex })
      navigateToSession(sessionHistory[nextIndex] ?? null, false)
    },

    sendMessage: async (content, files = []) => {
      const trimmed = content.trim()
      if (!trimmed) return
      const state = get()
      if (state.engineStatus !== 'online') {
        set({ lastError: '本地引擎未连接，请先启动 `opencode serve`。' })
        return
      }

      const project =
        state.projects.find((item) => item.id === state.selectedProjectId) ??
        state.projects[0]
      const model =
        state.models.find((item) => item.id === state.selectedModelId) ?? state.models[0]

      if (!project) {
        set({ lastError: '尚未加载本地项目目录，无法创建会话。' })
        return
      }
      if (!model) {
        set({ lastError: '尚未加载可用模型，请检查 Provider 配置。' })
        return
      }

      const active = state.activeSessionId
        ? state.sessions.find((session) => session.id === state.activeSessionId)
        : undefined
      if (active?.busy) return

      const mode = state.permissionMode
      const agent = agentForMode(mode)
      const permissions = permissionRulesForMode(mode)
      const modelRef = {
        providerID: model.providerID,
        id: model.modelID,
        variant: state.selectedThinkingLevel || undefined,
      }
      const optimisticID = `local-user-${Date.now()}`
      const optimisticTimestamp = Date.now()
      let sessionID = active?.id
      let createdSession = false

      try {
        if (!sessionID) {
          const created = await opencodeApi.createSession({
            title: truncateTitle(trimmed),
            agent,
            model: modelRef,
            directory: project.path,
            permissions,
            metadata: { client: 'z-code' },
          })
          sessionID = created.id
          createdSession = true
          const nextSession: ChatSession = {
            id: created.id,
            projectId: project.id,
            title: created.title?.trim() || truncateTitle(trimmed),
            updatedAt: created.time.updated || created.time.created,
            directory: created.location?.directory ?? project.path,
            messages: [],
            messagesLoaded: true,
            busy: true,
          }
          const baseHistory = state.sessionHistory.slice(0, state.historyIndex + 1)
          const currentHistoryIndex = baseHistory.length - 1
          if (baseHistory[currentHistoryIndex] === null) {
            baseHistory[currentHistoryIndex] = created.id
          } else {
            baseHistory.push(created.id)
          }
          set({
            sessions: [nextSession, ...state.sessions],
            activeSessionId: created.id,
            selectedProjectId: project.id,
            sessionHistory: baseHistory,
            historyIndex: baseHistory.length - 1,
            settingsMode: false,
            runningSessionIds: [...new Set([...state.runningSessionIds, created.id])],
          })
        } else {
          await opencodeApi.updateSessionPermissions(sessionID, permissions)
          await opencodeApi.switchAgent(sessionID, agent)
          await opencodeApi.switchModel(sessionID, modelRef)
        }

        if (!sessionID) throw new Error('Failed to create local session')

        const optimisticMessage: ChatMessage = {
          id: optimisticID,
          role: 'user',
          content: trimmed,
          createdAt: optimisticTimestamp,
          status: 'complete',
          attachments: files.length ? files.map((file) => file.name) : undefined,
        }

        set((current) => ({
          sessions: current.sessions.map((session) =>
            session.id === sessionID
              ? {
                  ...session,
                  messages: [...session.messages, optimisticMessage],
                  messagesLoaded: true,
                  updatedAt: optimisticTimestamp,
                  busy: true,
                }
              : session,
          ),
          runningSessionIds: [...new Set([...current.runningSessionIds, sessionID!])],
          lastError: null,
        }))

        const result = await opencodeApi.prompt(sessionID, {
          text: trimmed,
          files: files.length
            ? files.map((file) => ({ uri: file.uri, name: file.name }))
            : undefined,
        })

        set((current) => ({
          sessions: current.sessions.map((session) => {
            if (session.id !== sessionID) return session
            return {
              ...session,
              messages: session.messages.map((message) =>
                message.id === optimisticID
                  ? { ...message, id: result.id || message.id }
                  : message,
              ),
            }
          }),
        }))
      } catch (error) {
        if (createdSession && sessionID) {
          await opencodeApi.deleteSession(sessionID).catch(() => undefined)
        }
        set((current) => {
          const withoutOptimistic = current.sessions.map((session) => {
            if (session.id !== sessionID) return session
            return {
              ...session,
              messages: session.messages.filter((message) => message.id !== optimisticID),
              busy: false,
            }
          })
          const sessions = createdSession
            ? withoutOptimistic.filter((session) => session.id !== sessionID)
            : withoutOptimistic
          const runningSessionIds = current.runningSessionIds.filter(
            (id) => id !== sessionID,
          )
          return {
            sessions,
            runningSessionIds,
            lastError: formatEngineError(error),
            activeSessionId:
              createdSession && current.activeSessionId === sessionID
                ? null
                : current.activeSessionId,
            messagesLoading: false,
          }
        })
      }
    },

    replyPermission: async (requestID, decision) => {
      const state = get()
      const activeSessionID = state.activeSessionId
      if (!activeSessionID) return
      const request = (state.pendingPermissions[activeSessionID] ?? []).find(
        (item) => item.id === requestID,
      )
      if (!request) return
      try {
        await opencodeApi.replyPermission(
          activeSessionID,
          requestID,
          decision,
          decision === 'reject' ? '用户拒绝了此操作' : undefined,
        )
        set((current) => ({
          pendingPermissions: {
            ...current.pendingPermissions,
            [activeSessionID]: (current.pendingPermissions[activeSessionID] ?? []).filter(
              (item) => item.id !== requestID,
            ),
          },
        }))
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    handleEngineEvent: (event) => {
      const eventData = event.data as { sessionID?: string; status?: { type?: string } }
      const sessionID = eventData.sessionID
      if (!sessionID) return
      const state = get()
      const knownSession = state.sessions.some((session) => session.id === sessionID)
      if (!knownSession) return
      const shouldUpdateMessages =
        state.activeSessionId === sessionID ||
        state.sessions.find((session) => session.id === sessionID)?.messagesLoaded

      const finishRunningState = (failed = false, error?: unknown) => {
        set((current) => ({
          runningSessionIds: current.runningSessionIds.filter((id) => id !== sessionID),
          sessions: current.sessions.map((session) => {
            if (session.id !== sessionID) return session
            let messages = session.messages.map((message) =>
              message.role === 'assistant' && message.status === 'streaming'
                ? { ...message, status: failed ? ('error' as const) : ('complete' as const) }
                : message,
            )
            if (failed && shouldUpdateMessages) {
              const errorPart: ChatMessagePart = {
                id: `error-${Date.now()}`,
                type: 'error',
                message: formatEngineError(error),
              }
              const lastAssistantIndex = messages.findLastIndex(
                (message) => message.role === 'assistant',
              )
              if (lastAssistantIndex >= 0) {
                const target = messages[lastAssistantIndex]
                const parts = [...(target.parts ?? []), errorPart]
                messages = messages.map((message, index) =>
                  index === lastAssistantIndex
                    ? {
                        ...message,
                        parts,
                        content: partsText(parts),
                        status: 'error' as const,
                      }
                    : message,
                )
              } else {
                messages = [
                  ...messages,
                  {
                    id: `error-message-${Date.now()}`,
                    role: 'assistant' as const,
                    content: '',
                    createdAt: Date.now(),
                    status: 'error' as const,
                    parts: [errorPart],
                  },
                ]
              }
            }
            return { ...session, messages, busy: false }
          }),
        }))
        if (sessionRefreshTimer !== null) window.clearTimeout(sessionRefreshTimer)
        sessionRefreshTimer = window.setTimeout(() => {
          sessionRefreshTimer = null
          void get().refreshSessions()
        }, 700)
      }

      const updateAssistantPart = (args: {
        assistantMessageID: string
        partID: string
        create: () => ChatMessagePart
        update: (part: ChatMessagePart) => ChatMessagePart
        createdAt?: number
      }) => {
        if (!shouldUpdateMessages) return
        set((current) => ({
          sessions: current.sessions.map((session) => {
            if (session.id !== sessionID) return session
            const messages = [...session.messages]
            let messageIndex = messages.findIndex(
              (message) => message.id === args.assistantMessageID,
            )
            let message: ChatMessage
            if (messageIndex < 0) {
              const selectedModel = get().models.find(
                (item) => item.id === get().selectedModelId,
              )
              message = {
                id: args.assistantMessageID,
                role: 'assistant',
                content: '',
                createdAt: args.createdAt ?? Date.now(),
                status: 'streaming',
                parts: [],
                modelName: selectedModel?.name,
              }
              messages.push(message)
              messageIndex = messages.length - 1
            } else {
              message = messages[messageIndex]
            }
            const parts = [...(message.parts ?? [])]
            const partIndex = parts.findIndex((part) => part.id === args.partID)
            if (partIndex >= 0) {
              parts[partIndex] = args.update(parts[partIndex])
            } else {
              parts.push(args.create())
            }
            messages[messageIndex] = {
              ...message,
              parts,
              content: partsText(parts),
              status: message.status === 'error' ? 'error' : 'streaming',
            }
            return { ...session, messages, updatedAt: Date.now() }
          }),
        }))
      }

      switch (event.type) {
        case 'session.execution.started':
        case 'session.status': {
          const busy = event.type === 'session.execution.started' || eventData.status?.type !== 'idle'
          if (busy) {
            set((current) => ({
              runningSessionIds: [...new Set([...current.runningSessionIds, sessionID])],
              sessions: current.sessions.map((session) =>
                session.id === sessionID ? { ...session, busy: true } : session,
              ),
            }))
          } else {
            finishRunningState()
          }
          break
        }
        case 'session.execution.succeeded':
          finishRunningState()
          break
        case 'session.execution.failed':
          finishRunningState(true, (event.data as { error?: unknown }).error)
          set({ lastError: formatEngineError((event.data as { error?: unknown }).error) })
          break
        case 'session.execution.interrupted':
          finishRunningState(false)
          break
        case 'session.idle':
          finishRunningState()
          break
        case 'session.text.started': {
          const data = event.data as {
            assistantMessageID: string
            ordinal: number
          }
          const partID = `${data.assistantMessageID}:text:${data.ordinal}`
          updateAssistantPart({
            assistantMessageID: data.assistantMessageID,
            partID,
            createdAt: event.created,
            create: () => ({ id: partID, type: 'text', text: '' }),
            update: (part) => (part.type === 'text' ? part : part),
          })
          break
        }
        case 'session.text.delta': {
          const data = event.data as {
            assistantMessageID: string
            ordinal: number
            delta: string
          }
          const partID = `${data.assistantMessageID}:text:${data.ordinal}`
          updateAssistantPart({
            assistantMessageID: data.assistantMessageID,
            partID,
            createdAt: event.created,
            create: () => ({ id: partID, type: 'text', text: data.delta }),
            update: (part) =>
              part.type === 'text'
                ? { ...part, text: part.text + data.delta }
                : { id: partID, type: 'text', text: data.delta },
          })
          break
        }
        case 'session.text.ended': {
          const data = event.data as {
            assistantMessageID: string
            ordinal: number
            text: string
          }
          const partID = `${data.assistantMessageID}:text:${data.ordinal}`
          updateAssistantPart({
            assistantMessageID: data.assistantMessageID,
            partID,
            createdAt: event.created,
            create: () => ({ id: partID, type: 'text', text: data.text }),
            update: (part) =>
              part.type === 'text' ? { ...part, text: data.text } : part,
          })
          break
        }
        case 'session.reasoning.started':
        case 'session.reasoning.delta':
        case 'session.reasoning.ended': {
          const data = event.data as {
            assistantMessageID: string
            ordinal: number
            delta?: string
            text?: string
          }
          const partID = `${data.assistantMessageID}:reasoning:${data.ordinal}`
          const delta = data.delta ?? ''
          updateAssistantPart({
            assistantMessageID: data.assistantMessageID,
            partID,
            createdAt: event.created,
            create: () => ({
              id: partID,
              type: 'reasoning',
              text: event.type === 'session.reasoning.ended' ? data.text ?? '' : delta,
              complete: event.type === 'session.reasoning.ended',
            }),
            update: (part) => {
              if (part.type !== 'reasoning') return part
              if (event.type === 'session.reasoning.ended') {
                return { ...part, text: data.text ?? part.text, complete: true }
              }
              return { ...part, text: part.text + delta }
            },
          })
          break
        }
        case 'session.tool.input.started': {
          const data = event.data as {
            assistantMessageID: string
            id: string
            name: string
          }
          const partID = `${data.assistantMessageID}:tool:${data.id}`
          updateAssistantPart({
            assistantMessageID: data.assistantMessageID,
            partID,
            createdAt: event.created,
            create: () => ({
              id: partID,
              type: 'tool',
              toolCallId: data.id,
              name: data.name,
              status: 'streaming',
              input: '',
            }),
            update: (part) => part,
          })
          break
        }
        case 'session.tool.input.delta': {
          const data = event.data as {
            assistantMessageID: string
            id: string
            delta: string
          }
          const partID = `${data.assistantMessageID}:tool:${data.id}`
          updateAssistantPart({
            assistantMessageID: data.assistantMessageID,
            partID,
            createdAt: event.created,
            create: () => ({
              id: partID,
              type: 'tool',
              toolCallId: data.id,
              name: 'tool',
              status: 'streaming',
              input: data.delta,
            }),
            update: (part) =>
              part.type === 'tool'
                ? {
                    ...part,
                    status: 'streaming',
                    input: `${typeof part.input === 'string' ? part.input : ''}${data.delta}`,
                  }
                : part,
          })
          break
        }
        case 'session.tool.input.ended':
        case 'session.tool.called':
        case 'session.tool.success':
        case 'session.tool.failed': {
          const data = event.data as {
            assistantMessageID: string
            id: string
            text?: string
            input?: Record<string, unknown>
            content?: Array<Record<string, unknown>>
            error?: unknown
          }
          const partID = `${data.assistantMessageID}:tool:${data.id}`
          updateAssistantPart({
            assistantMessageID: data.assistantMessageID,
            partID,
            createdAt: event.created,
            create: () => ({
              id: partID,
              type: 'tool',
              toolCallId: data.id,
              name: 'tool',
              status: 'running',
              input: data.input,
            }),
            update: (part) => {
              if (part.type !== 'tool') return part
              if (event.type === 'session.tool.input.ended') {
                return { ...part, input: data.text ?? part.input }
              }
              if (event.type === 'session.tool.called') {
                return { ...part, status: 'running', input: data.input ?? part.input }
              }
              if (event.type === 'session.tool.success') {
                return {
                  ...part,
                  status: 'completed',
                  content: toolContentToText(data.content),
                }
              }
              return {
                ...part,
                status: 'error',
                error: formatEngineError(data.error),
                content: toolContentToText(data.content),
              }
            },
          })
          break
        }
        case 'permission.asked': {
          const request = event.data as EnginePermissionRequest
          set((current) => ({
            pendingPermissions: {
              ...current.pendingPermissions,
              [sessionID]: [
                ...(current.pendingPermissions[sessionID] ?? []).filter(
                  (item) => item.id !== request.id,
                ),
                {
                  id: request.id,
                  sessionID: request.sessionID,
                  action: request.action,
                  resources: request.resources,
                  save: request.save,
                  message: request.message,
                  createdAt: event.created ?? Date.now(),
                },
              ],
            },
          }))
          break
        }
        case 'permission.replied': {
          const data = event.data as { requestID: string }
          set((current) => ({
            pendingPermissions: {
              ...current.pendingPermissions,
              [sessionID]: (current.pendingPermissions[sessionID] ?? []).filter(
                (item) => item.id !== data.requestID,
              ),
            },
          }))
          break
        }
        default:
          break
      }
    },

    setSelectedProject: (projectId) => {
      const project = get().projects.find((item) => item.id === projectId)
      set({ selectedProjectId: projectId })
      if (project) void get().refreshModels(project.path)
    },

    setSelectedModel: (modelId) => {
      const model = get().models.find((item) => item.id === modelId)
      if (!model || get().preferences.hiddenModelIds.includes(modelId)) return
      set({
        selectedModelId: model.id,
        selectedThinkingLevel: model.defaultThinkingId,
      })
    },

    setSelectedThinkingLevel: (level) => set({ selectedThinkingLevel: level }),

    toggleFavoriteModel: (modelId) =>
      set((state) => ({
        favoriteModelIds: state.favoriteModelIds.includes(modelId)
          ? state.favoriteModelIds.filter((id) => id !== modelId)
          : [...state.favoriteModelIds, modelId],
      })),

    setPermissionMode: (mode) => set({ permissionMode: mode }),

    setDefaultPermissionMode: (mode) => {
      set({ permissionMode: mode })
      get().updatePreferences({ defaultPermissionMode: mode })
    },

    setDefaultModel: (modelId, thinkingId) => {
      const model = get().models.find((item) => item.id === modelId)
      if (!model) return
      set({
        selectedModelId: model.id,
        selectedThinkingLevel:
          thinkingId ||
          model.defaultThinkingId ||
          model.thinkingOptions[0]?.id ||
          '',
      })
      get().updatePreferences({
        defaultModelId: model.id,
        defaultThinkingId:
          thinkingId ||
          model.defaultThinkingId ||
          model.thinkingOptions[0]?.id ||
          '',
      })
    },

    hideModel: (modelId) => {
      const state = get()
      if (state.preferences.hiddenModelIds.includes(modelId)) return
      const hiddenModelIds = [...state.preferences.hiddenModelIds, modelId]
      const wasSelected = state.selectedModelId === modelId
      const wasDefault = state.preferences.defaultModelId === modelId
      const next = state.models.find(
        (model) => model.id !== modelId && !hiddenModelIds.includes(model.id),
      )
      if (wasSelected && next) {
        set({
          selectedModelId: next.id,
          selectedThinkingLevel: next.defaultThinkingId,
        })
      } else if (wasSelected) {
        set({ selectedModelId: '', selectedThinkingLevel: '' })
      }
      get().updatePreferences({
        hiddenModelIds,
        ...(wasDefault
          ? {
              defaultModelId: next?.id ?? '',
              defaultThinkingId: next?.defaultThinkingId ?? '',
            }
          : {}),
      })
    },

    restoreModel: (modelId) => {
      const hiddenModelIds = get().preferences.hiddenModelIds.filter(
        (id) => id !== modelId,
      )
      get().updatePreferences({ hiddenModelIds })
      if (!get().selectedModelId) {
        const model = get().models.find((item) => item.id === modelId)
        if (model) {
          set({
            selectedModelId: model.id,
            selectedThinkingLevel: model.defaultThinkingId,
          })
        }
      }
    },

    restoreAllHiddenModels: () => {
      get().updatePreferences({ hiddenModelIds: [] })
    },

    removeProject: (projectId) => {
      const state = get()
      const projects = state.projects.filter((project) => project.id !== projectId)
      const removedSelected = state.selectedProjectId === projectId
      const nextSelected = removedSelected ? projects[0] : state.projects.find((p) => p.id === state.selectedProjectId)
      persistUserProjects(projects)
      set({
        projects,
        selectedProjectId: nextSelected?.id ?? '',
        ...(removedSelected
          ? {
              activeSessionId: null,
              messagesLoading: false,
              models: [],
              selectedModelId: '',
              selectedThinkingLevel: '',
            }
          : {}),
      })
      if (nextSelected) void get().refreshModels(nextSelected.path)
    },

    clearCachedSessions: () => {
      set({
        sessions: [],
        activeSessionId: null,
        sessionHistory: [null],
        historyIndex: 0,
        pendingPermissions: {},
        runningSessionIds: [],
        messagesLoading: false,
        searchOpen: false,
      })
    },

    refreshGitHubStatus: async () => {
      const bridge = getDesktopBridge()
      if (!bridge?.github) {
        set({ githubStatus: null, githubLoading: false })
        return
      }
      set({ githubLoading: true })
      try {
        const status = await bridge.github.status()
        set({ githubStatus: status, githubLoading: false })
      } catch (error) {
        set({ githubLoading: false, lastError: formatEngineError(error) })
      }
    },

    connectGitHub: async (token) => {
      const bridge = getDesktopBridge()
      if (!bridge?.github) throw new Error('GitHub is only available in Z code desktop')
      set({ githubLoading: true })
      try {
        const status = await bridge.github.connect(token)
        set({ githubStatus: status, githubLoading: false })
        await get().refreshPullRequests()
      } catch (error) {
        set({ githubLoading: false })
        throw error
      }
    },

    disconnectGitHub: async () => {
      const bridge = getDesktopBridge()
      if (!bridge?.github) return
      set({ githubLoading: true })
      try {
        const status = await bridge.github.disconnect()
        set({ githubStatus: status, githubLoading: false, pullRequests: [] })
      } catch (error) {
        set({ githubLoading: false, lastError: formatEngineError(error) })
      }
    },

    refreshPullRequests: async (directory) => {
      const bridge = getDesktopBridge()
      const state = get()
      const project =
        directory ??
        state.projects.find((item) => item.id === state.selectedProjectId)?.path ??
        state.projects[0]?.path
      if (!bridge?.github || !project) {
        set({ pullRequests: [], pullRequestsLoading: false })
        return
      }

      let status = state.githubStatus
      if (!status) {
        try {
          status = await bridge.github.status()
          set({ githubStatus: status })
        } catch {
          status = null
        }
      }
      if (!status?.connected) {
        set({ pullRequests: [], pullRequestsLoading: false })
        return
      }

      set({ pullRequestsLoading: true })
      try {
        const items = await bridge.github.pullRequests(project)
        set({ pullRequests: items, pullRequestsLoading: false })
      } catch {
        set({ pullRequests: [], pullRequestsLoading: false })
      }
    },

    openPullRequest: async (url) => {
      try {
        await window.zcode?.openExternal?.(url)
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    openGitHubRepo: async (directory) => {
      const project =
        directory ??
        get().projects.find((item) => item.id === get().selectedProjectId)?.path ??
        get().projects[0]?.path
      if (!project) return
      try {
        await window.zcode?.github?.openRepository(project)
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    setSidebarGroupBy: (groupBy) => {
      set({ sidebarGroupBy: groupBy })
      get().updatePreferences({ sidebarGroupBy: groupBy })
    },
    setSidebarRows: (rows) => {
      set({ sidebarRows: rows })
      get().updatePreferences({ sidebarRows: rows })
    },
    setShowPullRequests: (show) => {
      set({ showPullRequests: show })
      get().updatePreferences({ showPullRequests: show })
    },
    setShowSettledChats: (show) => set({ showSettledChats: show }),
    toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
    toggleRightPanel: () => set((state) => ({ rightPanelOpen: !state.rightPanelOpen })),
    openSearch: () => set({ searchOpen: true }),
    closeSearch: () => set({ searchOpen: false }),
    openSettings: (page) =>
      set((state) => ({
        settingsMode: true,
        settingsPage: page ?? state.settingsPage,
        sidebarOpen: true,
        rightPanelOpen: false,
        searchOpen: false,
      })),
    closeSettings: () => set({ settingsMode: false }),
    setSettingsPage: (page) => set({ settingsPage: page }),
    updatePreferences: (patch) => {
      const preferences = { ...get().preferences, ...patch }
      persistPreferences(preferences)
      set({ preferences })
    },
    saveProviderConfig: (config) => {
      const safeConfig = { ...config, apiKey: '' }
      persistProviderConfig(safeConfig)
      set({ providerConfig: safeConfig })
    },
  }
})