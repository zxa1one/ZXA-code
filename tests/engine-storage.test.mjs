import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ZEngine } from '../dist-electron/index.js'
import { Telemetry } from '../dist-electron/storage/telemetry.js'

async function temporary(t) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'zcode-storage-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('usage appends exact JSONL rows, aggregates today/month/model, and rebuilds at date rollover', async (t) => {
  const data = await temporary(t)
  let now = new Date(2026, 11, 5, 23, 57)
  const telemetry = new Telemetry(data, () => now)
  const current = { provider: 'compat', model: 'one', sessionId: 'sid', messageId: 'mid', inputTokens: 10, outputTokens: 4, reasoningTokens: 3, cacheReadTokens: 5 }
  await Promise.all([
    telemetry.record(current),
    telemetry.record({ ...current, model: 'two', inputTokens: 1 }),
  ])
  assert.equal((await telemetry.summary()).today.totalTokens, 19)
  now = new Date(2026, 11, 6, 0, 2)
  await telemetry.record(current)
  const raw = (await readFile(telemetry.usagePath, 'utf8')).trimEnd().split('\n').map(JSON.parse)
  assert.equal(raw.length, 3)
  assert.deepEqual(raw[2], { timestamp: now.toISOString(), app: 'zcode', ...current })
  const summary = JSON.parse(await readFile(telemetry.summaryPath, 'utf8'))
  assert.equal(summary.updatedAt, now.toISOString())
  assert.deepEqual(summary.today, { date: '2026-12-06', inputTokens: 10, outputTokens: 4, reasoningTokens: 3, cacheReadTokens: 5, totalTokens: 14 })
  assert.deepEqual(summary.month, { month: '2026-12', inputTokens: 21, outputTokens: 12, reasoningTokens: 9, cacheReadTokens: 15, totalTokens: 33 })
  assert.deepEqual(summary.byModel['compat/one'], { inputTokens: 20, outputTokens: 8, reasoningTokens: 6, cacheReadTokens: 10, totalTokens: 28 })
  assert.equal(summary.byModel['compat/two'].totalTokens, 5)
  assert.deepEqual(await new Telemetry(data, () => now).summary(), summary)
})

function sendSse(response, events) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const event of events) response.write(`data: ${JSON.stringify(event)}\n\n`)
  response.end('data: [DONE]\n\n')
}

function waiter(events, callback, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      clearInterval(check)
      reject(new Error(`Timed out waiting for an engine event. Saw: ${events.map((event) => event.type).join(', ')}`))
    }, timeout)
    const check = setInterval(() => {
      const event = events.find(callback)
      if (event) {
        clearInterval(check)
        clearTimeout(timer)
        resolve(event)
      }
    }, 5)
  })
}

test('engine probes without a project, runs an approved turn, reverts snapshots, aborts HTTP, and deletes sessions', async (t) => {
  const data = await temporary(t)
  const project = await temporary(t)
  const file = path.join(project, 'sample.js')
  await writeFile(file, 'export const value = 1\n')
  const events = []
  const requests = []
  const engine = new ZEngine(data, (event) => events.push(event))
  t.after(() => engine.dispose())
  const usage = { prompt_tokens: 3, completion_tokens: 2, prompt_cache_hit_tokens: 1 }
  let disconnect
  const disconnected = new Promise((resolve) => { disconnect = resolve })
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== 'Bearer test-key') {
      response.writeHead(401).end()
      return
    }
    if (request.url === '/v1/models') {
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ data: [{ id: 'mock' }] }))
      return
    }
    let raw = ''
    for await (const chunk of request) raw += chunk
    const input = JSON.parse(raw)
    requests.push(input)
    const last = input.messages.at(-1)
    if (last.content === 'stop now') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.on('close', disconnect)
      response.write(`data: ${JSON.stringify({ choices: [], usage })}\n\n`)
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'waiting' } }] })}\n\n`)
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Partial final answer.' } }] })}\n\n`)
      return
    }
    if (last.role === 'user' && Array.isArray(last.content) && last.content[0].text.startsWith('change a file')) {
      sendSse(response, [{
        choices: [{ delta: { content: 'Fixture tool narration.' } }],
      }, {
        choices: [{ delta: { reasoning_content: 'thinking', tool_calls: [{
          index: 0, id: 'call_edit', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'sample.js', old_text: 'value = 1', new_text: 'value = 2' }) },
        }, {
          index: 1, id: 'call_verify', function: { name: 'run_command', arguments: JSON.stringify({ command: 'printf verified; exit 7' }) },
        }] }, finish_reason: 'tool_calls' }],
      }, { choices: [], usage }])
      return
    }
    sendSse(response, [{ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] }, { choices: [], usage }])
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  await engine.initialize()
  assert.deepEqual(engine.status(), { status: 'connected', version: '1.0' })
  assert.deepEqual(await engine.listSessions(), [])
  assert.deepEqual((await engine.probe({ mode: 'models', baseUrl, apiKey: 'test-key', language: 'en-US' })).models, ['mock'])
  assert.equal((await engine.probe({ mode: 'test', baseUrl, model: 'mock', apiKey: 'test-key', language: 'zh-CN' })).ok, true)
  const keyDenied = await engine.probe({ mode: 'models', baseUrl, language: 'zh-CN' })
  assert.equal(keyDenied.status, 401)
  assert.match(keyDenied.message, /密钥/)
  const saved = await engine.config.update({ providers: { local: {
    name: 'Test endpoint', settings: { baseURL: baseUrl }, apiKey: 'test-key', models: { mock: {} },
  } } })
  assert.doesNotMatch(JSON.stringify(saved), /test-key/)
  assert.equal((await stat(path.join(data, 'config.json'))).mode & 0o777, 0o600)
  assert.equal((await engine.probe({ providerId: 'local', mode: 'models', baseUrl, language: 'en' })).ok, true)
  const session = await engine.createSession({ projectId: 'project', directory: project, title: 'Test session' })
  const { id } = session
  const template = { model: { providerID: 'local', id: 'mock' }, language: 'en-US', mode: 'ask' }
  const paste = { id: 'paste-1', offset: 13, text: '\r\nlog one\r\nlog two' }
  const attachment = { name: 'notes.txt', uri: 'data:text/plain;base64,bm90ZXM=' }
  await engine.prompt(id, {
    ...template, messageId: 'user-1', turnId: 'turn-1', text: 'change a file',
    pastes: [paste], references: ['sample.js'], files: [attachment],
  })
  const approval = await waiter(events, (event) => event.type === 'approval-request' && event.request.action === 'edit_file')
  assert.match(approval.request.diff, /\+export const value = 2/)
  assert.equal(await readFile(file, 'utf8'), 'export const value = 1\n')
  assert.equal(engine.approvals.reply(id, approval.request.id, 'allow'), true)
  const shellApproval = await waiter(events, (event) => event.type === 'approval-request' && event.request.action === 'run_command')
  assert.equal(engine.approvals.reply(id, shellApproval.request.id, 'allow'), true)
  const finish = await waiter(events, (event) => event.type === 'turn-finish')
  assert.match(requests[1].messages[0].content, /Omit greetings/)
  assert.match(requests[1].messages[0].content, /Reply style: concise/)
  assert.match(requests[1].messages[0].content, /Do not narrate, announce, or comment on tool calls/)
  assert.deepEqual(finish.message.parts.filter(({ type }) => type === 'text').map(({ phase, text }) => [phase, text]), [
    ['process', 'Fixture tool narration.'],
    ['answer', 'Done.'],
  ])
  assert.equal(finish.message.content, 'Done.')
  assert.match(requests[1].messages.at(-1).content[0].text, /^change a file\r\nlog one\r\nlog two/)
  assert.match(requests[1].messages.at(-1).content[0].text, /Workspace file "sample.js"\nexport const value = 1/)
  assert.ok(events.some((event) => event.type === 'reasoning-end' && event.reasoningDurationMs >= 0))
  assert.ok(events.some((event) => event.type === 'checkpoint-created'))
  const edit = events.find((event) => event.type === 'tool-end' && event.category === 'edit')
  assert.deepEqual([edit.part.filePath, edit.part.additions, edit.part.deletions], ['sample.js', 1, 1])
  assert.match(edit.part.diff, /\+export const value = 2/)
  const command = events.find((event) => event.type === 'tool-end' && event.category === 'command')
  assert.equal(command.part.cwd, project)
  assert.equal(command.part.exitCode, 7)
  assert.equal(command.part.outcome, 'failed')
  assert.ok(command.part.durationMs >= 0)
  assert.deepEqual(await engine.commandLogs.preview(id, 'turn-1', command.part.id), { text: 'verified', truncated: false })
  assert.equal(finish.message.metrics.usage.totalTokens, 10)
  assert.equal(finish.message.metrics.usageComplete, true)
  assert.ok(finish.message.metrics.durationMs >= command.part.durationMs)
  assert.ok(finish.message.parts.some(({ reasoningDurationMs }) => reasoningDurationMs >= 0))
  assert.ok(requests.at(-1).messages.some((message) => message.role === 'tool' && /\+export const value = 2/.test(message.content)))
  assert.equal(await readFile(file, 'utf8'), 'export const value = 2\n')
  assert.equal((await engine.getSession(id)).session.busy, false)
  await engine.revertTurn(id, 'turn-1')
  assert.equal(await readFile(file, 'utf8'), 'export const value = 1\n')
  assert.equal((await engine.getSession(id)).messages[1].checkpoint, 'reverted')
  await engine.prompt(id, { ...template, messageId: 'user-2', turnId: 'turn-2', text: 'stop now', mode: 'plan', replyStyle: 'detailed' })
  await waiter(events, (event) => event.type === 'text-delta' && event.turnId === 'turn-2')
  assert.match(requests.at(-1).messages[0].content, /Reply style: detailed/)
  assert.match(requests.at(-1).messages[0].content, /Do not narrate, announce, or comment on tool calls/)
  assert.deepEqual(requests.at(-1).tools.map(({ function: tool }) => tool.name), ['list_dir', 'read_file', 'search_text'])
  assert.equal(await engine.abort(id), true)
  await disconnected
  const stopped = events.find((event) => event.type === 'turn-aborted')
  assert.equal(stopped.message.content, 'Partial final answer.')
  const reloaded = new ZEngine(data, () => {})
  const savedMessages = (await reloaded.getSession(id)).messages
  assert.equal(savedMessages.length, 4)
  assert.equal(savedMessages[1].content, 'Done.')
  assert.equal(savedMessages[1].parts.find((part) => part.id === finish.message.parts[0].id)?.phase, 'process')
  assert.deepEqual(await reloaded.draft(id, 'user-1'), { text: 'change a file', pastes: [paste], references: ['sample.js'], files: [attachment] })
  assert.equal(await engine.resolveSessionFile(id, 'sample.js'), file)
  await assert.rejects(engine.resolveSessionFile(id, '../outside.txt'), /outside/)
  assert.equal((await engine.dataInfo()).summary.today.totalTokens, 20)
  await engine.deleteSession(id)
  assert.deepEqual(await engine.listSessions(), [])
  await assert.rejects(stat(path.join(data, 'sessions', `${id}.json`)), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(data, 'checkpoints', id)), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(data, 'command-logs', id)), { code: 'ENOENT' })
})
