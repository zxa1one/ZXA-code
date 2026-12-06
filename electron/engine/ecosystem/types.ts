export type McpTransport = 'stdio' | 'http' | 'sse'

export type McpServerConfig =
  | { type: 'stdio'; command: string; args?: string[]; env?: Record<string, string>; cwd?: string; enabled: boolean }
  | { type: 'http' | 'sse'; url: string; headers?: Record<string, string>; enabled: boolean }

export interface McpServerInfo {
  name: string
  transport: McpTransport
  enabled: boolean
  status: 'disabled' | 'connecting' | 'online' | 'error'
  endpoint: string
  error?: string
  tools: Array<{ name: string; qualifiedName: string; description?: string; readOnly: boolean }>
}

export interface McpSnapshot {
  path: string
  servers: McpServerInfo[]
  error?: string
}

export const MAX_SELECTED_SKILLS = 4

export interface SkillSelection {
  id: string
  name: string
}

export interface SkillInfo extends SkillSelection {
  description: string
  scope: 'global' | 'project'
  path: string
  enabled: boolean
}

export interface SkillDraft {
  scope: SkillInfo['scope']
  name: string
  description: string
  instructions: string
}

export type HookEvent = 'post_edit' | 'pre_command' | 'turn_finish'

export interface HookEntry {
  id: string
  command: string
  enabled: boolean
  timeoutMs?: number
}

export interface HookConfig {
  enabled: boolean
  hooks: Partial<Record<HookEvent, HookEntry[]>>
}

export interface HookLog {
  time: string
  event: HookEvent
  hookId: string
  sessionId?: string
  turnId?: string
  status: 'passed' | 'failed' | 'timed-out' | 'stopped'
  exitCode: number | null
  stderr?: string
}

export interface HookSnapshot {
  path: string
  config: HookConfig
  recent: HookLog[]
  error?: string
}

export interface EcosystemBridge {
  mcp: {
    list: () => Promise<McpSnapshot>
    save: (name: string, config: McpServerConfig) => Promise<McpSnapshot>
    importJson: (json: string) => Promise<McpSnapshot>
    setEnabled: (name: string, enabled: boolean) => Promise<McpSnapshot>
    reconnect: (name: string) => Promise<McpSnapshot>
    remove: (name: string) => Promise<McpSnapshot>
    openConfig: () => Promise<string>
  }
  skills: {
    list: (directory?: string) => Promise<SkillInfo[]>
    create: (input: SkillDraft, directory?: string) => Promise<SkillInfo>
    setEnabled: (id: string, enabled: boolean, directory?: string) => Promise<void>
    read: (id: string, directory?: string) => Promise<{ text: string; references: string[] }>
    open: (id: string, editor: string, directory?: string) => Promise<void>
    remove: (id: string, directory?: string) => Promise<void>
    openFolder: (scope?: SkillInfo['scope'], directory?: string) => Promise<string>
  }
  hooks: {
    list: () => Promise<HookSnapshot>
    setEnabled: (enabled: boolean) => Promise<HookSnapshot>
    save: (event: HookEvent, hook: Pick<HookEntry, 'command' | 'enabled' | 'timeoutMs'>) => Promise<HookSnapshot>
    setHookEnabled: (event: HookEvent, id: string, enabled: boolean) => Promise<HookSnapshot>
    remove: (event: HookEvent, id: string) => Promise<HookSnapshot>
    openConfig: () => Promise<string>
  }
}
