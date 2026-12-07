import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import type { McpServerConfig } from './types.js'
import path from 'node:path'
import { prepareSandbox } from '../safety/process-sandbox.js'
import { signalProcessGroup } from './process.js'

type StdioConfig = Extract<McpServerConfig, { type: 'stdio' }>

// MCP uses newline-delimited JSON-RPC on stdout. Own the process group so
// wrappers such as npx and uvx are closed together with their descendants.
export class GroupStdioTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: (message: JSONRPCMessage) => void
  readonly #buffer = new ReadBuffer({ maxBufferSize: 8 * 1024 * 1024 })
  readonly #config: StdioConfig
  #child?: ChildProcessWithoutNullStreams
  #finished?: Promise<void>
  #closing?: Promise<void>
  #diagnostic = ''

  get diagnostic() { return this.#diagnostic.trim() }

  constructor(config: StdioConfig, private readonly protectedPath: string) {
    this.#config = config
  }

  async start() {
    if (this.#child || this.#closing) throw new Error('MCP stdio transport is already used.')
    const args = this.#config.args ?? []
    const sandbox = await prepareSandbox({ command: this.#config.command, args, cwd: this.#config.cwd,
      env: this.#config.env, protectedPath: this.protectedPath,
      readableFiles: [this.#config.command, ...args].filter((item) => path.isAbsolute(item)) })
    if (this.#closing) {
      await sandbox.cleanup()
      throw new Error('MCP stdio transport closed before launch.')
    }
    const child = spawn(sandbox.executable, sandbox.args, {
      cwd: sandbox.cwd,
      env: sandbox.env,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.#child = child
    this.#finished = new Promise((resolve) => {
      child.once('exit', () => signalProcessGroup(child, 'SIGKILL'))
      child.once('close', () => {
        void sandbox.cleanup().catch(() => {})
        this.#child = undefined
        this.#buffer.clear()
        this.onclose?.()
        resolve()
      })
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      this.#diagnostic = (this.#diagnostic + chunk).slice(-1200)
    })
    child.stdin.on('error', (error) => this.onerror?.(error))
    child.stdout.on('data', (chunk: Buffer) => {
      try {
        this.#buffer.append(chunk)
        for (let message = this.#buffer.readMessage(); message; message = this.#buffer.readMessage()) {
          this.onmessage?.(message)
        }
      } catch (error) {
        this.onerror?.(error as Error)
        void this.close()
      }
    })
    await new Promise<void>((resolve, reject) => {
      child.on('error', (error) => { this.onerror?.(error); reject(error) })
      child.once('spawn', resolve)
    })
  }

  async send(message: JSONRPCMessage) {
    const child = this.#child
    if (!child || this.#closing) throw new Error('MCP stdio is disconnected.')
    await new Promise<void>((resolve, reject) => {
      child.stdin.write(serializeMessage(message), (error) => error ? reject(error) : resolve())
    })
  }

  close() {
    return this.#closing ??= (async () => {
      const child = this.#child
      if (!child) return
      child.stdin.end()
      signalProcessGroup(child, 'SIGTERM')
      const kill = setTimeout(() => signalProcessGroup(child, 'SIGKILL'), 300)
      try {
        await this.#finished
      } finally {
        clearTimeout(kill)
      }
    })()
  }
}
