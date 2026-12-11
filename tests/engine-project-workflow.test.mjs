import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { ZEngine } from '../dist-electron/index.js'
import { gitChanges, projectRules, testCommandHint } from '../dist-electron/tools/project-workflow.js'
import { typescriptSymbols } from '../dist-electron/tools/typescript-symbols.js'

const run = promisify(execFile)
const signal = () => new AbortController().signal

async function fixture(t) {
  const temporary = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-project-workflow-')))
  t.after(() => rm(temporary, { recursive: true, force: true }))
  const root = path.join(temporary, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  return { temporary, root }
}

test('AGENTS guidance respects project scope and test runner configuration', async (t) => {
  const { temporary, root } = await fixture(t)
  const outside = path.join(temporary, 'outside')
  await mkdir(outside)
  await writeFile(path.join(outside, 'AGENTS.md'), 'outside-rule')
  await writeFile(path.join(root, 'AGENTS.md'), 'root-rule')
  await writeFile(path.join(root, 'src/AGENTS.md'), 'nested-rule')
  await symlink(outside, path.join(root, 'ignored'), process.platform === 'win32' ? 'junction' : 'dir')
  const seen = new Set()
  assert.match(await projectRules(root, '.', seen, signal()), /root-rule/)
  const nested = await projectRules(root, 'src', seen, signal())
  assert.match(nested, /nested-rule/)
  assert.doesNotMatch(nested, /root-rule/)
  assert.equal(await projectRules(root, 'ignored', seen, signal()), '')
  assert.equal(await projectRules(root, '..', seen, signal()), '')
  await writeFile(path.join(root, 'package.json'), '{"packageManager":"pnpm@10","scripts":{"test":"vitest"}}')
  assert.equal(await testCommandHint(root), 'pnpm test')
})

test('isolated chats and review diffs keep source edits and protected paths separate', async (t) => {
  const { temporary, root } = await fixture(t)
  const git = (...args) => run('git', ['-C', root, ...args])
  await git('init')
  await git('config', '--local', 'core.autocrlf', 'false')
  await writeFile(path.join(root, 'src/example.ts'), 'export const value = 1\n')
  await writeFile(path.join(root, '.env'), 'REGRESSION_SECRET=test-only\n')
  await git('add', '--force', 'src/example.ts', '.env')
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', 'commit', '-m', 'Fixture')
  await writeFile(path.join(root, 'src/example.ts'), 'export const value = 2\n')
  await writeFile(path.join(root, '.env'), 'REGRESSION_SECRET=changed-test-only\n')
  await git('add', 'src/example.ts')
  await writeFile(path.join(root, 'src/example.ts'), 'export const value = 3\n')
  const diff = await gitChanges(root, signal())
  assert.match(diff, /Staged diff:[\s\S]*\+export const value = 2/)
  assert.match(diff, /Unstaged diff:[\s\S]*\+export const value = 3/)
  assert.doesNotMatch(diff, /REGRESSION_SECRET|\.env/)
  const scoped = await gitChanges(path.join(root, 'src'), signal())
  assert.match(scoped, /Unstaged diff:[\s\S]*\+export const value = 3/)
  const engine = new ZEngine(path.join(temporary, 'data'), () => {})
  await engine.initialize()
  try {
    const isolated = await engine.createSession({ projectId: 'repo', directory: root, title: 'Isolated', isolate: true })
    assert.match(isolated.worktree.branch, /^zxa\//)
    assert.equal(isolated.worktree.source, root)
    assert.equal(await readFile(path.join(isolated.directory, 'src/example.ts'), 'utf8'), 'export const value = 1\n')
    await writeFile(path.join(isolated.directory, 'src/example.ts'), 'export const value = 4\n')
    assert.equal(await readFile(path.join(root, 'src/example.ts'), 'utf8'), 'export const value = 3\n')
    assert.equal((await engine.sessions.get(isolated.id)).worktree.branch, isolated.worktree.branch)
  } finally {
    await engine.dispose()
  }
})

test('TypeScript navigation uses project imports, type checking, and bundled standard types', async (t) => {
  const { root } = await fixture(t)
  await writeFile(path.join(root, 'tsconfig.json'), '{"include":["src"],"compilerOptions":{"strict":true}}')
  await writeFile(path.join(root, 'src/value.ts'), 'export const value = 123\n')
  const file = path.join(root, 'src/main.ts')
  await writeFile(file, 'import { value } from "./value.js"\nconst values: Promise<number[]> = Promise.resolve([value])\nconst bad: string = value\n')
  const query = (action, line, column) => typescriptSymbols({ root, file, action, line, column }, signal())
  assert.match(await query('definition', 3, 21), /src[/\\]value\.ts:1:14/)
  assert.match(await query('references', 3, 21), /src[/\\]main\.ts:2:/)
  const diagnostics = await query('diagnostics', 1, 1)
  assert.match(diagnostics, /TS2322/)
  assert.doesNotMatch(diagnostics, /Cannot find name 'Promise'|TS2585/)
})

test('project commands enforce their scope and new nested rules are shared before editing', async (t) => {
  const { temporary, root } = await fixture(t)
  await writeFile(path.join(root, 'package.json'), '{"scripts":{"test":"node --test check.test.mjs"}}')
  await writeFile(path.join(root, 'check.test.mjs'), "import test from 'node:test'; test('fixture', () => {});")
  let request
  let step = 0
  const frame = (delta, finish) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: finish }] }) + '\n\ndata: [DONE]\n\n'
  const tool = (name, args) => frame({ tool_calls: [{ index: 0, id: `tool-${step}`, type: 'function',
    function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls')
  const server = createServer(async (incoming, response) => {
    let raw = ''
    for await (const chunk of incoming) raw += chunk
    request = JSON.parse(raw)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    step++
    if (step === 2) response.end(tool('run_command', { command: 'npm test' }))
    else if (step === 4 || step === 5) response.end(tool('write_file', { path: 'src/result.txt', content: 'Done' }))
    else response.end(frame({ content: 'Complete.' }, 'stop'))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  let done
  const finished = () => new Promise((resolve) => { done = resolve })
  const engine = new ZEngine(path.join(temporary, 'data'), (event) => {
    if (['turn-finish', 'turn-error', 'turn-aborted'].includes(event.type)) done(event)
  })
  t.after(async () => {
    await engine.dispose()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  await engine.initialize()
  await engine.config.update({ providers: { mock: { settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` },
    models: { fixture: { context: 16_384 } } } } })
  const session = await engine.createSession({ projectId: 'project', directory: root, title: 'Review' })
  const review = finished()
  await engine.prompt(session.id, { messageId: 'user', turnId: 'turn', text: '/review src', language: 'en-US', mode: 'full-access',
    model: { providerID: 'mock', id: 'fixture' } })
  assert.equal((await review).type, 'turn-finish')
  assert.match(request.messages[0].content, /Start with git_changes/)
  const names = request.tools.map(({ function: tool }) => tool.name)
  assert.ok(names.includes('git_changes'))
  assert.ok(!names.includes('edit_file'))
  assert.ok(!names.includes('run_command'))
  const tested = finished()
  await engine.prompt(session.id, { messageId: 'user-2', turnId: 'turn-2', text: '/test', language: 'en-US',
    mode: process.platform === 'darwin' ? 'auto-edit' : 'full-access',
    model: { providerID: 'mock', id: 'fixture' } })
  const event = await tested
  assert.equal(event.type, 'turn-finish')
  assert.match(request.messages[0].content, /Detected project command: npm test/)
  const command = event.message.parts.find((part) => part.name === 'run_command')
  assert.equal(command?.exitCode, 0, [command?.error, command?.content].filter(Boolean).join('\n'))

  await writeFile(path.join(root, 'src/AGENTS.md'), 'Keep edits small. Fixture nested guidance.')
  const written = finished()
  await engine.prompt(session.id, { messageId: 'user-3', turnId: 'turn-3', text: 'Write src/result.txt', language: 'en-US', mode: 'auto-edit',
    model: { providerID: 'mock', id: 'fixture' } })
  const write = await written
  assert.equal(write.type, 'turn-finish')
  assert.deepEqual(write.message.parts.filter((part) => part.name === 'write_file').map(({ status }) => status), ['error', 'completed'])
  assert.match(request.messages.find(({ tool_call_id }) => tool_call_id === 'tool-4').content, /Fixture nested guidance/)
  assert.equal(await readFile(path.join(root, 'src/result.txt'), 'utf8'), 'Done')
})
