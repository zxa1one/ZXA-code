const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {}
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

contextBridge.exposeInMainWorld('zcode', {
  isElectron: true,
  platform: process.platform,

  selectDirectory: (options) =>
    ipcRenderer.invoke('zcode:dialog:select-directory', options),

  setShowInMenuBar: (enabled) =>
    ipcRenderer.invoke('zcode:preferences:set-menu-bar', Boolean(enabled)),

  getAppInfo: () => ipcRenderer.invoke('zcode:app:info'),
  showWindow: () => ipcRenderer.invoke('zcode:app:show'),
  clearCache: () => ipcRenderer.invoke('zcode:app:clear-cache'),
  openExternal: (url) => ipcRenderer.invoke('zcode:app:open-external', url),
  appearance: {
    apply: (input) => ipcRenderer.invoke('zcode:appearance:apply', input),
  },

  projects: {
    create: (input) => ipcRenderer.invoke('zcode:projects:create', input),
  },

  onMenuAction: (callback) => subscribe('zcode:menu-action', callback),

  engine: {
    request: (input) => ipcRenderer.invoke('zcode:engine:request', input),
    status: () => ipcRenderer.invoke('zcode:engine:status'),
    start: () => ipcRenderer.invoke('zcode:engine:start'),
    restart: () => ipcRenderer.invoke('zcode:engine:restart'),
    onEvent: (callback) => subscribe('zcode:engine-event', callback),
    onStatus: (callback) => subscribe('zcode:engine-status', callback),
  },

  config: {
    read: () => ipcRenderer.invoke('zcode:config:read'),
    update: (patch) => ipcRenderer.invoke('zcode:config:update', patch),
    openFile: () => ipcRenderer.invoke('zcode:config:open'),
  },

  providers: {
    test: (input) => ipcRenderer.invoke('zcode:providers:test', input),
  },

  github: {
    status: () => ipcRenderer.invoke('zcode:github:status'),
    connect: (token) => ipcRenderer.invoke('zcode:github:connect', token),
    disconnect: () => ipcRenderer.invoke('zcode:github:disconnect'),
    pullRequests: (directory) =>
      ipcRenderer.invoke('zcode:github:pull-requests', directory),
    openRepository: (directory) =>
      ipcRenderer.invoke('zcode:github:open-repository', directory),
  },
})