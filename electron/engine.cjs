const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const net = require('node:net')
const path = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { app } = require('electron')

const DEFAULT_PORT = 4096
const DEFAULT_DEV_PASSWORD = 'opencode-local'
const HOST = '127.0.0.1'

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function buildEnginePath() {
  const home = app.getPath('home')
  const current = (process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
  const directories = [
    ...current,
    path.join(home, '.local', 'bin'),
    path.join(home, '.opencode', 'bin'),
    path.join(home, '.local', 'node', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.asdf', 'shims'),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ]
  return [...new Set(directories)].join(path.delimiter)
}

function buildEngineEnv(overrides = {}) {
  return {
    ...process.env,
    HOME: process.env.HOME || app.getPath('home'),
    PATH: buildEnginePath(),
    ...overrides,
  }
}

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {}
  const result = {}
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match) continue
    result[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
  }
  return result
}

function basicHeader(password) {
  if (!password) return null
  return `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => {
      server.close(() => resolve(true))
    })
    server.listen(port, HOST)
  })
}

function findOpenCodeBinary() {
  const candidates = [
    process.env.OPENCODE_BIN,
    app.isPackaged ? path.join(process.resourcesPath, 'opencode-cli') : '',
    '/Applications/OpenCode.app/Contents/Resources/opencode-cli',
    '/opt/homebrew/bin/opencode',
    '/usr/local/bin/opencode',
  ].filter(Boolean)

  try {
    const cliRoot = path.join(
      app.getPath('home'),
      'Library/Application Support/ai.opencode.desktop/cli',
    )
    if (fs.existsSync(cliRoot)) {
      for (const version of fs.readdirSync(cliRoot)) {
        candidates.push(path.join(cliRoot, version, 'opencode-cli'))
      }
    }
  } catch {
    // Optional fallback only.
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {
      // Continue.
    }
  }

  try {
    const result = execFileSync('/usr/bin/which', ['opencode'], {
      encoding: 'utf8',
      env: buildEngineEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (result) return result
  } catch {
    // No global CLI.
  }

  return null
}

class EngineManager {
  constructor({ onEvent, onStatus }) {
    this.onEvent = onEvent
    this.onStatus = onStatus
    this.baseUrl = null
    this.port = null
    this.authHeader = null
    this.child = null
    this.ownedChild = false
    this.ready = false
    this.disposed = false
    this.startPromise = null
    this.sseStarted = false
    this.sseAbort = null
    this.logStream = null
    this.version = null
  }

  log(message) {
    const line = `[${new Date().toISOString()}] ${message}\n`
    try {
      if (!this.logStream) {
        const logDir = app.getPath('logs')
        fs.mkdirSync(logDir, { recursive: true })
        this.logStream = fs.createWriteStream(path.join(logDir, 'opencode-engine.log'), {
          flags: 'a',
        })
      }
      this.logStream.write(line)
    } catch {
      // Logging must never stop the engine.
    }
    if (!app.isPackaged) process.stdout.write(line)
  }

  async loadSettings() {
    let fileEnv = {}
    if (!app.isPackaged) {
      fileEnv = {
        ...readEnvFile(path.join(app.getAppPath(), '.env.local')),
        ...readEnvFile(path.join(process.cwd(), '.env.local')),
      }
    }

    const configuredUrl =
      process.env.OPENCODE_SERVER_URL ||
      fileEnv.OPENCODE_SERVER_URL ||
      `http://${HOST}:${DEFAULT_PORT}`
    let configuredPort = DEFAULT_PORT
    try {
      configuredPort = Number(
        process.env.OPENCODE_SERVER_PORT ||
          process.env.OPENCODE_PORT ||
          new URL(configuredUrl).port ||
          DEFAULT_PORT,
      )
    } catch {
      configuredPort = DEFAULT_PORT
    }

    let password =
      process.env.ZCODE_OPENCODE_PASSWORD ||
      process.env.OPENCODE_SERVER_PASSWORD ||
      fileEnv.OPENCODE_SERVER_PASSWORD ||
      ''

    if (!password) {
      if (!app.isPackaged) {
        password = DEFAULT_DEV_PASSWORD
      } else {
        const secretFile = path.join(app.getPath('userData'), 'engine-auth.json')
        try {
          const stored = JSON.parse(await fsp.readFile(secretFile, 'utf8'))
          if (typeof stored.password === 'string' && stored.password) {
            password = stored.password
          }
        } catch {
          // Generate below.
        }
        if (!password) {
          password = crypto.randomBytes(32).toString('base64url')
          await fsp.mkdir(path.dirname(secretFile), { recursive: true })
          await fsp.writeFile(secretFile, JSON.stringify({ password }), {
            encoding: 'utf8',
            mode: 0o600,
          })
        }
      }
    }

    const candidatePasswords = [
      password,
      process.env.OPENCODE_SERVER_PASSWORD,
      process.env.ZCODE_OPENCODE_PASSWORD,
      fileEnv.OPENCODE_SERVER_PASSWORD,
      DEFAULT_DEV_PASSWORD,
    ].filter((candidate, index, values) => candidate && values.indexOf(candidate) === index)

    return {
      configuredPort: Number.isFinite(configuredPort) ? configuredPort : DEFAULT_PORT,
      password,
      candidateHeaders: [
        ...candidatePasswords.map((candidate) => basicHeader(candidate)),
        null,
      ],
    }
  }

  async probe(port, authHeader, timeout = 900) {
    try {
      const response = await fetch(`http://${HOST}:${port}/api/info`, {
        headers: {
          Accept: 'application/json',
          ...(authHeader ? { Authorization: authHeader } : {}),
        },
        signal: AbortSignal.timeout(timeout),
      })
      if (!response.ok) return null
      const contentType = response.headers.get('content-type') || ''
      if (!contentType.includes('application/json')) return null
      const info = await response.json()
      if (!info || typeof info.version !== 'string') return null
      return info
    } catch {
      return null
    }
  }

  async detectReusable(port, candidateHeaders) {
    for (const authHeader of candidateHeaders) {
      const info = await this.probe(port, authHeader)
      if (info) {
        this.baseUrl = `http://${HOST}:${port}`
        this.port = port
        this.authHeader = authHeader
        this.ready = true
        this.version = info.version
        this.log(
          `Reusing existing OpenCode ${info.version} server at ${this.baseUrl} (${authHeader ? 'authenticated' : 'no auth'})`,
        )
        return true
      }
    }
    return false
  }

  async ensureReady() {
    if (this.disposed) throw new Error('OpenCode engine manager has been disposed')
    if (this.ready && this.baseUrl) return
    if (this.startPromise) return this.startPromise

    this.onStatus?.('starting')
    this.startPromise = this.detectAndStart().finally(() => {
      this.startPromise = null
    })
    return this.startPromise
  }

  async detectAndStart() {
    const settings = await this.loadSettings()

    if (await this.detectReusable(settings.configuredPort, settings.candidateHeaders)) {
      this.startEventStream()
      return
    }

    let port = settings.configuredPort
    let foundFreePort = false
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (await isPortFree(port)) {
        foundFreePort = true
        break
      }
      port += 1
    }
    if (!foundFreePort) {
      throw new Error(`No available local port near ${settings.configuredPort} for the OpenCode engine`)
    }
    if (port !== settings.configuredPort) {
      this.log(
        `Port ${settings.configuredPort} is occupied by another service; using ${port}`,
      )
    }

    const binary = findOpenCodeBinary()
    if (!binary) {
      throw new Error(
        'OpenCode CLI was not found. Install OpenCode or set OPENCODE_BIN for Z code.',
      )
    }

    if (this.disposed) throw new Error('OpenCode engine manager has been disposed')

    const authHeader = basicHeader(settings.password)
    this.log(`Starting OpenCode engine at http://${HOST}:${port}`)

    const childEnv = buildEngineEnv({
      OPENCODE_SERVER_PASSWORD: settings.password,
    })
    delete childEnv.ZCODE_OPENCODE_CONFIG_FILE
    const child = spawn(
      binary,
      ['serve', '--hostname', HOST, '--port', String(port)],
      {
        cwd: app.getPath('home'),
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32',
      },
    )

    this.child = child
    this.ownedChild = true

    if (this.disposed) {
      await this.stopOwnedChild()
      throw new Error('OpenCode engine manager has been disposed')
    }

    let stderr = ''
    let stdout = ''

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString()
      stdout += text
      this.log(`[engine stdout] ${text.trimEnd()}`)
    })
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString()
      stderr += text
      this.log(`[engine stderr] ${text.trimEnd()}`)
    })
    child.on('exit', (code, signal) => {
      this.log(`OpenCode engine exited (code=${code}, signal=${signal})`)
      if (this.child === child) {
        this.child = null
        this.ownedChild = false
        this.ready = false
        this.version = null
        this.onStatus?.('offline')
      }
    })
    child.on('error', (error) => {
      this.log(`OpenCode engine spawn error: ${error.message}`)
    })

    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (this.disposed) {
        await this.stopOwnedChild()
        throw new Error('OpenCode engine manager has been disposed')
      }
      if (child.exitCode !== null) {
        throw new Error(
          `OpenCode engine exited before becoming ready. ${stderr.trim() || stdout.trim() || `exit code ${child.exitCode}`}`,
        )
      }
      const info = await this.probe(port, authHeader, 700)
      if (info) {
        this.baseUrl = `http://${HOST}:${port}`
        this.port = port
        this.authHeader = authHeader
        this.ready = true
        this.version = info.version
        this.log(`OpenCode ${info.version} engine is ready at ${this.baseUrl}`)
        this.startEventStream()
        return
      }
      await sleep(300)
    }

    await this.stopOwnedChild()
    throw new Error(
      `Timed out waiting for the local OpenCode engine on port ${port}. ${stderr.trim()}`,
    )
  }

  markUnhealthy() {
    this.ready = false
    this.onStatus?.('offline')
  }

  startEventStream() {
    if (this.sseStarted || this.disposed) return
    this.sseStarted = true
    void this.eventLoop()
  }

  async eventLoop() {
    while (!this.disposed) {
      try {
        await this.ensureReady()
        if (!this.baseUrl) throw new Error('Engine is not ready')

        const controller = new AbortController()
        this.sseAbort = controller
        const response = await fetch(`${this.baseUrl}/api/event`, {
          headers: {
            Accept: 'text/event-stream',
            ...(this.authHeader ? { Authorization: this.authHeader } : {}),
          },
          signal: controller.signal,
        })

        if (!response.ok || !response.body) {
          throw new Error(`Event stream error (${response.status})`)
        }

        this.onStatus?.('connected')
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        while (!this.disposed) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
          let boundary = buffer.indexOf('\n\n')
          while (boundary >= 0) {
            const block = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            boundary = buffer.indexOf('\n\n')

            const data = block
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trimStart())
              .join('\n')

            if (!data) continue
            try {
              const event = JSON.parse(data)
              this.onEvent(event)
            } catch {
              // Ignore malformed SSE payloads.
            }
          }
        }
      } catch (error) {
        if (!this.disposed) {
          this.markUnhealthy()
          this.log(`OpenCode event stream disconnected: ${error.message}`)
          await sleep(2500)
        }
      } finally {
        this.sseAbort = null
      }
    }
  }

  buildRequestTarget(pathname) {
    if (!this.baseUrl) throw new Error('OpenCode engine is unavailable')
    const target = new URL(pathname, this.baseUrl)
    if (target.origin !== new URL(this.baseUrl).origin) {
      throw new Error('Only local OpenCode API routes are allowed')
    }
    return target
  }

  requestInit(init) {
    return {
      method: init.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
        ...(this.authHeader ? { Authorization: this.authHeader } : {}),
      },
      body: init.body,
    }
  }

  async request(pathname, init = {}) {
    await this.ensureReady()
    const method = (init.method || 'GET').toUpperCase()
    try {
      return await fetch(this.buildRequestTarget(pathname), this.requestInit(init))
    } catch (error) {
      this.markUnhealthy()
      if (method !== 'GET' && method !== 'HEAD') throw error
      await this.ensureReady()
      return fetch(this.buildRequestTarget(pathname), this.requestInit(init))
    }
  }

  async restart() {
    if (this.disposed) throw new Error('OpenCode engine manager has been disposed')
    this.ready = false
    this.version = null
    if (this.ownedChild) await this.stopOwnedChild()
    this.onStatus?.('starting')
    await this.ensureReady()
    this.onStatus?.('connected')
  }

  async stopOwnedChild() {
    const child = this.child
    if (!child || !this.ownedChild) return

    this.child = null
    this.ownedChild = false
    this.ready = false

    await new Promise((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        resolve()
      }
      child.once('exit', finish)
      const signal = (name) => {
        try {
          if (process.platform !== 'win32' && child.pid) {
            process.kill(-child.pid, name)
          } else {
            child.kill(name)
          }
        } catch {
          try {
            child.kill(name)
          } catch {
            // Already stopped.
          }
        }
      }
      try {
        signal('SIGTERM')
      } catch {
        finish()
        return
      }
      setTimeout(() => {
        if (!settled) {
          signal('SIGKILL')
          finish()
        }
      }, 1600)
    })
  }

  async dispose() {
    this.disposed = true
    this.sseStarted = false
    try {
      this.sseAbort?.abort()
    } catch {
      // Ignore.
    }
    await this.stopOwnedChild()
    if (this.logStream) {
      this.logStream.end()
      this.logStream = null
    }
  }
}

module.exports = {
  EngineManager,
  findOpenCodeBinary,
}