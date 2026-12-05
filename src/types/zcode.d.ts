interface ZCodeEngineIpcResponse {
  ok: boolean
  status: number
  statusText: string
  contentType: string
  text: string
}

interface ZCodeEngineIpcStatus {
  status: 'starting' | 'connected' | 'offline'
  version: string | null
  baseUrl: string | null
  error: string | null
}

interface ZCodeConfigSnapshot {
  path: string
  data: Record<string, unknown>
  content?: string
}

interface ZCodeMenuAction {
  action: string
  payload?: unknown
}

interface ZCodeAppInfo {
  name: string
  version: string
  electron: string
  platform: string
  isPackaged: boolean
  engineBinary: string | null
}

interface ZCodeGitHubStatus {
  connected: boolean
  source: 'gh' | 'pat' | null
  login: string | null
  name: string | null
  avatarUrl: string | null
  ghInstalled: boolean
  ghAuthenticated: boolean
  patPresent: boolean
}

interface ZCodePullRequest {
  number: number
  title: string
  branch: string
  url: string
  draft: boolean
}

interface ZCodeBridge {
  isElectron: boolean
  platform: string
  selectDirectory: (options?: {
    title?: string
    defaultPath?: string
  }) => Promise<string | null>
  setShowInMenuBar: (enabled: boolean) => Promise<boolean>
  getAppInfo: () => Promise<ZCodeAppInfo>
  showWindow: () => Promise<boolean>
  clearCache: () => Promise<boolean>
  openExternal: (url: string) => Promise<boolean>
  appearance: {
    apply: (input: {
      themeSource: 'system' | 'light' | 'dark'
      vibrancy: boolean
      zoomFactor: number
    }) => Promise<{
      themeSource: 'system' | 'light' | 'dark'
      vibrancy: boolean
      zoomFactor: number
    }>
  }
  projects: {
    create: (input: {
      name: string
      parentDirectory: string
    }) => Promise<string>
  }
  onMenuAction: (callback: (action: ZCodeMenuAction) => void) => () => void
  engine: {
    request: (input: {
      path: string
      method?: string
      body?: string
      directory?: string
    }) => Promise<ZCodeEngineIpcResponse>
    status: () => Promise<ZCodeEngineIpcStatus>
    start: () => Promise<ZCodeEngineIpcStatus>
    restart: () => Promise<ZCodeEngineIpcStatus>
    onEvent: (callback: (event: unknown) => void) => () => void
    onStatus: (callback: (status: ZCodeEngineIpcStatus) => void) => () => void
  }
  config: {
    read: () => Promise<ZCodeConfigSnapshot>
    update: (patch: Record<string, unknown>) => Promise<ZCodeConfigSnapshot>
    openFile: () => Promise<string>
  }
  providers: {
    test: (input: { baseUrl: string; apiKey?: string }) => Promise<{
      ok: boolean
      status: number
      message: string
    }>
  }
  github: {
    status: () => Promise<ZCodeGitHubStatus>
    connect: (token: string) => Promise<ZCodeGitHubStatus>
    disconnect: () => Promise<ZCodeGitHubStatus>
    pullRequests: (directory: string) => Promise<ZCodePullRequest[]>
    openRepository: (directory: string) => Promise<string>
  }
}

interface Window {
  zcode?: ZCodeBridge
}