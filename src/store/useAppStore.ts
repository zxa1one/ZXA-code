import { create } from 'zustand'
import { defaultUserBubbleCustomColor, permissionModes, userBubbleTints } from '../data/uiConfig'
import { defaultThemePalette, restoreTheme } from '../data/themePalettes'
import { truncateTitle } from '../lib/format'
import { loadModelPreferences, persistModelPreferences, resolveFavoriteModels } from '../lib/modelPreferences'
import { modelSupportsThinking, normalizeThinkingOptions, resolveThinkingForModel } from '../lib/thinkingOptions'
import { composerKey, draftPreview, emptyDraft, emptyQueue, hasDraftContent, normalizeDraft } from '../lib/composer'
import type { ComposerDraft, DraftEdit, QueuedMessage } from '../lib/composer'
import { translate } from '../i18n/translations'
import { MAX_PROMPT_LENGTH } from '../../electron/engine/composer'
import { DEFAULT_OUTPUT_MODE } from '../../electron/engine/outputStyle'
import { engineErrorMessage as formatEngineError, getDesktopBridge, getEngine, localConfigApi } from '../services/zEngine'
import { githubIssue, githubIssueKey } from '../services/github'
import type { EngineEvent, EngineModelInfo, EngineProviderInfo, EngineSessionInfo } from '../services/zEngine'
import type { FileLocation, PermissionMode, SessionUpdate } from '../../electron/engine/contracts'
import type {
  ChatMessage,
  ChatMessagePart,
  ChatSession,
  EngineStatus,
  GeneralPreferences,
  GitHubStatus,
  GitHubIssue,
  GroupByMode,
  ModelOption,
  PendingPermission,
  PermissionModeId,
  Project,
  PullRequestSummary,
  SettingsPageId,
  SidebarMode,
  SidebarRows,
} from '../types'

export const SIDEBAR_DEFAULT_WIDTH = 278
export const SIDEBAR_MIN_WIDTH = 190
export const SIDEBAR_MAX_WIDTH = 300
export const SIDEBAR_MINI_WIDTH = 48

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(width)))
}

export { modelSupportsThinking, resolveThinkingForModel } from '../lib/thinkingOptions'

const PREFERENCES_KEY = 'zcode.desktop.preferences.v1'
const LEGACY_PREFERENCES_KEY = 'opencode.desktop.preferences.v1'
const USER_PROJECTS_KEY = 'zcode.desktop.user-projects.v1'
const initialModelPreferences = loadModelPreferences()

function loadUserProjects(): Project[] {
  if (typeof window === 'undefined') return []
  try {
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

export const defaultMainSurfaceFeatures = {
  extensions: false,
  mcp: false,
  skills: false,
  hooks: false,
  subagents: false,
  knowledge: false,
  github: false,
  tokenStats: false,
  taskMonitor: false,
}

const defaultPreferences: GeneralPreferences = {
  defaultEditor: 'vscode',
  startupBehavior: 'restore',
  timeFormat: '24h',
  language: 'zh-CN',
  replyStyle: 'concise',
  outputMode: DEFAULT_OUTPUT_MODE,
  defaultPermissionMode: 'ask',
  defaultModelId: '',
  defaultThinkingId: '',
  sidebarGroupBy: 'project',
  sidebarRows: 'one-line',
  sidebarMode: 'expanded',
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  codeBlockColorMode: 'theme',
  codeBlockCustomColor: '#3B82F6',
  modelThinkingOverrides: {},
  showPullRequests: true,
  showInMenuBar: true,
  completionNotifications: true,
  confirmFileChanges: true,
  confirmCommands: true,
  confirmDestructiveActions: true,
  themeMode: 'dark',
  themePalette: defaultThemePalette.id,
  accentColor: defaultThemePalette.accent,
  userBubbleColor: 'accent',
  userBubbleCustomColor: defaultUserBubbleCustomColor,
  backgroundOpacity: 100,
  vibrancy: false,
  fontScale: 'standard',
  radiusStyle: 'standard',
  chatWidth: 'standard',
  motionPreference: 'full',
  showChatDino: true,
  hiddenModelIds: [],
  disabledProviderIds: [],
  mainSurfaceFeatures: { ...defaultMainSurfaceFeatures },
}


function loadPreferences(): GeneralPreferences {
  if (typeof window === 'undefined') return defaultPreferences
  try {
    const raw = window.localStorage.getItem(PREFERENCES_KEY) ?? window.localStorage.getItem(LEGACY_PREFERENCES_KEY)
    if (!raw) return defaultPreferences
    const parsed = JSON.parse(raw) as Partial<GeneralPreferences>
    const opacity =
      typeof parsed.backgroundOpacity === 'number'
        ? Math.min(100, Math.max(65, Math.round(parsed.backgroundOpacity)))
        : defaultPreferences.backgroundOpacity
    return {
      ...defaultPreferences,
      ...parsed,
      ...restoreTheme(parsed.themePalette, parsed.accentColor),
      language: parsed.language === 'en' ? 'en' : 'zh-CN',
      replyStyle: parsed.replyStyle === 'detailed' ? 'detailed' : 'concise',
      outputMode: parsed.outputMode === 'chat' || parsed.outputMode === 'code' ? parsed.outputMode : DEFAULT_OUTPUT_MODE,
      themeMode:
        parsed.themeMode === 'system' ||
        parsed.themeMode === 'light' ||
        parsed.themeMode === 'dark'
          ? parsed.themeMode
          : defaultPreferences.themeMode,
      userBubbleColor: parsed.userBubbleColor === 'custom' ||
          (parsed.userBubbleColor && Object.hasOwn(userBubbleTints, parsed.userBubbleColor))
        ? parsed.userBubbleColor : 'accent',
      userBubbleCustomColor: typeof parsed.userBubbleCustomColor === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.userBubbleCustomColor)
        ? parsed.userBubbleCustomColor.toUpperCase() : defaultUserBubbleCustomColor,
      backgroundOpacity: opacity,
      vibrancy: Boolean(parsed.vibrancy),
      sidebarMode:
        parsed.sidebarMode === 'expanded' || parsed.sidebarMode === 'mini' || parsed.sidebarMode === 'hidden'
          ? parsed.sidebarMode
          : defaultPreferences.sidebarMode,
      sidebarWidth:
        typeof parsed.sidebarWidth === 'number'
          ? clampSidebarWidth(parsed.sidebarWidth)
          : defaultPreferences.sidebarWidth,
      codeBlockColorMode:
        parsed.codeBlockColorMode === 'theme' || parsed.codeBlockColorMode === 'bubble' || parsed.codeBlockColorMode === 'custom'
          ? parsed.codeBlockColorMode
          : defaultPreferences.codeBlockColorMode,
      codeBlockCustomColor:
        typeof parsed.codeBlockCustomColor === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.codeBlockCustomColor)
          ? parsed.codeBlockCustomColor.toUpperCase()
          : defaultPreferences.codeBlockCustomColor,
      modelThinkingOverrides:
        parsed.modelThinkingOverrides && typeof parsed.modelThinkingOverrides === 'object' && !Array.isArray(parsed.modelThinkingOverrides)
          ? Object.fromEntries(
              Object.entries(parsed.modelThinkingOverrides).filter(
                ([k, v]) => typeof k === 'string' && typeof v === 'string',
              ),
            )
          : {},
      mainSurfaceFeatures: {
        ...defaultMainSurfaceFeatures,
        ...(parsed.mainSurfaceFeatures && typeof parsed.mainSurfaceFeatures === 'object' ? parsed.mainSurfaceFeatures : {}),
      },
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
      completionNotifications: parsed.completionNotifications !== false,
      hiddenModelIds: Array.isArray(parsed.hiddenModelIds)
        ? parsed.hiddenModelIds.filter((id): id is string => typeof id === 'string')
        : [],
      disabledProviderIds: Array.isArray(parsed.disabledProviderIds)
        ? parsed.disabledProviderIds.filter(
            (id): id is string => typeof id === 'string',
          )
        : [],
    }
  } catch {
    return defaultPreferences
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

function modelCategory(model: EngineModelInfo, provider?: EngineProviderInfo) {
  const modelName = `${model.id ?? ''} ${model.name}`.toLowerCase()
  // 1. Always classify by the model's own brand first so OpenAI-compatible relays
  //    (e.g. providerID = "custom-openai") never hijack Qwen / DeepSeek / custom models into OpenAI.
  if (modelName.includes('deepseek')) return 'deepseek' as const
  if (modelName.includes('glm') || modelName.includes('zhipu')) return 'zhipu' as const
  if (modelName.includes('kimi') || modelName.includes('moonshot')) return 'kimi' as const
  if (modelName.includes('minimax')) return 'minimax' as const
  if (modelName.includes('claude') || modelName.includes('anthropic')) return 'anthropic' as const
  if (modelName.includes('gemini')) return 'google' as const
  if (
    modelName.includes('qwen') ||
    modelName.includes('qwq') ||
    modelName.includes('tongyi')
  ) {
    return 'aliyun' as const
  }
  if (
    /(?:^|[/\-_ ])(?:gpt|o1|o3|o4|chatgpt)(?:[-.\d]|$)/.test(modelName) ||
    modelName.includes('openai/')
  ) {
    return 'openai' as const
  }

  // 2. Fall back to provider metadata only when it is not a generic OpenAI-compatible protocol ID.
  const providerId = (provider?.id ?? model.providerID ?? '').toLowerCase()
  const providerName = (provider?.name ?? '').toLowerCase()
  const isGenericCompat =
    providerId.startsWith('custom-openai') ||
    providerName.includes('openai 兼容') ||
    providerName.includes('openai-compat') ||
    providerName.includes('openai compatible')
  const providerText = `${providerId} ${providerName}`

  if (providerText.includes('deepseek')) return 'deepseek' as const
  if (providerText.includes('zhipu') || providerText.includes('glm')) return 'zhipu' as const
  if (providerText.includes('kimi') || providerText.includes('moonshot')) return 'kimi' as const
  if (providerText.includes('minimax')) return 'minimax' as const
  if (providerText.includes('anthropic') || providerText.includes('claude')) return 'anthropic' as const
  if (providerText.includes('google') || providerText.includes('gemini')) return 'google' as const
  if (
    providerText.includes('alibaba') ||
    providerText.includes('aliyun') ||
    providerText.includes('qwen') ||
    providerText.includes('bailian') ||
    providerText.includes('dashscope')
  ) {
    return 'aliyun' as const
  }
  if (!isGenericCompat && providerText.includes('openai')) {
    return 'openai' as const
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
  const variants = Object.entries(model.variants).map(([id, variant]) => ({ id, label: variant.label ?? id }))
  const sortedOptions = normalizeThinkingOptions(category, variants)
  // Keep the existing model defaults when the newly available MAX is not requested.
  const preferredVariant = ['max', 'xhigh', 'high', 'medium', 'low'].find((id) => Object.hasOwn(model.variants, id)) ?? 'high'

  return {
    id: `${model.providerID}/${model.id}`,
    modelID: model.id,
    providerID: model.providerID,
    provider: provider?.name ?? model.providerID,
    category,
    name: model.name,
    description: modelDescription(model, category),
    thinkingOptions: sortedOptions,
    defaultThinkingId: sortedOptions.some(({ id }) => id === preferredVariant) ? preferredVariant : '',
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
      const directory = session.directory
      return {
        id: session.id,
        projectId:
          projectByPath.get(normalizeProjectPath(directory)) ??
          old?.projectId ??
          session.projectId,
        sidebarProjectId: session.sidebarProjectId,
        title: session.title?.trim() || old?.title || 'New chat',
        updatedAt: session.updatedAt,
        directory,
        worktree: session.worktree,
        pinned: session.pinned,
        messages: old?.messages ?? [],
        messagesLoaded: old?.messagesLoaded ?? false,
        busy: running.has(session.id) || session.busy,
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

const engineModes: Record<PermissionModeId, PermissionMode> = {
  plan: 'plan', ask: 'ask', auto: 'auto-edit', full: 'full-access',
}

interface AppState {
  engineStatus: EngineStatus
  engineVersion: string | null
  engineError: string | null
  modelsLoading: boolean
  sessionsLoading: boolean
  messagesLoading: boolean

  projects: Project[]
  sessions: ChatSession[]
  models: ModelOption[]
  permissionModes: typeof permissionModes
  githubStatus: GitHubStatus | null
  githubLoading: boolean
  githubStatusError: GitHubIssue | null
  pullRequests: PullRequestSummary[]
  pullRequestsProject: string | null
  pullRequestsError: GitHubIssue | null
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
  drafts: Record<string, ComposerDraft | undefined>
  draftEdits: Record<string, DraftEdit | undefined>
  queues: Record<string, QueuedMessage[] | undefined>
  pausedQueues: Record<string, boolean | undefined>
  creationKey: string | null
  sidebarGroupBy: GroupByMode
  sidebarRows: SidebarRows
  showPullRequests: boolean
  showSettledChats: boolean
  sidebarOpen: boolean
  sidebarMode: SidebarMode
  sidebarWidth: number
  rightPanelOpen: boolean
  searchOpen: boolean
  settingsMode: boolean
  settingsPage: SettingsPageId
  preferences: GeneralPreferences
  projectCreateOpen: boolean
  lastError: string | null

  initializeEngine: () => void
  retryEngine: () => Promise<void>
  refreshEngineData: () => Promise<void>
  refreshModels: (directory?: string) => Promise<void>
  refreshSessions: () => Promise<void>
  dismissError: () => void
  newChat: () => void
  newWorktreeChat: (project: Project, title: string) => Promise<void>
  addProjectDirectory: (directory: string, name?: string) => void
  chooseProjectDirectory: () => Promise<void>
  createProject: (name: string, parentDirectory: string) => Promise<void>
  openProjectCreate: () => void
  closeProjectCreate: () => void
  openSession: (sessionId: string) => Promise<void>
  goBack: () => void
  goForward: () => void
  updateDraft: (key: string, update: (draft: ComposerDraft) => ComposerDraft) => void
  submitDraft: (key: string) => void
  editUserMessage: (sessionId: string, messageId: string) => Promise<void>
  editQueuedMessage: (sessionId: string, messageId: string) => void
  cancelDraftEdit: (key: string) => void
  cancelQueuedMessage: (sessionId: string, messageId: string) => void
  prioritizeQueuedMessage: (sessionId: string, messageId: string) => void
  resumeQueue: (sessionId: string) => void
  openSourceFile: (sessionId: string, location: FileLocation) => Promise<void>
  abortGeneration: () => Promise<void>
  retryLastGeneration: () => Promise<void>
  resumeTurn: (sessionId: string, turnId: string) => Promise<void>
  retryStatuses: Record<string, Extract<EngineEvent, { type: 'retry-status' }> | undefined>
  deleteSession: (sessionId: string) => Promise<boolean>
  updateSession: (sessionId: string, patch: SessionUpdate) => Promise<boolean>
  reportError: (message: string) => void
  revertTurn: (sessionId: string, turnId: string) => Promise<boolean>
  replyPermission: (
    requestID: string,
    decision: 'once' | 'allow-session' | 'allow-project' | 'allow-directory' | 'reject',
  ) => Promise<void>
  handleEngineEvent: (event: EngineEvent) => void
  setSelectedProject: (projectId: string) => void
  setSelectedModel: (modelId: string) => void
  setSelectedThinkingLevel: (level: string) => void
  setGlobalDefaultThinking: (level: string) => void
  setModelThinkingOverride: (modelId: string, level: string | null) => void
  toggleFavoriteModel: (modelId: string) => void
  setPermissionMode: (mode: PermissionModeId) => void
  setDefaultPermissionMode: (mode: PermissionModeId) => void
  setDefaultModel: (modelId: string, thinkingId: string) => void
  toggleProviderEnabled: (providerId: string) => void
  hideModel: (modelId: string) => void
  restoreModel: (modelId: string) => void
  restoreAllHiddenModels: () => void
  removeProject: (projectId: string) => void
  refreshGitHubStatus: () => Promise<void>
  connectGitHub: (token: string) => Promise<void>
  disconnectGitHub: () => Promise<void>
  refreshPullRequests: () => Promise<void>
  openPullRequest: (url: string) => Promise<void>
  setSidebarGroupBy: (groupBy: GroupByMode) => void
  setSidebarRows: (rows: SidebarRows) => void
  setShowPullRequests: (show: boolean) => void
  setShowSettledChats: (show: boolean) => void
  toggleSidebar: () => void
  setSidebarMode: (mode: SidebarMode) => void
  setSidebarWidth: (width: number) => void
  cycleSidebarMode: () => void
  toggleRightPanel: () => void
  openSearch: () => void
  closeSearch: () => void
  openSettings: (page?: SettingsPageId) => void
  closeSettings: () => void
  setSettingsPage: (page: SettingsPageId) => void
  updatePreferences: (patch: Partial<GeneralPreferences>) => void
  computerRunState: {
    active: boolean
    tool?: string
    summary?: string
    startedAt?: number
    emergencyStopped: boolean
    lastStoppedAt?: number
  }
}

export const useAppStore = create<AppState>((set, get) => {
  let initialized = false
  let loadRevision = 0
  let catalogRevision = 0
  let sessionListRevision = 0
  let githubCredentialRevision = 0
  let pullRequestsRevision = 0
  let favoritesNeedDefaults = initialModelPreferences.favoriteModelIds === null
  const localized = (zh: string, en: string) => get().preferences.language === 'en' ? en : zh

  const selectModel = (selectedModelId: string, selectedThinkingLevel: string) => {
    set({ selectedModelId, selectedThinkingLevel })
    persistModelPreferences({ selectedModelId, selectedThinkingLevel })
  }

  const selectedGitHubProject = () => {
    const { projects, selectedProjectId } = get()
    return projects.find(({ id }) => id === selectedProjectId)?.path ?? null
  }

  async function updateGitHub(operation: (bridge: ZCodeBridge['github']) => Promise<GitHubStatus>) {
    const bridge = getDesktopBridge()?.github
    if (!bridge) throw new Error('[github:unavailable]')
    const status = await operation(bridge)
    githubCredentialRevision++
    set({ githubStatus: status, githubStatusError: null })
    if (get().showPullRequests) void get().refreshPullRequests()
  }

  const dispatching = new Set<string>()
  const deleting = new Set<string>()

  const queueEntry = (draft: ComposerDraft): QueuedMessage | undefined => {
    const state = get()
    const model = state.models.find((item) => item.id === state.selectedModelId)
    if (state.engineStatus !== 'online' || !model) return
    const thinkingSupported = modelSupportsThinking(model)
    const validThinking = thinkingSupported && model.thinkingOptions.some((o) => o.id === state.selectedThinkingLevel)
      ? state.selectedThinkingLevel
      : undefined
    return {
      id: crypto.randomUUID(), draft, modelName: model.name,
      options: {
        model: { providerID: model.providerID, id: model.modelID },
        ...(validThinking ? { thinking: validThinking } : {}),
        mode: engineModes[state.permissionMode],
        language: state.preferences.language,
        replyStyle: state.preferences.replyStyle,
        outputMode: state.preferences.outputMode,
      },
    }
  }

  const drainQueue = async (sessionId: string) => {
    const state = get()
    const session = state.sessions.find(({ id }) => id === sessionId)
    const entry = state.queues[sessionId]?.[0]
    if (!session || session.busy || !entry || state.engineStatus !== 'online' ||
        state.pausedQueues[sessionId] || state.draftEdits[sessionId]?.queueId === entry.id ||
        dispatching.has(sessionId) || deleting.has(sessionId)) return
    dispatching.add(sessionId)
    const turnId = crypto.randomUUID()
    const createdAt = Date.now()
    const { draft, options } = entry
    const user: ChatMessage = {
      id: entry.id, role: 'user', content: draft.text, createdAt, status: 'complete',
      pastes: draft.pastes, references: draft.references, skills: draft.skills, attachments: draft.files.map(({ name }) => name),
    }
    const assistant: ChatMessage = {
      id: turnId, role: 'assistant', content: '', createdAt, status: 'streaming', modelName: entry.modelName,
    }
    set((current) => ({
      sessions: current.sessions.map((item) => item.id === sessionId
        ? { ...item, busy: true, messages: [...item.messages, user, assistant], updatedAt: createdAt } : item),
      queues: { ...current.queues, [sessionId]: current.queues[sessionId]?.slice(1) },
      runningSessionIds: [...new Set([...current.runningSessionIds, sessionId])],
      pendingPermissions: { ...current.pendingPermissions, [sessionId]: [] },
      lastError: null,
    }))
    try {
      await getEngine().session.prompt(sessionId, { ...options, ...draft, messageId: entry.id, turnId })
    } catch (error) {
      const message = formatEngineError(error)
      if (get().sessions.some(({ id }) => id === sessionId)) {
        set((current) => ({
          lastError: current.activeSessionId === sessionId ? message : current.lastError,
          runningSessionIds: current.runningSessionIds.filter((id) => id !== sessionId),
          queues: { ...current.queues, [sessionId]: [{ ...entry, error: message }, ...(current.queues[sessionId] ?? emptyQueue)] },
          pausedQueues: { ...current.pausedQueues, [sessionId]: true },
          sessions: current.sessions.map((item) => item.id === sessionId
            ? { ...item, busy: false, messages: item.messages.filter(({ id }) => id !== entry.id && id !== turnId) } : item),
        }))
      }
    } finally {
      dispatching.delete(sessionId)
      if (!get().sessions.find(({ id }) => id === sessionId)?.busy) void drainQueue(sessionId)
    }
  }

  const appendToQueue = (sessionId: string, entry: QueuedMessage) => {
    set((state) => ({ queues: { ...state.queues, [sessionId]: [...(state.queues[sessionId] ?? emptyQueue), entry] } }))
    void drainQueue(sessionId)
  }

  const startSession = async (key: string, project: Project, entry: QueuedMessage) => {
    try {
      const created = await getEngine().session.create({
        projectId: project.id, directory: project.path, title: truncateTitle(draftPreview(entry.draft)),
      })
      sessionListRevision++
      set((current) => {
        const stillHere = !current.settingsMode && composerKey(current.activeSessionId, current.selectedProjectId) === key
        const sessions = [{ ...created, messages: [], messagesLoaded: true }, ...current.sessions.filter(({ id }) => id !== created.id)]
        if (!stillHere) return { sessions }
        const history = current.sessionHistory.slice(0, current.historyIndex + 1)
        if (history.at(-1) === null) history[history.length - 1] = created.id
        else history.push(created.id)
        return {
          sessions, activeSessionId: created.id, sessionHistory: history, historyIndex: history.length - 1,
          drafts: { ...current.drafts, [created.id]: current.drafts[key], [key]: undefined },
        }
      })
      appendToQueue(created.id, entry)
    } catch (error) {
      set((state) => ({
        lastError: formatEngineError(error),
        drafts: { ...state.drafts, [key]: state.drafts[key] ?? entry.draft },
      }))
    } finally {
      set({ creationKey: null })
    }
  }

  const editState = (state: AppState, key: string) => ({
    drafts: { ...state.drafts, [key]: state.draftEdits[key]?.previous },
    draftEdits: { ...state.draftEdits, [key]: undefined },
  })

  type TextDelta = Extract<EngineEvent, { type: 'text-delta' }>
  const textFrames = new Map<string, { event: TextDelta; text: string; until: number }>()
  let frame: number | undefined

  function clearTextFrames(sessionId: string, turnId?: string, flush = false) {
    for (const [key, value] of textFrames) {
      if (value.event.sessionId !== sessionId || (turnId && value.event.turnId !== turnId)) continue
      textFrames.delete(key)
      if (flush) applyActivity({ ...value.event, delta: value.text })
    }
    if (!textFrames.size && frame !== undefined) {
      window.cancelAnimationFrame(frame)
      frame = undefined
    }
  }

  function renderTextFrame(timestamp: number) {
    frame = undefined
    for (const [key, value] of textFrames) {
      const framesLeft = Math.max(1, Math.ceil((value.until - timestamp) / 16))
      let length = Math.max(16, Math.ceil(value.text.length / framesLeft))
      // Keep each revealed slice on a UTF-16 code point boundary.
      const tail = value.text.charCodeAt(length - 1)
      if (tail >= 0xd800 && tail <= 0xdbff) length++
      applyActivity({ ...value.event, delta: value.text.slice(0, length) })
      value.text = value.text.slice(length)
      if (!value.text) textFrames.delete(key)
    }
    if (textFrames.size) frame = window.requestAnimationFrame(renderTextFrame)
  }

  const bufferText = (event: TextDelta) => {
    const key = `${event.sessionId}:${event.turnId}:${event.partId}`
    const pending = textFrames.get(key)
    if (pending) pending.text += event.delta
    else textFrames.set(key, { event, text: event.delta, until: performance.now() + 80 })
    frame ??= window.requestAnimationFrame(renderTextFrame)
  }

  type ActivityEvent = Extract<EngineEvent, {
    type: 'reasoning-delta' | 'text-delta' | 'reasoning-end' | 'tool-start' | 'tool-end' | 'tool-output' | 'checkpoint-created' | 'checkpoint-reverted'
  }>
  function applyActivity(event: ActivityEvent) {
    const { sessionId, turnId } = event
    set((state) => ({
      sessions: state.sessions.map((session) => {
        if (session.id !== sessionId) return session
        const messages = [...session.messages]
        let index = messages.findIndex((item) => item.id === turnId)
        if (event.type === 'checkpoint-reverted') {
          return { ...session, messages: messages.map((item) => ({
            ...item, canResume: undefined, ...(item.id === turnId ? { checkpoint: 'reverted' as const } : {}),
          })) }
        }
        if (index < 0) {
          messages.push({
            id: turnId, role: 'assistant', content: '', status: 'streaming', createdAt: Date.now(),
            modelName: state.models.find((model) => model.id === state.selectedModelId)?.name,
          })
          index = messages.length - 1
        }
        const message = messages[index]
        const parts = [...(message.parts ?? [])]
        const completeReasoning = () => {
          for (const [partIndex, part] of parts.entries()) {
            if (part.type === 'reasoning' && !part.complete) parts[partIndex] = { ...part, complete: true }
          }
        }
        let checkpoint = message.checkpoint
        switch (event.type) {
          case 'reasoning-end': {
            const partIndex = parts.findIndex((part) => part.id === event.partId)
            const part = parts[partIndex]
            if (part?.type === 'reasoning') {
              parts[partIndex] = { ...part, complete: true, reasoningDurationMs: event.reasoningDurationMs }
            }
            break
          }
          case 'checkpoint-created': checkpoint = 'available'; break
          case 'text-delta':
          case 'reasoning-delta': {
            const partIndex = parts.findIndex((part) => part.id === event.partId)
            const current = parts[partIndex]
            let part: ChatMessagePart
            if (event.type === 'text-delta') {
              completeReasoning()
              part = { id: event.partId, type: 'text', text: (current?.type === 'text' ? current.text : '') + event.delta }
            } else {
              part = { id: event.partId, type: 'reasoning', text: (current?.type === 'reasoning' ? current.text : '') + event.delta, complete: false }
            }
            if (partIndex < 0) parts.push(part)
            else parts[partIndex] = part
            break
          }
          case 'tool-start':
          case 'tool-end': {
            completeReasoning()
            const partIndex = parts.findIndex((part) => part.id === event.part.id)
            if (partIndex < 0) parts.push(event.part)
            else parts[partIndex] = event.part
            break
          }
          case 'tool-output': {
            const partIndex = parts.findIndex((part) => part.id === event.partId)
            const part = parts[partIndex]
            if (part?.type === 'tool') {
              parts[partIndex] = { ...part, content: ((part.content ?? '') + event.content).slice(-64_000) }
            }
            break
          }
        }
        messages[index] = { ...message, parts, checkpoint }
        return { ...session, messages }
      }),
    }))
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
    const prefs = get().preferences
    const thinking =
      model.id === preferredID &&
      modelSupportsThinking(model) &&
      model.thinkingOptions.some((option) => option.id === preferredThinking)
        ? preferredThinking
        : resolveThinkingForModel(model, prefs)

    return { selectedModelId: model.id, selectedThinkingLevel: thinking }
  }

  const normalizeFavorites = (models: ModelOption[], selectedModelId: string) => {
    const current = get().favoriteModelIds
    const saved = favoritesNeedDefaults && current.length === 0 ? null : current
    return resolveFavoriteModels(models, selectedModelId, saved)
  }

  const loadSessionData = async (sessionId: string) => {
    if (get().sessions.find((session) => session.id === sessionId)?.messagesLoaded) return
    const revision = ++loadRevision
    set({ messagesLoading: true })
    try {
      const result = await getEngine().session.get(sessionId)
      if (revision !== loadRevision || get().activeSessionId !== sessionId) return
      set((state) => ({
        sessions: state.sessions.map((session) => {
          if (session.id !== sessionId || session.messagesLoaded) return session
          const live = new Map(session.messages.map((message) => [message.id, message]))
          const messages = result.messages.map((message) => live.get(message.id) ?? message)
          const known = new Set(messages.map((message) => message.id))
          messages.push(...session.messages.filter((message) => !known.has(message.id)))
          return { ...session, messages, messagesLoaded: true }
        }),
        pendingPermissions: {
          ...state.pendingPermissions,
          [sessionId]: state.pendingPermissions[sessionId] ?? result.permissions,
        },
      }))
    } catch (error) {
      if (revision === loadRevision) set({ lastError: formatEngineError(error) })
    } finally {
      if (revision === loadRevision && get().activeSessionId === sessionId) set({ messagesLoading: false })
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

  return {
    engineStatus: typeof window !== 'undefined' && window.zEngine ? 'checking' : 'offline',
    computerRunState: { active: false, emergencyStopped: false },
    engineVersion: null,
    engineError: null,
    modelsLoading: false,
    sessionsLoading: false,
    messagesLoading: false,

    projects: initialProjects,
    sessions: [],
    models: [],
    permissionModes,
    githubStatus: null,
    githubLoading: false,
    githubStatusError: null,
    pullRequests: [],
    pullRequestsProject: null,
    pullRequestsError: null,
    pullRequestsLoading: false,
    activeSessionId: null,
    sessionHistory: [null],
    historyIndex: 0,
    selectedProjectId: initialProjects[0]?.id ?? '',
    selectedModelId: initialModelPreferences.selectedModelId,
    selectedThinkingLevel: initialModelPreferences.selectedThinkingLevel ?? '',
    favoriteModelIds: initialModelPreferences.favoriteModelIds ?? [],
    permissionMode: initialPreferences.defaultPermissionMode,
    runningSessionIds: [],
    pendingPermissions: {},
    retryStatuses: {},
    drafts: {},
    draftEdits: {},
    queues: {},
    pausedQueues: {},
    creationKey: null,
    sidebarGroupBy: initialPreferences.sidebarGroupBy,
    sidebarRows: initialPreferences.sidebarRows,
    showPullRequests: initialPreferences.showPullRequests,
    showSettledChats: true,
    sidebarOpen: initialPreferences.sidebarMode !== 'hidden',
    sidebarMode: initialPreferences.sidebarMode,
    sidebarWidth: initialPreferences.sidebarWidth,
    rightPanelOpen: false,
    searchOpen: false,
    settingsMode: false,
    settingsPage: 'general',
    preferences: initialPreferences,
    projectCreateOpen: false,
    lastError: null,

    initializeEngine: () => {
      if (initialized || typeof window === 'undefined' || !window.zEngine) return
      initialized = true
      getEngine().onEvent((event) => get().handleEngineEvent(event))
      void (async () => {
        const preferences = get().preferences
        try {
          const { data } = await localConfigApi.read()
          const saved = data.preferences as Partial<GeneralPreferences> | undefined
          if (saved && get().preferences === preferences) {
            const restored = { ...preferences }
            if (typeof saved.defaultModelId === 'string') restored.defaultModelId = saved.defaultModelId
            if (typeof saved.defaultThinkingId === 'string') restored.defaultThinkingId = saved.defaultThinkingId
            if (saved.defaultPermissionMode && Object.hasOwn(engineModes, saved.defaultPermissionMode)) restored.defaultPermissionMode = saved.defaultPermissionMode
            if (typeof saved.completionNotifications === 'boolean') restored.completionNotifications = saved.completionNotifications
            set({ preferences: restored, permissionMode: restored.defaultPermissionMode })
          }
        } catch (error) {
          set({ lastError: formatEngineError(error) })
        }
        await get().retryEngine()
      })()
    },

    retryEngine: async () => {
      if (get().engineStatus === 'offline') set({ engineStatus: 'checking', engineError: null })
      try {
        const status = await getEngine().status()
        set({ engineStatus: 'online', engineVersion: status.version, engineError: null })
        await get().refreshEngineData()
      } catch (error) {
        set({ engineStatus: 'offline', engineError: formatEngineError(error) })
      }
    },

    refreshEngineData: async () => {
      set({ sessionsLoading: true })
      try {
        await Promise.all([get().refreshModels(), get().refreshSessions()])
      } finally {
        set({ sessionsLoading: false })
      }
    },

    refreshModels: async () => {
      const revision = ++catalogRevision
      set({ modelsLoading: true })
      try {
        const catalog = await getEngine().providers.catalog()
        if (revision !== catalogRevision) return
        const models = catalog.models.map((model) => normaliseModel(model, catalog.providers))
        const state = get()
        const visible = models.filter((model) => (
          !state.preferences.hiddenModelIds.includes(model.id) &&
          !state.preferences.disabledProviderIds.includes(model.providerID)
        ))
        const selection = selectAvailableModel(
          visible, state.selectedModelId || state.preferences.defaultModelId, catalog.defaultModel,
          state.selectedThinkingLevel,
        )
        persistModelPreferences(selection)
        set({ models, ...selection, favoriteModelIds: normalizeFavorites(visible, selection.selectedModelId) })
      } catch (error) {
        if (revision === catalogRevision) set({ lastError: formatEngineError(error) })
      } finally {
        if (revision === catalogRevision) set({ modelsLoading: false })
      }
    },

    refreshSessions: async () => {
      const revision = ++sessionListRevision
      try {
        const raw = await getEngine().session.list()
        if (revision !== sessionListRevision) return
        set((state) => {
          const runningSessionIds = [...new Set([...state.runningSessionIds, ...raw.filter(({ busy }) => busy).map(({ id }) => id)])]
          const sessions = normaliseSessions(raw, state.sessions, runningSessionIds, state.projects)
          if (deleting.size > 0) {
            const listed = new Set(sessions.map(({ id }) => id))
            const pending = state.sessions.filter(({ id }) => deleting.has(id) && !listed.has(id))
            sessions.push(...pending)
            sessions.sort((a, b) => b.updatedAt - a.updatedAt)
          }
          return { runningSessionIds, sessions }
        })
      } catch (error) {
        if (revision === sessionListRevision) set({ lastError: formatEngineError(error) })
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

    newWorktreeChat: async (project, title) => {
      if (get().creationKey) return
      set({ creationKey: 'worktree:' + project.id, lastError: null })
      try {
        const created = await getEngine().session.create({ projectId: project.id, directory: project.path, title, isolate: true })
        sessionListRevision++
        set((state) => ({ sessions: [{ ...created, messages: [], messagesLoaded: true },
          ...state.sessions.filter(({ id }) => id !== created.id)] }))
        navigateToSession(created.id, true)
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      } finally {
        set({ creationKey: null })
      }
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

    updateDraft: (key, update) => set((state) => ({
      drafts: { ...state.drafts, [key]: update(state.drafts[key] ?? emptyDraft) },
    })),

    submitDraft: (key) => {
      const state = get()
      const id = state.activeSessionId
      const project = state.projects.find((item) => item.id === state.selectedProjectId)
      const draft = state.drafts[key] ?? emptyDraft
      if (key !== composerKey(id, state.selectedProjectId) || !hasDraftContent(draft)) return
      if (draft.text.length + draft.pastes.reduce((length, paste) => length + paste.text.length, 0) > MAX_PROMPT_LENGTH) {
        set({ lastError: translate(state.preferences.language, 'composer.messageTooLong') })
        return
      }
      const queueId = state.draftEdits[key]?.queueId
      if (id && queueId) {
        set((current) => ({
          ...editState(current, key),
          queues: {
            ...current.queues,
            [id]: current.queues[id]?.map((entry) => entry.id === queueId ? { ...entry, draft, error: undefined } : entry),
          },
        }))
        void drainQueue(id)
        return
      }
      if (!id && (!project || state.creationKey)) return
      const entry = queueEntry(draft)
      if (!entry) return
      set((current) => ({ ...editState(current, key), ...(id ? {} : { creationKey: key }) }))
      if (id) appendToQueue(id, entry)
      else if (project) void startSession(key, project, entry)
    },

    editUserMessage: async (sessionId, messageId) => {
      try {
        const draft = normalizeDraft(await getEngine().session.draft(sessionId, messageId))
        const state = get()
        if (state.activeSessionId !== sessionId || state.draftEdits[sessionId]) return
        set({
          drafts: { ...state.drafts, [sessionId]: draft },
          draftEdits: { ...state.draftEdits, [sessionId]: { previous: state.drafts[sessionId] ?? emptyDraft } },
        })
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    editQueuedMessage: (sessionId, messageId) => {
      const state = get()
      const entry = state.queues[sessionId]?.find(({ id }) => id === messageId)
      if (!entry || state.activeSessionId !== sessionId || state.draftEdits[sessionId]) return
      set({
        drafts: { ...state.drafts, [sessionId]: entry.draft },
        draftEdits: { ...state.draftEdits, [sessionId]: { previous: state.drafts[sessionId] ?? emptyDraft, queueId: messageId } },
      })
    },

    cancelDraftEdit: (key) => {
      if (!get().draftEdits[key]) return
      set((state) => editState(state, key))
      void drainQueue(key)
    },

    cancelQueuedMessage: (sessionId, messageId) => {
      set((state) => {
        const queue = state.queues[sessionId]?.filter(({ id }) => id !== messageId)
        return {
          ...(state.draftEdits[sessionId]?.queueId === messageId ? editState(state, sessionId) : {}),
          queues: { ...state.queues, [sessionId]: queue },
          pausedQueues: { ...state.pausedQueues, [sessionId]: Boolean(queue?.length && state.pausedQueues[sessionId]) },
        }
      })
      void drainQueue(sessionId)
    },

    prioritizeQueuedMessage: (sessionId, messageId) => {
      const state = get()
      const queue = state.queues[sessionId]
      const entry = queue?.find(({ id }) => id === messageId)
      if (!queue || !entry) return
      set({ queues: { ...state.queues, [sessionId]: [entry, ...queue.filter(({ id }) => id !== messageId)] } })
      void drainQueue(sessionId)
    },

    resumeQueue: (sessionId) => {
      set((state) => ({ pausedQueues: { ...state.pausedQueues, [sessionId]: false } }))
      void drainQueue(sessionId)
    },

    openSourceFile: async (sessionId, location) => {
      try {
        await getEngine().workspace.openFile(sessionId, location, get().preferences.defaultEditor)
      } catch (error) {
        const message = translate(get().preferences.language, 'markdown.openFailed', { location: `${location.path}:${location.line}` })
        set({ lastError: `${message} ${formatEngineError(error)}` })
      }
    },

    abortGeneration: async () => {
      const id = get().activeSessionId
      if (!id) return
      clearTextFrames(id, undefined, true)
      try {
        await getEngine().session.abort(id)
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    retryLastGeneration: async () => {
      const state = get()
      const session = state.sessions.find((item) => item.id === state.activeSessionId)
      const user = session?.messages.findLast((message) => message.role === 'user')
      if (!session || !user || session.busy) return
      try {
        const draft = normalizeDraft(await getEngine().session.draft(session.id, user.id))
        const entry = queueEntry(draft)
        if (!entry || !get().sessions.some(({ id }) => id === session.id) || deleting.has(session.id)) return
        set((current) => ({
          queues: { ...current.queues, [session.id]: [entry, ...(current.queues[session.id] ?? emptyQueue)] },
          pausedQueues: { ...current.pausedQueues, [session.id]: false },
        }))
        void drainQueue(session.id)
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    resumeTurn: async (sessionId, turnId) => {
      const state = get()
      const session = state.sessions.find(({ id }) => id === sessionId)
      const latest = session?.messages.at(-1)
      if (!session || session.busy || dispatching.has(sessionId) || deleting.has(sessionId) || !latest?.canResume || latest.id !== turnId) return
      dispatching.add(sessionId)
      try {
        const selected = state.models.find(({ id }) => id === state.selectedModelId)
        await getEngine().session.resume(sessionId, turnId, engineModes[state.permissionMode], state.preferences.language,
          selected ? { providerID: selected.providerID, id: selected.modelID } : undefined)
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      } finally {
        dispatching.delete(sessionId)
        if (!get().sessions.find(({ id }) => id === sessionId)?.busy) void drainQueue(sessionId)
      }
    },

    reportError: (message) => set({ lastError: message }),
    updateSession: async (sessionId, patch) => {
      try {
        const updated = await getEngine().session.update(sessionId, patch)
        sessionListRevision++
        set((state) => ({ sessions: state.sessions.map((session) => session.id === sessionId
          ? { ...session, title: updated.title, pinned: updated.pinned, sidebarProjectId: updated.sidebarProjectId } : session) }))
        return true
      } catch (error) {
        set({ lastError: formatEngineError(error) })
        return false
      }
    },

    deleteSession: async (sessionId) => {
      const state = get()
      const session = state.sessions.find((item) => item.id === sessionId)
      if (!session || deleting.has(sessionId)) return false
      deleting.add(sessionId)
      try {
        await getEngine().session.delete(sessionId)
      } catch (error) {
        sessionListRevision++
        deleting.delete(sessionId)
        set({ lastError: formatEngineError(error) })
        void drainQueue(sessionId)
        return false
      }
      clearTextFrames(sessionId)
      sessionListRevision++
      set((current) => {
        const wasActive = current.activeSessionId === sessionId
        const sessions = current.sessions.filter((item) => item.id !== sessionId)
        const runningSessionIds = current.runningSessionIds.filter(
          (id) => id !== sessionId,
        )
        const pendingPermissions = { ...current.pendingPermissions }
        delete pendingPermissions[sessionId]
        let sessionHistory = current.sessionHistory.filter(
          (id) => id !== sessionId,
        )
        let historyIndex = Math.min(
          current.historyIndex,
          Math.max(0, sessionHistory.length - 1),
        )
        if (wasActive) {
          sessionHistory = [null]
          historyIndex = 0
        } else if (sessionHistory.length === 0) {
          sessionHistory = [null]
          historyIndex = 0
        }
        return {
          sessions,
          drafts: { ...current.drafts, [sessionId]: undefined },
          draftEdits: { ...current.draftEdits, [sessionId]: undefined },
          queues: { ...current.queues, [sessionId]: undefined },
          pausedQueues: { ...current.pausedQueues, [sessionId]: undefined },
          runningSessionIds,
          pendingPermissions,
          sessionHistory,
          historyIndex,
          activeSessionId: wasActive ? null : current.activeSessionId,
          messagesLoading: false,
          lastError: null,
        }
      })
      deleting.delete(sessionId)
      return true
    },

    revertTurn: async (sessionId, turnId) => {
      try {
        await getEngine().session.revertTurn(sessionId, turnId, get().preferences.language)
        return true
      } catch (error) {
        set({ lastError: formatEngineError(error) })
        return false
      }
    },

    replyPermission: async (requestId, decision) => {
      const sessionId = get().activeSessionId
      if (!sessionId) return
      try {
        const accepted = await getEngine().session.replyApproval(sessionId, requestId, decision === 'once' ? 'allow' : decision)
        if (!accepted) return
        set((current) => ({
          pendingPermissions: {
            ...current.pendingPermissions,
            [sessionId]: (current.pendingPermissions[sessionId] ?? []).filter((item) => item.id !== requestId),
          },
        }))
      } catch (error) {
        set({ lastError: formatEngineError(error) })
      }
    },

    handleEngineEvent: (event) => {
      if (event.type === 'computer-state') {
        set({ computerRunState: event.state })
        return
      }
      if (event.type === 'token-usage' || event.type === 'ecosystem-change' || event.type === 'hook-event') return
      const { sessionId, turnId } = event
      if (event.type === 'retry-status') {
        set((state) => ({ retryStatuses: { ...state.retryStatuses, [sessionId]: event.retry ? event : undefined } }))
        return
      }
      if (event.type === 'attempt-reset' || event.type === 'turn-resumed') {
        clearTextFrames(sessionId, turnId, event.type === 'attempt-reset')
        set((state) => ({
          ...(event.type === 'turn-resumed' ? { runningSessionIds: [...new Set([...state.runningSessionIds, sessionId])], lastError: null } : {}),
          sessions: state.sessions.map((session) => session.id !== sessionId ? session : {
            ...session,
            ...(event.type === 'turn-resumed' ? { busy: true, updatedAt: Date.now() } : {}),
            messages: session.messages.map((message) => message.id !== turnId ? message : event.type === 'turn-resumed'
              ? event.message : { ...message, parts: message.parts?.filter(({ id }) => !event.partIds.includes(id)) }),
          }),
        }))
        return
      }
      if (event.type === 'approval-request') {
        set((state) => ({
          pendingPermissions: {
            ...state.pendingPermissions,
            [sessionId]: [...(state.pendingPermissions[sessionId] ?? []).filter(({ id }) => id !== event.request.id), event.request],
          },
        }))
        return
      }
      if (event.type === 'turn-finish' || event.type === 'turn-aborted' || event.type === 'turn-error') {
        clearTextFrames(sessionId, turnId)
        sessionListRevision++
        set((state) => ({
          retryStatuses: { ...state.retryStatuses, [sessionId]: undefined },
          pausedQueues: event.type === 'turn-finish' && state.pausedQueues[sessionId]
            ? { ...state.pausedQueues, [sessionId]: false }
            : !state.queues[sessionId]?.length ? state.pausedQueues : { ...state.pausedQueues, [sessionId]: event.type !== 'turn-finish' },
          runningSessionIds: state.runningSessionIds.filter((id) => id !== sessionId),
          pendingPermissions: { ...state.pendingPermissions, [sessionId]: [] },
          sessions: state.sessions.map((session) => {
            if (session.id !== sessionId) return session
            const messages = [...session.messages]
            const index = messages.findIndex((item) => item.id === turnId)
            if (index < 0) messages.push(event.message)
            else messages[index] = event.message
            return { ...session, busy: false, updatedAt: Date.now(), messages }
          }),
          ...(event.type === 'turn-error' && state.activeSessionId === sessionId
            ? { lastError: localized(event.error.zh, event.error.en) } : {}),
        }))
        if (event.type === 'turn-finish') void drainQueue(sessionId)
        return
      }

      if (event.type === 'text-delta') {
        bufferText(event)
        return
      }
      clearTextFrames(sessionId, turnId, true)
      applyActivity(event)
    },

    setSelectedProject: (projectId) => {
      const project = get().projects.find((item) => item.id === projectId)
      set({ selectedProjectId: projectId })
      if (project) void get().refreshModels(project.path)
    },

    setSelectedModel: (modelId) => {
      const model = get().models.find((item) => item.id === modelId)
      if (
        !model ||
        get().preferences.hiddenModelIds.includes(modelId) ||
        get().preferences.disabledProviderIds.includes(model.providerID)
      ) {
        return
      }
      selectModel(model.id, resolveThinkingForModel(model, get().preferences))
    },

    setSelectedThinkingLevel: (level) => {
      const { models, selectedModelId } = get()
      if (models.find(({ id }) => id === selectedModelId)?.thinkingOptions.some(({ id }) => id === level)) {
        selectModel(selectedModelId, level)
      }
    },

    setGlobalDefaultThinking: (level) => {
      get().updatePreferences({ defaultThinkingId: level })
      const state = get()
      const current = state.models.find((m) => m.id === state.selectedModelId)
      const override = current && state.preferences.modelThinkingOverrides?.[current.id]
      if (current && !current.thinkingOptions.some(({ id }) => id === override)) {
        selectModel(current.id, resolveThinkingForModel(current, state.preferences))
      }
    },

    setModelThinkingOverride: (modelId, level) => {
      const currentOverrides = { ...(get().preferences.modelThinkingOverrides ?? {}) }
      if (!level) delete currentOverrides[modelId]
      else currentOverrides[modelId] = level
      get().updatePreferences({ modelThinkingOverrides: currentOverrides })
      const state = get()
      if (state.selectedModelId === modelId) {
        const model = state.models.find((m) => m.id === modelId)
        if (model) selectModel(model.id, resolveThinkingForModel(model, state.preferences))
      }
    },

    toggleFavoriteModel: (modelId) => {
      const state = get()
      const favoriteModelIds = state.favoriteModelIds.includes(modelId)
        ? state.favoriteModelIds.filter((id) => id !== modelId)
        : [...state.favoriteModelIds, modelId]
      favoritesNeedDefaults = false
      set({ favoriteModelIds })
      persistModelPreferences({ favoriteModelIds })
    },

    setPermissionMode: (mode) => set({ permissionMode: mode }),

    setDefaultPermissionMode: (mode) => {
      set({ permissionMode: mode })
      get().updatePreferences({ defaultPermissionMode: mode })
    },

    setDefaultModel: (modelId, thinkingId) => {
      const model = get().models.find((item) => item.id === modelId)
      if (
        !model ||
        get().preferences.disabledProviderIds.includes(model.providerID) ||
        get().preferences.hiddenModelIds.includes(model.id)
      ) {
        return
      }
      const defaultThinkingId = model.thinkingOptions.some(({ id }) => id === thinkingId) ? thinkingId : model.defaultThinkingId
      get().updatePreferences({ defaultModelId: model.id, defaultThinkingId })
      selectModel(model.id, resolveThinkingForModel(model, get().preferences))
    },

    toggleProviderEnabled: (providerId) => {
      const state = get()
      const disabled = state.preferences.disabledProviderIds.includes(providerId)
      const disabledProviderIds = disabled
        ? state.preferences.disabledProviderIds.filter((id) => id !== providerId)
        : [...state.preferences.disabledProviderIds, providerId]
      const nextModels = state.models.filter(
        (model) => !disabledProviderIds.includes(model.providerID),
      )
      const selectedWasDisabled =
        Boolean(state.selectedModelId) &&
        disabledProviderIds.includes(
          state.models.find((model) => model.id === state.selectedModelId)?.providerID ??
            '',
        )
      const nextSelected = selectedWasDisabled
        ? nextModels.find(
            (model) => !state.preferences.hiddenModelIds.includes(model.id),
          )
        : undefined
      get().updatePreferences({ disabledProviderIds })
      if (nextSelected) {
        selectModel(nextSelected.id, nextSelected.defaultThinkingId)
      } else if (selectedWasDisabled) {
        selectModel('', '')
      }
    },

    hideModel: (modelId) => {
      const state = get()
      if (state.preferences.hiddenModelIds.includes(modelId)) return
      const hiddenModelIds = [...state.preferences.hiddenModelIds, modelId]
      const wasSelected = state.selectedModelId === modelId
      const wasDefault = state.preferences.defaultModelId === modelId
      const next = state.models.find(
        (model) =>
          model.id !== modelId &&
          !hiddenModelIds.includes(model.id) &&
          !state.preferences.disabledProviderIds.includes(model.providerID),
      )
      if (wasSelected && next) {
        selectModel(next.id, next.defaultThinkingId)
      } else if (wasSelected) {
        selectModel('', '')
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
        const model = get().models.find(
          (item) =>
            item.id === modelId &&
            !get().preferences.disabledProviderIds.includes(item.providerID),
        )
        if (model) {
          selectModel(model.id, model.defaultThinkingId)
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
      if (removedSelected) persistModelPreferences({ selectedModelId: '' })
      void get().refreshModels()
    },

    refreshGitHubStatus: async () => {
      const bridge = getDesktopBridge()?.github
      if (!bridge) {
        set({ githubStatusError: 'unavailable', githubLoading: false })
        return
      }
      if (get().githubLoading) return
      const revision = githubCredentialRevision
      set({ githubLoading: true, githubStatusError: null })
      try {
        const status = await bridge.status()
        set(({ githubStatus }) => ({
          githubStatus: revision === githubCredentialRevision || !githubStatus ? status : {
            ...githubStatus,
            ghInstalled: status.ghInstalled,
            ghAuthenticated: status.ghAuthenticated,
            ghError: status.ghError,
          },
          githubLoading: false,
        }))
      } catch (error) {
        set({
          githubLoading: false,
          ...(revision === githubCredentialRevision ? { githubStatusError: githubIssue(error) } : {}),
        })
      }
    },

    connectGitHub: (token) => updateGitHub((bridge) => bridge.connect(token)),

    disconnectGitHub: () => updateGitHub((bridge) => bridge.disconnect()),

    refreshPullRequests: async () => {
      const bridge = getDesktopBridge()?.github
      const directory = selectedGitHubProject()
      const revision = ++pullRequestsRevision
      const current = () => revision === pullRequestsRevision && directory === selectedGitHubProject()
      set({
        pullRequests: [], pullRequestsProject: directory,
        pullRequestsLoading: Boolean(bridge && directory),
        pullRequestsError: !directory ? 'project-required' : !bridge ? 'unavailable' : null,
      })
      if (!bridge || !directory) return
      try {
        const pullRequests = await bridge.pullRequests(directory)
        if (current()) set({ pullRequests, pullRequestsLoading: false })
      } catch (error) {
        if (current()) set({ pullRequestsError: githubIssue(error), pullRequestsLoading: false })
      }
    },

    openPullRequest: async (url) => {
      try {
        await getDesktopBridge()?.openExternal(url)
      } catch (error) {
        set({ lastError: translate(get().preferences.language, githubIssueKey(githubIssue(error))) })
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
    toggleSidebar: () => {
      const current = get().sidebarMode
      const next: SidebarMode = current === 'hidden' ? 'expanded' : 'hidden'
      set({ sidebarMode: next, sidebarOpen: next !== 'hidden' })
      get().updatePreferences({ sidebarMode: next })
    },
    setSidebarMode: (mode) => {
      set({ sidebarMode: mode, sidebarOpen: mode !== 'hidden' })
      get().updatePreferences({ sidebarMode: mode })
    },
    setSidebarWidth: (width) => {
      const clamped = clampSidebarWidth(width)
      set({ sidebarWidth: clamped })
      get().updatePreferences({ sidebarWidth: clamped })
    },
    cycleSidebarMode: () => {
      const current = get().sidebarMode
      const next: SidebarMode = current === 'expanded' ? 'mini' : current === 'mini' ? 'hidden' : 'expanded'
      set({ sidebarMode: next, sidebarOpen: next !== 'hidden' })
      get().updatePreferences({ sidebarMode: next })
    },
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
      const enginePreferences = Object.fromEntries(Object.entries(patch).filter(([key]) => (
        ['defaultPermissionMode', 'defaultModelId', 'defaultThinkingId', 'completionNotifications', 'language'].includes(key)
      )))
      if (window.zEngine && Object.keys(enginePreferences).length) {
        void localConfigApi.update({ preferences: enginePreferences }).catch((error) => set({ lastError: formatEngineError(error) }))
      }
    },
  }
})
