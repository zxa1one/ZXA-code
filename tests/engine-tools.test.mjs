import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { applyPatch } from 'diff'
import { editText } from '../dist-electron/tools/edit_file.js'
import { ApprovalGate, dangerousCommand, permissionFor } from '../dist-electron/core/permissions.js'
import { Checkpoints } from '../dist-electron/safety/checkpoint.js'
import { readState, resolveTarget } from '../dist-electron/tools/workspace.js'
import { toolDefinitions } from '../dist-electron/tools/index.js'
import { listDir, readFileLines, searchText } from '../dist-electron/tools/read.js'
import { runCommand } from '../dist-electron/tools/run_command.js'

async function temporary(t) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'zcode-tools-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('edit_file replaces exactly and returns a Unified Diff that applies to the original', () => {
  const original = 'const a = 1\nconst b = 2\n'
  const result = editText('example.ts', original, 'const b = 2', 'const b = 3')
  assert.equal(result.level, 'exact')
  assert.equal(result.updated, 'const a = 1\nconst b = 3\n')
  assert.match(result.diff, /^--- a\/example.ts/m)
  assert.match(result.diff, /^\+\+\+ b\/example.ts/m)
  assert.match(result.diff, /^@@/m)
  assert.match(result.diff, /^-const b = 2\n\+const b = 3$/m)
  assert.equal(applyPatch(original, result.diff), result.updated)
})

test('edit_file preserves indentation and CRLF in the whitespace tier', () => {
  const original = 'begin\r\n    if (ready) {  \r\n      go()\r\n    }\r\nend\r\n'
  const result = editText('example.ts', original, 'if (ready) {\n  go()\n}', 'if (ready) {\n  stop()\n}')
  assert.equal(result.level, 'whitespace')
  assert.equal(result.updated, 'begin\r\n    if (ready) {\r\n      stop()\r\n    }\r\nend\r\n')
  assert.equal(applyPatch(original, result.diff), result.updated)
  const tabs = 'root\n\tif (ready) {\n\t\tgo()\n\t}\n'
  assert.equal(editText('tabs', tabs, 'if (ready) {\n  go()\n}', 'if (ready) {\n  stop()\n}').updated,
    'root\n\tif (ready) {\n\t\tstop()\n\t}\n')
})

test('edit_file falls back to unique anchors and names ambiguous lines', () => {
  const original = 'header\n  start\n    changed by user\n  finish\nfooter\n'
  const result = editText('anchor', original, 'start\n  stale content\nfinish', 'start\n  new\nfinish')
  assert.equal(result.level, 'anchors')
  assert.equal(result.updated, 'header\n  start\n    new\n  finish\nfooter\n')
  assert.throws(() => editText('exact', 'same\nother\nsame\n', 'same', 'changed'), /lines 1, 3/)
  assert.throws(() => editText('space', '    keep\n  keep\n', ' keep ', 'changed'), /lines 1, 2/)
  assert.throws(() => editText('anchor', original + original, 'start\nunknown\nfinish', 'changed'), /lines 2, 7/)
  assert.throws(() => editText('missing', original, 'absent', 'changed'), /No match/)
})

test('four UI permission modes map to their tool gates', () => {
  for (const [mode, expected] of Object.entries({
    plan: ['allow', 'deny', 'deny', 'deny'],
    ask: ['allow', 'ask', 'ask', 'ask'],
    'auto-edit': ['allow', 'allow', 'allow', 'allow'],
    'full-access': ['allow', 'allow', 'allow', 'allow'],
  })) {
    assert.deepEqual(['read_file', 'edit_file', 'write_file', 'run_command'].map((tool) => permissionFor(mode, tool, 'npm test')), expected)
  }
  // Auto-edit permits allowlisted standalone development commands in the sandbox.
  for (const command of ['git status', 'git diff HEAD~1', 'npm test', 'npm run lint', 'npm run build', 'node --test', 'bun run typecheck', 'tsc', 'tsc --noEmit', 'pytest -q', 'ls -la']) {
    assert.equal(permissionFor('auto-edit', 'run_command', command), 'allow', command)
  }
  for (const command of ['npm install left-pad', 'npm version patch', 'git stash', 'git commit -m wip', 'git push', 'rm -rf dist', 'echo hi', 'npm test && rm -rf /tmp/x']) {
    assert.equal(permissionFor('auto-edit', 'run_command', command), 'ask', command)
  }
  assert.deepEqual(toolDefinitions('plan').map(({ function: tool }) => tool.name), ['git_changes', 'list_dir', 'read_file', 'search_text', 'typescript_symbols', 'web_fetch', 'web_search'])
  assert.equal(toolDefinitions('ask').length, 12)
  assert.ok(toolDefinitions('ask').some(({ function: tool }) => tool.name === 'create_document'))
  assert.equal(permissionFor('ask', 'create_document'), 'ask')
  assert.equal(permissionFor('auto-edit', 'create_document'), 'allow')
  assert.equal(toolDefinitions('plan', false, true).some(({ function: fn }) => fn.name === 'github_api'), true)
  assert.equal(permissionFor('plan', 'github_api', 'GET'), 'allow')
  assert.equal(permissionFor('plan', 'github_api', 'POST'), 'deny')
  assert.equal(permissionFor('ask', 'github_api', 'GET'), 'allow')
  assert.equal(permissionFor('ask', 'github_api', 'POST'), 'ask')
  assert.equal(permissionFor('full-access', 'github_api', 'POST'), 'ask')
  for (const command of ['rm -rf /', 'rm -rf /tmp/..', "sudo /bin/rm -fr '/' --no-preserve-root", 'echo ok; rm --recursive /*', 'rm -rf ${IFS}/', '/sbin/mkfs.ext4 /dev/disk2', 'dd if=image of=/dev/rdisk0', 'sudo diskutil eraseDisk APFS test disk0', 'cat image > /dev/disk0']) {
    assert.equal(dangerousCommand(command), true, command)
    assert.equal(permissionFor('full-access', 'run_command', command), 'deny', command)
  }
  for (const command of ['npm test', 'rm -rf node_modules', 'dd if=/dev/zero of=fixture.img bs=1 count=1']) {
    assert.equal(dangerousCommand(command), false, command)
  }
})

test('approval is scoped to its session and abort clears pending requests', async () => {
  const gate = new ApprovalGate()
  const abort = new AbortController()
  let request
  const result = gate.wait({ sessionID: 'a', action: 'edit_file', resources: ['file'] }, abort.signal, (event) => { request = event })
  assert.equal(gate.reply('b', request.id, 'allow'), false)
  assert.equal(gate.reply('a', request.id, 'allow'), true)
  assert.equal(await result, true)
  const second = gate.wait({ sessionID: 'a', action: 'run_command', resources: ['pwd'] }, abort.signal, () => {})
  abort.abort()
  await assert.rejects(second, /Generation stopped/)
  assert.deepEqual(gate.list('a'), [])
})

test('checkpoint captures the first version, restores existing files and deletes new files', async (t) => {
  const root = await temporary(t)
  const snapshot = await temporary(t)
  const checkpoints = new Checkpoints(snapshot)
  const existing = path.join(root, 'keep.txt')
  const fresh = path.join(root, 'new', 'nested', 'new.txt')
  const signal = new AbortController().signal
  await writeFile(existing, 'first')
  await chmod(existing, 0o775)
  async function change(file, contents) {
    await checkpoints.write('session', 'turn', root, file, await readState(file), Buffer.from(contents), signal)
  }
  await change(existing, 'second')
  await change(existing, 'third')
  await change(fresh, 'new')
  assert.equal(await readFile(path.join(snapshot, 'session', 'turn', '0.backup'), 'utf8'), 'first')
  assert.equal(await readFile(existing, 'utf8'), 'third')
  await checkpoints.revert('session', 'turn', root)
  await checkpoints.revert('session', 'turn', root)
  assert.equal(await readFile(existing, 'utf8'), 'first')
  if (process.platform !== 'win32') {
    assert.equal((await stat(existing)).mode & 0o777, 0o775)
  }
  await assert.rejects(stat(fresh), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(root, 'new')), { code: 'ENOENT' })
  assert.equal(await checkpoints.status('session', 'turn'), 'reverted')
  await checkpoints.removeSession('session')
  await assert.rejects(stat(path.join(snapshot, 'session')), { code: 'ENOENT' })
})

test('checkpoints protect later edits and path validation rejects traversal and external symlinks', async (t) => {
  const root = await temporary(t)
  const snapshot = await temporary(t)
  const checkpoints = new Checkpoints(snapshot)
  const existing = path.join(root, 'keep')
  await writeFile(existing, 'before')
  await checkpoints.write('id', 'turn', root, existing, await readState(existing), Buffer.from('after'), new AbortController().signal)
  await writeFile(existing, 'later')
  await assert.rejects(checkpoints.revert('id', 'turn', root), /changed after this turn/)
  assert.equal(await readFile(existing, 'utf8'), 'later')
  await symlink(snapshot, path.join(root, 'link'))
  await assert.rejects(resolveTarget(root, '../outside', true), /outside/)
  await assert.rejects(resolveTarget(root, 'link/new', true), /outside/)
})

test('read, list, and worker search use bounded paths and honor the ignore list', async (t) => {
  const root = await temporary(t)
  await writeFile(path.join(root, 'sample'), 'first\nneedle 7\nthird\n')
  await writeFile(path.join(root, '.DS_Store'), 'needle 9')
  const signal = new AbortController().signal
  assert.match(await readFileLines(root, 'sample', 2, 2, signal), /2 \| needle 7/)
  assert.doesNotMatch(await listDir(root, '.', 3, signal), /DS_Store/)
  assert.equal(await searchText({ root, directory: '.', query: 'needle [0-9]', regex: true, limit: 20 }, signal), 'sample:2: needle 7')
})

test('shell streams both channels and aborts or times out an independent process group', { skip: process.platform === 'win32' }, async (t) => {
  const root = await temporary(t)
  const controller = new AbortController()
  const chunks = []
  const completed = await runCommand("printf out; printf err >&2", root, controller.signal, (stream, chunk) => chunks.push([stream, chunk]))
  assert.equal(completed.error, undefined)
  assert.match(completed.output, /^(?:outerr|errout)$/)
  assert.ok(chunks.some(([stream, chunk]) => stream === 'stdout' && chunk === 'out'))
  assert.ok(chunks.some(([stream, chunk]) => stream === 'stderr' && chunk === 'err'))
  if (process.platform === 'linux') {
    const heartbeat = path.join(root, 'heartbeat')
    await assert.rejects(runCommand(
      '(while :; do printf x >> heartbeat; sleep 0.03; done) & while [ ! -s heartbeat ]; do sleep 0.01; done; echo ready; wait',
      root, controller.signal, () => controller.abort(),
    ), /Generation stopped/)
    const snapshot = await readFile(heartbeat, 'utf8')
    assert.ok(snapshot.length > 0)
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(await readFile(heartbeat, 'utf8'), snapshot)
    assert.match((await runCommand('sleep 90', root, new AbortController().signal, () => {}, 60)).error, /timed out/)
    return
  }
  let pid
  const pending = runCommand('sleep 90 & printf "%s\\n" "$!"; wait', root, controller.signal, (_stream, data) => {
    pid = Number(data.trim())
    controller.abort()
  })
  await assert.rejects(pending, /Generation stopped/)
  assert.ok(pid > 1)
  for (let attempt = 0; attempt < 40; attempt++) {
    try { process.kill(pid, 0) } catch (error) { if (error.code === 'ESRCH') break; throw error }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  assert.match((await runCommand('sleep 90', root, new AbortController().signal, () => {}, 60)).error, /timed out/)
})
