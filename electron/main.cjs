const fs = require('node:fs')
const path = require('node:path')
const { homedir } = require('node:os')
const { fileURLToPath } = require('node:url')
const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  nativeTheme,
  safeStorage,
  session,
  shell,
  systemPreferences,
} = require('electron')

const { electronCredentialVault, keychainCredentialVault } = require('../dist-electron/storage/credentials.js')
const { ZEngine } = require('../dist-electron/index.js')
const { registerEngineIpc } = require('./engine-ipc.cjs')
const { createCompletionNotifier } = require('./completion-notifications.cjs')
const { createPdfRenderer } = require('./document-renderer.cjs')
const { createTrayImage } = require('./trayIcon.cjs')
const { createGitHub, createKeychain, createCredentialStore } = require('./github.cjs')
const { checkLatestRelease } = require('./update-check.cjs')
const { openWebLink } = require('./web-link.cjs')

const APP_NAME = 'ZXA code'
const APP_ID = 'com.zxacode.app'
const DEV_SERVER_URL =
  process.env.ZCODE_DEV_SERVER_URL ||
  process.env.VITE_DEV_SERVER_URL ||
  'http://127.0.0.1:5173'
const smokeHome = process.argv.includes('--zcode-smoke-test') && path.isAbsolute(process.env.ZCODE_SMOKE_HOME || '')
  ? process.env.ZCODE_SMOKE_HOME : undefined
const useDevServer = !app.isPackaged && !smokeHome

const isMac = process.platform === 'darwin'
const isWindows = process.platform === 'win32'

// The macOS build renders on a transparent window; Windows and Linux need an opaque canvas.
const CANVAS_COLOR = { dark: '#111112', light: '#ffffff' }
const TITLE_BAR_HEIGHT = 52

app.setName(APP_NAME)
// Windows groups taskbar entries, jump lists, and notifications by AppUserModelID.
if (isWindows) app.setAppUserModelId(APP_ID)

function canvasColor() {
  return nativeTheme.shouldUseDarkColors ? CANVAS_COLOR.dark : CANVAS_COLOR.light
}

function titleBarOverlay() {
  return {
    color: canvasColor(),
    symbolColor: nativeTheme.shouldUseDarkColors ? '#e8e8ea' : '#1b1b1d',
    height: TITLE_BAR_HEIGHT,
  }
}

// The window controls are drawn by the OS on Windows, so the tray glyph follows the taskbar theme.
function trayImage() {
  const color = nativeTheme.shouldUseDarkColors ? [255, 255, 255] : [0, 0, 0]
  return createTrayImage(nativeImage, { template: isMac, color })
}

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
    return useDevServer && url.origin === new URL(DEV_SERVER_URL).origin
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
    throw new Error('This request did not come from the ZXA code window')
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

const notifyCompletion = createCompletionNotifier({
  Notification,
  isWindowFocused: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
  openSession: (id) => {
    const needsWindow = !mainWindow || mainWindow.isDestroyed()
    const window = createWindow()
    if (needsWindow || window.webContents.isLoadingMainFrame()) {
      window.once('ready-to-show', () => sendMenuAction('open-session', id))
    } else {
      sendMenuAction('open-session', id)
    }
    showMainWindow()
  },
})

function handleEngineEvent(event) {
  sendToRenderer('zengine:event', event)
  if (event.type !== 'turn-finish' || isQuitting || mainWindow?.isFocused()) return
  void engine.config.read().then(({ data }) => {
    if (!isQuitting) notifyCompletion(event, data.preferences)
  }).catch((error) => console.warn('[zcode] Completion notification:', error.message))
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow

  const windowOptions = {
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    show: false,
    title: APP_NAME,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  }

  if (isMac) {
    Object.assign(windowOptions, {
      transparent: true,
      backgroundColor: '#00000000',
      visualEffectState: 'active',
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 18, y: 20 },
    })
  } else {
    Object.assign(windowOptions, {
      backgroundColor: canvasColor(),
      titleBarStyle: 'hidden',
      // The frameless header replaces the native title bar, so keep the menu strip
      // hidden until Alt is pressed instead of stacking it under the app header.
      autoHideMenuBar: true,
    })
    // Windows keeps its own caption buttons and paints them over the draggable header.
    if (isWindows) windowOptions.titleBarOverlay = titleBarOverlay()
  }

  mainWindow = new BrowserWindow(windowOptions)

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    if (process.env.ZCODE_OPEN_DEVTOOLS === '1' && !app.isPackaged) {
      mainWindow?.webContents.openDevTools({ mode: 'detach' })
    }
  })

  if (useDevServer) {
    void mainWindow.loadURL(DEV_SERVER_URL)
  } else {
    void mainWindow.loadFile(indexFile)
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void openWebLink(shell, url).catch(() => {})
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void openWebLink(shell, url).catch(() => {})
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
  if (isMac) app.dock?.show()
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
      label: mainWindow?.isVisible() ? 'Hide ZXA code' : 'Show ZXA code',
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
    {
      label: 'Quit ZXA code',
      accelerator: isMac ? 'Command+Q' : 'Ctrl+Q',
      click: () => app.quit(),
    },
  ])
}

function ensureTray() {
  if (tray) return
  tray = new Tray(trayImage())
  tray.setToolTip(`${APP_NAME} · Z Engine v${engine.status().version}`)
  tray.on('click', () => toggleMainWindow())
  tray.on('right-click', () => tray?.popUpContextMenu(trayMenu()))
}

function applyThemeToChrome() {
  if (tray) tray.setImage(trayImage())
  if (!isMac && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(canvasColor())
    if (isWindows) mainWindow.setTitleBarOverlay(titleBarOverlay())
  }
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

function showAboutDialog() {
  if (isMac) {
    app.showAboutPanel()
    return
  }
  const options = {
    type: 'info',
    title: `About ${APP_NAME}`,
    message: `${APP_NAME} ${app.getVersion()}`,
    detail: [
      `Z Engine v${engine?.status().version ?? '—'}`,
      `Electron ${process.versions.electron}`,
      `Local data: ${path.join(homedir(), '.zcode')}`,
    ].join('\n'),
    buttons: ['OK'],
    defaultId: 0,
    noLink: true,
  }
  if (mainWindow && !mainWindow.isDestroyed()) void dialog.showMessageBox(mainWindow, options)
  else void dialog.showMessageBox(options)
}

function buildApplicationMenu() {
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
      ...(isMac
        ? []
        : [
            {
              label: 'Settings…',
              accelerator: 'CmdOrCtrl+,',
              click: () => {
                showMainWindow()
                sendMenuAction('settings')
              },
            },
            { type: 'separator' },
          ]),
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

  if (!isMac) {
    template.push({
      label: 'Help',
      submenu: [{ label: `About ${APP_NAME}`, click: () => showAboutDialog() }],
    })
  }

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
      if (isMac) {
        mainWindow.setVibrancy(vibrancy ? 'under-window' : null)
        mainWindow.setBackgroundColor('#00000000')
      } else {
        applyThemeToChrome()
      }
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
    return openWebLink(shell, url)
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

  let updateLookup
  ipcMain.handle('zcode:app:check-update', async (event) => {
    assertTrustedSender(event)
    updateLookup ??= checkLatestRelease(app.getVersion()).finally(() => { updateLookup = undefined })
    return updateLookup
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
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://avatars.githubusercontent.com; font-src 'self' data:; frame-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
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
      copyright: 'ZXA code · Built-in Z Engine.',
      credits: 'Session history, configuration, and token usage are stored locally.',
    })

    if (!app.isPackaged && process.platform === 'darwin') {
      const iconPath = path.join(__dirname, '..', 'build', 'icon.png')
      if (fs.existsSync(iconPath)) app.dock?.setIcon(iconPath)
    }

    // The desktop smoke test runs a disposable profile with a mock provider.
    const dataHome = smokeHome ?? homedir()
    const smokeGitHub = smokeHome && process.env.ZCODE_SMOKE_GITHUB_ORIGIN
      ? new URL(process.env.ZCODE_SMOKE_GITHUB_ORIGIN) : null
    const githubFixture = smokeGitHub?.protocol === 'http:' && smokeGitHub.hostname === '127.0.0.1'
    github = createGitHub(githubFixture ? {
      apiUrl: smokeGitHub.origin,
      requestTimeout: 1500,
      keychain: createKeychain({ file: path.join(smokeHome, 'github-smoke.keychain') }),
      open: (url) => fs.promises.writeFile(path.join(smokeHome, 'last-github-url'), url),
    } : {
      keychain: createCredentialStore({ directory: path.join(dataHome, '.zcode') }),
      open: (url) => shell.openExternal(url),
    })
    const credentialVault = isMac
      ? keychainCredentialVault(createKeychain({ service: 'com.zxacode.app.provider-credentials',
        file: smokeHome && path.join(smokeHome, 'github-smoke.keychain') }))
      : electronCredentialVault(safeStorage)
    const nativePermissions = {
      getScreenStatus: () => {
        if (!isMac || typeof systemPreferences?.getMediaAccessStatus !== 'function') return 'not-determined'
        const status = systemPreferences.getMediaAccessStatus('screen')
        return status === 'granted' ? 'granted' : status === 'denied' || status === 'restricted' ? 'denied' : 'not-determined'
      },
      getAccessibilityStatus: (prompt = false) => {
        if (!isMac || typeof systemPreferences?.isTrustedAccessibilityClient !== 'function') return 'not-determined'
        return systemPreferences.isTrustedAccessibilityClient(Boolean(prompt)) ? 'granted' : 'denied'
      },
      openSystemSettings: async (target) => {
        if (isMac) {
          const map = {
            screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
            accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
            automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
            files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
          }
          await shell.openExternal(map[target] || map.accessibility)
          return true
        }
        if (process.platform === 'win32') {
          const map = {
            screen: 'ms-settings:privacy-graphics',
            accessibility: 'ms-settings:easeofaccess',
            automation: 'ms-settings:privacy',
            files: 'ms-settings:privacy-broadfilesystemaccess',
          }
          await shell.openExternal(map[target] || map.automation)
          return true
        }
        return false
      },
    }
    engine = new ZEngine(path.join(dataHome, '.zcode'), handleEngineEvent, {
      github, credentialVault, nativePermissions,
      renderPdf: createPdfRenderer(BrowserWindow),
      web: { resolveSystemProxy: (url) => session.defaultSession.resolveProxy(url) },
    })
    void engine.initialize().catch((error) => console.error('[zcode] Z Engine storage:', error.message))
    try {
      globalShortcut.register('CommandOrControl+Shift+Escape', () => {
        engine?.emergencyStop()
      })
    } catch { /* ignore if shortcut already taken by OS */ }

    installPackagedContentSecurityPolicy()
    registerIpcHandlers()
    buildApplicationMenu()
    setTrayEnabled(true)
    createWindow()

    // Windows and Linux repaint the caption buttons and tray glyph when the system theme flips.
    if (!isMac) nativeTheme.on('updated', () => applyThemeToChrome())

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
        try { globalShortcut.unregisterAll() } catch { /* ignore */ }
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
