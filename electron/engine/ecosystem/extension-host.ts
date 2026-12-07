import { randomUUID } from 'node:crypto'
import { EngineError } from '../core/errors.js'
import { redactSecrets } from '../safety/redaction.js'
import { startExtensionProcess } from '../safety/extension-sandbox.js'
import { signalProcessGroup } from './process.js'

const runner = String.raw`
const { createInterface } = require('node:readline');
const channel = createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Map();
const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\n');
let started = false;
channel.on('line', async (line) => {
  const message = JSON.parse(line);
  if (message.type === 'reply') {
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    if (message.error) call.reject(new Error(message.error));
    else call.resolve(message.result);
    return;
  }
  if (started || message.type !== 'start') process.exit(1);
  started = true;
  const { invocation, extensionId, permissions, code, toolName, args } = message;
  let next = 0;
  const rpc = (method, args) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    send({ type: 'request', invocation, id, method, args });
  });
  const logs = [];
  const log = (value) => { if (logs.length < 32) logs.push(String(value).slice(0, 300)); };
  const ctx = Object.freeze({
    extensionId,
    permissions: Object.freeze(permissions),
    log,
    workspace: Object.freeze({
      listFiles: (path = '.', depth = 2) => rpc('listFiles', { path, depth }),
      readFile: (path, startLine = 1, endLine = 200) => rpc('readFile', { path, startLine, endLine }),
    }),
  });
  try {
    const module = { exports: {} };
    const invoke = new Function('exports', 'module', 'console', code);
    invoke(module.exports, module, Object.freeze({ log, warn: log, error: log }));
    const extension = module.exports.default || module.exports;
    if (typeof extension.executeTool !== 'function') throw new Error('Extension must export executeTool.');
    const result = await extension.executeTool(toolName, args, ctx);
    send({ type: 'result', invocation, result: typeof result === 'string' ? result : JSON.stringify(result, null, 2), logs });
  } catch (error) {
    send({ type: 'error', invocation, error: error instanceof Error ? error.message : 'Extension failed.' });
  }
});
`

const MAX_FRAME = 64 * 1024
const MAX_EXCHANGE = 512 * 1024
const MAX_CALLS = 32

export interface ExtensionHostInput {
  extensionId: string
  permissions: readonly string[]
  toolName: string
  code: string
  args: Record<string, unknown>
  signal: AbortSignal
  timeoutMs: number
  handle: (method: string, args: unknown, signal: AbortSignal) => Promise<string>
}

function runtimeError(message: string) {
  return new EngineError('extension-runtime', `扩展运行失败：${message}`, `Extension execution failed: ${message}`)
}

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export async function runExtensionHost(input: ExtensionHostInput): Promise<{ output: string; logs: string[] }> {
  const invocation = randomUUID()
  const start = JSON.stringify({
    type: 'start', invocation, extensionId: input.extensionId, permissions: input.permissions,
    code: input.code, toolName: input.toolName, args: input.args,
  })
  if (Buffer.byteLength(start) > MAX_EXCHANGE) throw runtimeError('Extension request exceeds its size limit.')
  const deadline = AbortSignal.timeout(input.timeoutMs)
  const work = new AbortController()
  const signal = AbortSignal.any([input.signal, deadline, work.signal])
  const child = await startExtensionProcess(runner, signal)
  return new Promise((resolve, reject) => {
    let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0)
    let bytes = 0
    let lastId = 0
    let pending = 0
    let failure: Error | undefined
    let result: { output: string; logs: string[] } | undefined
    let stopped = false
    const stop = () => {
      if (stopped) return
      stopped = true
      work.abort()
      child.stdin.destroy()
      signalProcessGroup(child, 'SIGKILL')
    }
    const fail = (message: string) => {
      if (stopped) return
      failure = runtimeError(message)
      stop()
    }
    const onAbort = () => {
      if (stopped) return
      failure = input.signal.aborted
        ? new EngineError('aborted', '扩展执行已取消。', 'Extension execution aborted.')
        : new EngineError('extension-timeout', '扩展执行超时。', 'Extension execution timed out.')
      stop()
    }
    const write = (frame: string) => {
      if (!stopped) child.stdin.write(frame + '\n')
    }
    const respond = async (frame: Record<string, unknown>, id: number, method: string) => {
      try {
        const output = await input.handle(method, frame.args, signal)
        const encoded = JSON.stringify({ type: 'reply', id, result: output })
        if (Buffer.byteLength(encoded) > MAX_FRAME) throw new Error('RPC response exceeds its size limit.')
        write(encoded)
      } catch (error) {
        const message = error instanceof Error ? redactSecrets(error.message).slice(0, 300) : 'RPC denied.'
        write(JSON.stringify({ type: 'reply', id, error: message }))
      } finally {
        pending--
      }
    }
    const receive = (line: string) => {
      let frame: unknown
      try { frame = JSON.parse(line) } catch { fail('Invalid extension message.'); return }
      if (!object(frame) || frame.invocation !== invocation) {
        fail('Invalid extension message identity.')
      } else if (frame.type === 'request' && typeof frame.method === 'string' &&
          frame.id === lastId + 1 && lastId < MAX_CALLS && pending < 4) {
        pending++
        void respond(frame, ++lastId, frame.method)
      } else if (frame.type === 'result' && typeof frame.result === 'string' && Array.isArray(frame.logs) &&
          frame.logs.length <= 32 && frame.logs.every((log: unknown) => typeof log === 'string' && log.length <= 300)) {
        result = { output: redactSecrets(frame.result), logs: frame.logs.map((log: string) => redactSecrets(log)) }
        stop()
      } else if (frame.type === 'error' && typeof frame.error === 'string') {
        fail(redactSecrets(frame.error).slice(0, 300))
      } else {
        fail('Invalid extension message or RPC rate exceeded.')
      }
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (stopped) return
      bytes += chunk.length
      if (bytes > MAX_EXCHANGE) { fail('Extension response exceeds its size limit.'); return }
      buffer = Buffer.concat([buffer, chunk])
      let boundary: number
      while (!stopped && (boundary = buffer.indexOf(10)) !== -1) {
        if (boundary > MAX_FRAME) { fail('Extension frame exceeds its size limit.'); return }
        const line = buffer.subarray(0, boundary).toString('utf8')
        buffer = buffer.subarray(boundary + 1)
        receive(line)
      }
      if (!stopped && buffer.length > MAX_FRAME) fail('Extension frame exceeds its size limit.')
    })
    child.stdin.on('error', () => fail('Extension input closed unexpectedly.'))
    child.once('error', () => fail('Could not start the extension host.'))
    child.once('close', () => {
      signal.removeEventListener('abort', onAbort)
      stop()
      if (failure || !result) reject(failure ?? runtimeError('Extension host exited without a result.'))
      else resolve(result)
    })
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    else write(start)
  })
}
