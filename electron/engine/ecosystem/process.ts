import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'

const windows = process.platform === 'win32'

function windowsDirectories(env: NodeJS.ProcessEnv) {
  const appData = env.APPDATA
  const localAppData = env.LOCALAPPDATA
  const candidates = [
    appData ? path.join(appData, 'npm') : '',
    localAppData ? path.join(localAppData, 'Microsoft', 'WindowsApps') : '',
    localAppData ? path.join(localAppData, 'Programs', 'Microsoft VS Code', 'bin') : '',
    localAppData ? path.join(localAppData, 'Programs', 'cursor', 'resources', 'app', 'bin') : '',
    env.ProgramFiles ? path.join(env.ProgramFiles, 'nodejs') : '',
    env['ProgramFiles(x86)'] ? path.join(env['ProgramFiles(x86)'], 'nodejs') : '',
    env.ProgramFiles ? path.join(env.ProgramFiles, 'Git', 'cmd') : '',
    path.join(homedir(), '.bun', 'bin'),
    path.join(homedir(), '.cargo', 'bin'),
    path.join(homedir(), '.volta', 'bin'),
    path.join(homedir(), '.local', 'bin'),
  ]
  return candidates.filter((directory) => directory && existsSync(directory))
}

export function executableEnvironment(overrides: NodeJS.ProcessEnv = {}) {
  const inherited = (process.env.PATH ?? '').split(path.delimiter)
  const configured = ((windows ? overrides.Path ?? overrides.PATH : overrides.PATH) ?? '').split(path.delimiter)
  const local = windows
    ? windowsDirectories({ ...process.env, ...overrides })
    : ['.local/bin', 'bin', '.bun/bin', '.cargo/bin', '.volta/bin', '.pyenv/shims', '.local/share/mise/shims']
      .map((directory) => path.join(homedir(), directory))
  const fallback = windows
    ? []
    : ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/opt/local/bin', '/opt/local/sbin',
      '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const PATH = [...new Set([...configured, ...inherited, ...fallback, ...local].filter(Boolean))].join(path.delimiter)
  return { ...process.env, ...overrides, PATH }
}

// Windows has no process groups; `taskkill` terminates the tree instead.
function taskkill(pid: number) {
  try {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined)
  } catch {
    // Process already exited or taskkill is unavailable.
  }
}

export function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return
  if (windows) {
    try { child.kill(signal) } catch { /* Process already exited. */ }
    taskkill(child.pid)
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      try { child.kill(signal) } catch { /* Process already exited. */ }
    }
  }
}