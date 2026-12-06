import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import test from 'node:test'
import { assemblePromptText, fileMention, isLongPaste, movePasteOffsets, textChange } from '../dist-electron/composer.js'
import { partitionReply } from '../dist-electron/reply.js'
import { CommandLogs } from '../dist-electron/storage/command-logs.js'
import { diffStatistics, unifiedDiff } from '../dist-electron/tools/edit_file.js'
import { runCommand } from '../dist-electron/tools/run_command.js'
import { WorkspaceFiles, referenceContext } from '../dist-electron/tools/workspace-files.js'

async function temporary(t) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'zcode-conversation-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('paste thresholds and anchors preserve exact text, CRLF, and order after editing', () => {
  assert.equal(isLongPaste('x'.repeat(600)), false)
  assert.equal(isLongPaste('x'.repeat(601)), true)
  assert.equal(isLongPaste('x\n'.repeat(9) + 'x'), false)
  assert.equal(isLongPaste('x\r\n'.repeat(10) + 'x'), true)
  const pastes = [{ id: 'a', offset: 3, text: '一\r\n' }, { id: 'b', offset: 3, text: '二\n' }, { id: 'c', offset: 7, text: '三' }]
  assert.equal(assemblePromptText('前文：后文句子', pastes), '前文：一\r\n二\n后文句子三')
  const change = textChange('前文：后文句子', '新的前文：后文句子', 2, '新的')
  const moved = movePasteOffsets(pastes, change.start, change.end, change.length)
  assert.equal(assemblePromptText('新的前文：后文句子', moved), '新的前文：一\r\n二\n后文句子三')
  assert.deepEqual(movePasteOffsets(pastes, 2, 5, 1).map(({ offset }) => offset), [2, 2, 5])
  assert.deepEqual(fileMention('打开 @sr/lo', 9), { query: 'sr/lo', start: 3, end: 9 })
  assert.equal(fileMention('info@example', 12), null)
})

test('workspace file search ranks fuzzy paths and leaves external symlinks outside excerpts', async (t) => {
  const root = await temporary(t)
  const outside = await temporary(t)
  await mkdir(path.join(root, 'src'))
  await mkdir(path.join(root, 'node_modules'))
  await writeFile(path.join(root, 'src', 'loop.ts'), 'const x = 1\n')
  await writeFile(path.join(root, 'node_modules', 'loop.ts'), 'ignored')
  await writeFile(path.join(outside, 'external-loop.ts'), 'outside-sentinel')
  await symlink(path.join(outside, 'external-loop.ts'), path.join(root, 'external-loop.ts'))
  const files = new WorkspaceFiles()
  assert.deepEqual(await files.search(root, 'sr/lp'), ['src/loop.ts'])
  assert.deepEqual(await files.search(root, 'loop.ts'), ['src/loop.ts'])
  const context = await referenceContext(root, ['src/loop.ts', 'external-loop.ts'], new AbortController().signal)
  assert.match(context, /Workspace file "src\/loop.ts"\nconst x = 1/)
  assert.match(context, /No readable text excerpt/)
  assert.doesNotMatch(context, /outside-sentinel/)
})

test('diff statistics only count hunk lines', () => {
  const patch = unifiedDiff('index.ts', '---before\nstays\n', '+++after\nstays\nextra')
  assert.deepEqual(diffStatistics(patch), { additions: 2, deletions: 1 })
})

test('command logs retain the whole output separately from bounded model and inline excerpts', { skip: process.platform === 'win32' }, async (t) => {
  const root = await temporary(t)
  const logs = new CommandLogs(path.join(root, 'logs'))
  const capture = await logs.capture('session', 'turn', 'tool')
  const saved = finished(capture)
  let completion
  const output = await runCommand(
    "yes abcdef0123456789 | head -n 16000; printf '\\nEND\\n'; exit 7",
    root, new AbortController().signal, () => {}, 5000,
    { capture, onComplete: (result) => { completion = result } },
  )
  capture.end()
  await saved
  assert.equal(completion.exitCode, 7)
  assert.equal(completion.outcome, 'failed')
  assert.ok(completion.durationMs >= 0)
  assert.match(output.output, /characters omitted/)
  assert.ok(output.output.length < 25_000)
  const preview = await logs.preview('session', 'turn', 'tool')
  assert.equal(preview.truncated, true)
  assert.match(preview.text, /END\n$/)
  const logFile = await logs.existingPath('session', 'turn', 'tool')
  assert.equal((await readFile(logFile, 'utf8')).split('\n').length, 16003)
  await logs.removeSession('session')
  await assert.rejects(stat(logFile), { code: 'ENOENT' })
})


test('reply activity keeps progress, older tool narration, and terminal notices separate from the answer', () => {
  const parts = [
    { id: 'legacy', type: 'text', text: 'I will inspect the file.' },
    { id: 'thought', type: 'reasoning', text: 'Inspecting.', complete: true },
    { id: 'tool', type: 'tool', name: 'list_dir', status: 'completed' },
    { id: 'process', type: 'text', phase: 'process', text: 'A later tool round was stopped.' },
    { id: 'answer', type: 'text', text: 'Changes verified.\n\n- Tests passed.' },
    { id: 'stopped', type: 'notice', message: 'Generation stopped.' },
  ]
  const live = partitionReply(parts.slice(0, -1), true)
  assert.equal(live.answer, '')
  assert.deepEqual(live.process.map(({ id }) => id), ['legacy', 'thought', 'tool', 'process', 'answer'])
  const complete = partitionReply(parts)
  assert.equal(complete.answer, 'Changes verified.\n\n- Tests passed.')
  assert.deepEqual(complete.process.map(({ id }) => id), ['legacy', 'thought', 'tool', 'process'])
  assert.deepEqual(complete.notices.map(({ id }) => id), ['stopped'])
})
