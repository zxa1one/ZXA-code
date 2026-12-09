import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ApprovalGate, highRiskOperation, resolvePermissionPolicy } from '../dist-electron/core/permissions.js'
import { PermissionEngine } from '../dist-electron/safety/permission-engine.js'
import { ComputerUseController } from '../dist-electron/computer/controller.js'
import { runComputerBatch } from '../dist-electron/computer/batch.js'
import { computerToolSchemas, executeComputerTool } from '../dist-electron/computer/tools.js'
import { Checkpoints } from '../dist-electron/safety/checkpoint.js'
import { CommandLogs } from '../dist-electron/storage/command-logs.js'
import { Hooks } from '../dist-electron/ecosystem/hooks.js'
import { Skills } from '../dist-electron/ecosystem/skills.js'
import { ConfigStore } from '../dist-electron/storage/config.js'
import { executeTool, toolDefinitions } from '../dist-electron/tools/index.js'

async function tempDir(t, prefix = 'zxa-v63-') {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('three-layer permission policy cleanly separates approval, filesystem scope, and sandbox policy across all four modes', () => {
  assert.deepEqual(resolvePermissionPolicy('plan', 'builtin'), {
    approval: 'deny',
    filesystem: 'workspace-readonly',
    sandbox: 'sandbox-required',
  })
  assert.deepEqual(resolvePermissionPolicy('ask', 'builtin'), {
    approval: 'ask',
    filesystem: 'workspace-and-approved',
    sandbox: 'sandbox-required',
  })
  assert.deepEqual(resolvePermissionPolicy('auto-edit', 'builtin'), {
    approval: 'auto-workspace',
    filesystem: 'workspace-and-approved',
    sandbox: 'sandbox-required',
  })
  assert.deepEqual(resolvePermissionPolicy('full-access', 'builtin'), {
    approval: 'auto-user',
    filesystem: 'user-home-and-system',
    sandbox: 'host-user',
  })

  // Third-party sources NEVER inherit full-access host execution or unrestricted filesystem scope.
  for (const source of ['plugin', 'mcp', 'subagent', 'hook']) {
    const policy = resolvePermissionPolicy('full-access', source)
    assert.equal(policy.approval, 'ask', source)
    assert.equal(policy.filesystem, 'workspace-readonly', source)
    assert.equal(policy.sandbox, 'sandbox-required', source)
  }
})

test('PermissionEngine enforces four-mode matrix, outside-workspace approval, directory grants, third-party boundary, and high-risk confirmation', async (t) => {
  const engineDir = await tempDir(t)
  const workspace = await tempDir(t, 'zxa-ws-')
  const outsideDir = await tempDir(t, 'zxa-out-')
  const outsideFile = path.join(outsideDir, 'notes.txt')
  const perms = new PermissionEngine(engineDir)
  await perms.initialize()

  // 1. plan mode: inside read allow; outside read, write, shell, computer input deny
  assert.equal(perms.evaluate({ mode: 'plan', action: 'file:read', resource: 'a.ts', outsideWorkspace: false }).decision, 'allow')
  assert.equal(perms.evaluate({ mode: 'plan', action: 'file:read', resource: outsideFile, outsideWorkspace: true }).decision, 'deny')
  assert.equal(perms.evaluate({ mode: 'plan', action: 'file:write', resource: 'a.ts' }).decision, 'deny')
  assert.equal(perms.evaluate({ mode: 'plan', action: 'shell:exec', resource: 'echo hi', command: 'echo hi' }).decision, 'deny')
  assert.equal(perms.evaluate({ mode: 'plan', action: 'computer:input', resource: 'click' }).decision, 'deny')

  // 2. ask mode: inside read allow; outside read, inside write, shell, computer actions ask
  assert.equal(perms.evaluate({ mode: 'ask', action: 'file:read', resource: 'a.ts', outsideWorkspace: false }).decision, 'allow')
  assert.equal(perms.evaluate({ mode: 'ask', action: 'file:read', resource: outsideFile, outsideWorkspace: true, targetPath: outsideFile }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'ask', action: 'file:write', resource: 'a.ts', outsideWorkspace: false }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'ask', action: 'shell:exec', resource: 'echo hi', command: 'echo hi' }).decision, 'ask')

  // 3. auto-edit mode: inside write allow; outside read/write & shell ask
  assert.equal(perms.evaluate({ mode: 'auto-edit', action: 'file:write', resource: 'a.ts', outsideWorkspace: false }).decision, 'allow')
  assert.equal(perms.evaluate({ mode: 'auto-edit', action: 'file:write', resource: outsideFile, outsideWorkspace: true, targetPath: outsideFile }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'auto-edit', action: 'file:read', resource: outsideFile, outsideWorkspace: true, targetPath: outsideFile }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'auto-edit', action: 'shell:exec', resource: 'echo hi', command: 'echo hi' }).decision, 'ask')

  // Directory grant unlocks outside directory in ask/auto-edit, and revoking blocks it again immediately
  let revokeTriggered = 0
  perms.onRevoke(() => { revokeTriggered++ })
  const dirGrant = await perms.grant({ scope: 'directory', action: 'file:read', resourcePattern: '*', directory: outsideDir })
  assert.equal(perms.evaluate({ mode: 'auto-edit', action: 'file:read', resource: outsideFile, outsideWorkspace: true, targetPath: outsideFile }).decision, 'allow')
  assert.equal(await perms.revoke(dirGrant.id), true)
  assert.equal(revokeTriggered, 1)
  assert.equal(perms.evaluate({ mode: 'auto-edit', action: 'file:read', resource: outsideFile, outsideWorkspace: true, targetPath: outsideFile }).decision, 'ask')

  // 4. full-access mode: first-party outside read/write & normal shell allow; third-party & high-risk still require approval
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'file:read', resource: outsideFile, outsideWorkspace: true, targetPath: outsideFile }).decision, 'allow')
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'file:write', resource: outsideFile, outsideWorkspace: true, targetPath: outsideFile }).decision, 'allow')
  const shellRes = perms.evaluate({ mode: 'full-access', action: 'shell:exec', resource: 'echo ok', command: 'echo ok', projectRoot: workspace })
  assert.equal(shellRes.decision, 'allow')
  assert.equal(shellRes.policy.sandbox, 'host-user')

  // Third-party plugin/MCP MUST remain ask even in full-access
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'plugin:exec', resource: 'ext:tool', source: 'plugin' }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'mcp:call', resource: 'mcp__s__t', source: 'mcp' }).decision, 'ask')

  // High-risk file and shell operations retain their approval rules.
  assert.ok(highRiskOperation('file:delete', outsideFile))
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'file:delete', resource: outsideFile }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'shell:exec', resource: 'rm -rf tmpdir', command: 'rm -rf tmpdir' }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'shell:exec', resource: 'sudo ls', command: 'sudo ls' }).decision, 'ask')
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'shell:exec', resource: 'defaults write com.apple.finder foo 1', command: 'defaults write com.apple.finder foo 1' }).decision, 'ask')
  // Destructive system commands stay hard-denied
  assert.equal(perms.evaluate({ mode: 'full-access', action: 'shell:exec', resource: 'rm -rf /', command: 'rm -rf /' }).decision, 'deny')
})

test('full-access desktop tools execute without approval while other modes retain their gates', async (t) => {
  const engineDir = await tempDir(t, 'zxa-cu-policy-')
  const root = await tempDir(t, 'zxa-cu-project-')
  const permissions = new PermissionEngine(engineDir)
  const calls = []
  const computer = new ComputerUseController(engineDir, {
    adapter: {
      async click({ x, y }) { calls.push(['click', x, y]); return 'clicked' },
      async hotkey({ keys }) { calls.push(['hotkey', keys]); return 'key sent' },
      async screenshot({ outputPath }) {
        calls.push(['screenshot'])
        return { filePath: outputPath, mimeType: 'image/png', width: 8, height: 8, redactedCount: 0 }
      },
    },
  })
  await computer.updateConfig({
    enabled: true,
    capabilities: { screen: true, accessibility: true },
    confirmScreenshotUpload: true,
  })
  const approvals = new ApprovalGate()
  const prompted = []
  const context = {
    root, engineDirectory: engineDir, mode: 'full-access', sessionId: 'computer-policy-test',
    signal: new AbortController().signal, permissions, approvals, computer, modelSupportsVision: true,
    onApproval(request) {
      prompted.push(request.action)
      approvals.reply(request.sessionID, request.id, 'allow')
    },
  }

  await executeTool('computer_click', { x: 212, y: 589 }, context)
  await executeTool('computer_hotkey', { keys: ['7'] }, context)
  await executeTool('computer_screenshot', {}, context)
  assert.deepEqual(calls, [['click', 212, 589], ['hotkey', ['7']], ['screenshot']])
  assert.deepEqual(prompted, [])

  const delegated = {
    mode: 'full-access', source: 'subagent', action: 'computer:input', resource: 'computer_click:{"x":212,"y":589}',
  }
  assert.equal(permissions.evaluate(delegated).decision, 'ask')
  assert.equal(permissions.evaluate({
    ...delegated, ceiling: { allowedActions: new Set(), allowNetwork: false, allowShell: false, allowWrite: false },
  }).decision, 'deny')
  await assert.rejects(executeTool('computer_click', { x: 212, y: 589 }, { ...context, mode: 'plan' }), /plan blocks/)
  assert.deepEqual(prompted, [])

  for (const mode of ['ask', 'auto-edit']) {
    await executeTool('computer_hotkey', { keys: ['7'] }, { ...context, mode })
  }
  await executeTool('computer_screenshot', {}, { ...context, mode: 'ask' })
  assert.deepEqual(prompted, ['computer_hotkey', 'computer_hotkey', 'computer_screenshot', 'computer_screenshot'])

  computer.emergencyStop()
  await assert.rejects(executeTool('computer_click', { x: 212, y: 589 }, context), /Emergency Stop/i)
  assert.equal(calls.filter(([name]) => name === 'click').length, 1)
})

test('macOS desktop batch sends ordered input to a single process and reads back the result', async (t) => {
  const engineDir = await tempDir(t)
  const calls = []
  const actions = [
    { action: 'click', x: 10, y: 20 },
    { action: 'type', text: '37*19' },
    { action: 'hotkey', keys: ['return'] },
  ]
  const signal = new AbortController().signal
  const input = { app: 'Calculator', actions, inspect_after: true }
  const adapter = {
    platform: 'darwin',
    async getWindows() {
      calls.push('windows')
      return [{ app: 'Calculator', title: 'Calculator', pid: 73, focused: true, bounds: { x: 0, y: 0, width: 100, height: 100 } }]
    },
    async click({ targetPid }) { calls.push(['click', targetPid]); return 'clicked' },
    async typeText({ targetPid, text }) { calls.push(['type', targetPid, text]); return 'typed' },
    async hotkey({ targetPid, keys }) { calls.push(['hotkey', targetPid, keys]); return 'sent' },
    async uiTree({ app }) { calls.push(['inspect', app]); return [{ role: 'AXStaticText', value: '703' }] },
  }
  const computer = new ComputerUseController(engineDir, { adapter })
  await computer.updateConfig({ enabled: true, capabilities: { apps: true, accessibility: true } })
  const context = {
    root: engineDir, engineDirectory: engineDir, sessionId: 'desktop-batch', signal, computer,
    permissions: new PermissionEngine(engineDir), approvals: new ApprovalGate(),
    onApproval() { assert.fail('A full-access batch should not prompt') },
  }
  for (const mode of ['plan', 'ask', 'auto-edit']) {
    await assert.rejects(executeTool('computer_batch', input, { ...context, mode }), /blocks|requires/)
  }
  assert.deepEqual(calls, [])
  const result = process.platform === 'darwin'
    ? JSON.parse((await executeTool('computer_batch', input, { ...context, mode: 'full-access' })).output)
    : JSON.parse(await runComputerBatch(input, adapter, signal))
  assert.equal(result.actionsCompleted, 3)
  assert.equal(result.ui[0].value, '703')
  assert.deepEqual(calls.splice(0), ['windows', ['click', 73], ['type', 73, '37*19'], ['hotkey', 73, ['return']],
    'windows', ['inspect', 'Calculator']])

  await assert.rejects(runComputerBatch({ ...input, actions: [...actions, { action: 'hotkey' }] }, adapter, signal),
    /position 4.*No input/)
  assert.deepEqual(calls, [])
  await assert.rejects(runComputerBatch({ ...input, actions: [{ action: 'click', x: 116, y: 20 }] }, adapter, signal),
    /0\/1 actions.*outside the target app/)
  assert.deepEqual(calls.splice(0), ['windows'])
  await assert.rejects(runComputerBatch(input, {
    ...adapter,
    async typeText() { throw new Error('Target app lost focus.') },
  }, signal), /1\/3 actions.*lost focus/)
  assert.deepEqual(calls.splice(0), ['windows', ['click', 73]])
  if (process.platform === 'darwin') {
    await assert.rejects(executeTool('computer_batch', input, { ...context, mode: 'full-access', permissionCeiling: {} }), /requires/)
    computer.emergencyStop()
    await assert.rejects(executeTool('computer_batch', input, { ...context, mode: 'full-access' }), /Emergency Stop/)
    assert.deepEqual(calls, [])
  }
})

test('real outside-workspace file read/write and host-user command execution work in full-access while protecting credentials and engine data', async (t) => {
  const engineDir = await tempDir(t, 'zxa-eng-')
  const workspace = await tempDir(t, 'zxa-proj-')
  const outsideDir = await tempDir(t, 'zxa-outside-')
  const outsideFile = path.join(outsideDir, 'external.txt')
  const outsideEnv = path.join(outsideDir, '.env')
  await writeFile(outsideFile, 'hello-outside\n')
  await writeFile(outsideEnv, 'API_KEY=secret\n')

  const perms = new PermissionEngine(engineDir)
  await perms.initialize()
  const config = new ConfigStore(engineDir)
  const ctxBase = {
    root: workspace,
    engineDirectory: engineDir,
    sessionId: 's1',
    turnId: 't1',
    partId: 'p1',
    signal: new AbortController().signal,
    checkpoints: new Checkpoints(path.join(engineDir, 'checkpoints')),
    commandLogs: new CommandLogs(path.join(engineDir, 'logs')),
    approvals: new ApprovalGate(),
    permissions: perms,
    hooks: new Hooks(engineDir),
    skills: new Skills(engineDir, config),
    onApproval: () => {},
    onOutput: () => {},
    onCheckpoint: () => {},
    onCommandComplete: () => {},
  }

  // plan mode MUST deny outside-workspace read
  await assert.rejects(
    executeTool('read_file', { path: outsideFile }, { ...ctxBase, mode: 'plan' }),
    /plan|outside|restrict/i,
  )

  // A one-off approval does not authorize the next call. A directory grant is scoped to reads in that directory.
  const requests = []
  let reply = 'allow'
  const ask = {
    ...ctxBase,
    mode: 'ask',
    onApproval(request) {
      requests.push(request)
      assert.equal(ctxBase.approvals.reply(request.sessionID, request.id, reply), true)
    },
  }
  await executeTool('read_file', { path: outsideFile }, ask)
  reply = 'allow-directory'
  await executeTool('read_file', { path: outsideFile }, ask)
  assert.equal(requests.length, 2)
  assert.equal(requests[1].grantDirectory, outsideDir)
  await executeTool('read_file', { path: outsideFile }, ask)
  assert.equal(requests.length, 2)
  reply = 'reject'
  await assert.rejects(executeTool('write_file', { path: outsideFile, content: 'not approved' }, ask), /rejected/)
  assert.equal(requests.length, 3)
  assert.equal(await readFile(outsideFile, 'utf8'), 'hello-outside\n')

  // full-access mode CAN read and write outside workspace
  const readRes = await executeTool('read_file', { path: outsideFile }, { ...ctxBase, mode: 'full-access' })
  assert.match(readRes.output, /hello-outside/)

  const writeRes = await executeTool('write_file', { path: outsideFile, content: 'updated-outside\n' }, { ...ctxBase, mode: 'full-access' })
  assert.match(writeRes.output, /updated-outside/)
  assert.equal(await readFile(outsideFile, 'utf8'), 'updated-outside\n')

  // Even in full-access, credentials (.env) and Z Engine data directory MUST remain blocked
  await assert.rejects(
    executeTool('read_file', { path: outsideEnv }, { ...ctxBase, mode: 'full-access' }),
    /credentials|protected|敏感/i,
  )
  await assert.rejects(
    executeTool('write_file', { path: path.join(engineDir, 'config.json'), content: '{}' }, { ...ctxBase, mode: 'full-access' }),
    /engine-data-boundary|Z Engine/i,
  )

  // full-access run_command uses host-user policy and can execute in & read outsideDir directly
  const cmd = process.platform === 'win32' ? 'type external.txt' : 'cat external.txt'
  const cmdRes = await executeTool('run_command', { command: cmd, cwd: outsideDir }, { ...ctxBase, mode: 'full-access' })
  assert.match(cmdRes.output, /updated-outside/)
})

test('ComputerUseController gates capabilities, refuses faking vision on non-vision models, handles emergency stop and revocation, and runs real OS probes', async (t) => {
  const engineDir = await tempDir(t, 'zxa-cu-')
  const controller = new ComputerUseController(engineDir)
  await controller.initialize()

  // Disabled by default -> 0 computer tools advertised
  assert.equal(controller.config().enabled, false)
  assert.equal(computerToolSchemas('full-access', controller.config()).length, 0)
  assert.equal(toolDefinitions('full-access', false, false, controller.config()).some((d) => d.function.name.startsWith('computer_')), false)

  // Enable all capabilities
  await controller.updateConfig({
    enabled: true,
    capabilities: { files: true, screen: true, accessibility: true, apps: true, browser: true },
    confirmScreenshotUpload: true,
  })
  const fullTools = computerToolSchemas('full-access', controller.config())
  assert.equal(fullTools.length, process.platform === 'darwin' ? 14 : 13)
  assert.equal(fullTools.some(({ function: tool }) => tool.name === 'computer_batch'), process.platform === 'darwin')
  for (const mode of ['plan', 'ask', 'auto-edit']) {
    assert.equal(computerToolSchemas(mode, controller.config()).some(({ function: tool }) => tool.name === 'computer_batch'), false)
  }
  const withoutVision = toolDefinitions('full-access', false, false, controller.config(), false)
  assert.equal(withoutVision.some(({ function: tool }) => tool.name === 'computer_screenshot'), false)
  assert.equal(withoutVision.some(({ function: tool }) => tool.name === 'computer_ui_tree'), true)
  assert.equal(computerToolSchemas('full-access', {
    ...controller.config(), capabilities: { ...controller.config().capabilities, apps: false },
  }).some(({ function: tool }) => tool.name === 'computer_batch'), false)
  assert.equal(computerToolSchemas('plan', controller.config()).length, 4)

  // Non-vision model MUST NOT fabricate visual ability
  const noVision = await executeComputerTool('computer_screenshot', {}, {
    controller,
    sessionId: 's1',
    signal: new AbortController().signal,
    modelSupportsVision: false,
  })
  assert.match(noVision.output, /does not support image\/vision input/i)
  assert.match(noVision.output, /computer_ui_tree/)

  // Screenshot upload confirmation rejection blocks screenshot capture
  await assert.rejects(
    executeComputerTool('computer_screenshot', {}, {
      controller,
      sessionId: 's1',
      signal: new AbortController().signal,
      modelSupportsVision: true,
      confirmUpload: async () => { throw new Error('User declined screenshot upload') },
    }),
    /User declined screenshot upload/,
  )

  // Real OS probe on macOS / Windows: process list + system permission status
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const perms = await controller.checkSystemPermissions()
    assert.equal(perms.platform, process.platform)
    const procRes = await executeComputerTool('computer_process_list', { limit: 5 }, {
      controller,
      sessionId: 's1',
      signal: new AbortController().signal,
    })
    assert.match(procRes.output, /"pid":/)
  }

  // Emergency Stop immediately blocks subsequent actions until resumed
  const stopped = controller.emergencyStop()
  assert.equal(stopped.state.emergencyStopped, true)
  await assert.rejects(
    executeComputerTool('computer_process_list', { limit: 3 }, {
      controller,
      sessionId: 's1',
      signal: new AbortController().signal,
    }),
    /Emergency Stop/i,
  )
  controller.resumeAfterStop()

  // Revoking all capabilities disables Computer Use immediately
  await controller.revokeAll()
  assert.equal(controller.config().enabled, false)
  assert.ok(controller.auditLog(20).length >= 3)
})
