import { cp, mkdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { EngineError } from '../core/errors.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import { missing, readJSON, serialQueue, writeJSON } from '../storage/files.js'
import { listDir, readFileLines } from '../tools/read.js'
import { inside, resolveTarget } from '../tools/workspace.js'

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
}

interface StoredRegistry {
  version: 1
  extensions: Record<string, { enabled: boolean; installedAt: number; updatedAt: number; lastError?: string }>
}

const EXTENSION_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const ENGINE_VERSION_NUM = 3.0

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
  if (!main || path.isAbsolute(main) || main.includes('..') || !/\.(?:mjs|js)$/i.test(main)) {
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

// Isolated worker runner script: executes untrusted plugin code inside a vm context
// with NO access to Node globals, require, process, fs, net, or Electron APIs.
const ISOLATED_WORKER_SCRIPT = `
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');

let nextReqId = 1;
const pending = new Map();

parentPort.on('message', (msg) => {
  if (msg && msg.type === 'rpc-response' && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error));
    else resolve(msg.result);
  }
});

function callHost(method, args) {
  return new Promise((resolve, reject) => {
    const id = nextReqId++;
    pending.set(id, { resolve, reject });
    parentPort.postMessage({ type: 'rpc-request', id, method, args });
  });
}

(async () => {
  try {
    const logs = [];
    const ctx = Object.freeze({
      extensionId: workerData.extensionId,
      permissions: Object.freeze([...workerData.permissions]),
      log: (msg) => { if (logs.length < 50) logs.push(String(msg).slice(0, 300)); },
      workspace: Object.freeze({
        listFiles: (relPath = '.', depth = 2) => callHost('workspace:listFiles', { path: relPath, depth }),
        readFile: (relPath, startLine = 1, endLine = 200) => callHost('workspace:readFile', { path: relPath, startLine, endLine }),
      }),
    });

    const sandbox = Object.create(null);
    sandbox.Object = Object;
    sandbox.Array = Array;
    sandbox.String = String;
    sandbox.Number = Number;
    sandbox.Boolean = Boolean;
    sandbox.Math = Math;
    sandbox.Date = Date;
    sandbox.JSON = JSON;
    sandbox.RegExp = RegExp;
    sandbox.Map = Map;
    sandbox.Set = Set;
    sandbox.Error = Error;
    sandbox.Promise = Promise;
    sandbox.console = Object.freeze({ log: ctx.log, warn: ctx.log, error: ctx.log });
    sandbox.__exports = {};

    const wrapped = '(function(exports){\\n' + workerData.code + '\\n})(this.__exports);';
    const script = new vm.Script(wrapped, { filename: workerData.entryName });
    const vmContext = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });
    script.runInContext(vmContext, { timeout: 3000 });

    const mod = sandbox.__exports && (sandbox.__exports.default || sandbox.__exports);
    if (!mod || typeof mod.executeTool !== 'function') {
      throw new Error('Extension must export executeTool(toolName, args, ctx).');
    }
    const output = await mod.executeTool(workerData.toolName, workerData.args, ctx);
    parentPort.postMessage({
      type: 'done',
      result: typeof output === 'string' ? output : JSON.stringify(output, null, 2),
      logs,
    });
  } catch (err) {
    parentPort.postMessage({
      type: 'error',
      error: err && err.message ? err.message : String(err),
    });
  }
})();
`

export class ExtensionManager {
  readonly registryPath: string
  readonly extensionsDir: string
  readonly #queue = serialQueue()
  readonly #notify?: () => void

  constructor(engineDirectory: string, notify?: () => void) {
    this.registryPath = path.join(engineDirectory, 'extensions.json')
    this.extensionsDir = path.join(engineDirectory, 'extensions')
    this.#notify = notify
  }

  async #readRegistry(): Promise<StoredRegistry> {
    const data = await readJSON<StoredRegistry>(this.registryPath).catch(() => undefined)
    return data && data.version === 1 && data.extensions ? data : { version: 1, extensions: {} }
  }

  async #writeRegistry(registry: StoredRegistry): Promise<void> {
    await writeJSON(this.registryPath, registry)
  }

  async #loadManifestFrom(dir: string): Promise<ExtensionManifest> {
    const manifestPath = path.join(dir, 'zxa-extension.json')
    const raw = await readJSON<unknown>(manifestPath).catch(() => undefined)
    const manifest = validateManifest(raw)
    const rootReal = await realpath(dir)
    const entryReal = await realpath(path.join(dir, manifest.main)).catch(() => {
      throw new EngineError('extension-entry', `找不到扩展入口文件：${manifest.main}`, `Extension entry file not found: ${manifest.main}`)
    })
    if (!inside(rootReal, entryReal)) {
      throw new EngineError('extension-entry', '扩展入口文件越出插件目录边界。', 'Extension entry escapes plugin directory.')
    }
    return manifest
  }

  async list(): Promise<InstalledExtension[]> {
    const registry = await this.#readRegistry()
    const items: InstalledExtension[] = []
    for (const [id, meta] of Object.entries(registry.extensions)) {
      const installPath = path.join(this.extensionsDir, id)
      try {
        const manifest = await this.#loadManifestFrom(installPath)
        items.push({
          id,
          manifest,
          enabled: meta.enabled,
          installedAt: meta.installedAt,
          updatedAt: meta.updatedAt,
          installPath,
          lastError: meta.lastError,
        })
      } catch (error) {
        items.push({
          id,
          manifest: {
            id,
            name: id,
            version: '0.0.0',
            author: 'unknown',
            main: 'index.js',
            engines: { zEngine: '>=3.0' },
            permissions: [],
          },
          enabled: false,
          installedAt: meta.installedAt,
          updatedAt: meta.updatedAt,
          installPath,
          lastError: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return items.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))
  }

  async install(sourceDir: string, options?: { enable?: boolean }): Promise<InstalledExtension> {
    return this.#queue(async () => {
      const resolvedSource = await realpath(sourceDir)
      const info = await stat(resolvedSource)
      if (!info.isDirectory()) throw new EngineError('extension-source', '扩展安装路径必须是目录。', 'Extension source must be a directory.')
      const manifest = await this.#loadManifestFrom(resolvedSource)
      await mkdir(this.extensionsDir, { recursive: true, mode: 0o700 })
      const targetDir = path.join(this.extensionsDir, manifest.id)
      const registry = await this.#readRegistry()
      const existing = registry.extensions[manifest.id]
      await rm(targetDir, { recursive: true, force: true })
      await cp(resolvedSource, targetDir, { recursive: true })
      const now = Date.now()
      registry.extensions[manifest.id] = {
        enabled: options?.enable ?? existing?.enabled ?? true,
        installedAt: existing?.installedAt ?? now,
        updatedAt: now,
      }
      await this.#writeRegistry(registry)
      this.#notify?.()
      return {
        id: manifest.id,
        manifest,
        enabled: registry.extensions[manifest.id].enabled,
        installedAt: registry.extensions[manifest.id].installedAt,
        updatedAt: now,
        installPath: targetDir,
      }
    })
  }

  async update(id: string, sourceDir: string): Promise<InstalledExtension> {
    if (!EXTENSION_ID_RE.test(id)) throw new Error('Invalid extension ID.')
    const manifest = await this.#loadManifestFrom(await realpath(sourceDir))
    if (manifest.id !== id) {
      throw new EngineError('extension-update', `更新包 ID（${manifest.id}）与目标扩展（${id}）不一致。`, `Update package ID (${manifest.id}) does not match target extension (${id}).`)
    }
    return this.install(sourceDir)
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.#queue(async () => {
      const registry = await this.#readRegistry()
      if (!registry.extensions[id]) throw new EngineError('extension-not-found', `未找到扩展：${id}`, `Extension not found: ${id}`)
      registry.extensions[id].enabled = Boolean(enabled)
      registry.extensions[id].updatedAt = Date.now()
      await this.#writeRegistry(registry)
      this.#notify?.()
    })
  }

  async uninstall(id: string): Promise<void> {
    await this.#queue(async () => {
      if (!EXTENSION_ID_RE.test(id)) throw new Error('Invalid extension ID.')
      const registry = await this.#readRegistry()
      delete registry.extensions[id]
      await rm(path.join(this.extensionsDir, id), { recursive: true, force: true })
      await this.#writeRegistry(registry)
      this.#notify?.()
    })
  }

  async enabledTools(): Promise<Array<{ extensionId: string; extensionName: string; qualifiedName: string; tool: ExtensionToolContribution; permissions: ExtensionPermission[] }>> {
    const installed = await this.list()
    const result: Array<{ extensionId: string; extensionName: string; qualifiedName: string; tool: ExtensionToolContribution; permissions: ExtensionPermission[] }> = []
    for (const ext of installed) {
      if (!ext.enabled || ext.lastError) continue
      if (!ext.manifest.permissions.includes('tools:register')) continue
      for (const tool of ext.manifest.contributes?.tools ?? []) {
        result.push({
          extensionId: ext.id,
          extensionName: ext.manifest.name,
          qualifiedName: `ext_${ext.id.replace(/[^a-z0-9_]/gi, '_')}_${tool.name}`,
          tool,
          permissions: ext.manifest.permissions,
        })
      }
    }
    return result
  }

  async executeTool(
    extensionId: string,
    toolName: string,
    args: Record<string, unknown>,
    options: { projectRoot: string; signal?: AbortSignal; timeoutMs?: number },
  ): Promise<{ output: string; logs: string[]; durationMs: number }> {
    const started = performance.now()
    const registry = await this.#readRegistry()
    const meta = registry.extensions[extensionId]
    if (!meta || !meta.enabled) {
      throw new EngineError('extension-disabled', `扩展 ${extensionId} 未安装或已禁用。`, `Extension ${extensionId} is not installed or is disabled.`)
    }
    const installDir = path.join(this.extensionsDir, extensionId)
    const manifest = await this.#loadManifestFrom(installDir)
    if (!manifest.permissions.includes('tools:register')) {
      throw new EngineError('extension-permission', `扩展 ${extensionId} 未声明 tools:register 权限。`, `Extension ${extensionId} lacks tools:register permission.`)
    }
    const entryPath = path.join(installDir, manifest.main)
    const code = await readFile(entryPath, 'utf8')
    const projectRoot = await realpath(options.projectRoot)
    const timeoutMs = Math.max(500, Math.min(options.timeoutMs ?? 10_000, 30_000))
    const canReadWorkspace = manifest.permissions.includes('workspace:read')

    return await new Promise((resolve, reject) => {
      const worker = new Worker(ISOLATED_WORKER_SCRIPT, {
        eval: true,
        env: {},
        resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
        workerData: {
          extensionId: manifest.id,
          permissions: manifest.permissions,
          code,
          entryName: manifest.main,
          toolName,
          args,
        },
      })
      let settled = false
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
        void worker.terminate().catch(() => undefined)
        fn()
      }
      const onAbort = () => finish(() => reject(new EngineError('aborted', '扩展执行已取消。', 'Extension execution aborted.')))
      options.signal?.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => {
        finish(() => reject(new EngineError('extension-timeout', `扩展 ${extensionId} 执行超时（${timeoutMs}ms）。`, `Extension ${extensionId} timed out after ${timeoutMs}ms.`)))
      }, timeoutMs)
      timer.unref?.()

      worker.on('message', async (msg: { type: string; id?: number; method?: string; args?: Record<string, unknown>; result?: string; logs?: string[]; error?: string }) => {
        if (msg.type === 'rpc-request' && typeof msg.id === 'number') {
          try {
            if (!canReadWorkspace) {
              throw new Error('Permission denied: extension does not declare workspace:read.')
            }
            if (msg.method === 'workspace:listFiles') {
              const rel = typeof msg.args?.path === 'string' ? msg.args.path : '.'
              const depth = typeof msg.args?.depth === 'number' ? Math.max(1, Math.min(4, Math.floor(msg.args.depth))) : 2
              const listing = await listDir(projectRoot, rel, depth, options.signal ?? new AbortController().signal)
              worker.postMessage({ type: 'rpc-response', id: msg.id, result: listing })
            } else if (msg.method === 'workspace:readFile') {
              const rel = typeof msg.args?.path === 'string' ? msg.args.path : ''
              const startLine = typeof msg.args?.startLine === 'number' ? Math.max(1, Math.floor(msg.args.startLine)) : 1
              const endLine = typeof msg.args?.endLine === 'number' ? Math.max(startLine, Math.min(startLine + 200, Math.floor(msg.args.endLine))) : startLine + 199
              const resolved = await resolveTarget(projectRoot, rel)
              const relSafe = path.relative(projectRoot, resolved)
              const text = await readFileLines(projectRoot, relSafe, startLine, endLine, options.signal ?? new AbortController().signal)
              worker.postMessage({ type: 'rpc-response', id: msg.id, result: text })
            } else {
              throw new Error(`Unsupported host RPC method: ${String(msg.method)}`)
            }
          } catch (error) {
            worker.postMessage({ type: 'rpc-response', id: msg.id, error: error instanceof Error ? error.message : String(error) })
          }
          return
        }
        if (msg.type === 'done') {
          const sanitized = sanitizeToolOutput('plugin-result', `${extensionId}:${toolName}`, msg.result ?? '')
          finish(() => resolve({
            output: sanitized.content,
            logs: Array.isArray(msg.logs) ? msg.logs : [],
            durationMs: Math.round(performance.now() - started),
          }))
          return
        }
        if (msg.type === 'error') {
          finish(() => reject(new EngineError('extension-runtime', `扩展 ${extensionId} 执行失败：${msg.error}`, `Extension ${extensionId} failed: ${msg.error}`)))
        }
      })

      worker.on('error', (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        finish(() => reject(new EngineError('extension-runtime', `扩展 ${extensionId} 运行异常：${message}`, `Extension ${extensionId} crashed: ${message}`)))
      })
      worker.on('exit', (code) => {
        if (!settled && code !== 0) {
          finish(() => reject(new EngineError('extension-runtime', `扩展 ${extensionId} 异常退出（exit ${code}）。`, `Extension ${extensionId} exited unexpectedly (${code}).`)))
        }
      })
    })
  }
}

export async function missingExtensionDir(dir: string): Promise<boolean> {
  try {
    await stat(dir)
    return false
  } catch (error) {
    return missing(error)
  }
}
