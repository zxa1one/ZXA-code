import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'

const limiter = '/usr/bin/prlimit'
const bubblewrap = '/usr/bin/bwrap'

export interface ExtensionIsolation {
  available: boolean
  backend: 'bubblewrap' | 'unavailable'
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

async function launcher(script: string, args: string[] = [], permissions = true) {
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

const probe = `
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

async function launch(args: string[], signal: AbortSignal, env: NodeJS.ProcessEnv = {}) {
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

async function verifyIsolation(): Promise<ExtensionIsolation> {
  if (process.platform !== 'linux') {
    return unavailable('An operating-system sandbox for extensions has not been verified on this platform.')
  }
  const fixture = await mkdtemp(path.join(tmpdir(), 'zxa-extension-probe-'))
  const server = createServer((socket) => socket.destroy())
  try {
    await Promise.all([limiter, bubblewrap].map(async (location) => {
      await access(location, constants.X_OK)
      const info = await stat(location)
      if (!info.isFile() || info.uid !== 0 || (info.mode & 0o022) !== 0) throw new Error('Untrusted sandbox executable.')
    }))
    const filename = path.join(fixture, 'outside.txt')
    await writeFile(filename, 'sandbox verification fixture', { mode: 0o600 })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Sandbox probe socket unavailable.')
    const args = await launcher(probe, [filename, String(address.port)], false)
    const child = await launch(args, new AbortController().signal, { ZXA_PROBE_SECRET: 'fixture' })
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
    return { available: true, backend: 'bubblewrap' }
  } catch {
    return unavailable('Bubblewrap isolation or process limits could not be verified.')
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
  return launch(await launcher(script), signal)
}
