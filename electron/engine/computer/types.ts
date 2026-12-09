export type ComputerCapability = 'files' | 'screen' | 'accessibility' | 'apps' | 'browser'

export type SystemPermissionStatus = 'granted' | 'denied' | 'not-determined' | 'unsupported'

export interface ComputerRedactionRegion {
  id: string
  label: string
  x: number
  y: number
  width: number
  height: number
}

export interface ComputerUseConfig {
  enabled: boolean
  capabilities: Record<ComputerCapability, boolean>
  confirmScreenshotUpload: boolean
  redactionRegions: ComputerRedactionRegion[]
  emergencyStopShortcut: string
}

export interface ComputerSystemPermissions {
  platform: string
  screenRecording: SystemPermissionStatus
  accessibility: SystemPermissionStatus
  automation: SystemPermissionStatus
  files: SystemPermissionStatus
  browser: SystemPermissionStatus
  checkedAt: number
  details: string[]
}

export interface ComputerAuditEntry {
  id: string
  timestamp: number
  tool: string
  summary: string
  status: 'ok' | 'denied' | 'error' | 'stopped'
  sessionId?: string
  durationMs: number
  error?: string
}

export interface ComputerRunState {
  active: boolean
  tool?: string
  summary?: string
  startedAt?: number
  emergencyStopped: boolean
  lastStoppedAt?: number
}

export interface ComputerWindowInfo {
  app: string
  title: string
  pid?: number
  bounds?: { x: number; y: number; width: number; height: number }
  focused?: boolean
}

export interface ComputerUiNode {
  role: string
  title?: string
  value?: string
  bounds?: { x: number; y: number; width: number; height: number }
  children?: ComputerUiNode[]
}

export interface ComputerProcessInfo {
  pid: number
  ppid?: number
  cpu?: number
  memory?: number
  name: string
}

export interface ComputerScreenshotResult {
  filePath: string
  mimeType: 'image/png'
  width?: number
  height?: number
  base64?: string
  redactedCount: number
}

export interface NativePermissionBridge {
  getScreenStatus?: () => SystemPermissionStatus
  getAccessibilityStatus?: (prompt?: boolean) => SystemPermissionStatus
  openSystemSettings?: (target: 'screen' | 'accessibility' | 'automation' | 'files') => Promise<boolean>
}

export interface ComputerPlatformAdapter {
  readonly platform: string
  checkSystemPermissions(bridge?: NativePermissionBridge): Promise<ComputerSystemPermissions>
  openSystemPermissionSettings(target: 'screen' | 'accessibility' | 'automation' | 'files', bridge?: NativePermissionBridge): Promise<boolean>
  screenshot(options: {
    outputPath: string
    region?: { x: number; y: number; width: number; height: number }
    redactionRegions?: ComputerRedactionRegion[]
    signal: AbortSignal
  }): Promise<ComputerScreenshotResult>
  click(options: { x: number; y: number; button?: 'left' | 'right' | 'middle'; double?: boolean; targetPid?: number; signal: AbortSignal }): Promise<string>
  move(options: { x: number; y: number; signal: AbortSignal }): Promise<string>
  scroll(options: { x?: number; y?: number; deltaX?: number; deltaY: number; signal: AbortSignal }): Promise<string>
  drag(options: { fromX: number; fromY: number; toX: number; toY: number; signal: AbortSignal }): Promise<string>
  typeText(options: { text: string; targetPid?: number; signal: AbortSignal }): Promise<string>
  hotkey(options: { keys: string[]; targetPid?: number; signal: AbortSignal }): Promise<string>
  getWindows(options: { app?: string; signal: AbortSignal }): Promise<ComputerWindowInfo[]>
  focusWindow(options: { app: string; title?: string; signal: AbortSignal }): Promise<string>
  launchApp(options: { app: string; args?: string[]; signal: AbortSignal }): Promise<string>
  uiTree(options: { app?: string; maxDepth?: number; maxNodes?: number; signal: AbortSignal }): Promise<ComputerUiNode[]>
  browser(options: { action: 'list_tabs' | 'open_url' | 'get_active_tab'; url?: string; browser?: string; signal: AbortSignal }): Promise<string>
  processList(options: { filter?: string; limit?: number; signal: AbortSignal }): Promise<ComputerProcessInfo[]>
}

export const DEFAULT_COMPUTER_USE_CONFIG: ComputerUseConfig = {
  enabled: false,
  capabilities: {
    files: true,
    screen: false,
    accessibility: false,
    apps: false,
    browser: false,
  },
  confirmScreenshotUpload: true,
  redactionRegions: [],
  emergencyStopShortcut: 'CommandOrControl+Shift+Escape',
}
