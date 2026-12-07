import type { EcosystemBridge, HookLog, SkillSelection } from './ecosystem/types.js'

export type EngineLanguage = 'zh-CN' | 'en' | 'en-US'
export type ReplyStyle = 'concise' | 'detailed'
export type PermissionMode = 'plan' | 'ask' | 'auto-edit' | 'full-access'
export type EditorId = 'vscode' | 'cursor' | 'zed' | 'xcode' | 'system'

export interface FileLocation {
  path: string
  line: number
  column?: number
}

export interface PastedText {
  id: string
  offset: number
  text: string
}

export interface AttachedFile {
  name: string
  uri: string
}

export interface PromptContent {
  text: string
  pastes?: PastedText[]
  references?: string[]
  skills?: SkillSelection[]
  files?: AttachedFile[]
}

export interface LocalizedError {
  code: string
  zh: string
  en: string
  status?: number
}

export interface CommandCompletion {
  durationMs: number
  exitCode: number | null
  outcome: 'passed' | 'failed' | 'timed-out' | 'stopped'
}

export type ToolActivity =
  | { category: 'explore'; kind: 'read' | 'list' | 'search'; targetPath: string; query?: string }
  | { category: 'edit'; filePath: string; additions?: number; deletions?: number }
  | {
      category: 'command'
      command: string
      cwd: string
      durationMs?: number
      exitCode?: number | null
      outcome?: CommandCompletion['outcome'] | 'not-run'
      logAvailable?: boolean
    }

export type ToolCategory = ToolActivity['category']

export type ToolMessagePart = {
  id: string
  type: 'tool'
  toolCallId: string
  name: string
  status: 'streaming' | 'running' | 'completed' | 'error'
  input?: string | Record<string, unknown>
  content?: string
  error?: string
  diff?: string
} & (ToolActivity | { category?: undefined })

export type ChatMessagePart =
  | { id: string; type: 'text'; text: string; phase?: 'process' | 'answer' }
  | { id: string; type: 'reasoning'; text: string; complete: boolean; reasoningDurationMs?: number }
  | ToolMessagePart
  | { id: string; type: 'error'; message: string }
  | { id: string; type: 'notice'; tone: 'muted' | 'error'; message: string }

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  status: 'streaming' | 'complete' | 'error'
  attachments?: string[]
  pastes?: PastedText[]
  references?: string[]
  skills?: SkillSelection[]
  parts?: ChatMessagePart[]
  modelName?: string
  checkpoint?: 'available' | 'reverted'
  metrics?: TurnMetrics
}

export interface SessionInfo {
  id: string
  projectId: string
  directory: string
  title: string
  updatedAt: number
  pinned?: boolean
  busy: boolean
}

export interface ModelInfo {
  id: string
  providerID: string
  modelID: string
  name: string
  type: 'chat'
  capabilities: { tools: boolean; input: string[] }
  limit?: { context?: number }
  variants: Record<string, { label?: string }>
  defaultVariant?: string
}

export interface ProviderInfo {
  id: string
  name: string
}

export interface ModelRef {
  providerID: string
  id: string
}

export interface PendingPermission {
  id: string
  sessionID: string
  action: string
  resources: string[]
  plugin?: { server: string; tool: string; arguments: string }
  message?: string
  diff?: string
  createdAt: number
}

export interface TokenCounts {
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheReadTokens: number
  totalTokens: number
}

export interface TurnMetrics {
  durationMs: number
  usage?: TokenCounts
  usageComplete: boolean
  requests?: { rounds: number; http: number; limit: number; usageReports: number; modelMs: number; toolsMs: number }
  history?: { included: number; total: number }
  context?: { providerId: string; modelId: string; inputTokens: number; outputTokens: number }
}

export interface TokenSummary {
  updatedAt: string
  today: TokenCounts & { date: string }
  month: TokenCounts & { month: string }
  byModel: Record<string, TokenCounts>
}

export type EngineEvent =
  | { type: 'ecosystem-change'; area: 'mcp' | 'skills' | 'hooks' }
  | { type: 'hook-event'; log: HookLog }
  | { type: 'token-usage'; summary: TokenSummary }
  | ({
      sessionId: string
      turnId: string
    } & (
      | { type: 'reasoning-delta'; partId: string; delta: string }
      | { type: 'text-delta'; partId: string; delta: string }
      | { type: 'reasoning-end'; partId: string; reasoningDurationMs: number }
      | { type: 'tool-start' | 'tool-end'; category?: ToolCategory; part: ToolMessagePart }
      | { type: 'tool-output'; category: 'command'; partId: string; content: string; stream: 'stdout' | 'stderr' }
      | { type: 'approval-request'; request: PendingPermission }
      | { type: 'checkpoint-created' | 'checkpoint-reverted' }
      | { type: 'turn-finish'; message: ChatMessage }
      | { type: 'turn-aborted'; message: ChatMessage }
      | { type: 'turn-error'; message: ChatMessage; error: LocalizedError }
    ))

export interface PromptInput extends PromptContent {
  messageId: string
  turnId: string
  model: ModelRef
  thinking?: string
  replyStyle?: ReplyStyle
  mode: PermissionMode
  language: EngineLanguage
}

export interface ProviderProbe {
  providerId?: string
  baseUrl: string
  apiKey?: string
  model?: string
  mode: 'test' | 'models'
  language: EngineLanguage
}

export interface FilePreview {
  kind: 'html' | 'markdown' | 'svg' | 'image' | 'code' | 'binary'
  path: string
  size: number
  content?: string
  dataUri?: string
  language?: string
  truncated?: boolean
}

export interface ConfigSnapshot {
  path: string
  data: Record<string, unknown>
}

export interface EngineBridge {
  ecosystem: EcosystemBridge
  status: () => Promise<{ status: 'connected'; version: string }>
  onEvent: (callback: (event: EngineEvent) => void) => () => void
  session: {
    list: () => Promise<SessionInfo[]>
    create: (input: { projectId: string; directory: string; title: string }) => Promise<SessionInfo>
    get: (id: string) => Promise<{ session: SessionInfo; messages: ChatMessage[]; permissions: PendingPermission[] }>
    prompt: (id: string, input: PromptInput) => Promise<void>
    abort: (id: string) => Promise<boolean>
    delete: (id: string) => Promise<void>
    update: (id: string, patch: { title?: string; pinned?: boolean }) => Promise<SessionInfo>
    transcript: (id: string, language: EngineLanguage) => Promise<string>
    export: (id: string, language: EngineLanguage) => Promise<boolean>
    replyApproval: (id: string, requestId: string, decision: 'allow' | 'reject') => Promise<boolean>
    revertTurn: (id: string, turnId: string, language?: EngineLanguage) => Promise<void>
    draft: (id: string, messageId: string) => Promise<PromptContent>
  }
  workspace: {
    searchFiles: (directory: string, query: string) => Promise<string[]>
    openFile: (sessionId: string, location: FileLocation, editor: EditorId) => Promise<void>
    readPreview: (sessionId: string, relativePath: string) => Promise<FilePreview>
    commandLog: (sessionId: string, turnId: string, partId: string) => Promise<{ text: string; truncated: boolean }>
    openCommandLog: (sessionId: string, turnId: string, partId: string) => Promise<void>
  }
  providers: {
    catalog: () => Promise<{ models: ModelInfo[]; providers: ProviderInfo[]; defaultModel: ModelInfo | null }>
    probe: (input: ProviderProbe) => Promise<{ ok: boolean; status: number; message: string; models: string[] }>
  }
  config: {
    read: () => Promise<ConfigSnapshot>
    update: (patch: Record<string, unknown>) => Promise<ConfigSnapshot>
    openFile: () => Promise<string>
  }
  data: {
    info: () => Promise<{ directory: string; usagePath: string; summary: TokenSummary; maxRounds: number; sandbox: 'seatbelt' | 'bubblewrap' | 'unavailable' }>
    openFolder: () => Promise<string>
  }
}
