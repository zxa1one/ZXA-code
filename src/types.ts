import type { ChatMessage, EditorId, ReplyStyle } from '../electron/engine/contracts'
import type { OutputModeSetting } from '../electron/engine/outputStyle'
import type { ThemePaletteId } from './data/themePalettes'
export type { ChatMessage, ChatMessagePart, EditorId, PendingPermission, ReplyStyle } from '../electron/engine/contracts'

export type PermissionModeId = 'ask' | 'auto' | 'plan' | 'full'

export type GroupByMode = 'status' | 'project' | 'date' | 'none' | 'running'
export type SidebarRows = 'one-line' | 'two-lines'
export type SidebarMode = 'expanded' | 'mini' | 'hidden'
export type CodeBlockColorMode = 'theme' | 'bubble' | 'custom'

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
  | 'computer'
  | 'extensions'
  | 'mcp-skills'
  | 'subagents'
  | 'knowledge'
  | 'projects'
  | 'github'
  | 'data-engine'
  | 'privacy'
  | 'about'

export interface MainSurfaceFeatures {
  extensions: boolean
  mcp: boolean
  skills: boolean
  hooks: boolean
  subagents: boolean
  knowledge: boolean
  github: boolean
  tokenStats: boolean
  taskMonitor: boolean
}

export type StartupBehavior = 'restore' | 'new'
export type TimeFormat = '24h' | '12h'
export type EngineStatus = 'checking' | 'online' | 'offline'
export type Language = 'zh-CN' | 'en'
export type UserBubbleColor = 'accent' | 'green' | 'blue' | 'gray' | 'custom'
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
  replyStyle: ReplyStyle
  outputMode: OutputModeSetting
  defaultPermissionMode: PermissionModeId
  defaultModelId: string
  defaultThinkingId: string
  sidebarGroupBy: GroupByMode
  sidebarRows: SidebarRows
  sidebarMode: SidebarMode
  sidebarWidth: number
  codeBlockColorMode: CodeBlockColorMode
  codeBlockCustomColor: string
  modelThinkingOverrides: Record<string, string>
  showPullRequests: boolean
  showInMenuBar: boolean
  completionNotifications: boolean
  confirmFileChanges: boolean
  confirmCommands: boolean
  confirmDestructiveActions: boolean
  themeMode: ThemeMode
  themePalette: ThemePaletteId
  accentColor: string
  userBubbleColor: UserBubbleColor
  userBubbleCustomColor: string
  backgroundOpacity: number
  vibrancy: boolean
  fontScale: FontScale
  radiusStyle: RadiusStyle
  chatWidth: ChatWidth
  motionPreference: MotionPreference
  showChatDino: boolean
  hiddenModelIds: string[]
  disabledProviderIds: string[]
  mainSurfaceFeatures: MainSurfaceFeatures
}

export interface ThinkingOption {
  id: string
  label: string
}

export interface ChatSession {
  id: string
  projectId: string
  sidebarProjectId?: string
  title: string
  updatedAt: number
  directory: string
  worktree?: { branch: string; source: string }
  messages: ChatMessage[]
  messagesLoaded: boolean
  pinned?: boolean
  busy: boolean
}

export interface Project {
  id: string
  name: string
  path: string
  branch: string
}

export type GitHubIssue =
  | 'project-required' | 'project-unavailable' | 'no-remote' | 'git-unavailable'
  | 'token-format' | 'invalid-token' | 'forbidden' | 'repo-access' | 'rate-limit'
  | 'timeout' | 'network' | 'service' | 'response'
  | 'keychain-read' | 'keychain-write' | 'keychain-delete'
  | 'gh-command' | 'not-connected' | 'open-url' | 'unavailable'

export interface GitHubRepository {
  owner: string
  repo: string
  webUrl: string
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
  patError?: GitHubIssue
  ghError?: GitHubIssue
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
