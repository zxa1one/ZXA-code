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
  checkUpdate: () => ipcRenderer.invoke('zcode:app:check-update'),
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

  github: {
    status: () => ipcRenderer.invoke('zcode:github:status'),
    connect: (token) => ipcRenderer.invoke('zcode:github:connect', token),
    disconnect: () => ipcRenderer.invoke('zcode:github:disconnect'),
    repository: (directory) => ipcRenderer.invoke('zcode:github:repository', directory),
    pullRequests: (directory) =>
      ipcRenderer.invoke('zcode:github:pull-requests', directory),
    openRepository: (directory) =>
      ipcRenderer.invoke('zcode:github:open-repository', directory),
  },
})

const engineCall = (method) => (...args) => ipcRenderer.invoke(`zengine:${method}`, ...args)

contextBridge.exposeInMainWorld('zEngine', {
  status: engineCall('status'),
  onEvent: (callback) => subscribe('zengine:event', callback),
  session: {
    list: engineCall('session:list'),
    create: engineCall('session:create'),
    get: engineCall('session:get'),
    prompt: engineCall('session:prompt'),
    resume: engineCall('session:resume'),
    abort: engineCall('session:abort'),
    delete: engineCall('session:delete'),
    update: engineCall('session:update'),
    transcript: engineCall('session:transcript'),
    export: engineCall('session:export'),
    replyApproval: engineCall('session:replyApproval'),
    revertTurn: engineCall('session:revertTurn'),
    draft: engineCall('session:draft'),
  },
  workspace: {
    searchFiles: engineCall('workspace:searchFiles'),
    openFile: engineCall('workspace:openFile'),
    readPreview: engineCall('workspace:readPreview'),
    saveReplyFile: engineCall('workspace:saveReplyFile'),
    commandLog: engineCall('workspace:commandLog'),
    openCommandLog: engineCall('workspace:openCommandLog'),
  },
  providers: {
    catalog: engineCall('providers:catalog'),
    probe: engineCall('providers:probe'),
  },
  config: {
    read: engineCall('config:read'),
    update: engineCall('config:update'),
    openFile: engineCall('config:openFile'),
  },
  ecosystem: {
    mcp: {
      list: engineCall('ecosystem:mcp:list'),
      save: engineCall('ecosystem:mcp:save'),
      importJson: engineCall('ecosystem:mcp:importJson'),
      setEnabled: engineCall('ecosystem:mcp:setEnabled'),
      reconnect: engineCall('ecosystem:mcp:reconnect'),
      remove: engineCall('ecosystem:mcp:remove'),
      openConfig: engineCall('ecosystem:mcp:openConfig'),
    },
    skills: {
      list: engineCall('ecosystem:skills:list'),
      create: engineCall('ecosystem:skills:create'),
      setEnabled: engineCall('ecosystem:skills:setEnabled'),
      read: engineCall('ecosystem:skills:read'),
      open: engineCall('ecosystem:skills:open'),
      remove: engineCall('ecosystem:skills:remove'),
      openFolder: engineCall('ecosystem:skills:openFolder'),
    },
    hooks: {
      list: engineCall('ecosystem:hooks:list'),
      setEnabled: engineCall('ecosystem:hooks:setEnabled'),
      save: engineCall('ecosystem:hooks:save'),
      setHookEnabled: engineCall('ecosystem:hooks:setHookEnabled'),
      remove: engineCall('ecosystem:hooks:remove'),
      openConfig: engineCall('ecosystem:hooks:openConfig'),
    },
  },
  security: {
    sandboxDiagnostics: engineCall('security:sandboxDiagnostics'),
    listGrants: engineCall('security:listGrants'),
    grantDirectory: engineCall('security:grantDirectory'),
    revokeGrant: engineCall('security:revokeGrant'),
    revokeAllGrants: engineCall('security:revokeAllGrants'),
    auditLog: engineCall('security:auditLog'),
  },
  computer: {
    getConfig: engineCall('computer:getConfig'),
    updateConfig: engineCall('computer:updateConfig'),
    getState: engineCall('computer:getState'),
    checkPermissions: engineCall('computer:checkPermissions'),
    openPermissionSettings: engineCall('computer:openPermissionSettings'),
    auditLog: engineCall('computer:auditLog'),
    emergencyStop: engineCall('computer:emergencyStop'),
    resume: engineCall('computer:resume'),
    revokeAll: engineCall('computer:revokeAll'),
  },
  extensions: {
    list: engineCall('extensions:list'),
    inspect: engineCall('extensions:inspect'),
    install: engineCall('extensions:install'),
    setEnabled: engineCall('extensions:setEnabled'),
    uninstall: engineCall('extensions:uninstall'),
  },
  subagents: {
    getConfig: engineCall('subagents:getConfig'),
    updateConfig: engineCall('subagents:updateConfig'),
    listTasks: engineCall('subagents:listTasks'),
    cancel: engineCall('subagents:cancel'),
  },
  knowledge: {
    status: engineCall('knowledge:status'),
    setEnabled: engineCall('knowledge:setEnabled'),
    indexWorkspace: engineCall('knowledge:indexWorkspace'),
    search: engineCall('knowledge:search'),
    removeWorkspace: engineCall('knowledge:removeWorkspace'),
  },
  data: {
    info: engineCall('data:info'),
    openFolder: engineCall('data:openFolder'),
    listBackups: engineCall('data:listBackups'),
    createBackup: engineCall('data:createBackup'),
    restoreBackup: engineCall('data:restoreBackup'),
  },
})
