import type { EcosystemBridge, HookLog, SkillSelection } from './ecosystem/types.js'
import type {
  ComputerAuditEntry,
  ComputerCapability,
  ComputerRedactionRegion,
  ComputerRunState,
  ComputerSystemPermissions,
  ComputerUseConfig,
  NativePermissionBridge,
  SystemPermissionStatus,
} from './computer/types.js'

export type {
  ComputerAuditEntry,
  ComputerCapability,
  ComputerRedactionRegion,
  ComputerRunState,
  ComputerSystemPermissions,
  ComputerUseConfig,
  NativePermissionBridge,
  SystemPermissionStatus,
}

export type SandboxBackend = 'seatbelt' | 'bubblewrap' | 'windows-appcontainer'

export interface SandboxCapabilities {
  filesystemIsolation: boolean
  networkIsolation: boolean
  processTreeCleanup: boolean
  envSanitization: boolean
  resourceLimits: boolean
}

export interface SandboxDiagnostics {
  platform: string
  backend: SandboxBackend | 'unavailable'
  available: boolean
  capabilities: SandboxCapabilities
  reason?: string
}

export type ApprovalPolicy = 'deny' | 'ask' | 'auto-workspace' | 'auto-user'
export type FilesystemScope = 'workspace-readonly' | 'workspace-and-approved' | 'user-home-and-system'
export type SandboxPolicy = 'sandbox-required' | 'host-user'

export interface PermissionPolicy {
  approval: ApprovalPolicy
  filesystem: FilesystemScope
  sandbox: SandboxPolicy
}

export type PermissionAction =
  | 'file:read'
  | 'file:create'
  | 'file:write'
  | 'file:delete'
  | 'shell:exec'
  | 'network:request'
  | 'web:search'
  | 'web:fetch'
  | 'git:write'
  | 'github:write'
  | 'mcp:call'
  | 'plugin:exec'
  | 'subagent:spawn'
  | 'credential:read'
  | 'computer:screenshot'
  | 'computer:input'
  | 'computer:window'
  | 'computer:app'
  | 'computer:browser'
  | 'computer:process'

export interface PermissionGrant {
  id: string
  scope: 'session' | 'project' | 'directory'
  action: PermissionAction
  resourcePattern: string
  sessionId?: string
  projectRoot?: string
  directory?: string
  createdAt: number
}

export interface PermissionAuditEntry {
  id: string
  timestamp: number
  action: PermissionAction
  decision: 'allow' | 'ask' | 'deny'
  source: 'builtin' | 'mcp' | 'plugin' | 'subagent' | 'hook'
  sessionId?: string
  projectRoot?: string
  resource: string
  reason: string
}

export type ExtensionPermission =
  | 'workspace:read'
  | 'tools:register'
  | 'ui:settings-panel'
  | 'events:subscribe'

export interface ExtensionToolContribution {
  name: string
  description: string
  parameters?: Record<string, unknown>
}

export interface ExtensionManifest {
  id: string
  name: string
  version: string
  author: string
  description?: string
  main: string
  engines: { zEngine: string }
  permissions: ExtensionPermission[]
  contributes?: {
    tools?: ExtensionToolContribution[]
    settingsPanel?: { title: string; description?: string }
  }
}

export interface InstalledExtension {
  id: string
  manifest: ExtensionManifest
  enabled: boolean
  installedAt: number
  updatedAt: number
  installPath: string
  lastError?: string
  sourcePath?: string
  isolation?: 'verified' | 'unavailable'
}

export interface SubAgentConfig {
  enabled: boolean
  maxConcurrency: number
  maxRequestsPerTask: number
  maxTokensPerTask: number
  maxDepth: number
  defaultModel?: ModelRef
}

export type SubAgentTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface SubAgentTaskRecord {
  id: string
  parentSessionId?: string
  title: string
  prompt: string
  directory: string
  modelId: string
  depth: number
  status: SubAgentTaskStatus
  createdAt: number
  startedAt?: number
  finishedAt?: number
  requestsUsed: number
  tokensUsed: number
  summary?: string
  error?: string
}

export interface KnowledgeWorkspaceSummary {
  workspaceRoot: string
  documentCount: number
  updatedAt: number
}

export interface KnowledgeSearchHit {
  relativePath: string
  score: number
  snippet: string
}

export interface BackupInfo {
  id: string
  createdAt: number
  path: string
  files: string[]
}

export type EngineLanguage = 'zh-CN' | 'en' | 'en-US'
export type ProviderProtocol = 'auto' | 'chat-completions' | 'responses'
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
  | { category: 'web'; kind: 'web_search' | 'web_fetch'; label: string; title?: string; resultCount?: number }
  | { category: 'edit'; filePath: string; additions?: number; deletions?: number; files?: {
    filePath: string; additions: number; deletions: number
  }[] }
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
  canResume?: boolean
  checkpoint?: 'available' | 'reverted'
  metrics?: TurnMetrics
}

export interface SessionInfo {
  id: string
  projectId: string
  // Display grouping only. The session keeps its original project and directory.
  sidebarProjectId?: string
  directory: string
  title: string
  worktree?: { branch: string; source: string }
  updatedAt: number
  pinned?: boolean
  busy: boolean
}

export type SessionUpdate = Partial<Pick<SessionInfo, 'title' | 'pinned' | 'sidebarProjectId'>>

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
  canRemember?: boolean
  grantDirectory?: string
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
  context?: { providerId: string; modelId: string; inputTokens: number; outputTokens: number; cacheReadTokens?: number }
}

export interface TokenSummary {
  updatedAt: string
  today: TokenCounts & { date: string }
  month: TokenCounts & { month: string }
  byModel: Record<string, TokenCounts>
}

export type EngineEvent =
  | { type: 'ecosystem-change'; area: 'mcp' | 'skills' | 'hooks' | 'extensions' }
  | { type: 'hook-event'; log: HookLog }
  | { type: 'token-usage'; summary: TokenSummary }
  | ({
      sessionId: string
      turnId: string
    } & (
      | { type: 'reasoning-delta'; partId: string; delta: string }
      | { type: 'text-delta'; partId: string; delta: string }
      | { type: 'reasoning-end'; partId: string; reasoningDurationMs: number }
      | { type: 'attempt-reset'; partIds: string[] }
      | { type: 'retry-status'; retry?: { attempt: number; maxRetries: number; delayMs: number; reason: string } }
      | { type: 'turn-resumed'; message: ChatMessage }
      | { type: 'tool-start' | 'tool-end'; category?: ToolCategory; part: ToolMessagePart }
      | { type: 'tool-output'; category: 'command'; partId: string; content: string; stream: 'stdout' | 'stderr' }
      | { type: 'approval-request'; request: PendingPermission }
      | { type: 'checkpoint-created' | 'checkpoint-reverted' }
      | { type: 'turn-finish'; message: ChatMessage }
      | { type: 'turn-aborted'; message: ChatMessage }
      | { type: 'turn-error'; message: ChatMessage; error: LocalizedError }
    ))
  | { type: 'computer-state'; state: ComputerRunState }

export interface PromptInput extends PromptContent {
  messageId: string
  turnId: string
  model: ModelRef
  thinking?: string
  replyStyle?: ReplyStyle
  outputMode?: import('./outputStyle.js').OutputModeSetting
  mode: PermissionMode
  language: EngineLanguage
}

export interface ProviderProbe {
  protocol?: ProviderProtocol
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
    create: (input: { projectId: string; directory: string; title: string; isolate?: boolean }) => Promise<SessionInfo>
    get: (id: string) => Promise<{ session: SessionInfo; messages: ChatMessage[]; permissions: PendingPermission[] }>
    prompt: (id: string, input: PromptInput) => Promise<void>
    resume: (id: string, turnId: string, mode: PermissionMode, language: EngineLanguage, model?: ModelRef) => Promise<void>
    abort: (id: string) => Promise<boolean>
    delete: (id: string) => Promise<void>
    update: (id: string, patch: SessionUpdate) => Promise<SessionInfo>
    transcript: (id: string, language: EngineLanguage) => Promise<string>
    export: (id: string, language: EngineLanguage) => Promise<boolean>
    replyApproval: (id: string, requestId: string, decision: 'allow' | 'allow-session' | 'allow-project' | 'allow-directory' | 'reject') => Promise<boolean>
    revertTurn: (id: string, turnId: string, language?: EngineLanguage) => Promise<void>
    draft: (id: string, messageId: string) => Promise<PromptContent>
  }
  workspace: {
    searchFiles: (directory: string, query: string) => Promise<string[]>
    openFile: (sessionId: string, location: FileLocation, editor: EditorId) => Promise<void>
    readPreview: (sessionId: string, relativePath: string) => Promise<FilePreview>
    saveReplyFile: (sessionId: string, href: string, language: EngineLanguage) => Promise<boolean>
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
  security?: {
    sandboxDiagnostics: () => Promise<SandboxDiagnostics>
    listGrants: () => Promise<PermissionGrant[]>
    grantDirectory?: (input: { action: PermissionAction; directory: string }) => Promise<PermissionGrant>
    revokeGrant: (grantId: string) => Promise<boolean>
    revokeAllGrants?: () => Promise<void>
    auditLog: (limit?: number) => Promise<PermissionAuditEntry[]>
  }
  computer?: {
    getConfig: () => Promise<ComputerUseConfig>
    updateConfig: (patch: Partial<ComputerUseConfig>) => Promise<ComputerUseConfig>
    getState: () => Promise<ComputerRunState>
    checkPermissions: () => Promise<ComputerSystemPermissions>
    openPermissionSettings: (target: 'screen' | 'accessibility' | 'automation' | 'files') => Promise<boolean>
    auditLog: (limit?: number) => Promise<ComputerAuditEntry[]>
    emergencyStop: () => Promise<{ aborted: number; state: ComputerRunState }>
    resume: () => Promise<ComputerRunState>
    revokeAll: () => Promise<ComputerUseConfig>
  }
  extensions?: {
    list: () => Promise<InstalledExtension[]>
    inspect: (sourceDir: string) => Promise<{ manifest: ExtensionManifest; digest: string; previousPermissions?: ExtensionPermission[] }>
    install: (sourceDir: string, expectedDigest: string) => Promise<InstalledExtension>
    setEnabled: (id: string, enabled: boolean) => Promise<void>
    uninstall: (id: string) => Promise<void>
  }
  subagents?: {
    getConfig: () => Promise<SubAgentConfig>
    updateConfig: (patch: Partial<SubAgentConfig>) => Promise<SubAgentConfig>
    listTasks: () => Promise<SubAgentTaskRecord[]>
    cancel: (taskId: string) => Promise<boolean>
  }
  knowledge?: {
    status: (workspaceRoot: string) => Promise<{ enabled: boolean; summary: KnowledgeWorkspaceSummary | null }>
    setEnabled: (enabled: boolean) => Promise<boolean>
    indexWorkspace: (workspaceRoot: string, rebuild?: boolean) => Promise<KnowledgeWorkspaceSummary & { indexed: number; skipped: number; removed: number }>
    search: (workspaceRoot: string, query: string, limit?: number) => Promise<KnowledgeSearchHit[]>
    removeWorkspace: (workspaceRoot: string) => Promise<void>
  }
  data: {
    info: () => Promise<{
      directory: string
      usagePath: string
      summary: TokenSummary
      maxRounds: number
      sandbox: SandboxBackend | 'unavailable'
      sandboxDiagnostics?: SandboxDiagnostics
      schemaVersion?: number
    }>
    openFolder: () => Promise<string>
    listBackups?: () => Promise<BackupInfo[]>
    createBackup?: (tag?: string) => Promise<BackupInfo>
    restoreBackup?: (id: string) => Promise<{ restored: string[] }>
  }
}
