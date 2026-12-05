import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const devUrl = process.env.ZCODE_DEV_SERVER_URL || 'http://127.0.0.1:5173'
const port = new URL(devUrl).port || '5173'

const children = new Set()
let shuttingDown = false

function start(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...options.env },
  })
  children.add(child)
  child.once('exit', () => children.delete(child))
  return child
}

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of children) {
    try {
      child.kill('SIGTERM')
    } catch {
      // Already stopped.
    }
  }
  setTimeout(() => process.exit(code), 250)
}

async function isReachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(700) })
    return response.ok || response.status < 500
  } catch {
    return false
  }
}

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isReachable(url)) return true
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return false
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

let viteProcess = null
if (await isReachable(devUrl)) {
  console.log(`[zcode] Reusing Vite at ${devUrl}`)
} else {
  const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!fs.existsSync(viteBin)) {
    console.error('[zcode] Vite is not installed. Run npm install first.')
    process.exit(1)
  }
  viteProcess = start(process.execPath, [
    viteBin,
    '--host',
    '127.0.0.1',
    '--port',
    port,
    '--strictPort',
  ])
  viteProcess.once('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[zcode] Vite exited with code ${code ?? 1}`)
      shutdown(code ?? 1)
    }
  })

  const ready = await waitForServer(devUrl)
  if (!ready) {
    console.error(`[zcode] Vite did not become ready at ${devUrl}`)
    shutdown(1)
    process.exitCode = 1
    throw new Error('Vite startup timed out')
  }
}

const electronCli = path.join(root, 'node_modules', 'electron', 'cli.js')
if (!fs.existsSync(electronCli)) {
  console.error('[zcode] Electron is not installed. Run npm install first.')
  shutdown(1)
  process.exit(1)
}

console.log(`[zcode] Opening the desktop shell against ${devUrl}`)
const electronProcess = start(process.execPath, [electronCli, '.'], {
  env: {
    ZCODE_DEV_SERVER_URL: devUrl,
  },
})

electronProcess.once('exit', (code) => {
  shutdown(code ?? 0)
})