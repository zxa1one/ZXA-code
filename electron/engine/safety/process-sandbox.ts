import { constants } from 'node:fs'
import { access, mkdtemp, realpath, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { EngineError } from '../core/errors.js'
import { executableEnvironment } from '../ecosystem/process.js'
import { inside } from '../tools/workspace.js'

export type SandboxBackend = 'seatbelt' | 'bubblewrap' | 'windows-appcontainer'

export interface SandboxCapabilities {
  filesystemIsolation: boolean
  networkIsolation: boolean
  processTreeCleanup: boolean
  envSanitization: boolean
  resourceLimits: boolean
}

export interface SandboxDiagnostics {
  platform: NodeJS.Platform
  backend: SandboxBackend | 'unavailable'
  available: boolean
  capabilities: SandboxCapabilities
  reason?: string
}

export const sandboxBackend = (platform = process.platform): SandboxBackend | undefined =>
  platform === 'darwin'
    ? 'seatbelt'
    : platform === 'linux'
      ? 'bubblewrap'
      : platform === 'win32'
        ? 'windows-appcontainer'
        : undefined

function unavailable(reason?: string) {
  return new EngineError(
    'sandbox-unavailable',
    reason ? `当前系统没有可用的命令沙箱，操作已阻止。（${reason}）` : '当前系统没有可用的命令沙箱，操作已阻止。',
    reason ? `A supported command sandbox is unavailable. Execution was blocked. (${reason})` : 'A supported command sandbox is unavailable. Execution was blocked.',
  )
}

export async function configuredSandbox(): Promise<SandboxBackend | 'unavailable'> {
  const diag = await sandboxDiagnostics()
  return diag.backend
}

export async function sandboxDiagnostics(platform = process.platform): Promise<SandboxDiagnostics> {
  const backend = sandboxBackend(platform)
  if (!backend) {
    return {
      platform,
      backend: 'unavailable',
      available: false,
      capabilities: { filesystemIsolation: false, networkIsolation: false, processTreeCleanup: false, envSanitization: true, resourceLimits: false },
      reason: `Unsupported platform: ${platform}`,
    }
  }
  if (backend === 'windows-appcontainer') {
    // Windows requires a verified native AppContainer + Restricted Token + Job Object launcher.
    // Job Object or command blacklists alone are never treated as a complete sandbox; fail closed.
    const launcher = process.env.ZXA_WIN_SANDBOX_BIN
    const hasLauncher = launcher ? await access(launcher, constants.X_OK).then(() => true, () => false) : false
    if (!hasLauncher) {
      return {
        platform,
        backend: 'unavailable',
        available: false,
        capabilities: { filesystemIsolation: false, networkIsolation: false, processTreeCleanup: false, envSanitization: true, resourceLimits: false },
        reason: 'Windows AppContainer native launcher is not installed or verified; dangerous command execution is blocked (fail-closed).',
      }
    }
    return {
      platform,
      backend: 'windows-appcontainer',
      available: true,
      capabilities: { filesystemIsolation: true, networkIsolation: true, processTreeCleanup: true, envSanitization: true, resourceLimits: true },
    }
  }
  const location = backend === 'seatbelt' ? '/usr/bin/sandbox-exec' : '/usr/bin/bwrap'
  const ok = await access(location, constants.X_OK).then(() => true, () => false)
  if (!ok) {
    return {
      platform,
      backend: 'unavailable',
      available: false,
      capabilities: { filesystemIsolation: false, networkIsolation: false, processTreeCleanup: false, envSanitization: true, resourceLimits: false },
      reason: `Sandbox binary not found or not executable: ${location}`,
    }
  }
  return {
    platform,
    backend,
    available: true,
    capabilities: { filesystemIsolation: true, networkIsolation: true, processTreeCleanup: true, envSanitization: true, resourceLimits: true },
  }
}

const runtimeCandidates = [
  '/usr', '/bin', '/sbin', '/lib', '/lib64', '/System', '/opt/homebrew', '/Library/Developer/CommandLineTools',
  '/Applications/Xcode.app/Contents/Developer', path.join(homedir(), '.nvm', 'versions', 'node'),
  path.join(homedir(), '.local', 'bin'), path.dirname(process.execPath),
]

// Keep common project credentials out of child-process data access even when
// the project itself is writable. Metadata remains available to shell tools.
const secretNames = '(^|/)([.]env([.](local|development|production|test|staging)([.]local)?)?|[.]ssh|[.]aws|[.]gnupg|[.]kube|[.]docker/config[.]json|[.]git-credentials|[.]npmrc|[.]netrc|[.]pypirc|id_rsa|id_ed25519|.*[.]pem|.*[.]p12|.*[.]pfx)(/|$)'

function sandboxContains(parent: string, file: string) {
  if (process.platform === 'darwin') {
    return inside(parent.normalize('NFC').toLowerCase(), file.normalize('NFC').toLowerCase())
  }
  return inside(parent, file)
}

async function existing(paths: string[]) {
  return [...new Set((await Promise.all(paths.map((file) => realpath(file).catch(() => undefined))))
    .filter((file): file is string => Boolean(file)))]
}

function environment(scratch: string, runtime: string[], overrides: NodeJS.ProcessEnv) {
  const trusted = executableEnvironment()
  const selected: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(trusted)) {
    if (/^(?:LANG|LC_[A-Z_]+|TZ|TERM)$/.test(name) && value !== undefined) selected[name] = value
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (/^(?:PATH|HOME|TMPDIR|TMP|TEMP|SHELL|ENV|BASH_ENV|NODE_OPTIONS|ELECTRON_RUN_AS_NODE|PYTHONSTARTUP|PYTHONPATH|PERL5OPT|RUBYOPT|DYLD_.*|LD_.*)$/i.test(name)) continue
    if (value !== undefined) selected[name] = value
  }
  const allowedPath = (trusted.PATH ?? '').split(path.delimiter)
    .filter((entry) => path.isAbsolute(entry) && runtime.some((directory) => inside(directory, entry)))
  return { ...selected, PATH: [...new Set([...allowedPath, '/usr/bin', '/bin'])].join(path.delimiter),
    HOME: scratch, TMPDIR: scratch, TMP: scratch, TEMP: scratch }
}

export async function prepareSandbox(options: {
  command: string
  args: string[]
  cwd?: string
  writable?: boolean
  protectedPath?: string
  env?: NodeJS.ProcessEnv
  readableFiles?: string[]
}) {
  const diag = await sandboxDiagnostics()
  if (!diag.available || diag.backend === 'unavailable') throw unavailable(diag.reason)
  const backend = diag.backend
  const executable = backend === 'seatbelt'
    ? '/usr/bin/sandbox-exec'
    : backend === 'bubblewrap'
      ? '/usr/bin/bwrap'
      : process.env.ZXA_WIN_SANDBOX_BIN!
  await access(executable, constants.X_OK).catch(() => { throw unavailable(diag.reason) })
  const scratch = await realpath(await mkdtemp(path.join(tmpdir(), 'zengine-sandbox-')))
  const cleanup = () => rm(scratch, { recursive: true, force: true })
  try {
    const root = options.cwd && await realpath(options.cwd)
    const protectedPath = options.protectedPath && await realpath(options.protectedPath).catch(() => path.resolve(options.protectedPath!))
    if (root && (root === path.parse(root).root || (protectedPath && (sandboxContains(root, protectedPath) || sandboxContains(protectedPath, root))))) {
      throw new EngineError('sandbox-scope', '沙箱工作目录过宽或包含引擎凭据。请选择具体项目。', 'The sandbox workspace is too broad or contains engine credentials. Select a specific project.')
    }
    const runtime = await existing(runtimeCandidates)
    const literals = await existing(options.readableFiles ?? [])
    const allowedFiles: string[] = []
    for (const file of literals) {
      if ((await stat(file)).isFile() && !(protectedPath && sandboxContains(protectedPath, file))) allowedFiles.push(file)
    }
    const env = environment(scratch, runtime, options.env ?? {})
    const cwd = root || scratch
    if (backend === 'seatbelt') {
      const readable = [...runtime, '/usr/lib', scratch, ...(root ? [root] : [])]
      const profile = [
        '(version 1)', '(deny default)', '(allow process-fork)', '(allow process-exec)',
        '(allow signal (target self))', '(allow sysctl-read)',
        '(allow file-read-metadata)',
        '(allow file-read-data ' + [
          ...readable.map((file) => '(subpath ' + JSON.stringify(file) + ')'),
          ...[...allowedFiles, '/', '/private/etc/localtime', '/dev/null', '/dev/urandom', '/dev/random', '/dev/zero'].map((file) => '(literal ' + JSON.stringify(file) + ')'),
        ].join(' ') + ')',
        '(allow file-write* (subpath ' + JSON.stringify(scratch) + ') (literal "/dev/null")' +
          (root && options.writable ? ' (subpath ' + JSON.stringify(root) + ')' : '') + ')',
        '(deny file-read-data file-write* (regex #' + JSON.stringify(secretNames) + '))',
        ...(protectedPath ? ['(deny file-read* file-write* (subpath ' + JSON.stringify(protectedPath) + '))'] : []),
        '(deny network*)',
      ].join('\n')
      return { backend, executable, args: ['-p', profile, options.command, ...options.args], cwd, env, cleanup }
    }
    const mounts = ['/usr', '/bin', '/sbin', '/lib', '/lib64'].filter((file) =>
      runtime.includes(file) || (file === '/bin' || file === '/sbin' || file.startsWith('/lib')))
    const args = ['--unshare-all', '--disable-userns', '--new-session', '--die-with-parent', '--cap-drop', 'ALL', '--proc', '/proc', '--dev', '/dev']
    for (const file of mounts) args.push('--ro-bind-try', file, file)
    args.push('--bind', scratch, scratch)
    if (root) args.push(options.writable ? '--bind' : '--ro-bind', root, root)
    for (const file of allowedFiles) args.push('--ro-bind', file, file)
    args.push('--chdir', cwd, '--', options.command, ...options.args)
    return { backend, executable, args, cwd, env, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}
