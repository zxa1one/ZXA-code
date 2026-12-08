import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'

const windows = process.platform === 'win32'

/**
 * Version managers install runtimes into per-version directories that a stripped PATH never
 * lists. Probe them with a short TTL so a fresh `fnm use` / `mise use` is picked up without
 * rescanning the filesystem on every tool call.
 */
const versionManagerCache = new Map<string, { at: number; paths: string[] }>()
const versionManagerTtlMs = 1_500

function versionedBinaries(parent: string, suffix: string[] = ['bin']) {
  try {
    if (!existsSync(parent)) return []
    return readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(parent, entry.name, ...suffix))
      .filter((directory) => existsSync(directory))
  } catch {
    return []
  }
}

function versionManagerBins() {
  const home = homedir()
  const cached = versionManagerCache.get(home)
  const now = Date.now()
  if (cached && now - cached.at < versionManagerTtlMs) return cached.paths
  const paths = [
    ...versionedBinaries(path.join(home, '.fnm', 'node-versions'), ['installation', 'bin']),
    ...versionedBinaries(path.join(home, '.asdf', 'installs', 'nodejs')),
    ...versionedBinaries(path.join(home, '.local', 'share', 'mise', 'installs', 'node')),
  ]
  versionManagerCache.set(home, { at: now, paths })
  return paths
}
let cachedLoginPath: string[] | undefined

function probeUnixLoginPath(): string[] {
  if (cachedLoginPath !== undefined) return cachedLoginPath
  if (windows) {
    cachedLoginPath = []
    return cachedLoginPath
  }
  const shell = process.env.SHELL || '/bin/zsh'
  try {
    const out = execFileSync(shell, ['-lc', 'printf "%s" "$PATH"'], {
      timeout: 1500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    cachedLoginPath = out ? out.split(path.delimiter).filter(Boolean) : []
  } catch {
    cachedLoginPath = []
  }
  return cachedLoginPath
}

function nvmNodeBins(): string[] {
  if (windows) return []
  const root = path.join(homedir(), '.nvm', 'versions', 'node')
  if (!existsSync(root)) return []
  try {
    return readdirSync(root)
      .filter((entry) => entry.startsWith('v'))
      .sort()
      .reverse()
      .slice(0, 3)
      .map((entry) => path.join(root, entry, 'bin'))
      .filter((dir) => existsSync(dir))
  } catch {
    return []
  }
}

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
  const loginPaths = probeUnixLoginPath()
  const local = windows
    ? windowsDirectories({ ...process.env, ...overrides })
    : [
        ...nvmNodeBins(),
        ...versionManagerBins(),
        ...['.local/bin', 'bin', '.bun/bin', '.cargo/bin', '.volta/bin', '.fnm/current/bin', '.pyenv/shims', '.local/share/mise/shims']
          .map((directory) => path.join(homedir(), directory)),
      ]
  const fallback = windows
    ? []
    : ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/opt/local/bin', '/opt/local/sbin',
      '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const PATH = [...new Set([...configured, ...inherited, ...loginPaths, ...fallback, ...local].filter(Boolean))].join(path.delimiter)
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