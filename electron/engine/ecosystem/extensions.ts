import { createHash } from 'node:crypto'
import { appendFile, lstat, mkdir, mkdtemp, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { EngineError } from '../core/errors.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import { readJSON, serialQueue, writeJSON } from '../storage/files.js'
import { listDir, readFileLines } from '../tools/read.js'
import { inside, readState, resolveTarget, workspaceRoot } from '../tools/workspace.js'
import { extensionIsolation } from '../safety/extension-sandbox.js'
import { VERSION } from '../version.js'
import { runExtensionHost } from './extension-host.js'

export type ExtensionPermission =
  | 'workspace:read'
  | 'tools:register'
  | 'ui:settings-panel'
  | 'events:subscribe'

const ALLOWED_PERMISSIONS = new Set<ExtensionPermission>([
  'workspace:read',
  'tools:register',
  'ui:settings-panel',
  'events:subscribe',
])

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
  revision?: string
}

interface StoredRegistry {
  version: 1
  extensions: Record<string, ExtensionRecord>
}

const EXTENSION_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const ENGINE_VERSION_NUM = Number(VERSION)

function parseMinEngineVersion(constraint: string): number | null {
  const match = /^(?:>=|\^|~)?\s*(\d+(?:\.\d+)?)$/.exec(constraint.trim())
  if (!match) return null
  const num = Number(match[1])
  return Number.isFinite(num) ? num : null
}

export function validateManifest(raw: unknown): ExtensionManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new EngineError('extension-manifest', '扩展清单 zxa-extension.json 格式无效。', 'Invalid zxa-extension.json manifest.')
  }
  const obj = raw as Record<string, unknown>
  const id = typeof obj.id === 'string' ? obj.id.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  const version = typeof obj.version === 'string' ? obj.version.trim() : ''
  const author = typeof obj.author === 'string' ? obj.author.trim() : ''
  const main = typeof obj.main === 'string' ? obj.main.trim() : ''
  if (!EXTENSION_ID_RE.test(id)) {
    throw new EngineError('extension-manifest', '扩展 ID 必须为 2–64 位小写字母、数字、点、横线或下划线。', 'Extension ID must be 2-64 lowercase alphanumeric characters, dots, hyphens, or underscores.')
  }
  if (!name || name.length > 80) throw new EngineError('extension-manifest', '扩展名称无效。', 'Invalid extension name.')
  if (!SEMVER_RE.test(version)) throw new EngineError('extension-manifest', '扩展版本必须符合 SemVer 格式（例如 1.0.0）。', 'Extension version must follow SemVer (e.g. 1.0.0).')
  if (!author || author.length > 80) throw new EngineError('extension-manifest', '扩展作者信息无效。', 'Invalid extension author.')
  if (!main || path.isAbsolute(main) || path.win32.isAbsolute(main) || main.includes('..') || main.includes(':') || main.includes('\0') || !/\.(?:mjs|js)$/i.test(main)) {
    throw new EngineError('extension-manifest', '扩展入口文件必须是扩展目录内的相对 .js/.mjs 文件。', 'Extension main entry must be a relative .js/.mjs file inside the extension folder.')
  }
  const engines = obj.engines && typeof obj.engines === 'object' ? obj.engines as Record<string, unknown> : undefined
  const zEngineConstraint = typeof engines?.zEngine === 'string' ? engines.zEngine.trim() : ''
  const minVersion = parseMinEngineVersion(zEngineConstraint)
  if (minVersion === null || minVersion > ENGINE_VERSION_NUM) {
    throw new EngineError(
      'extension-compat',
      `扩展要求的 Z Engine 版本（${zEngineConstraint || '未声明'}）与当前引擎 ${ENGINE_VERSION_NUM.toFixed(1)} 不兼容。`,
      `Extension engine requirement (${zEngineConstraint || 'missing'}) is incompatible with Z Engine ${ENGINE_VERSION_NUM.toFixed(1)}.`,
    )
  }
  if (!Array.isArray(obj.permissions)) {
    throw new EngineError('extension-manifest', '扩展必须显式声明 permissions 数组。', 'Extension must declare a permissions array.')
  }
  const permissions: ExtensionPermission[] = []
  for (const perm of obj.permissions) {
    if (typeof perm !== 'string' || !ALLOWED_PERMISSIONS.has(perm as ExtensionPermission)) {
      throw new EngineError('extension-permission', `扩展申请了不受支持的权限：${String(perm)}`, `Extension requested unsupported permission: ${String(perm)}`)
    }
    if (!permissions.includes(perm as ExtensionPermission)) permissions.push(perm as ExtensionPermission)
  }
  const contributesObj = obj.contributes && typeof obj.contributes === 'object' ? obj.contributes as Record<string, unknown> : undefined
  const tools: ExtensionToolContribution[] = []
  if (Array.isArray(contributesObj?.tools)) {
    for (const item of contributesObj.tools) {
      if (!item || typeof item !== 'object') continue
      const t = item as Record<string, unknown>
      if (typeof t.name === 'string' && /^[a-z0-9_-]{1,64}$/i.test(t.name) && typeof t.description === 'string') {
        tools.push({
          name: t.name,
          description: t.description.slice(0, 400),
          parameters: t.parameters && typeof t.parameters === 'object' ? t.parameters as Record<string, unknown> : undefined,
        })
      }
    }
  }
  const settingsPanelRaw = contributesObj?.settingsPanel && typeof contributesObj.settingsPanel === 'object'
    ? contributesObj.settingsPanel as Record<string, unknown>
    : undefined
  const settingsPanel = settingsPanelRaw && typeof settingsPanelRaw.title === 'string'
    ? { title: settingsPanelRaw.title.slice(0, 80), description: typeof settingsPanelRaw.description === 'string' ? settingsPanelRaw.description.slice(0, 300) : undefined }
    : undefined
  return {
    id,
    name,
    version,
    author,
    description: typeof obj.description === 'string' ? obj.description.slice(0, 300) : undefined,
    main,
    engines: { zEngine: zEngineConstraint },
    permissions,
    ...(tools.length || settingsPanel ? { contributes: { ...(tools.length ? { tools } : {}), ...(settingsPanel ? { settingsPanel } : {}) } } : {}),
  }
}

interface ExtensionRecord {
  enabled: boolean
  installedAt: number
  updatedAt: number
  digest?: string
  sourcePath?: string
}

const digestPattern = /^[a-f0-9]{64}$/
const legacyNotice = 'Reinstall the extension to confirm its permissions and verify its files.'

function extensionError(code: string, message: string) {
  return new EngineError(code, `扩展：${message}`, message)
}

async function readPackage(source: string) {
  const root = await workspaceRoot(source)
  const read = async (relative: string, limit: number) => {
    const expected = path.resolve(root, relative)
    if (await resolveTarget(root, relative) !== expected) {
      throw extensionError('extension-entry', 'Extension files must be regular files inside the package.')
    }
    const file = await readState(expected, limit)
    if (!file) throw extensionError('extension-entry', 'An extension file is missing.')
    return file.bytes
  }
  const rawManifest = await read('zxa-extension.json', 32 * 1024)
  const manifest = validateManifest(JSON.parse(rawManifest.toString('utf8')))
  const code = await read(manifest.main, 128 * 1024)
  const digest = createHash('sha256').update(JSON.stringify([
    createHash('sha256').update(rawManifest).digest('hex'),
    createHash('sha256').update(code).digest('hex'),
  ])).digest('hex')
  return { root, manifest, rawManifest, digest, code }
}

async function verifiedPath(candidate: string, actual: string) {
  return actual === path.join(await realpath(path.dirname(candidate)), path.basename(candidate))
}

function rpcArguments(method: string, input: unknown) {
  if (!['listFiles', 'readFile'].includes(method) || !input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Unsupported extension RPC request.')
  }
  const { path: relative, depth, startLine, endLine } = input as Record<string, unknown>
  if (typeof relative !== 'string' || !relative || relative.length > 1024 || relative.includes('\0') ||
      path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.includes(':') ||
      relative.split(/[/\\]/).includes('..')) {
    throw new Error('A relative workspace path is required.')
  }
  const validNumber = (value: unknown, max: number): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
  const keys = Object.keys(input)
  if (method === 'listFiles' && keys.length === 2 && validNumber(depth, 4)) return { relative, depth }
  if (method === 'readFile' && keys.length === 3 && validNumber(startLine, 1_000_000) &&
      validNumber(endLine, 1_000_000) && endLine >= startLine && endLine - startLine < 200) {
    return { relative, startLine, endLine }
  }
  throw new Error('Invalid extension RPC parameters.')
}

export class ExtensionManager {
  readonly registryPath: string
  readonly extensionsDir: string
  readonly #queue = serialQueue()
  readonly #auditQueue = serialQueue()
  readonly #active = new Map<AbortController, string>()
  readonly #notify?: () => void

  constructor(engineDirectory: string, notify?: () => void) {
    this.registryPath = path.join(engineDirectory, 'extensions.json')
    this.extensionsDir = path.join(engineDirectory, 'extensions')
    this.#notify = notify
  }

  async #readRegistry(): Promise<StoredRegistry> {
    const data = await readJSON<StoredRegistry>(this.registryPath)
    const entries = data?.version === 1 ? Object.entries(data.extensions ?? {}) : []
    const extensions = Object.assign(Object.create(null) as StoredRegistry['extensions'],
      Object.fromEntries(entries.filter(([id, value]) => EXTENSION_ID_RE.test(id) && value && typeof value === 'object')))
    return { version: 1, extensions }
  }

  #revisionPath(id: string, digest?: string) {
    return path.join(this.extensionsDir, digest && digestPattern.test(digest) ? `${id}-${digest}` : id)
  }

  async #audit(extensionId: string, method: string, allowed: boolean) {
    await this.#auditQueue(async () => {
      const filename = path.join(path.dirname(this.registryPath), 'extension-audit.jsonl')
      const size = await stat(filename).then((info) => info.size, () => 0)
      if (size >= 256 * 1024) {
        await rm(filename + '.old', { force: true })
        await rename(filename, filename + '.old')
      }
      await appendFile(filename, JSON.stringify({ time: Date.now(), extensionId, method, allowed }) + '\n', { mode: 0o600 })
    })
  }

  #cancel(id: string) {
    for (const [controller, executingId] of this.#active) {
      if (executingId === id) controller.abort()
    }
  }

  async inspect(sourceDir: string) {
    const { manifest, digest } = await readPackage(sourceDir)
    const prior = (await this.list()).find((item) => item.id === manifest.id)
    return { manifest, digest, previousPermissions: prior?.manifest.permissions }
  }

  async list(): Promise<InstalledExtension[]> {
    const registry = await this.#readRegistry()
    if (!Object.keys(registry.extensions).length) return []
    const isolation = await extensionIsolation()
    const items: InstalledExtension[] = []
    for (const [id, meta] of Object.entries(registry.extensions)) {
      const installPath = this.#revisionPath(id, meta.digest)
      let manifest: ExtensionManifest = { id, name: id, version: '0.0.0', author: 'unknown', main: 'index.js',
        engines: { zEngine: '>=3.0' }, permissions: [] }
      let lastError: string | undefined
      try {
        const installed = await readPackage(installPath)
        manifest = installed.manifest
        if (manifest.id !== id || !(await verifiedPath(installPath, installed.root))) throw new Error('Extension package identity does not match.')
        if (!meta.digest) lastError = legacyNotice
        else if (installed.digest !== meta.digest) lastError = 'Extension files changed. Reinstall to verify them.'
      } catch (error) {
        lastError = error instanceof Error ? error.message : 'Extension package unavailable.'
      }
      items.push({ id, manifest, enabled: Boolean(meta.enabled && !lastError), installedAt: meta.installedAt,
        updatedAt: meta.updatedAt, installPath, sourcePath: meta.sourcePath,
        isolation: isolation.available ? 'verified' : 'unavailable', revision: meta.digest, lastError })
    }
    return items.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))
  }

  async install(sourceDir: string, options?: { expectedDigest?: string; enable?: boolean; expectedId?: string }): Promise<InstalledExtension> {
    return this.#queue(async () => {
      const pkg = await readPackage(sourceDir)
      const { id } = pkg.manifest
      if ((options?.expectedId && options.expectedId !== id) ||
          (options?.expectedDigest && options.expectedDigest !== pkg.digest)) {
        throw extensionError('extension-changed', 'The package changed after review. Review it again before installing.')
      }
      await mkdir(this.extensionsDir, { recursive: true, mode: 0o700 })
      if (!(await lstat(this.extensionsDir)).isDirectory()) throw extensionError('extension-source', 'Invalid extension storage directory.')
      const registry = await this.#readRegistry()
      const previous = registry.extensions[id]
      const target = this.#revisionPath(id, pkg.digest)
      // Install a new immutable revision before atomically updating the active registry entry.
      const expected = await stat(target).then(() => true, () => false)
      if (expected) {
        const installed = await readPackage(target).catch(() => undefined)
        if (!installed || !(await verifiedPath(target, installed.root)) || installed.digest !== pkg.digest) {
          throw extensionError('extension-integrity', 'Stored revision is damaged. Uninstall it before reinstalling.')
        }
      } else {
        const staged = await mkdtemp(path.join(this.extensionsDir, '.install-'))
        try {
          const filename = path.join(staged, pkg.manifest.main)
          await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 })
          await writeFile(filename, pkg.code, { mode: 0o600, flag: 'wx' })
          await writeFile(path.join(staged, 'zxa-extension.json'), pkg.rawManifest, { mode: 0o600, flag: 'wx' })
          await rename(staged, target)
        } finally {
          await rm(staged, { recursive: true, force: true })
        }
      }
      const now = Date.now()
      registry.extensions[id] = { enabled: options?.enable ?? previous?.enabled ?? true,
        installedAt: previous?.installedAt ?? now, updatedAt: now, digest: pkg.digest, sourcePath: pkg.root }
      await writeJSON(this.registryPath, registry)
      this.#cancel(id)
      if (previous?.digest && previous.digest !== pkg.digest) {
        await rm(this.#revisionPath(id, previous.digest), { recursive: true, force: true }).catch(() => undefined)
      }
      this.#notify?.()
      return { id, manifest: pkg.manifest, enabled: registry.extensions[id].enabled,
        installedAt: registry.extensions[id].installedAt, updatedAt: now, installPath: target, sourcePath: pkg.root }
    })
  }

  update(id: string, sourceDir: string, expectedDigest: string) {
    if (!EXTENSION_ID_RE.test(id) || !digestPattern.test(expectedDigest)) throw new Error('Invalid extension update.')
    return this.install(sourceDir, { expectedId: id, expectedDigest })
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.#queue(async () => {
      const registry = await this.#readRegistry()
      const record = registry.extensions[id]
      if (!record) throw extensionError('extension-not-found', 'Extension not found.')
      if (enabled && !record.digest) throw extensionError('extension-integrity', legacyNotice)
      record.enabled = enabled
      record.updatedAt = Date.now()
      await writeJSON(this.registryPath, registry)
      if (!enabled) this.#cancel(id)
      this.#notify?.()
    })
  }

  async uninstall(id: string): Promise<void> {
    if (!EXTENSION_ID_RE.test(id)) throw new Error('Invalid extension ID.')
    await this.#queue(async () => {
      const registry = await this.#readRegistry()
      const record = registry.extensions[id]
      if (!record) return
      delete registry.extensions[id]
      await writeJSON(this.registryPath, registry)
      this.#cancel(id)
      await rm(this.#revisionPath(id, record.digest), { recursive: true, force: true })
      this.#notify?.()
    })
  }

  async enabledTools() {
    const installed = await this.list()
    const tools = installed.flatMap((ext) => {
      if (!ext.enabled || ext.lastError || !ext.revision || ext.isolation !== 'verified' ||
          !ext.manifest.permissions.includes('tools:register')) return []
      return (ext.manifest.contributes?.tools ?? []).map((tool) => ({
        extensionId: ext.id,
        extensionName: ext.manifest.name,
        qualifiedName: `ext_${ext.id.replace(/[^a-z0-9_]/gi, '_')}_${tool.name}`,
        resource: `${ext.id}:${tool.name}:${ext.revision}`,
        revision: ext.revision!,
        tool,
        permissions: ext.manifest.permissions,
      }))
    })
    const counts = new Map<string, number>()
    for (const tool of tools) counts.set(tool.qualifiedName, (counts.get(tool.qualifiedName) ?? 0) + 1)
    return tools.filter((tool) => counts.get(tool.qualifiedName) === 1)
  }

  async executeTool(
    extensionId: string,
    toolName: string,
    args: Record<string, unknown>,
    options: { projectRoot: string; signal?: AbortSignal; timeoutMs?: number; revision?: string; authorize?: () => boolean },
  ): Promise<{ output: string; logs: string[]; durationMs: number }> {
    const started = performance.now()
    const meta = (await this.#readRegistry()).extensions[extensionId]
    if (!meta?.enabled) throw extensionError('extension-disabled', 'Extension is not installed or is disabled.')
    if (!meta.digest || !digestPattern.test(meta.digest)) throw extensionError('extension-integrity', legacyNotice)
    if (options.revision && options.revision !== meta.digest) {
      throw extensionError('extension-changed', 'The extension changed. Review a new tool call before continuing.')
    }
    const target = this.#revisionPath(extensionId, meta.digest)
    const pkg = await readPackage(target)
    if (!(await verifiedPath(target, pkg.root)) || pkg.manifest.id !== extensionId || pkg.digest !== meta.digest) {
      throw extensionError('extension-integrity', 'Extension files changed. Reinstall to verify them.')
    }
    const { permissions, contributes } = pkg.manifest
    if (!permissions.includes('tools:register') || !contributes?.tools?.some((tool) => tool.name === toolName)) {
      throw extensionError('extension-permission', 'Extension has not declared this tool.')
    }
    const projectRoot = await workspaceRoot(options.projectRoot)
    const engineDirectory = await realpath(path.dirname(this.registryPath))
    if (projectRoot === path.parse(projectRoot).root || inside(projectRoot, engineDirectory) || inside(engineDirectory, projectRoot)) {
      throw extensionError('extension-scope', 'Select a project that is separate from engine storage.')
    }
    const isolation = await extensionIsolation()
    if (!isolation.available) throw extensionError('extension-isolation', isolation.reason ?? 'Extension isolation unavailable.')
    if (this.#active.size >= 2) throw extensionError('extension-busy', 'Too many extensions are running.')
    const controller = new AbortController()
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
    this.#active.set(controller, extensionId)
    const check = async () => {
      signal.throwIfAborted()
      const record = (await this.#readRegistry()).extensions[extensionId]
      if (!record?.enabled || record.digest !== pkg.digest || options.authorize?.() === false) {
        throw extensionError('extension-permission', 'Extension authorization has been revoked.')
      }
    }
    try {
      await check()
      const result = await runExtensionHost({
        extensionId, permissions, args, toolName, code: pkg.code.toString('utf8'), signal,
        timeoutMs: Math.max(500, Math.min(options.timeoutMs ?? 10_000, 30_000)),
        handle: async (method, input, rpcSignal) => {
          let allowed = false
          try {
            await check()
            rpcSignal.throwIfAborted()
            if (!permissions.includes('workspace:read')) throw new Error('Permission denied: extension does not declare workspace:read.')
            const request = rpcArguments(method, input)
            const output = 'depth' in request && request.depth !== undefined
              ? await listDir(projectRoot, request.relative, request.depth, rpcSignal, true)
              : await readFileLines(projectRoot, request.relative, request.startLine!, request.endLine!, rpcSignal, true)
            await check()
            allowed = true
            return sanitizeToolOutput('workspace-file', extensionId, output).content
          } finally {
            await this.#audit(extensionId, method === 'listFiles' || method === 'readFile' ? method : 'unknown', allowed)
          }
        },
      })
      await check()
      return { ...result, output: sanitizeToolOutput('plugin-result', `${extensionId}:${toolName}`, result.output).content,
        durationMs: Math.round(performance.now() - started) }
    } finally {
      this.#active.delete(controller)
    }
  }
}
