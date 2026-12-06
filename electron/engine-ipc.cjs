const { writeFile } = require('node:fs/promises')
const { openSourceFile } = require('./editor.cjs')

function registerEngineIpc(ipcMain, shell, engine, assertTrustedSender, saveDialog) {
  const open = async (file) => {
    const error = await shell.openPath(file)
    if (error) throw new Error(error)
    return file
  }
  const handlers = {
    status: () => engine.status(),
    'session:list': () => engine.listSessions(),
    'session:create': (input) => engine.createSession(input),
    'session:get': (id) => engine.getSession(id),
    'session:prompt': (id, input) => engine.prompt(id, input),
    'session:abort': (id) => engine.abort(id),
    'session:delete': (id) => engine.deleteSession(id),
    'session:update': (id, patch) => engine.updateSession(id, patch),
    'session:transcript': (id, language) => engine.transcript(id, language),
    'session:export': async (id, language) => {
      const transcript = await engine.transcript(id, language)
      const result = await saveDialog({
        title: language === 'zh-CN' ? '分享对话' : 'Share conversation',
        defaultPath: 'ZXA code.md',
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
      if (result.canceled || !result.filePath) return false
      await writeFile(result.filePath, transcript, { encoding: 'utf8', mode: 0o600 })
      return true
    },
    'session:replyApproval': (id, requestId, decision) => engine.approvals.reply(id, requestId, decision),
    'session:revertTurn': (id, turnId, language) => engine.revertTurn(id, turnId, language),
    'session:draft': (id, messageId) => engine.draft(id, messageId),
    'workspace:searchFiles': (directory, query) => engine.workspaceFiles.search(directory, query),
    'workspace:openFile': async (sessionId, location, editor) => {
      const file = await engine.resolveSessionFile(sessionId, location?.path)
      await openSourceFile(shell, file, location, editor)
    },
    'workspace:readPreview': (sessionId, relativePath) => engine.readSessionFilePreview(sessionId, relativePath),
    'workspace:commandLog': (sessionId, turnId, partId) => engine.commandLogs.preview(sessionId, turnId, partId),
    'workspace:openCommandLog': async (sessionId, turnId, partId) => {
      await open(await engine.commandLogs.existingPath(sessionId, turnId, partId))
    },
    'providers:catalog': () => engine.config.catalog(),
    'providers:probe': (input) => engine.probe(input),
    'config:read': () => engine.config.read(),
    'config:update': (patch) => engine.config.update(patch),
    'config:openFile': async () => open(await engine.config.ensureFile()),
    'ecosystem:mcp:list': () => engine.mcp.snapshot(),
    'ecosystem:mcp:save': (name, config) => engine.mcp.save(name, config),
    'ecosystem:mcp:importJson': (json) => engine.mcp.importJson(json),
    'ecosystem:mcp:setEnabled': (name, enabled) => engine.mcp.setEnabled(name, enabled),
    'ecosystem:mcp:reconnect': (name) => engine.mcp.reconnect(name),
    'ecosystem:mcp:remove': (name) => engine.mcp.remove(name),
    'ecosystem:mcp:openConfig': async () => open(await engine.mcp.ensureFile()),
    'ecosystem:skills:list': (directory) => engine.skills.list(directory),
    'ecosystem:skills:create': async (input, directory) => {
      const skill = await engine.skills.create(input, directory)
      engine.notifyEcosystem('skills')
      return skill
    },
    'ecosystem:skills:setEnabled': async (id, enabled, directory) => {
      await engine.skills.setEnabled(id, enabled, directory)
      engine.notifyEcosystem('skills')
    },
    'ecosystem:skills:read': (id, directory) => engine.skills.read(id, directory),
    'ecosystem:skills:open': async (id, editor, directory) => {
      await openSourceFile(shell, await engine.skills.openPath(id, directory), { line: 1 }, editor)
    },
    'ecosystem:skills:remove': async (id, directory) => {
      await shell.trashItem(await engine.skills.folderForRemoval(id, directory))
      engine.notifyEcosystem('skills')
    },
    'ecosystem:skills:openFolder': async (scope, directory) => open(await engine.skills.openFolder(scope, directory)),
    'ecosystem:hooks:list': () => engine.hooks.snapshot(),
    'ecosystem:hooks:setEnabled': (enabled) => engine.hooks.setEnabled(enabled),
    'ecosystem:hooks:save': (event, hook) => engine.hooks.save(event, hook),
    'ecosystem:hooks:setHookEnabled': (event, id, enabled) => engine.hooks.setHookEnabled(event, id, enabled),
    'ecosystem:hooks:remove': (event, id) => engine.hooks.remove(event, id),
    'ecosystem:hooks:openConfig': async () => open(await engine.hooks.ensureFile()),
    'data:info': () => engine.dataInfo(),
    'data:openFolder': async () => open(await engine.config.ensureDirectory()),
  }

  for (const [method, handle] of Object.entries(handlers)) {
    ipcMain.handle(`zengine:${method}`, (event, ...args) => {
      assertTrustedSender(event)
      return handle(...args)
    })
  }
}

module.exports = { registerEngineIpc }
