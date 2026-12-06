import { homedir } from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'

export function executableEnvironment(overrides: NodeJS.ProcessEnv = {}) {
  const inherited = (process.env.PATH ?? '').split(path.delimiter)
  const configured = (overrides.PATH ?? '').split(path.delimiter)
  const local = ['.local/bin', 'bin', '.bun/bin', '.cargo/bin', '.volta/bin', '.pyenv/shims', '.local/share/mise/shims']
    .map((directory) => path.join(homedir(), directory))
  const PATH = [...new Set([...configured, ...inherited, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin',
    '/opt/local/bin', '/opt/local/sbin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', ...local].filter(Boolean))].join(path.delimiter)
  return { ...process.env, ...overrides, PATH }
}

export function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-child.pid, signal)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      try { child.kill(signal) } catch { /* Process already exited. */ }
    }
  }
}
