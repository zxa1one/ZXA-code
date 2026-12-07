import { spawn } from 'node:child_process'
import type { Writable } from 'node:stream'
import type { CommandCompletion, SandboxPolicy } from '../contracts.js'
import { OutputBuffer } from '../core/context.js'
import { aborted } from '../core/errors.js'
import { prepareSandbox } from '../safety/process-sandbox.js'
import { executableEnvironment, signalProcessGroup } from '../ecosystem/process.js'

export async function runCommand(
  command: string,
  cwd: string,
  signal: AbortSignal,
  onOutput: (stream: 'stdout' | 'stderr', chunk: string) => void,
  timeoutMs = 60_000,
  options?: {
    capture?: Writable
    env?: NodeJS.ProcessEnv
    protectedPath?: string
    sandboxPolicy?: SandboxPolicy
    onComplete: (result: CommandCompletion) => void
  },
) {
  signal.throwIfAborted()
  const shellCommand = process.platform === 'win32'
    ? { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/q', '/c', command] }
    : { command: '/bin/sh', args: ['-c', command] }
  // NEVER silently downgrade from sandbox-required to host-user when sandbox is unavailable.
  const policy: SandboxPolicy = options?.sandboxPolicy ?? 'sandbox-required'
  const execution = policy === 'host-user'
    ? {
        executable: shellCommand.command,
        args: shellCommand.args,
        cwd,
        env: { ...executableEnvironment(), ...(options?.env ?? {}) },
        cleanup: async () => {},
      }
    : await prepareSandbox({
        command: shellCommand.command,
        args: shellCommand.args,
        cwd,
        writable: true,
        protectedPath: options?.protectedPath,
        env: options?.env,
      })
  try {
    signal.throwIfAborted()
    return await new Promise<{ output: string; error?: string }>((resolve, reject) => {
      const started = performance.now()
      const child = spawn(execution.executable, execution.args, {
        cwd: execution.cwd,
        detached: true,
        windowsHide: true,
        env: execution.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const output = new OutputBuffer()
      let timedOut = false
      let stopped = false
      let pending: Array<{ stream: 'stdout' | 'stderr'; chunk: string }> = []
      let flushTimer: ReturnType<typeof setTimeout> | undefined
      let pendingLength = 0
      let completed = false
      const capture = options?.capture
      const resume = () => { child.stdout.resume(); child.stderr.resume() }
      capture?.on('error', resume)
      function flush() {
        clearTimeout(flushTimer)
        flushTimer = undefined
        for (const { stream, chunk } of pending) onOutput(stream, chunk)
        pending = []
        pendingLength = 0
      }
      const killGroup = () => signalProcessGroup(child, 'SIGKILL')
      const timer = setTimeout(() => { timedOut = true; killGroup() }, timeoutMs)
      const stop = () => { stopped = true; killGroup() }
      signal.addEventListener('abort', stop, { once: true })
      function cleanup() {
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        capture?.off('drain', resume)
        capture?.off('error', resume)
        flush()
      }
      for (const stream of ['stdout', 'stderr'] as const) {
        child[stream].setEncoding('utf8').on('data', (chunk: string) => {
          output.append(chunk)
          if (capture && !capture.destroyed && !capture.write(chunk)) {
            child.stdout.pause()
            child.stderr.pause()
            capture.once('drain', resume)
          }
          const live = chunk.slice(-8000)
          while (pendingLength + live.length > 16_000 && pending.length) {
            pendingLength -= pending.shift()!.chunk.length
          }
          pendingLength += live.length
          const last = pending.at(-1)
          if (last?.stream === stream) last.chunk += live
          else pending.push({ stream, chunk: live })
          flushTimer ??= setTimeout(flush, 32)
        })
      }
      child.once('error', (error) => {
        completed = true
        cleanup()
        options?.onComplete({ durationMs: Math.round(performance.now() - started), exitCode: null, outcome: stopped ? 'stopped' : 'failed' })
        reject(error)
      })
      child.once('exit', killGroup)
      child.once('close', (code, exitSignal) => {
        if (completed) return
        cleanup()
        options?.onComplete({
          durationMs: Math.round(performance.now() - started),
          exitCode: code,
          outcome: stopped ? 'stopped' : timedOut ? 'timed-out' : code === 0 ? 'passed' : 'failed',
        })
        if (stopped) { reject(aborted()); return }
        resolve({
          output: output.text() || '(no output)',
          error: timedOut ? `Command timed out after ${timeoutMs / 1000} seconds.`
            : code === 0 ? undefined : `Command exited with ${exitSignal ?? code}.`,
        })
      })
    })
  } finally {
    await execution.cleanup()
  }
}
