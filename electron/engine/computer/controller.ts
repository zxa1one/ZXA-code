import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { readJSON, serialQueue, writeJSON } from '../storage/files.js'
import { redactSecrets } from '../safety/redaction.js'
import { macosComputerAdapter } from './macos.js'
import { windowsComputerAdapter } from './windows.js'
import {
  DEFAULT_COMPUTER_USE_CONFIG,
  type ComputerAuditEntry,
  type ComputerCapability,
  type ComputerPlatformAdapter,
  type ComputerRedactionRegion,
  type ComputerRunState,
  type ComputerSystemPermissions,
  type ComputerUseConfig,
  type NativePermissionBridge,
} from './types.js'

const MAX_AUDIT = 300

function selectAdapter(): ComputerPlatformAdapter | undefined {
  if (process.platform === 'darwin') return macosComputerAdapter
  if (process.platform === 'win32') return windowsComputerAdapter
  return undefined
}

export class ComputerUseController {
  readonly filePath: string
  readonly screenshotsDir: string
  readonly #queue = serialQueue()
  readonly #adapter?: ComputerPlatformAdapter
  readonly #bridge?: NativePermissionBridge
  readonly #activeControllers = new Set<AbortController>()
  readonly #stateListeners = new Set<(state: ComputerRunState) => void>()
  readonly #audit: ComputerAuditEntry[] = []
  #config: ComputerUseConfig = structuredClone(DEFAULT_COMPUTER_USE_CONFIG)
  #loaded = false
  #state: ComputerRunState = { active: false, emergencyStopped: false }

  constructor(engineDirectory: string, options?: { adapter?: ComputerPlatformAdapter; bridge?: NativePermissionBridge }) {
    this.filePath = path.join(engineDirectory, 'computer-use.json')
    this.screenshotsDir = path.join(engineDirectory, 'computer-screenshots')
    this.#adapter = options?.adapter ?? selectAdapter()
    this.#bridge = options?.bridge
  }

  onStateChange(listener: (state: ComputerRunState) => void): () => void {
    this.#stateListeners.add(listener)
    return () => { this.#stateListeners.delete(listener) }
  }

  #emitState() {
    const snapshot = { ...this.#state }
    for (const listener of this.#stateListeners) {
      try { listener(snapshot) } catch { /* ignore */ }
    }
  }

  async initialize(): Promise<void> {
    if (this.#loaded) return
    await this.#queue(async () => {
      if (this.#loaded) return
      const stored = await readJSON<Partial<ComputerUseConfig>>(this.filePath).catch(() => undefined)
      if (stored && typeof stored === 'object') {
        this.#config = {
          enabled: Boolean(stored.enabled),
          capabilities: {
            ...DEFAULT_COMPUTER_USE_CONFIG.capabilities,
            ...(stored.capabilities ?? {}),
          },
          confirmScreenshotUpload: stored.confirmScreenshotUpload !== false,
          redactionRegions: Array.isArray(stored.redactionRegions) ? stored.redactionRegions : [],
          emergencyStopShortcut:
            typeof stored.emergencyStopShortcut === 'string' && stored.emergencyStopShortcut.trim()
              ? stored.emergencyStopShortcut.trim()
              : DEFAULT_COMPUTER_USE_CONFIG.emergencyStopShortcut,
        }
      }
      this.#loaded = true
    })
  }

  config(): ComputerUseConfig {
    return structuredClone(this.#config)
  }

  state(): ComputerRunState {
    return { ...this.#state }
  }

  auditLog(limit = 100): ComputerAuditEntry[] {
    return this.#audit.slice(0, Math.max(1, Math.min(limit, MAX_AUDIT)))
  }

  async updateConfig(patch: Partial<ComputerUseConfig>): Promise<ComputerUseConfig> {
    await this.initialize()
    let disabledAny = false
    await this.#queue(async () => {
      const prev = this.#config
      const nextCaps = {
        ...prev.capabilities,
        ...(patch.capabilities ?? {}),
      }
      const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled
      if ((!nextEnabled && prev.enabled) || (Object.keys(nextCaps) as ComputerCapability[]).some((k) => prev.capabilities[k] && !nextCaps[k])) {
        disabledAny = true
      }
      this.#config = {
        enabled: nextEnabled,
        capabilities: nextCaps,
        confirmScreenshotUpload:
          patch.confirmScreenshotUpload !== undefined ? Boolean(patch.confirmScreenshotUpload) : prev.confirmScreenshotUpload,
        redactionRegions: Array.isArray(patch.redactionRegions)
          ? patch.redactionRegions.filter(
              (r): r is ComputerRedactionRegion =>
                Boolean(r) &&
                typeof r.id === 'string' &&
                typeof r.label === 'string' &&
                Number.isFinite(r.x) &&
                Number.isFinite(r.y) &&
                Number.isFinite(r.width) &&
                Number.isFinite(r.height),
            )
          : prev.redactionRegions,
        emergencyStopShortcut:
          typeof patch.emergencyStopShortcut === 'string' && patch.emergencyStopShortcut.trim()
            ? patch.emergencyStopShortcut.trim()
            : prev.emergencyStopShortcut,
      }
      if (nextEnabled) {
        this.#state.emergencyStopped = false
      }
      await writeJSON(this.filePath, this.#config)
    })
    if (disabledAny) {
      this.abortActive('Computer Use capability revoked by user.')
    }
    this.#emitState()
    return this.config()
  }

  async checkSystemPermissions(): Promise<ComputerSystemPermissions> {
    if (!this.#adapter) {
      return {
        platform: process.platform,
        screenRecording: 'unsupported',
        accessibility: 'unsupported',
        automation: 'unsupported',
        files: 'granted',
        browser: 'unsupported',
        checkedAt: Date.now(),
        details: [`Platform ${process.platform} does not have a native Computer Use adapter enabled yet.`],
      }
    }
    return this.#adapter.checkSystemPermissions(this.#bridge)
  }

  async openSystemPermissionSettings(target: 'screen' | 'accessibility' | 'automation' | 'files'): Promise<boolean> {
    if (!this.#adapter) return false
    return this.#adapter.openSystemPermissionSettings(target, this.#bridge)
  }

  assertCapability(capability: ComputerCapability): ComputerPlatformAdapter {
    if (this.#state.emergencyStopped) {
      throw new Error('Computer Use is halted by Emergency Stop. Re-enable or resume in Settings before continuing.')
    }
    if (!this.#config.enabled) {
      throw new Error('Computer Use is disabled. Enable it in Settings -> Computer Control.')
    }
    if (!this.#config.capabilities[capability]) {
      throw new Error(`Computer Use capability "${capability}" is disabled in Settings -> Computer Control.`)
    }
    if (!this.#adapter) {
      throw new Error(`Native Computer Use is not supported on platform ${process.platform}.`)
    }
    return this.#adapter
  }

  abortActive(reason = 'Stopped by user.'): number {
    let count = 0
    for (const ctrl of this.#activeControllers) {
      if (!ctrl.signal.aborted) {
        ctrl.abort(new Error(reason))
        count++
      }
    }
    this.#activeControllers.clear()
    this.#state = {
      active: false,
      emergencyStopped: this.#state.emergencyStopped,
      lastStoppedAt: Date.now(),
    }
    this.#emitState()
    return count
  }

  emergencyStop(): { aborted: number; state: ComputerRunState } {
    this.#state.emergencyStopped = true
    const aborted = this.abortActive('Emergency Stop triggered by user.')
    this.#recordAudit({
      tool: 'emergency_stop',
      summary: `Emergency stop triggered (${aborted} active operation(s) halted)`,
      status: 'stopped',
      durationMs: 0,
    })
    return { aborted, state: this.state() }
  }

  resumeAfterStop(): ComputerRunState {
    this.#state.emergencyStopped = false
    this.#emitState()
    return this.state()
  }

  async revokeAll(): Promise<ComputerUseConfig> {
    this.abortActive('All Computer Use capabilities revoked.')
    return this.updateConfig({
      enabled: false,
      capabilities: {
        files: false,
        screen: false,
        accessibility: false,
        apps: false,
        browser: false,
      },
    })
  }

  async nextScreenshotPath(): Promise<string> {
    await mkdir(this.screenshotsDir, { recursive: true, mode: 0o700 })
    return path.join(this.screenshotsDir, `shot-${Date.now()}-${randomUUID().slice(0, 8)}.png`)
  }

  async clearScreenshots(): Promise<void> {
    await rm(this.screenshotsDir, { recursive: true, force: true }).catch(() => undefined)
  }

  #recordAudit(entry: Omit<ComputerAuditEntry, 'id' | 'timestamp'>) {
    this.#audit.unshift({
      id: randomUUID(),
      timestamp: Date.now(),
      tool: entry.tool,
      summary: redactSecrets(entry.summary).slice(0, 300),
      status: entry.status,
      sessionId: entry.sessionId,
      durationMs: entry.durationMs,
      error: entry.error ? redactSecrets(entry.error).slice(0, 300) : undefined,
    })
    if (this.#audit.length > MAX_AUDIT) {
      this.#audit.length = MAX_AUDIT
    }
  }

  async runGuarded<T>(
    options: {
      tool: string
      capability: ComputerCapability
      summary: string
      sessionId?: string
      signal: AbortSignal
    },
    work: (adapter: ComputerPlatformAdapter, combinedSignal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const started = performance.now()
    const local = new AbortController()
    const forwardAbort = () => local.abort(options.signal.reason ?? new Error('Turn aborted.'))
    options.signal.addEventListener('abort', forwardAbort, { once: true })
    this.#activeControllers.add(local)
    try {
      const adapter = this.assertCapability(options.capability)
      this.#state = {
        active: true,
        tool: options.tool,
        summary: options.summary,
        startedAt: Date.now(),
        emergencyStopped: false,
      }
      this.#emitState()
      const result = await work(adapter, local.signal)
      this.#recordAudit({
        tool: options.tool,
        summary: options.summary,
        status: 'ok',
        sessionId: options.sessionId,
        durationMs: Math.round(performance.now() - started),
      })
      return result
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      this.#recordAudit({
        tool: options.tool,
        summary: options.summary,
        status: local.signal.aborted ? 'stopped' : /disabled|denied|halted/i.test(msg) ? 'denied' : 'error',
        sessionId: options.sessionId,
        durationMs: Math.round(performance.now() - started),
        error: msg,
      })
      throw error
    } finally {
      options.signal.removeEventListener('abort', forwardAbort)
      this.#activeControllers.delete(local)
      if (this.#activeControllers.size === 0) {
        this.#state = {
          active: false,
          emergencyStopped: this.#state.emergencyStopped,
          lastStoppedAt: this.#state.lastStoppedAt,
        }
        this.#emitState()
      }
    }
  }
}
