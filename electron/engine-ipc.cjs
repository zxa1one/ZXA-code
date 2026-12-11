const path = require('node:path')
const { writeFile } = require('node:fs/promises')
const { openSourceFile } = require('./editor.cjs')
const { saveStream } = require('../dist-electron/storage/files.js')

function assertString(value, field, maxLen = 4096) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLen || value.includes('\0')) {
    throw new Error(`Invalid IPC parameter: ${field}`)
  }
  return value
}

function assertBoolean(value, field) {
  if (typeof value !== 'boolean') throw new Error(`Invalid IPC parameter: ${field}`)
  return value
}

function assertPlainObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid IPC parameter: ${field}`)
  }
  return value
}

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
    'session:prompt': (id, input) => {
      const prompt = assertPlainObject(input, 'prompt')
      const { outputMode } = prompt
      if (outputMode !== undefined && outputMode !== 'code' && outputMode !== 'chat') {
        throw new Error('Invalid IPC parameter: outputMode')
      }
      return engine.prompt(id, prompt)
    },
    'session:resume': (id, turnId, mode, language, model) => {
      if (!['plan', 'ask', 'auto-edit', 'full-access'].includes(mode)) throw new Error('Invalid IPC parameter: mode')
      if (!['zh-CN', 'en', 'en-US'].includes(language)) throw new Error('Invalid IPC parameter: language')
      const selected = model === undefined ? undefined : {
        providerID: assertString(model?.providerID, 'providerID', 512),
        id: assertString(model?.id, 'modelId', 512),
      }
      return engine.resumeTurn(assertString(id, 'sessionId', 100), assertString(turnId, 'turnId', 100), mode, language, selected)
    },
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
    'workspace:saveReplyFile': async (sessionId, href, language) => {
      const chinese = language === 'zh-CN'
      const file = await engine.openSessionDownload(assertString(sessionId, 'sessionId', 100), assertString(href, 'href'))
        .catch((error) => { throw new Error(error.details?.[chinese ? 'zh' : 'en'] ??
          (chinese ? '无法读取项目中的下载文件。请确认文件仍然存在且位于当前项目内。'
            : 'Could not read the download. Confirm that the file exists in the current project.')) })
      try {
        const result = await saveDialog({ title: chinese ? '保存回复中的文件' : 'Save file from reply', defaultPath: file.name })
        if (result.canceled || !result.filePath) return false
        await saveStream(result.filePath, file.handle.createReadStream({ autoClose: false }))
        return true
      } finally {
        await file.handle.close()
      }
    },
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
    'security:sandboxDiagnostics': async () => (await engine.dataInfo()).sandboxDiagnostics,
    'security:listGrants': () => engine.permissions.listGrants(),
    'security:grantDirectory': (input) => {
      const obj = assertPlainObject(input, 'input')
      const action = assertString(obj.action, 'action', 64)
      if (!['file:read', 'file:create', 'file:write'].includes(action)) {
        throw new Error('Invalid IPC parameter: action')
      }
      const directory = assertString(obj.directory, 'directory', 4096).trim()
      if (!path.isAbsolute(directory) || directory.includes('\0')) {
        throw new Error('Invalid IPC parameter: directory must be an absolute path')
      }
      const resolvedDir = path.resolve(directory).toLowerCase()
      const resolvedEngine = path.resolve(engine.directory).toLowerCase()
      if (resolvedDir === resolvedEngine || resolvedDir.startsWith(resolvedEngine + path.sep) || resolvedEngine.startsWith(resolvedDir + path.sep)) {
        throw new Error('Cannot grant direct filesystem access to the Z Engine data directory')
      }
      return engine.permissions.grant({ scope: 'directory', action, resourcePattern: '*', directory })
    },
    'security:revokeGrant': (grantId) => engine.permissions.revoke(assertString(grantId, 'grantId', 128)),
    'security:revokeAllGrants': () => engine.permissions.revokeAll(),
    'security:auditLog': (limit) => engine.permissions.auditLog(typeof limit === 'number' ? limit : 100),
    'computer:getConfig': () => engine.computer.config(),
    'computer:updateConfig': (patch) => engine.computer.updateConfig(assertPlainObject(patch, 'patch')),
    'computer:getState': () => engine.computer.state(),
    'computer:checkPermissions': () => engine.computer.checkSystemPermissions(),
    'computer:openPermissionSettings': (target) => {
      const t = assertString(target, 'target', 32)
      if (!['screen', 'accessibility', 'automation', 'files'].includes(t)) {
        throw new Error('Invalid IPC parameter: target')
      }
      return engine.computer.openSystemPermissionSettings(t)
    },
    'computer:auditLog': (limit) => engine.computer.auditLog(typeof limit === 'number' ? limit : 100),
    'computer:emergencyStop': () => engine.emergencyStop(),
    'computer:resume': () => engine.computer.resumeAfterStop(),
    'computer:revokeAll': () => engine.computer.revokeAll(),
    'extensions:list': () => engine.extensions.list(),
    'extensions:inspect': (sourceDir) => engine.extensions.inspect(assertString(sourceDir, 'sourceDir', 4096)),
    'extensions:install': (sourceDir, digest) => {
      const directory = assertString(sourceDir, 'sourceDir', 4096)
      if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid IPC parameter: digest')
      return engine.extensions.install(directory, { expectedDigest: digest })
    },
    'extensions:setEnabled': (id, enabled) => engine.extensions.setEnabled(assertString(id, 'id', 128), assertBoolean(enabled, 'enabled')),
    'extensions:uninstall': (id) => engine.extensions.uninstall(assertString(id, 'id', 128)),
    'subagents:getConfig': () => engine.subagents.getConfig(),
    'subagents:updateConfig': async (patch) => {
      const next = engine.subagents.updateConfig(assertPlainObject(patch, 'patch'))
      await engine.config.update({ preferences: { subagents: next } }).catch(() => {})
      return next
    },
    'subagents:listTasks': () => engine.subagents.listTasks(),
    'subagents:cancel': (taskId) => engine.subagents.cancel(assertString(taskId, 'taskId', 128)),
    'knowledge:status': async (workspaceRoot) => ({
      enabled: engine.knowledge.isEnabled(),
      summary: workspaceRoot ? await engine.knowledge.status(assertString(workspaceRoot, 'workspaceRoot', 4096)) : null,
    }),
    'knowledge:setEnabled': async (enabled) => {
      const next = assertBoolean(enabled, 'enabled')
      engine.knowledge.setEnabled(next)
      await engine.config.update({ preferences: { knowledgeBaseEnabled: next } }).catch(() => {})
      return next
    },
    'knowledge:indexWorkspace': (workspaceRoot, rebuild) =>
      engine.knowledge.indexWorkspace(assertString(workspaceRoot, 'workspaceRoot', 4096), { rebuild: Boolean(rebuild) }),
    'knowledge:search': (workspaceRoot, query, limit) =>
      engine.knowledge.search(assertString(workspaceRoot, 'workspaceRoot', 4096), assertString(query, 'query', 1000), typeof limit === 'number' ? limit : 6),
    'knowledge:removeWorkspace': (workspaceRoot) =>
      engine.knowledge.removeWorkspace(assertString(workspaceRoot, 'workspaceRoot', 4096)),
    'data:info': () => engine.dataInfo(),
    'data:openFolder': async () => open(await engine.config.ensureDirectory()),
    'data:listBackups': () => engine.migrations.listBackups(),
    'data:createBackup': (tag) => engine.migrations.createBackup(typeof tag === 'string' ? tag : 'manual'),
    'data:restoreBackup': (id) => engine.restoreBackup(assertString(id, 'id', 128)),
  }

  for (const [method, handle] of Object.entries(handlers)) {
    ipcMain.handle(`zengine:${method}`, (event, ...args) => {
      assertTrustedSender(event)
      return handle(...args)
    })
  }
}

module.exports = { registerEngineIpc }
