import { createHash } from 'node:crypto'
import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import type { PermissionMode } from '../contracts.js'
import type { ToolSchema } from '../core/provider.js'
import { headTail } from '../core/context.js'
import { missing, readJSON, serialQueue, writeJSON } from '../storage/files.js'
import { GroupStdioTransport } from './mcp-stdio.js'
import type { McpServerConfig, McpServerInfo, McpSnapshot } from './types.js'

const CONNECT_TIMEOUT = 15_000
const CALL_TIMEOUT = 60_000
type ServerMap = Record<string, McpServerConfig>

export function objectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stringMap(value: unknown, field: string) {
  if (value === undefined) return undefined
  if (!objectRecord(value) || Object.values(value).some((item) => typeof item !== 'string')) {
    throw new Error(`${field} must be a map of strings.`)
  }
  return value as Record<string, string>
}

function serverName(name: string) {
  if (typeof name !== 'string' || !name.trim() || name.length > 128 || /[\r\n\0]/.test(name)) {
    throw new Error('Invalid MCP server name.')
  }
  return name
}

export function parseMcpServer(value: unknown): McpServerConfig {
  if (!objectRecord(value)) throw new Error('Expected an MCP server object.')
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') throw new Error('enabled must be a boolean.')
  const enabled = value.enabled ?? (value.disabled !== true)
  const type = value.type ?? value.transport
  if (['stdio', 'local'].includes(String(type)) || (!type && value.command !== undefined)) {
    const command = typeof value.command === 'string' ? value.command.trim() : ''
    if (!command || command.includes('\0')) throw new Error('stdio requires a command.')
    if (value.args !== undefined && (!Array.isArray(value.args) || value.args.some((arg) => typeof arg !== 'string' || arg.includes('\0')))) {
      throw new Error('args must be an array of strings.')
    }
    if (value.cwd !== undefined && (typeof value.cwd !== 'string' || !value.cwd || value.cwd.includes('\0'))) {
      throw new Error('cwd must be a directory path.')
    }
    return { type: 'stdio', command, args: value.args as string[] | undefined, env: stringMap(value.env, 'env'), cwd: value.cwd, enabled }
  }
  if (!type || ['http', 'sse', 'streamable-http', 'streamableHttp', 'remote'].includes(String(type))) {
    if (typeof value.url !== 'string' || !value.url.trim()) throw new Error('HTTP and SSE require a URL.')
    if (!value.url.includes('${')) validateUrl(value.url)
    const headers = stringMap(value.headers, 'headers')
    try { if (headers) new Headers(headers) } catch { throw new Error('Invalid HTTP request headers.') }
    return { type: type === 'sse' || (!type && /\/sse\/?(?:\?|$)/.test(value.url)) ? 'sse' : 'http', url: value.url.trim(), headers, enabled }
  }
  throw new Error(`Unsupported MCP transport: ${String(type)}`)
}

export function parseMcpConfig(value: unknown): { mcpServers: ServerMap } {
  if (!objectRecord(value) || !objectRecord(value.mcpServers)) throw new Error('Expected a JSON object containing mcpServers.')
  return { mcpServers: Object.fromEntries(Object.entries(value.mcpServers).map(([name, server]) => {
    try {
      return [serverName(name), parseMcpServer(server)]
    } catch (error) {
      throw new Error(`${name}: ${messageOf(error)}`)
    }
  })) }
}

function validateUrl(value: string) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('Use an HTTP(S) MCP URL without embedded credentials or a fragment.')
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Remote MCP servers require HTTPS.')
  }
  return url
}

export function mcpToolName(server: string, tool: string) {
  const plain = `mcp__${server}__${tool}`
  if (/^[a-zA-Z0-9_-]{1,64}$/.test(plain) && ![server, tool].some((item) => item.includes('__') || item.startsWith('_') || item.endsWith('_'))) {
    return plain
  }
  const clean = (item: string) => item.replace(/[^a-zA-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 16) || 'tool'
  const hash = createHash('sha256').update(JSON.stringify([server, tool])).digest('hex').slice(0, 16)
  return `mcp__${clean(server)}__${clean(tool)}__${hash}`
}

export function mcpPermission(mode: PermissionMode, readOnly: boolean): 'allow' | 'ask' | 'deny' {
  // Server-provided annotations constrain visibility and grant no authority.
  return mode === 'plan' && !readOnly ? 'deny' : 'ask'
}

function interpolate(text: string) {
  return text.replace(/\$\{(?:env:)?([A-Za-z_][A-Za-z_0-9]*)(?::-(.*?))?\}/g, (_match, variable: string, fallback?: string) => {
    const value = process.env[variable] || fallback
    if (value === undefined) throw new Error(`Missing environment variable ${variable}.`)
    return value
  })
}

function interpolatedMap(value?: Record<string, string>) {
  return Object.fromEntries(Object.entries(value ?? {}).map(([key, item]) => [key, interpolate(item)]))
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function redactedEndpoint(config: McpServerConfig) {
  if (config.type === 'stdio') return config.command
  try {
    const { origin, pathname } = validateUrl(config.url)
    return pathname.includes('${') ? origin : origin + pathname
  } catch {
    return ''
  }
}

interface Connection {
  name: string
  config: McpServerConfig
  controller: AbortController
  status: McpServerInfo['status']
  error?: string
  predecessor?: Promise<void>
  disconnecting?: Promise<void>
  client?: Client
  transport?: Transport
  tools: Map<string, Tool>
  secrets: string[]
  refreshTimer?: ReturnType<typeof setTimeout>
}

export interface McpTool {
  server: string
  qualifiedName: string
  tool: Tool
  connection: Connection
}

export class McpManager {
  readonly path: string
  readonly #queue = serialQueue()
  readonly #changed: () => void
  readonly #entries = new Map<string, Connection>()
  readonly #tasks = new Set<Promise<void>>()
  readonly #timeout: number
  #configError?: string
  #watcher?: FSWatcher
  #reloadTimer?: ReturnType<typeof setTimeout>
  #closed = false

  constructor(directory: string, changed = () => {}, timeoutMs = CONNECT_TIMEOUT) {
    this.path = path.join(directory, 'mcp.json')
    this.#changed = changed
    this.#timeout = timeoutMs
  }

  snapshot(): McpSnapshot {
    return {
      path: this.path, error: this.#configError,
      servers: [...this.#entries.values()].map((entry) => ({
        name: entry.name, transport: entry.config.type, enabled: entry.config.enabled, status: entry.status,
        endpoint: redactedEndpoint(entry.config), error: entry.error,
        tools: [...entry.tools].map(([qualifiedName, tool]) => ({
          name: tool.name, qualifiedName, description: tool.description?.slice(0, 2000),
          readOnly: tool.annotations?.readOnlyHint === true,
        })),
      })),
    }
  }

  async initialize(legacy?: unknown, watchChanges = true) {
    await this.#queue(async () => {
      if (this.#closed) return
      try {
        await mkdir(path.dirname(this.path), { recursive: true, mode: 0o700 })
        let raw = await readJSON<unknown>(this.path)
        if (raw === undefined) {
          const servers = Object.entries(objectRecord(legacy) ? legacy : {}).flatMap(([name, item]) => {
            if (!objectRecord(item)) return []
            const cmd = Array.isArray(item.command) ? item.command : undefined
            try {
              return [[serverName(name), parseMcpServer({
                ...item, ...(cmd ? { command: cmd[0], args: cmd.slice(1) } : {}), enabled: false,
              })] as const]
            } catch {
              return []
            }
          })
          raw = { mcpServers: Object.fromEntries(servers) }
          await writeJSON(this.path, raw)
        }
        this.#apply(raw)
      } catch (error) {
        this.#configError = messageOf(error)
        this.#changed()
      }
      if (watchChanges) this.#watch()
    })
  }

  #watch() {
    if (this.#watcher || this.#closed) return
    try {
      this.#watcher = watch(path.dirname(this.path), { persistent: false }, (_event, name) => {
        if (name && name !== 'mcp.json') return
        clearTimeout(this.#reloadTimer)
        this.#reloadTimer = setTimeout(() => { void this.reload() }, 80)
      })
      this.#watcher.on('error', () => {
        this.#watcher?.close()
        this.#watcher = undefined
      })
    } catch { /* Settings operations and explicit reconnect still reload the file. */ }
  }

  async ensureFile() {
    return this.#queue(async () => {
      if (!await stat(this.path).catch((error: unknown) => {
        if (!missing(error)) throw error
        return undefined
      })) {
        const config = { mcpServers: {} }
        await writeJSON(this.path, config)
        this.#apply(config)
      }
      return this.path
    })
  }

  async reload() {
    await this.#queue(async () => {
      if (this.#closed) return
      try {
        this.#apply(await readJSON(this.path) ?? { mcpServers: {} })
      } catch (error) {
        this.#configError = messageOf(error)
        this.#changed()
      }
    })
    return this.snapshot()
  }

  #apply(raw: unknown) {
    if (this.#closed) return
    if (!objectRecord(raw) || !objectRecord(raw.mcpServers)) throw new Error('Expected a JSON object containing mcpServers.')
    this.#configError = undefined
    for (const [name, entry] of this.#entries) {
      if (!Object.hasOwn(raw.mcpServers, name)) {
        this.#entries.delete(name)
        this.#track(this.#disconnect(entry))
      }
    }
    for (const [name, rawServer] of Object.entries(raw.mcpServers)) {
      const previous = this.#entries.get(name)
      try {
        const config = parseMcpServer(rawServer)
        serverName(name)
        if (previous && JSON.stringify(previous.config) === JSON.stringify(config)) continue
        this.#replace(name, config, previous)
      } catch (error) {
        const predecessor = previous && this.#disconnect(previous)
        if (predecessor) this.#track(predecessor)
        this.#entries.set(name, {
          name, predecessor, config: { type: 'stdio', command: '', enabled: false }, tools: new Map(),
          status: 'error', error: messageOf(error), controller: new AbortController(), secrets: [],
        })
      }
    }
    this.#changed()
  }

  #replace(name: string, config: McpServerConfig, previous?: Connection) {
    const closed = previous ? this.#disconnect(previous) : undefined
    const entry: Connection = {
      name, config, predecessor: closed, controller: new AbortController(), status: config.enabled ? 'connecting' : 'disabled', tools: new Map(), secrets: [],
    }
    this.#entries.set(name, entry)
    if (config.enabled) {
      this.#track((async () => {
        await closed
        entry.predecessor = undefined
        if (!entry.controller.signal.aborted) await this.#connect(entry)
      })())
    } else if (closed) this.#track(closed)
  }

  #track(task: Promise<void>) {
    this.#tasks.add(task)
    void task.then(() => this.#tasks.delete(task), () => this.#tasks.delete(task))
  }

  #safeError(entry: Connection, error: unknown) {
    let text = messageOf(error)
    for (const secret of entry.secrets) if (secret) text = text.replaceAll(secret, '[redacted]')
    return headTail(text, 900)
  }

  async #discover(client: Client, signal: AbortSignal) {
    const registered: Tool[] = []
    const cursors = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { signal, timeout: this.#timeout })
      registered.push(...page.tools)
      cursor = page.nextCursor
      if (registered.length > 2048 || cursors.size >= 128 || (cursor && cursors.has(cursor))) {
        throw new Error('Invalid or excessive MCP tool pagination.')
      }
      if (cursor) cursors.add(cursor)
    } while (cursor)
    return registered
  }

  async #connect(entry: Connection) {
    const timeout = AbortSignal.timeout(this.#timeout)
    const signal = AbortSignal.any([timeout, entry.controller.signal])
    const publish = (tools: Tool[]) => {
      if (entry.controller.signal.aborted) return
      entry.tools = new Map(tools.map((tool) => [mcpToolName(entry.name, tool.name), tool]))
      entry.status = 'online'
      entry.error = undefined
      this.#changed()
    }
    const attempt = async (transport: Transport) => {
      const client = new Client({ name: 'Z Engine', version: '1.0.0' })
      entry.client = client
      entry.transport = transport
      client.onclose = () => {
        if (entry.controller.signal.aborted || entry.status !== 'online' || entry.client !== client) return
        entry.status = 'error'
        entry.error = transport instanceof GroupStdioTransport && transport.diagnostic
          ? this.#safeError(entry, transport.diagnostic) : 'Connection closed.'
        entry.tools.clear()
        this.#changed()
      }
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
        clearTimeout(entry.refreshTimer)
        entry.refreshTimer = setTimeout(() => {
          if (entry.controller.signal.aborted || entry.client !== client || entry.status !== 'online') return
          const refreshSignal = AbortSignal.any([entry.controller.signal, AbortSignal.timeout(this.#timeout)])
          void this.#discover(client, refreshSignal).then((tools) => {
            if (entry.client === client && entry.status === 'online') publish(tools)
          }).catch(() => {})
        }, 100)
      })
      try {
        await abortable(client.connect(transport, { timeout: this.#timeout, signal }), signal)
        const tools = await abortable(this.#discover(client, signal), signal)
        publish(tools)
      } catch (error) {
        await transport.close().catch(() => {})
        if (entry.client === client) {
          entry.client = undefined
          entry.transport = undefined
        }
        const diagnostic = transport instanceof GroupStdioTransport ? transport.diagnostic : ''
        throw diagnostic ? new Error(messageOf(error) + '\n' + diagnostic) : error
      }
    }
    try {
      const config = entry.config
      if (config.type === 'stdio') {
        const env = interpolatedMap(config.env)
        entry.secrets = Object.values(env).filter((value) => value.length > 2)
        await attempt(new GroupStdioTransport({
          ...config, command: interpolate(config.command), args: config.args?.map(interpolate),
          cwd: config.cwd ? interpolate(config.cwd) : undefined, env,
        }, path.dirname(this.path)))
      } else {
        const url = validateUrl(interpolate(config.url))
        const headers = interpolatedMap(config.headers)
        entry.secrets = [...Object.values(headers), ...Object.values(headers).flatMap((value) => value.split(/\s+/)),
          ...url.searchParams.values()].filter((value) => value.length > 2)
        const fetchBound: typeof fetch = (target, init) => {
          const address = new URL(target instanceof Request ? target.url : String(target))
          if (address.origin !== url.origin) throw new Error('MCP requests must stay on the configured origin.')
          return fetch(target, { ...init, redirect: 'error' })
        }
        const options = { requestInit: { headers, redirect: 'error' as const }, fetch: fetchBound }
        const sse = () => new SSEClientTransport(url, options)
        if (config.type === 'sse') await attempt(sse())
        else {
          try {
            await attempt(new StreamableHTTPClientTransport(url, options))
          } catch (error) {
            signal.throwIfAborted()
            if (!(error instanceof StreamableHTTPError && [404, 405].includes(error.code ?? 0))) throw error
            await attempt(sse())
          }
        }
      }
    } catch (error) {
      if (entry.controller.signal.aborted) return
      entry.status = 'error'
      entry.error = timeout.aborted ? 'Connection timed out.' : this.#safeError(entry, error)
      entry.tools.clear()
      this.#changed()
    }
  }

  #disconnect(entry: Connection) {
    return entry.disconnecting ??= (async () => {
      clearTimeout(entry.refreshTimer)
      entry.controller.abort(new Error('MCP server was disconnected.'))
      entry.tools.clear()
      await Promise.allSettled([entry.predecessor, entry.transport?.close()])
      entry.predecessor = undefined
      entry.transport = undefined
      entry.client = undefined
    })()
  }

  #mutate(update: (servers: Record<string, unknown>) => void) {
    return this.#queue(async () => {
      if (this.#closed) throw new Error('The MCP manager is closed.')
      const raw = await readJSON<unknown>(this.path) ?? { mcpServers: {} }
      if (!objectRecord(raw) || !objectRecord(raw.mcpServers)) throw new Error('Expected a JSON object containing mcpServers.')
      const servers: Record<string, unknown> = Object.assign(Object.create(null), raw.mcpServers)
      update(servers)
      const next = { ...raw, mcpServers: servers }
      await writeJSON(this.path, next)
      this.#apply(next)
      return this.snapshot()
    })
  }

  save(name: string, input: unknown) {
    return this.#mutate((servers) => { servers[serverName(name)] = parseMcpServer(input) })
  }

  importJson(json: string) {
    if (typeof json !== 'string' || json.length > 1024 * 1024) throw new Error('Invalid MCP JSON import.')
    const { mcpServers } = parseMcpConfig(JSON.parse(json))
    return this.#mutate((servers) => { Object.assign(servers, mcpServers) })
  }

  setEnabled(name: string, enabled: boolean) {
    return this.#mutate((servers) => { servers[name] = { ...parseMcpServer(servers[name]), enabled: enabled === true } })
  }

  remove(name: string) {
    return this.#mutate((servers) => { delete servers[name] })
  }

  async reconnect(name: string) {
    await this.reload()
    return this.#queue(async () => {
      if (this.#closed) throw new Error('The MCP manager is closed.')
      const entry = this.#entries.get(name)
      if (!entry?.config.enabled) throw new Error('Enable the MCP server before reconnecting.')
      if (entry.status !== 'connecting') this.#replace(name, entry.config, entry)
      this.#changed()
      return this.snapshot()
    })
  }

  tools(mode: PermissionMode) {
    const tools = new Map<string, McpTool>()
    for (const connection of this.#entries.values()) {
      if (connection.status !== 'online') continue
      for (const [qualifiedName, tool] of connection.tools) {
        if (mcpPermission(mode, tool.annotations?.readOnlyHint === true) === 'deny') continue
        tools.set(qualifiedName, { server: connection.name, qualifiedName, tool, connection })
      }
    }
    return tools
  }

  definition(entry: McpTool): ToolSchema {
    return { type: 'function', function: {
      name: entry.qualifiedName, description: entry.tool.description || `${entry.server}: ${entry.tool.name}`,
      parameters: entry.tool.inputSchema,
    } }
  }

  async call(entry: McpTool, args: Record<string, unknown>, signal: AbortSignal) {
    const connection = this.#entries.get(entry.server)
    if (connection !== entry.connection || !connection.client || connection.tools.get(entry.qualifiedName) !== entry.tool) {
      throw new Error('The MCP tool changed or disconnected. Use the current tool list.')
    }
    const combined = AbortSignal.any([signal, connection.controller.signal, AbortSignal.timeout(CALL_TIMEOUT)])
    combined.throwIfAborted()
    try {
      const result = await abortable(connection.client.callTool(
        { name: entry.tool.name, arguments: args }, undefined, { signal: combined, timeout: CALL_TIMEOUT },
      ), combined)
      const items = Array.isArray(result.content) ? result.content : []
      const details = items.map((item) => {
        if (!objectRecord(item)) return ''
        if (typeof item.text === 'string') return item.text
        if (objectRecord(item.resource) && typeof item.resource.text === 'string') return item.resource.text
        return typeof item.uri === 'string' ? item.uri : `[${String(item.type)}]`
      }).filter(Boolean)
      if (result.structuredContent) details.push(JSON.stringify(result.structuredContent))
      const output = headTail(details.join('\n') || 'MCP tool returned no text.')
      return { output, error: result.isError === true ? 'The MCP tool reported an error.' : undefined }
    } catch (error) {
      throw new Error(this.#safeError(connection, error))
    }
  }

  async dispose() {
    this.#closed = true
    this.#watcher?.close()
    clearTimeout(this.#reloadTimer)
    await Promise.allSettled([...this.#entries.values()].map((entry) => this.#disconnect(entry)))
    await Promise.allSettled(this.#tasks)
    this.#entries.clear()
  }
}
