const fs = require('node:fs')
const path = require('node:path')
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  session,
  shell,
} = require('electron')

const { EngineManager, findOpenCodeBinary } = require('./engine.cjs')
const { getConfigPaths, readConfig, updateConfig } = require('./config.cjs')
const { createTrayImage } = require('./trayIcon.cjs')
const github = require('./github.cjs')

const APP_NAME = 'Z code'
const DEV_SERVER_URL =
  process.env.ZCODE_DEV_SERVER_URL ||
  process.env.VITE_DEV_SERVER_URL ||
  'http://127.0.0.1:5173'


app.setName(APP_NAME)

let mainWindow = null
let tray = null
let trayEnabled = true
let isQuitting = false
let cleanupComplete = false
let engine = null

function isTrustedSender(event) {
  try {
    const senderUrl = event.senderFrame?.url || event.sender.getURL()
    if (!senderUrl) return false
    if (senderUrl.startsWith('file://')) return true
    if (!app.isPackaged && senderUrl.startsWith(DEV_SERVER_URL)) return true
    return false
  } catch {
    return false
  }
}

function assertTrustedSender(event) {
  if (!isTrustedSender(event)) {
    throw new Error('This request did not come from the Z code window')
  }
}

function sendToRenderer(channel, payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(channel, payload)
    }
  }
}

function sendMenuAction(action, payload) {
  sendToRenderer('zcode:menu-action', { action, payload })
}

function currentEngineStatus() {
  if (!engine) return { status: 'starting', version: null, baseUrl: null, error: null }
  if (engine.ready) {
    return {
      status: 'connected',
      version: engine.version,
      baseUrl: engine.baseUrl,
      error: null,
    }
  }
  return {
    status: 'offline',
    version: null,
    baseUrl: engine.baseUrl,
    error: null,
  }
}

function broadcastEngineStatus(status, error = null) {
  const version = engine?.version ?? null
  if (tray) {
    tray.setToolTip(
      status === 'connected' && version
        ? `${APP_NAME} · OpenCode ${version}`
        : APP_NAME,
    )
  }
  sendToRenderer('zcode:engine-status', {
    status,
    version,
    baseUrl: engine?.baseUrl ?? null,
    error,
  })
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    visualEffectState: 'active',
    title: APP_NAME,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    if (process.env.ZCODE_OPEN_DEVTOOLS === '1' && !app.isPackaged) {
      mainWindow?.webContents.openDevTools({ mode: 'detach' })
    }
  })

  if (!app.isPackaged) {
    void mainWindow.loadURL(DEV_SERVER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = url.startsWith('file://') || (!app.isPackaged && url.startsWith(DEV_SERVER_URL))
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    }
  })

  mainWindow.on('close', (event) => {
    if (!isQuitting && trayEnabled && tray) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  return mainWindow
}

function showMainWindow() {
  const window = createWindow()
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  if (process.platform === 'darwin') app.dock?.show()
}

function toggleMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    showMainWindow()
    return
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.hide()
  } else {
    showMainWindow()
  }
}

function trayMenu() {
  return Menu.buildFromTemplate([
    {
      label: mainWindow?.isVisible() ? 'Hide Z code' : 'Show Z code',
      click: () => toggleMainWindow(),
    },
    { type: 'separator' },
    {
      label: 'New Chat',
      click: () => {
        showMainWindow()
        sendMenuAction('new-chat')
      },
    },
    {
      label: 'Settings…',
      click: () => {
        showMainWindow()
        sendMenuAction('settings')
      },
    },
    { type: 'separator' },
    { label: 'Quit Z code', accelerator: 'Command+Q', click: () => app.quit() },
  ])
}

function ensureTray() {
  if (tray) return
  tray = new Tray(createTrayImage(nativeImage))
  tray.setToolTip(APP_NAME)
  tray.on('click', () => toggleMainWindow())
  tray.on('right-click', () => tray?.popUpContextMenu(trayMenu()))
}

function setTrayEnabled(enabled) {
  trayEnabled = Boolean(enabled)
  if (trayEnabled) {
    ensureTray()
    return
  }
  if (tray) {
    tray.destroy()
    tray = null
  }
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
    showMainWindow()
  }
}

async function pickDirectory(options = {}) {
  const title =
    typeof options.title === 'string' && options.title.trim()
      ? options.title.trim().slice(0, 120)
      : '选择项目目录'
  const defaultPath =
    typeof options.defaultPath === 'string' && fs.existsSync(options.defaultPath)
      ? options.defaultPath
      : app.getPath('home')

  const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
    title,
    defaultPath,
    buttonLabel: '选择',
    properties: ['openDirectory', 'createDirectory'],
  })

  if (result.canceled) return null
  return result.filePaths[0] ?? null
}

function buildApplicationMenu() {
  const isMac = process.platform === 'darwin'
  const template = []

  if (isMac) {
    template.push({
      label: APP_NAME,
      submenu: [
        { role: 'about', label: `About ${APP_NAME}` },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'CmdOrCtrl+,',
          click: () => {
            showMainWindow()
            sendMenuAction('settings')
          },
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    })
  }

  template.push({
    label: 'File',
    submenu: [
      {
        label: 'New Chat',
        accelerator: 'CmdOrCtrl+N',
        click: () => sendMenuAction('new-chat'),
      },
      {
        label: 'Search…',
        accelerator: 'CmdOrCtrl+K',
        click: () => sendMenuAction('search'),
      },
      { type: 'separator' },
      {
        label: 'Open Folder…',
        accelerator: 'CmdOrCtrl+O',
        click: async () => {
          const directory = await pickDirectory({ title: '打开本地项目目录' }).catch(() => null)
          if (directory) {
            showMainWindow()
            sendMenuAction('open-folder', directory)
          }
        },
      },
      { type: 'separator' },
      ...(isMac ? [{ role: 'close' }] : [{ role: 'quit' }]),
    ],
  })

  template.push({ role: 'editMenu' })

  template.push({
    label: 'View',
    submenu: [
      {
        label: 'Toggle Sidebar',
        accelerator: 'CmdOrCtrl+B',
        click: () => sendMenuAction('toggle-sidebar'),
      },
      {
        label: 'Toggle Right Panel',
        accelerator: 'CmdOrCtrl+Shift+B',
        click: () => sendMenuAction('toggle-right-panel'),
      },
      { type: 'separator' },
      ...(!app.isPackaged
        ? [
            { role: 'reload' },
            { role: 'toggleDevTools' },
            { type: 'separator' },
          ]
        : []),
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  })

  template.push({ role: 'windowMenu' })

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function registerIpcHandlers() {
  ipcMain.handle('zcode:engine:request', async (event, input) => {
    assertTrustedSender(event)
    if (!input || typeof input !== 'object') throw new Error('Invalid engine request')

    const pathname = typeof input.path === 'string' ? input.path : ''
    if (!pathname.startsWith('/api/') || pathname.length > 4096) {
      throw new Error('Only local OpenCode API routes are allowed')
    }

    const method = String(input.method || 'GET').toUpperCase()
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      throw new Error(`Unsupported method: ${method}`)
    }

    const body =
      input.body === undefined || input.body === null ? undefined : String(input.body)
    if (body && body.length > 8 * 1024 * 1024) {
      throw new Error('Request body is too large')
    }

    const directory = typeof input.directory === 'string' ? input.directory : ''
    const target = new URL(pathname, 'http://zcode.local')
    if (directory) target.searchParams.set('location[directory]', directory)

    const response = await engine.request(target.pathname + target.search, { method, body })
    const text = response.status === 204 ? '' : await response.text()
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      contentType: response.headers.get('content-type') || '',
      text,
    }
  })

  ipcMain.handle('zcode:engine:status', async (event) => {
    assertTrustedSender(event)
    return currentEngineStatus()
  })

  ipcMain.handle('zcode:engine:start', async (event) => {
    assertTrustedSender(event)
    try {
      await engine.ensureReady()
      broadcastEngineStatus('connected')
      return currentEngineStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      broadcastEngineStatus('offline', message)
      throw error
    }
  })

  ipcMain.handle('zcode:engine:restart', async (event) => {
    assertTrustedSender(event)
    try {
      await engine.restart()
      broadcastEngineStatus('connected')
      return currentEngineStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      broadcastEngineStatus('offline', message)
      throw error
    }
  })

  ipcMain.handle('zcode:dialog:select-directory', async (event, options) => {
    assertTrustedSender(event)
    return pickDirectory(options && typeof options === 'object' ? options : {})
  })

  ipcMain.handle('zcode:projects:create', async (event, input) => {
    assertTrustedSender(event)
    const name = typeof input?.name === 'string' ? input.name.trim() : ''
    const parentDirectory =
      typeof input?.parentDirectory === 'string' ? input.parentDirectory.trim() : ''
    if (
      !name ||
      name.length > 80 ||
      name === '.' ||
      name === '..' ||
      /[/\\:\0]/.test(name)
    ) {
      throw new Error('Enter a valid project name')
    }
    if (!parentDirectory) throw new Error('Choose a parent folder')
    const parent = path.resolve(parentDirectory)
    let parentStat = null
    try {
      parentStat = await fs.promises.stat(parent)
    } catch {
      parentStat = null
    }
    if (!parentStat?.isDirectory()) throw new Error('The parent folder does not exist')
    const target = path.join(parent, name)
    try {
      await fs.promises.mkdir(target)
    } catch (error) {
      if (error && error.code === 'EEXIST') {
        throw new Error('A folder with this name already exists')
      }
      throw error
    }
    return target
  })

  ipcMain.handle('zcode:config:read', async (event) => {
    assertTrustedSender(event)
    return readConfig()
  })

  ipcMain.handle('zcode:config:update', async (event, patch) => {
    assertTrustedSender(event)
    const serialized = JSON.stringify(patch ?? null)
    if (serialized.length > 1024 * 1024) {
      throw new Error('Config patch is too large')
    }
    return updateConfig(patch)
  })

  ipcMain.handle('zcode:config:open', async (event) => {
    assertTrustedSender(event)
    const { file } = getConfigPaths()
    if (!fs.existsSync(file)) {
      await fs.promises.mkdir(path.dirname(file), { recursive: true })
      await fs.promises.writeFile(
        file,
        `${JSON.stringify({ $schema: 'https://opencode.ai/config.json' }, null, 2)}\n`,
        { encoding: 'utf8', mode: 0o600 },
      )
    }
    const error = await shell.openPath(file)
    if (error) throw new Error(error)
    return file
  })

  ipcMain.handle('zcode:app:clear-cache', async (event) => {
    assertTrustedSender(event)
    await session.defaultSession.clearCache()
    return true
  })

  ipcMain.handle('zcode:appearance:apply', async (event, input) => {
    assertTrustedSender(event)
    const themeSource =
      input?.themeSource === 'light' || input?.themeSource === 'dark'
        ? input.themeSource
        : 'system'
    const vibrancy = Boolean(input?.vibrancy)
    const zoomFactor =
      typeof input?.zoomFactor === 'number' && input.zoomFactor >= 0.8 && input.zoomFactor <= 1.3
        ? input.zoomFactor
        : 1

    nativeTheme.themeSource = themeSource
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(zoomFactor)
      if (process.platform === 'darwin') {
        mainWindow.setVibrancy(vibrancy ? 'under-window' : null)
      }
      mainWindow.setBackgroundColor('#00000000')
    }
    return { themeSource, vibrancy, zoomFactor }
  })

  ipcMain.handle('zcode:github:status', async (event) => {
    assertTrustedSender(event)
    return github.getStatus()
  })

  ipcMain.handle('zcode:github:connect', async (event, token) => {
    assertTrustedSender(event)
    return github.connectPat(token)
  })

  ipcMain.handle('zcode:github:disconnect', async (event) => {
    assertTrustedSender(event)
    return github.disconnectPat()
  })

  ipcMain.handle('zcode:github:pull-requests', async (event, directory) => {
    assertTrustedSender(event)
    if (typeof directory !== 'string' || !fs.existsSync(directory)) {
      throw new Error('A valid project directory is required')
    }
    return github.listPullRequests(directory)
  })

  ipcMain.handle('zcode:github:open-repository', async (event, directory) => {
    assertTrustedSender(event)
    if (typeof directory !== 'string' || !fs.existsSync(directory)) {
      throw new Error('A valid project directory is required')
    }
    return github.openRepository(directory)
  })

  ipcMain.handle('zcode:app:open-external', async (event, url) => {
    assertTrustedSender(event)
    return github.openExternal(url)
  })

  ipcMain.handle('zcode:providers:test', async (event, input) => {
    assertTrustedSender(event)
    const baseUrl = typeof input?.baseUrl === 'string' ? input.baseUrl.trim() : ''
    const apiKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : ''
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('Invalid Base URL')
    const target = `${baseUrl.replace(/\/+$/, '')}/models`
    const response = await fetch(target, {
      headers: {
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(15000),
    })
    return {
      ok: response.ok,
      status: response.status,
      message: response.ok ? 'Endpoint responded' : `Endpoint returned ${response.status}`,
    }
  })

  ipcMain.handle('zcode:preferences:set-menu-bar', async (event, enabled) => {
    assertTrustedSender(event)
    setTrayEnabled(enabled)
    return trayEnabled
  })

  ipcMain.handle('zcode:app:info', async (event) => {
    assertTrustedSender(event)
    return {
      name: APP_NAME,
      version: app.getVersion(),
      electron: process.versions.electron,
      platform: process.platform,
      isPackaged: app.isPackaged,
      engineBinary: findOpenCodeBinary(),
    }
  })

  ipcMain.handle('zcode:app:show', async (event) => {
    assertTrustedSender(event)
    showMainWindow()
    return true
  })
}

function installPackagedContentSecurityPolicy() {
  if (!app.isPackaged) return
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
        ],
      },
    })
  })
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })

  app.whenReady().then(() => {
    app.setAboutPanelOptions({
      applicationName: APP_NAME,
      applicationVersion: app.getVersion(),
      version: `Electron ${process.versions.electron}`,
      copyright: 'Z code · Local-first desktop client for the OpenCode engine.',
      credits: 'Z code runs OpenCode locally. No account, cloud sync, or telemetry.',
    })

    if (!app.isPackaged && process.platform === 'darwin') {
      const iconPath = path.join(__dirname, '..', 'build', 'icon.png')
      if (fs.existsSync(iconPath)) app.dock?.setIcon(iconPath)
    }

    engine = new EngineManager({
      onEvent: (event) => sendToRenderer('zcode:engine-event', event),
      onStatus: (status) => broadcastEngineStatus(status),
    })

    installPackagedContentSecurityPolicy()
    registerIpcHandlers()
    buildApplicationMenu()
    setTrayEnabled(true)
    createWindow()

    void engine.ensureReady().catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      broadcastEngineStatus('offline', message)
      console.error(`[zcode] engine start failed: ${message}`)
    })

    app.on('activate', () => {
      showMainWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', (event) => {
    isQuitting = true
    if (cleanupComplete) return

    event.preventDefault()
    void (async () => {
      try {
        await engine?.dispose()
      } finally {
        cleanupComplete = true
        app.quit()
      }
    })()
  })
}

process.on('SIGINT', () => {
  isQuitting = true
  void engine?.dispose().finally(() => app.quit())
})

process.on('SIGTERM', () => {
  isQuitting = true
  void engine?.dispose().finally(() => app.quit())
})