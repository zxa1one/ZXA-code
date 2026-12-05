export type MessageRole = 'user' | 'assistant'
export type MessageStatus = 'streaming' | 'complete' | 'error'
export type PermissionModeId = 'ask' | 'auto' | 'plan' | 'full'

export type GroupByMode = 'status' | 'project' | 'date' | 'none' | 'running'
export type SidebarRows = 'one-line' | 'two-lines'

export type ModelProviderId =
  | 'aliyun'
  | 'deepseek'
  | 'zhipu'
  | 'kimi'
  | 'minimax'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'custom'

export type SettingsPageId =
  | 'general'
  | 'appearance'
  | 'keyboard'
  | 'providers'
  | 'models'
  | 'permissions'
  | 'mcp-skills'
  | 'projects'
  | 'github'
  | 'data-engine'

export type EditorId = 'vscode' | 'cursor' | 'zed' | 'xcode' | 'system'
export type StartupBehavior = 'restore' | 'new'
export type TimeFormat = '24h' | '12h'
export type EngineStatus = 'checking' | 'online' | 'offline'
export type Language = 'zh-CN' | 'en'
export type ThemeMode = 'system' | 'light' | 'dark'
export type FontScale = 'compact' | 'standard' | 'comfortable' | 'large'
export type RadiusStyle = 'sharp' | 'standard' | 'rounded'
export type ChatWidth = 'compact' | 'standard' | 'wide'
export type MotionPreference = 'full' | 'reduced'

export interface GeneralPreferences {
  defaultEditor: EditorId
  startupBehavior: StartupBehavior
  timeFormat: TimeFormat
  language: Language
  defaultPermissionMode: PermissionModeId
  defaultModelId: string
  defaultThinkingId: string
  sidebarGroupBy: GroupByMode
  sidebarRows: SidebarRows
  showPullRequests: boolean
  showInMenuBar: boolean
  confirmFileChanges: boolean
  confirmCommands: boolean
  confirmDestructiveActions: boolean
  themeMode: ThemeMode
  accentColor: string
  backgroundOpacity: number
  vibrancy: boolean
  fontScale: FontScale
  radiusStyle: RadiusStyle
  chatWidth: ChatWidth
  motionPreference: MotionPreference
  showChatDino: boolean
  hiddenModelIds: string[]
}

export interface AliyunProviderConfig {
  /** Transient form value. The key is written to the local engine credential store, never to localStorage. */
  apiKey: string
  baseUrlMode: 'cn' | 'intl' | 'custom'
  customBaseUrl: string
  modelIds: string[]
}

export interface ThinkingOption {
  id: string
  label: string
}

export type ChatMessagePart =
  | { id: string; type: 'text'; text: string }
  | { id: string; type: 'reasoning'; text: string; complete: boolean }
  | {
      id: string
      type: 'tool'
      toolCallId: string
      name: string
      status: 'streaming' | 'running' | 'completed' | 'error'
      input?: string | Record<string, unknown>
      content?: string
      error?: string
    }
  | { id: string; type: 'error'; message: string }

export interface ChatMessage {
  id: string
  role: MessageRole
  content: string
  createdAt: number
  status: MessageStatus
  attachments?: string[]
  parts?: ChatMessagePart[]
  modelName?: string
}

export interface ChatSession {
  id: string
  projectId: string
  title: string
  updatedAt: number
  directory: string
  messages: ChatMessage[]
  messagesLoaded: boolean
  busy: boolean
}

export interface Project {
  id: string
  name: string
  path: string
  branch: string
}

export interface GitHubStatus {
  connected: boolean
  source: 'gh' | 'pat' | null
  login: string | null
  name: string | null
  avatarUrl: string | null
  ghInstalled: boolean
  ghAuthenticated: boolean
  patPresent: boolean
}

export interface PullRequestSummary {
  number: number
  title: string
  branch: string
  url: string
  draft: boolean
}

export interface ModelProvider {
  id: ModelProviderId
  name: string
  description: string
}

export interface ModelOption {
  /** Unique UI key: `${providerID}/${modelID}`. */
  id: string
  modelID: string
  providerID: string
  provider: string
  category: ModelProviderId
  name: string
  description: string
  thinkingOptions: ThinkingOption[]
  defaultThinkingId: string
  contextLimit?: number
  supportsTools?: boolean
  supportsImages?: boolean
}

export interface PermissionOption {
  id: PermissionModeId
  name: string
  description: string
}

export interface PendingPermission {
  id: string
  sessionID: string
  action: string
  resources: string[]
  save?: string[]
  message?: string
  createdAt: number
}