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
  engineVersion: string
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
  checkUpdate: () => Promise<{
    currentVersion: string
    version: string
    available: boolean
    notes: string
    url: string
    verification: 'release-metadata-only'
  }>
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
  github: {
    status: () => Promise<import('../types').GitHubStatus>
    connect: (token: string) => Promise<import('../types').GitHubStatus>
    disconnect: () => Promise<import('../types').GitHubStatus>
    repository: (directory: string) => Promise<import('../types').GitHubRepository>
    pullRequests: (directory: string) => Promise<import('../types').PullRequestSummary[]>
    openRepository: (directory: string) => Promise<string>
  }
}

interface Window {
  zcode?: ZCodeBridge
  zEngine?: import('../../electron/engine/contracts').EngineBridge
}
