import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { EngineError } from '../core/errors.js'
import { executableEnvironment } from '../ecosystem/process.js'
import { inside } from '../tools/workspace.js'

const execFileAsync = promisify(execFile)
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))

async function resolveTrustedWindowsLauncher(): Promise<{ executable: string } | { reason: string }> {
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : ''
  if (!arch) return { reason: `Unsupported Windows architecture: ${process.arch}` }
  // Never trust environment variables for sandbox launcher discovery.
  const candidates: string[] = []
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'windows-sandbox', arch, 'zxa-win-sandbox.exe'))
  }
  candidates.push(path.resolve(MODULE_DIR, '..', '..', 'native', 'windows-sandbox', 'bin', arch, 'zxa-win-sandbox.exe'))

  for (const candidate of candidates) {
    const ok = await access(candidate, constants.X_OK).then(() => true, () => false)
    if (!ok) continue
    const hashFile = path.join(path.dirname(candidate), 'zxa-win-sandbox.sha256')
    const expectedHash = await readFile(hashFile, 'utf8').then((s) => s.trim().split(/\s+/)[0]?.toLowerCase() ?? '', () => '')
    if (!/^[a-f0-9]{64}$/.test(expectedHash)) {
      return { reason: 'Windows AppContainer launcher is missing a valid SHA-256 integrity manifest.' }
    }
    const actualHash = createHash('sha256').update(await readFile(candidate)).digest('hex')
    if (actualHash !== expectedHash) {
      return { reason: 'Windows AppContainer launcher failed SHA-256 integrity verification.' }
    }
    try {
      const { stdout } = await execFileAsync(candidate, ['--probe'], { timeout: 5000, windowsHide: true })
      const probe = JSON.parse(stdout) as Record<string, unknown>
      if (
        probe.protocol !== 1 ||
        probe.appContainerToken !== true ||
        probe.capabilityCount !== 0 ||
        probe.jobAssigned !== true ||
        probe.aclIsolated !== true ||
        probe.architecture !== arch
      ) {
        return { reason: 'Windows AppContainer launcher self-probe returned invalid isolation state.' }
      }
      return { executable: candidate }
    } catch {
      return { reason: 'Windows AppContainer launcher self-probe failed.' }
    }
  }
  return { reason: 'A verified Windows AppContainer launcher is unavailable; sandboxed execution is blocked (fail-closed).' }
}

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
    if (process.platform !== 'win32') {
      return {
        platform,
        backend: 'unavailable',
        available: false,
        capabilities: { filesystemIsolation: false, networkIsolation: false, processTreeCleanup: false, envSanitization: true, resourceLimits: false },
        reason: 'A verified Windows AppContainer launcher is unavailable; sandboxed execution is blocked (fail-closed).',
      }
    }
    const resolved = await resolveTrustedWindowsLauncher()
    if ('reason' in resolved) {
      return {
        platform,
        backend: 'unavailable',
        available: false,
        capabilities: { filesystemIsolation: false, networkIsolation: false, processTreeCleanup: false, envSanitization: true, resourceLimits: false },
        reason: resolved.reason,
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

function macNodePackageRuntime() {
  const localBin = path.join(homedir(), '.local', 'tools', 'node', 'bin')
  const bins = process.versions.electron ? [localBin] : [localBin, path.dirname(process.execPath)]
  // npm's launcher in bin resolves into its own package beside bin.
  return bins.flatMap((bin) => [bin, path.resolve(bin, '..', 'lib', 'node_modules', 'npm')])
}

async function macElectronRuntime() {
  if (!process.versions.electron) return
  const executable = await realpath(process.execPath)
  const macOS = path.dirname(executable)
  const contents = path.dirname(macOS)
  if (path.basename(macOS) !== 'MacOS' || path.basename(contents) !== 'Contents' ||
      !path.basename(path.dirname(contents)).endsWith('.app')) return
  const frameworks = path.join(contents, 'Frameworks')
  // Seatbelt matches dyld's resolved framework paths, not just Contents/MacOS.
  // Never expose the rest of Contents (including Resources) or mount unrelated bundles.
  if (await realpath(frameworks).catch(() => undefined) !== frameworks) return
  return { executable, frameworks }
}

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
  let executable: string
  if (backend === 'windows-appcontainer') {
    const resolved = await resolveTrustedWindowsLauncher()
    if ('reason' in resolved) throw unavailable(resolved.reason)
    executable = resolved.executable
  } else {
    executable = backend === 'seatbelt' ? '/usr/bin/sandbox-exec' : '/usr/bin/bwrap'
  }
  await access(executable, constants.X_OK).catch(() => { throw unavailable(diag.reason) })
  const scratch = await realpath(await mkdtemp(path.join(tmpdir(), 'zengine-sandbox-')))
  const cleanup = () => rm(scratch, { recursive: true, force: true })
  try {
    const root = options.cwd && await realpath(options.cwd)
    const protectedPath = options.protectedPath && await realpath(options.protectedPath).catch(() => path.resolve(options.protectedPath!))
    if (root && (root === path.parse(root).root || (protectedPath && (sandboxContains(root, protectedPath) || sandboxContains(protectedPath, root))))) {
      throw new EngineError('sandbox-scope', '沙箱工作目录过宽或包含引擎凭据。请选择具体项目。', 'The sandbox workspace is too broad or contains engine credentials. Select a specific project.')
    }
    const runtime = await existing(backend === 'seatbelt' ? [...runtimeCandidates, ...macNodePackageRuntime()] : runtimeCandidates)
    const literals = await existing(options.readableFiles ?? [])
    const allowedFiles: string[] = []
    for (const file of literals) {
      if ((await stat(file)).isFile() && !(protectedPath && sandboxContains(protectedPath, file))) allowedFiles.push(file)
    }
    const env = environment(scratch, runtime, options.env ?? {})
    const cwd = root || scratch
    if (backend === 'windows-appcontainer') {
      const readArgs: string[] = []
      for (const file of allowedFiles) {
        readArgs.push('--read', file)
      }
      const winArgs = [
        '--exec',
        '--cwd', cwd,
        '--scratch', scratch,
        '--writable', options.writable ? '1' : '0',
        ...readArgs,
        '--', options.command, ...options.args,
      ]
      return { backend, executable, args: winArgs, cwd, env, cleanup }
    }
    if (backend === 'seatbelt') {
      const electron = await macElectronRuntime()
      const directElectron = electron && path.isAbsolute(options.command) &&
        await realpath(options.command).catch(() => undefined) === electron.executable
      // A direct invocation of our Electron binary in a tool sandbox is a Node
      // process, not a second desktop instance with the user's profile.
      const launchEnv = directElectron ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env
      const readable = [...runtime, ...(electron ? [electron.frameworks] : []), '/usr/lib', scratch, ...(root ? [root] : [])]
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
      return { backend, executable, args: ['-p', profile, options.command, ...options.args], cwd, env: launchEnv, cleanup }
    }
    const mounts = ['/usr', '/bin', '/sbin', '/lib', '/lib64'].filter((file) =>
      runtime.includes(file) || (file === '/bin' || file === '/sbin' || file.startsWith('/lib')))
    const args = ['--unshare-all', '--unshare-user', '--disable-userns', '--new-session', '--die-with-parent', '--cap-drop', 'ALL', '--proc', '/proc', '--dev', '/dev']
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
