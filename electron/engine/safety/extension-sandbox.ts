import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'

const limiter = '/usr/bin/prlimit'
const bubblewrap = '/usr/bin/bwrap'
const seatbelt = '/usr/bin/sandbox-exec'

export interface ExtensionIsolation {
  available: boolean
  backend: 'bubblewrap' | 'seatbelt' | 'unavailable'
  reason?: string
}

function unavailable(reason: string): ExtensionIsolation {
  return { available: false, backend: 'unavailable', reason }
}

function processFilter() {
  // Disallow creation of new processes while preserving Node's runtime threads.
  // Seccomp reports ENOSYS for clone3 so libc can fall back to filtered clone.
  const platform = process.arch === 'x64' ? { audit: 0xc000003e, clone: 56, legacy: [57, 58] }
    : process.arch === 'arm64' ? { audit: 0xc00000b7, clone: 220, legacy: [] } : undefined
  if (!platform) throw new Error('Unsupported extension sandbox architecture.')
  const load = 0x20
  const equal = 0x15
  const test = 0x45
  const end = 0x06
  const allow = 0x7fff0000
  const refuse = 0x00050001
  const noSyscall = 0x00050026
  const instructions = [
    [load, 0, 0, 4], [equal, 1, 0, platform.audit], [end, 0, 0, 0x80000000],
    [load, 0, 0, 0],
    // A separate x32 syscall table shares the x86-64 audit architecture.
    [test, 0, 1, 0x40000000], [end, 0, 0, noSyscall],
    [equal, 0, 1, 435], [end, 0, 0, noSyscall],
    ...platform.legacy.flatMap((syscall) => [[equal, 0, 1, syscall], [end, 0, 0, refuse]]),
    [equal, 0, 3, platform.clone], [load, 0, 0, 16],
    [test, 1, 0, 0x00010000], [end, 0, 0, refuse], [end, 0, 0, allow],
  ]
  const filter = Buffer.alloc(8 * instructions.length)
  instructions.forEach(([code, yes, no, value], index) => {
    const offset = 8 * index
    filter.writeUInt16LE(code, offset)
    filter[offset + 2] = yes
    filter[offset + 3] = no
    filter.writeUInt32LE(value, offset + 4)
  })
  return filter
}

async function linuxLauncher(script: string, args: string[] = [], permissions = true) {
  const runtime = await realpath(process.execPath)
  return [
    '--as=2147483648:2147483648', '--cpu=5:5', '--nofile=96:96', '--fsize=0:0', '--', bubblewrap,
    '--unshare-all', '--unshare-user', '--disable-userns', '--new-session', '--die-with-parent',
    '--cap-drop', 'ALL', '--clearenv', '--setenv', 'HOME', '/nonexistent',
    '--setenv', 'ELECTRON_RUN_AS_NODE', '1',
    '--ro-bind-try', '/lib', '/lib', '--ro-bind-try', '/lib64', '/lib64',
    '--ro-bind-try', '/usr/lib', '/usr/lib', '--ro-bind', runtime, '/extension-node',
    '--dev', '/dev', '--proc', '/proc', '--dir', '/tmp', '--remount-ro', '/', '--chdir', '/', '--seccomp', '3',
    '--', '/extension-node', ...(permissions ? ['--permission'] : []),
    '--max-old-space-size=64', '--max-semi-space-size=8', '-e', script, '--', ...args,
  ]
}

async function macProfile(runtime: string) {
  const runtimeDir = path.dirname(runtime)
  // Support Electron.app / Homebrew / nvm runtime libraries without exposing user directories.
  const runtimeRoots = new Set<string>([runtimeDir, path.dirname(runtimeDir)])
  const electronFramework = runtime.includes('.app/Contents/')
    ? runtime.slice(0, runtime.indexOf('.app/Contents/') + '.app/Contents'.length)
    : undefined
  if (electronFramework) runtimeRoots.add(electronFramework)
  const readableSubpaths = [
    '/usr/lib',
    '/bin',
    '/System/Library',
    '/Library/Frameworks',
    '/private/var/db/dyld',
    '/opt/homebrew',
    ...runtimeRoots,
  ]
  return [
    '(version 1)',
    '(deny default)',
    '(deny process-fork)',
    '(allow process-exec (literal "/bin/sh") (literal "/bin/bash") (literal "/bin/dash") (literal ' + JSON.stringify(runtime) + '))',
    '(allow signal (target self))',
    '(allow sysctl-read)',
    '(allow file-read-metadata)',
    '(allow file-read-data ' + [
      ...readableSubpaths.map((dir) => '(subpath ' + JSON.stringify(dir) + ')'),
      ...['/', '/dev/null', '/dev/urandom', '/dev/random', '/dev/zero', '/private/etc/localtime'].map(
        (file) => '(literal ' + JSON.stringify(file) + ')',
      ),
    ].join(' ') + ')',
    '(allow file-write* (literal "/dev/null"))',
    '(deny network*)',
  ].join('\n')
}

async function macLaunch(script: string, args: string[], signal: AbortSignal, permissions = true) {
  signal.throwIfAborted()
  const runtime = await realpath(process.execPath)
  const profile = await macProfile(runtime)
  // Apply OS resource limits (5s CPU, 0-byte file writes, 96 open files) then exec Node directly without forking.
  const shellCmd = 'ulimit -t 5 -f 0 -n 96 && exec "$@"'
  const nodeArgs = [
    ...(permissions ? ['--permission'] : []),
    '--max-old-space-size=64',
    '--max-semi-space-size=8',
    '-e', script,
    '--', ...args,
  ]
  const cleanEnv: NodeJS.ProcessEnv = {
    HOME: '/nonexistent',
    ELECTRON_RUN_AS_NODE: '1',
    PATH: '/usr/bin:/bin',
  }
  const child = spawn(seatbelt, ['-p', profile, '/bin/sh', '-c', shellCmd, 'zxa-ext', runtime, ...nodeArgs], {
    cwd: '/',
    env: cleanEnv,
    detached: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const { stdin, stdout } = child
  if (!stdin || !stdout) {
    child.kill('SIGKILL')
    throw new Error('Extension sandbox could not attach stdio pipes.')
  }
  return Object.assign(child, { stdin, stdout })
}

const linuxProbe = `
const fs = require('node:fs');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const [filename, port] = process.argv.slice(1);
if (fs.existsSync(filename) || process.env.ZXA_PROBE_SECRET) process.exit(1);
if (spawnSync(process.execPath, ['-e', '']).error?.code !== 'EPERM') process.exit(1);
const limits = fs.readFileSync('/proc/self/limits', 'utf8');
if (!/^Max address space\\s+2147483648\\s+2147483648/m.test(limits) || !/^Max cpu time\\s+5\\s+5/m.test(limits)) process.exit(1);
const connection = net.connect(Number(port), '127.0.0.1');
connection.once('connect', () => process.exit(1));
connection.once('error', () => process.stdout.write('isolated'));
connection.setTimeout(400, () => process.exit(1));
`

const macProbe = `
const fs = require('node:fs');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const [filename, port] = process.argv.slice(1);
if (process.env.ZXA_PROBE_SECRET) process.exit(1);
try { fs.readFileSync(filename, 'utf8'); process.exit(1); } catch (e) { if (e.code !== 'EPERM' && e.code !== 'EACCES') process.exit(1); }
try { fs.writeFileSync(filename + '.w', 'x'); process.exit(1); } catch (e) { if (e.code !== 'EPERM' && e.code !== 'EACCES') process.exit(1); }
const proc = spawnSync('/bin/sh', ['-c', 'echo hi']);
if (!proc.error || (proc.error.code !== 'EPERM' && proc.error.code !== 'EACCES')) process.exit(1);
const connection = net.connect(Number(port), '127.0.0.1');
connection.once('connect', () => process.exit(1));
connection.once('error', () => process.stdout.write('isolated'));
connection.setTimeout(400, () => process.exit(1));
`

async function linuxLaunch(args: string[], signal: AbortSignal, env: NodeJS.ProcessEnv = {}) {
  const filter = processFilter()
  signal.throwIfAborted()
  const child = spawn(limiter, args, { cwd: '/', env, detached: true, stdio: ['pipe', 'pipe', 'ignore', 'pipe'] })
  const seccomp = child.stdio[3]
  const { stdin, stdout } = child
  if (!(seccomp instanceof Writable) || !stdin || !stdout) {
    child.kill()
    throw new Error('Extension sandbox could not install process restrictions.')
  }
  seccomp.on('error', () => child.kill('SIGKILL'))
  seccomp.end(filter)
  return Object.assign(child, { stdin, stdout })
}

async function verifyTrustedBinary(location: string) {
  await access(location, constants.X_OK)
  const info = await stat(location)
  if (!info.isFile() || info.uid !== 0 || (info.mode & 0o022) !== 0) {
    throw new Error(`Untrusted sandbox executable: ${location}`)
  }
}

async function verifyIsolation(): Promise<ExtensionIsolation> {
  if (process.platform !== 'linux' && process.platform !== 'darwin') {
    return unavailable('An operating-system sandbox for extensions has not been verified on this platform.')
  }
  const fixture = await mkdtemp(path.join(tmpdir(), 'zxa-extension-probe-'))
  const server = createServer((socket) => socket.destroy())
  try {
    const filename = path.join(fixture, 'outside.txt')
    await writeFile(filename, 'sandbox verification fixture', { mode: 0o600 })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Sandbox probe socket unavailable.')

    let child: ReturnType<typeof spawn> & { stdin: Writable; stdout: NodeJS.ReadableStream }
    if (process.platform === 'linux') {
      await Promise.all([limiter, bubblewrap].map(verifyTrustedBinary))
      const args = await linuxLauncher(linuxProbe, [filename, String(address.port)], false)
      child = await linuxLaunch(args, new AbortController().signal, { ZXA_PROBE_SECRET: 'fixture' })
    } else {
      await verifyTrustedBinary(seatbelt)
      child = await macLaunch(macProbe, [filename, String(address.port)], new AbortController().signal, false)
    }

    const valid = await new Promise<boolean>((resolve, reject) => {
      let stdout = ''
      const timeout = setTimeout(() => child.kill('SIGKILL'), 3000)
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
        if (stdout.length > 16) child.kill('SIGKILL')
      })
      child.once('error', reject)
      child.once('close', (code) => { clearTimeout(timeout); resolve(code === 0 && stdout === 'isolated') })
      child.stdin.end()
    })
    if (!valid) throw new Error('Sandbox probe failed.')
    return { available: true, backend: process.platform === 'darwin' ? 'seatbelt' : 'bubblewrap' }
  } catch {
    return unavailable(
      process.platform === 'darwin'
        ? 'macOS Seatbelt extension isolation or process limits could not be verified.'
        : 'Bubblewrap isolation or process limits could not be verified.',
    )
  } finally {
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(fixture, { recursive: true, force: true })
  }
}

let verification: Promise<ExtensionIsolation> | undefined

export function extensionIsolation() {
  verification ??= verifyIsolation()
  return verification
}

export async function startExtensionProcess(script: string, signal: AbortSignal) {
  const isolation = await extensionIsolation()
  if (!isolation.available) throw new Error(isolation.reason)
  if (isolation.backend === 'seatbelt') {
    return macLaunch(script, [], signal, true)
  }
  return linuxLaunch(await linuxLauncher(script), signal)
}
