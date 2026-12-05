import fs from 'node:fs'
import path from 'node:path'

const cdpBase = process.env.ZCODE_CDP_URL || 'http://127.0.0.1:9222'
const screenshotPath =
  process.env.ZCODE_SMOKE_SCREENSHOT ||
  path.join(process.env.TMPDIR || '/tmp', 'zcode-electron-smoke.png')

async function findPageTarget() {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${cdpBase}/json`, { signal: AbortSignal.timeout(1200) })
      const targets = await response.json()
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      // Wait for Electron's debugging endpoint.
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`No Electron page target found at ${cdpBase}`)
}

function createClient(webSocketUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketUrl)
    const pending = new Map()
    let nextId = 1

    socket.addEventListener('open', () => {
      resolve({
        call(method, params = {}) {
          const id = nextId
          nextId += 1
          return new Promise((resolveCall, rejectCall) => {
            pending.set(id, { resolve: resolveCall, reject: rejectCall })
            socket.send(JSON.stringify({ id, method, params }))
          })
        },
        close() {
          socket.close()
        },
      })
    })

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (!message.id) return
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      if (message.error) entry.reject(new Error(message.error.message))
      else entry.resolve(message.result)
    })

    socket.addEventListener('error', () => {
      reject(new Error(`Unable to connect to ${webSocketUrl}`))
    })
  })
}

const target = await findPageTarget()
const client = await createClient(target.webSocketDebuggerUrl)
await client.call('Runtime.enable')
await client.call('Page.enable')

async function evaluate(expression) {
  const result = await client.call('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  if (result.exceptionDetails) {
    const description =
      result.exceptionDetails.exception?.description ||
      result.exceptionDetails.text ||
      'Unknown runtime error'
    throw new Error(description)
  }
  return result.result.value
}

async function waitForUi() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const ready = await evaluate(
      `(document.body.innerText.includes('在线') || document.body.innerText.includes('Online')) && !document.body.innerText.includes('正在检测连接') && !document.body.innerText.includes('Checking connection')`,
    )
    if (ready) return true
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  return false
}

const uiReady = await waitForUi()

const shell = await evaluate(`(() => {
  const titlebar = document.querySelector('.window-titlebar')
  return {
    title: document.title,
    electron: Boolean(window.zcode?.isElectron),
    platform: window.zcode?.platform,
    documentClass: document.documentElement.className,
    titlebarPaddingLeft: titlebar ? getComputedStyle(titlebar).paddingLeft : null,
    fakeTrafficLights: document.querySelectorAll('[class*="traffic"]').length,
    onlineLabel: document.body.innerText.match(/(?:Z code|OpenCode) · (?:在线|未启动|Online|Not running)[^\\n]*/)?.[0] ?? null,
    text: document.body.innerText.slice(0, 2600),
  }
})()`)

const appInfo = await evaluate('window.zcode.getAppInfo()')
const engineStatus = await evaluate('window.zcode.engine.status()')
const health = await evaluate(`window.zcode.engine.request({ path: '/api/info' }).then((response) => ({
  ok: response.ok,
  status: response.status,
  body: response.text.slice(0, 500),
}))`)

const sessionRoundTrip = await evaluate(`(async () => {
  try {
    const locationResponse = await window.zcode.engine.request({ path: '/api/location' })
    const location = JSON.parse(locationResponse.text)
    const directory = location?.project?.directory || location?.directory || null
    const createResponse = await window.zcode.engine.request({
      path: '/api/session',
      method: 'POST',
      body: JSON.stringify({
        title: 'ZCode Electron IPC validation',
        agent: 'build',
        location: { directory },
        permissions: [{ action: '*', resource: '*', effect: 'deny' }],
        metadata: { client: 'zcode-electron-smoke' },
      }),
    })
    const created = JSON.parse(createResponse.text).data
    if (!created?.id) {
      return {
        directory,
        createStatus: createResponse.status,
        createBody: createResponse.text.slice(0, 1200),
      }
    }
    const deleteResponse = await window.zcode.engine.request({
      path: '/api/session/' + encodeURIComponent(created.id),
      method: 'DELETE',
    })
    return {
      directory,
      createStatus: createResponse.status,
      sessionID: created.id,
      deleteStatus: deleteResponse.status,
    }
  } catch (error) {
    return { error: String(error?.stack || error) }
  }
})()`)

const configRoundTrip = await evaluate(`(async () => {
  try {
    const before = await window.zcode.config.read()
    const updated = await window.zcode.config.update({
      providers: {
        'zcode-smoke': {
          name: 'ZCode Smoke',
          settings: { baseURL: 'http://127.0.0.1:9/v1' },
          models: {
            'smoke-model': { name: 'Smoke Model', modelID: 'smoke-model' },
          },
        },
      },
      mcp: {
        'zcode-smoke': { type: 'local', command: ['echo', 'ok'] },
      },
      skills: { paths: ['/tmp/zcode-skill'] },
    })
    const after = await window.zcode.config.read()
    return {
      beforePath: before.path,
      afterPath: after.path,
      provider: after.data.providers?.['zcode-smoke'] ?? null,
      mcp: after.data.mcp?.['zcode-smoke'] ?? null,
      skills: after.data.skills ?? null,
      updatedPath: updated.path,
    }
  } catch (error) {
    return { error: String(error?.stack || error) }
  }
})()`)

const trayRoundTrip = await evaluate(`(async () => {
  const disabled = await window.zcode.setShowInMenuBar(false)
  const enabled = await window.zcode.setShowInMenuBar(true)
  return { disabled, enabled }
})()`)

const screenshot = await client.call('Page.captureScreenshot', {
  format: 'png',
  fromSurface: true,
})
fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'))

console.log(
  JSON.stringify(
    {
      uiReady,
      shell,
      appInfo,
      engineStatus,
      health,
      sessionRoundTrip,
      configRoundTrip,
      trayRoundTrip,
      screenshotPath,
    },
    null,
    2,
  ),
)

client.close()