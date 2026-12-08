import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ApprovalGate } from '../dist-electron/core/permissions.js'
import { Checkpoints } from '../dist-electron/safety/checkpoint.js'
import { PermissionEngine } from '../dist-electron/safety/permission-engine.js'
import { parsePatch, patchText } from '../dist-electron/tools/apply_patch.js'
import { executeTool, toolDefinitions } from '../dist-electron/tools/index.js'

const wrap = (...parts) => ['*** Begin Patch', ...parts, '*** End Patch'].join('\n')

async function fixture(t, mode = 'auto-edit') {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-batch-patch-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = path.join(directory, 'project')
  const engineDirectory = path.join(directory, 'engine')
  await mkdir(root)
  const checkpoints = new Checkpoints(path.join(engineDirectory, 'checkpoints'))
  const context = {
    root, engineDirectory, mode, checkpoints, sessionId: 'test-session', turnId: 'test-turn',
    signal: new AbortController().signal, permissions: new PermissionEngine(engineDirectory),
    approvals: new ApprovalGate(), hooks: { run: async () => ({ ran: false }) },
    onApproval: () => assert.fail('Unexpected patch approval'),
  }
  return {
    directory, root, context,
    apply: (patch) => executeTool('apply_patch', { patch }, context),
    status: () => checkpoints.status(context.sessionId, context.turnId),
    revert: () => checkpoints.revert(context.sessionId, context.turnId, root),
  }
}

test('apply_patch adds, changes multiple hunks and removes files as one reversible checkpoint', async (t) => {
  const { root, context, apply, revert, status } = await fixture(t, 'full-access')
  const old = 'start\r\nvalue=one\r\nother\r\nvalue=two\r\nlast'
  await writeFile(path.join(root, 'settings.txt'), old)
  await writeFile(path.join(root, 'remove.txt'), 'retire\n')
  const oldHome = process.env.HOME
  process.env.HOME = root
  t.after(() => { if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome })
  let protectedCount = 0
  context.onCheckpoint = () => { protectedCount++ }
  const result = await apply(wrap(
    '*** Add File: ~/nested/new.txt', '+new file',
    '*** Update File: settings.txt', '@@ start', '-value=one', '+value=three',
    '@@ other', '-value=two', '+value=four', ' last', '*** End of File',
    '*** Delete File: remove.txt',
  ))
  assert.equal(protectedCount, 1)
  assert.deepEqual(result.activity.files.map(({ filePath, additions, deletions }) => [
    filePath.split(path.sep).at(-1), additions, deletions,
  ]), [['new.txt', 1, 0], ['settings.txt', 2, 2], ['remove.txt', 0, 1]])
  assert.equal(await readFile(path.join(root, 'settings.txt'), 'utf8'), 'start\r\nvalue=three\r\nother\r\nvalue=four\r\nlast')
  assert.equal(await readFile(path.join(root, 'nested', 'new.txt'), 'utf8'), 'new file\n')
  await assert.rejects(stat(path.join(root, 'remove.txt')), { code: 'ENOENT' })
  assert.equal(await status(), 'available')
  await revert()
  assert.equal(await readFile(path.join(root, 'settings.txt'), 'utf8'), old)
  assert.equal(await readFile(path.join(root, 'remove.txt'), 'utf8'), 'retire\n')
  await assert.rejects(stat(path.join(root, 'nested')), { code: 'ENOENT' })
  assert.equal(await status(), 'reverted')
})

test('apply_patch rejects bad, ambiguous, duplicate and protected targets before changing any file', async (t) => {
  const { root, context, apply, status } = await fixture(t, 'full-access')
  await writeFile(path.join(root, 'existing'), 'same\nkeep\nsame\n')
  context.engineDirectory = path.join(root, 'engine-data')
  if (process.platform !== 'win32') {
    await symlink('existing', path.join(root, 'alias'))
    await assert.rejects(apply(wrap('*** Delete File: alias')), /resolved file/)
  }
  for (const [lines, issue] of [
    [['*** Update File: existing', '@@', '-missing', '+updated'], /did not match/],
    [['*** Update File: existing', '@@', '-same', '+updated'], /Ambiguous.+lines 1 and 3/],
    [['*** Add File: new/child', '+child'], /Overlapping patch paths/],
    [['*** Add File: ../outside', '+outside'], /outside the project/],
    [['*** Add File: .env.production', '+private'], /protected workspace metadata/],
    [['*** Add File: engine-data/config.json', '+{}'], /cannot modify the Z Engine/],
  ]) {
    await assert.rejects(apply(wrap('*** Add File: new', '+proposed', ...lines)), issue)
    await assert.rejects(stat(path.join(root, 'new')), { code: 'ENOENT' })
    assert.equal(await status(), undefined)
    assert.equal(await readFile(path.join(root, 'existing'), 'utf8'), 'same\nkeep\nsame\n')
  }
})

test('apply_patch uses the real delete gate and detects stale files after batch approval', async (t) => {
  const { root, context, apply, status } = await fixture(t)
  const file = path.join(root, 'remove')
  await writeFile(file, 'before\n')
  const patch = wrap('*** Add File: new', '+new content', '*** Delete File: remove')
  const requests = []
  context.onApproval = (request) => {
    requests.push(request)
    writeFile(file, 'concurrent edit\n').then(() => context.approvals.reply(context.sessionId, request.id, 'allow'))
  }
  await assert.rejects(apply(patch), /changed while preparing the patch/)
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].resources, ['add new', 'delete remove'])
  await assert.rejects(stat(path.join(root, 'new')), { code: 'ENOENT' })
  assert.equal(await readFile(file, 'utf8'), 'concurrent edit\n')
  assert.equal(await status(), undefined)
  context.mode = 'plan'
  await assert.rejects(apply(patch), /plan blocks apply_patch/)
})

test('apply_patch compensates an earlier write when a later file fails at commit time', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async (t) => {
  const { root, apply, status } = await fixture(t)
  const folder = path.join(root, 'non-writable')
  await mkdir(folder)
  await writeFile(path.join(folder, 'state'), 'original\n')
  await chmod(folder, 0o555)
  try {
    await assert.rejects(apply(wrap(
      '*** Add File: first', '+first added',
      '*** Update File: non-writable/state', '@@', '-original', '+modified',
    )), (error) => ['EACCES', 'EPERM'].includes(error.code))
    await assert.rejects(stat(path.join(root, 'first')), { code: 'ENOENT' })
    assert.equal(await readFile(path.join(folder, 'state'), 'utf8'), 'original\n')
    assert.equal(await status(), undefined)
  } finally {
    await chmod(folder, 0o755)
  }
})

test('patch preserves mixed line endings and strictly validates patch headers', () => {
  const [patch] = parsePatch(wrap('*** Update File: text', '@@', ' context', '-two', '+three', ' last'))
  assert.equal(patchText(patch, 'context\r\ntwo\nlast'), 'context\r\nthree\nlast')
  assert.throws(() => parsePatch('*** Update File: text'), /Begin Patch/)
})

test('disabled Computer Use and unbound GitHub add no schemas, and all tool names sort consistently', () => {
  const capabilities = { screenshots: true, input: true, apps: true, browser: true }
  const disabled = toolDefinitions('auto-edit', true, false, { enabled: false, capabilities })
  const names = disabled.map((tool) => tool.function.name)
  assert.deepEqual(names, [...names].sort())
  assert.ok(names.includes('apply_patch'))
  assert.equal(names.some((name) => name.startsWith('computer_') || name === 'github_api'), false)
  assert.equal(JSON.stringify(disabled), JSON.stringify(toolDefinitions('auto-edit', true, false, { enabled: false, capabilities })))
  assert.equal(toolDefinitions('plan', false, false).some(({ function: tool }) => tool.name === 'apply_patch'), false)
})
