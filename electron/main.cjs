const fs = require('node:fs')
const path = require('node:path')
const { homedir } = require('node:os')
const { fileURLToPath } = require('node:url')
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

const { ZEngine } = require('../dist-electron/index.js')
const { registerEngineIpc } = require('./engine-ipc.cjs')
const { createTrayImage } = require('./trayIcon.cjs')
const { createGitHub, createKeychain } = require('./github.cjs')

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
let github = null

const indexFile = path.join(__dirname, '..', 'dist', 'index.html')

function isAppUrl(input) {
  try {
    const url = new URL(input)
    if (url.protocol === 'file:') return fileURLToPath(url) === indexFile
    return !app.isPackaged && url.origin === new URL(DEV_SERVER_URL).origin
  } catch {
    return false
  }
}

function isTrustedSender(event) {
  const frame = event.senderFrame
  return event.sender === mainWindow?.webContents && frame && !frame.parent && isAppUrl(frame.url)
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
    void mainWindow.loadFile(indexFile)
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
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
  tray.setToolTip(`${APP_NAME} · Z Engine v${engine.status().version}`)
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
  registerEngineIpc(ipcMain, shell, engine, assertTrustedSender, (options) => dialog.showSaveDialog(mainWindow, options))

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

  ipcMain.handle('zcode:github:repository', (event, directory) => {
    assertTrustedSender(event)
    return github.getRepository(directory)
  })

  ipcMain.handle('zcode:github:pull-requests', (event, directory) => {
    assertTrustedSender(event)
    return github.listPullRequests(directory)
  })

  ipcMain.handle('zcode:github:open-repository', (event, directory) => {
    assertTrustedSender(event)
    return github.openRepository(directory)
  })

  ipcMain.handle('zcode:app:open-external', async (event, url) => {
    assertTrustedSender(event)
    return github.openExternal(url)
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
      engineVersion: engine.status().version,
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
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://avatars.githubusercontent.com; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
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
      copyright: 'Z code · Built-in Z Engine.',
      credits: 'Session history, configuration, and token usage are stored locally.',
    })

    if (!app.isPackaged && process.platform === 'darwin') {
      const iconPath = path.join(__dirname, '..', 'build', 'icon.png')
      if (fs.existsSync(iconPath)) app.dock?.setIcon(iconPath)
    }

    // The desktop smoke test runs a disposable profile with a mock provider.
    const smokeHome = process.argv.includes('--zcode-smoke-test') && path.isAbsolute(process.env.ZCODE_SMOKE_HOME || '')
      ? process.env.ZCODE_SMOKE_HOME : undefined
    const dataHome = smokeHome ?? homedir()
    const smokeGitHub = smokeHome && process.env.ZCODE_SMOKE_GITHUB_ORIGIN
      ? new URL(process.env.ZCODE_SMOKE_GITHUB_ORIGIN) : null
    const githubFixture = smokeGitHub?.protocol === 'http:' && smokeGitHub.hostname === '127.0.0.1'
    github = createGitHub(githubFixture ? {
      apiUrl: smokeGitHub.origin,
      requestTimeout: 1500,
      keychain: createKeychain({ file: path.join(smokeHome, 'github-smoke.keychain') }),
      open: (url) => fs.promises.writeFile(path.join(smokeHome, 'last-github-url'), url),
    } : { open: (url) => shell.openExternal(url) })
    engine = new ZEngine(path.join(dataHome, '.zcode'), (event) => sendToRenderer('zengine:event', event))
    void engine.initialize().catch((error) => console.error('[zcode] Z Engine storage:', error.message))

    installPackagedContentSecurityPolicy()
    registerIpcHandlers()
    buildApplicationMenu()
    setTrayEnabled(true)
    createWindow()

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
  app.quit()
})

process.on('SIGTERM', () => {
  isQuitting = true
  app.quit()
})