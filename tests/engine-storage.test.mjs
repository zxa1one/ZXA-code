import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { VERSION, ZEngine } from '../dist-electron/index.js'
import { recentHistory } from '../dist-electron/core/loop.js'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { isProseRewrite } from '../dist-electron/core/rewrite.js'
import { ConfigStore } from '../dist-electron/storage/config.js'
import { Telemetry } from '../dist-electron/storage/telemetry.js'

const testKey = randomBytes(32)
const credentialVault = {
  async seal(text) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', testKey, nonce)
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64')
  },
  async open(text) {
    const bytes = Buffer.from(text, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', testKey, bytes.subarray(0, 12))
    decipher.setAuthTag(bytes.subarray(12, 28))
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
  },
}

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
  now = new Date(2027, 0, 2, 10, 0)
  await telemetry.record(current)
  assert.equal(path.basename(telemetry.usagePath), 'token-usage-2027-01.jsonl')
  assert.equal((await telemetry.summary()).month.month, '2027-01')
  assert.equal((await telemetry.summary()).month.totalTokens, 14)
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

test('rewrite-only routing recognizes supplied prose and preserves file-edit and analysis requests', () => {
  const report = '实验过程记录包含部署操作、观察结果、遇到的问题和解决步骤。这个段落要保留实验里的具体操作和数字。大改一下，本意保持不变'
  assert.equal(isProseRewrite({ text: report }), true)
  assert.equal(isProseRewrite({ text: '只输出改写后的正文' }), true)
  assert.equal(isProseRewrite({ text: report + '，并分析实验结果。' }), false)
  assert.equal(isProseRewrite({ text: report, references: ['report.md'] }), false)
  assert.equal(isProseRewrite({ text: 'Rewrite the file in the project. Then run tests and provide results.' }), false)
})

test('the request budget defaults to 100 and preserves the configured 1–500 range', async (t) => {
  const config = new ConfigStore(await temporary(t))
  assert.equal(await config.maxRounds(), 100)
  for (const [value, expected] of [[42, 42], [0, 1], [501, 500], [2.5, 100]]) {
    await config.update({ preferences: { maxRounds: value } })
    assert.equal(await config.maxRounds(), expected)
  }
})

test('recentHistory compacts oversized tool turns instead of dropping all prior context', () => {
  const hugeToolOutput = 'x'.repeat(120_000)
  const turns = [
    {
      messageId: 'm1', turnId: 't1',
      messages: [
        { role: 'user', content: '帮我查一下那两处配置问题' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: hugeToolOutput },
        { role: 'assistant', content: '找到了两处：第一处是 build-windows.yml，第二处是 electron-builder.config.cjs。' },
      ],
    },
  ]
  const history = recentHistory(turns, 24_000)
  assert.equal(history.length, 2)
  assert.equal(history[0].role, 'user')
  assert.match(String(history[0].content), /那两处配置问题/)
  assert.equal(history[1].role, 'assistant')
  assert.match(String(history[1].content), /build-windows\.yml/)
  assert.match(String(history[1].content), /read_file/)
})

test('tool turns reserve the final request and recover from work outside the project', async (t) => {
  const read = (file) => ({ name: 'read_file', arguments: { path: file } })
  const write = (file) => ({ name: 'write_file', arguments: { path: file, content: 'unexpected' } })
  const webSearch = { name: 'web_search', arguments: { query: 'public documentation' } }

  for (const scenario of [
    {
      name: 'recaps after reading within the two-request budget',
      limit: 2, steps: [[read('sample.txt')], 'The sample is readable.'],
      reason: 'budget-recap', done: 'The sample is readable.',
    },
    {
      name: 'uses a local recap when the model attempts a tool on the last request',
      limit: 2, steps: [[read('sample.txt')], [write('unexpected.txt')]],
      reason: 'budget-recap', done: '本轮完成 1 次工具调用，0 次未成功。',
    },
    {
      name: 'allows the model to correct a single blocked path',
      limit: 8, steps: [[read('../another/sample.txt')], [read('sample.txt')], 'Read the local sample.'],
      done: 'Read the local sample.',
    },
    {
      name: 'ends repeated workspace denials early and skips the remaining calls in the batch',
      limit: 8, mode: 'plan', steps: [[read('../another/sample.txt')], [read('../another/README.md'), write('unexpected.txt')], 'Select the project with the source.'],
      reason: 'workspace-recap', done: 'Select the project with the source.',
    },
    {
      name: 'runs six local and web reads concurrently while preserving the write barrier and result order',
      limit: 8, steps: [[webSearch, ...Array.from({ length: 6 }, () => read('sample.txt')), write('ordered.txt')], 'Batch complete.'],
      done: 'Batch complete.', parallel: true,
    },
    {
      name: 'stops duplicate read rounds with no new evidence',
      limit: 100, steps: [[read('sample.txt')], [read('sample.txt')], [read('sample.txt')], [read('sample.txt')], 'Same evidence.'],
      reason: 'loop-recap', done: 'Same evidence.',
    },
  ]) await t.test(scenario.name, async (t) => {
    const data = await temporary(t)
    const project = await temporary(t)
    await writeFile(path.join(project, 'sample.txt'), 'sample from the project\n')
    const events = []
    const requests = []
    const engine = new ZEngine(data, (event) => events.push(event), {
      credentialVault,
      ...(scenario.parallel ? {
        web: {
          env: {}, dnsLookup: async () => [{ address: '198.18.10.11', family: 4 }],
          fetcher: async () => new Response('<li class="b_algo"><h2><a href="https://example.com/public">Public docs</a></h2><p>Fake-IP regression fixture.</p></li>',
            { headers: { 'content-type': 'text/html' } }),
        },
        github: { isAvailable: async () => false, apiRequest: async () => assert.fail('Unbound GitHub must not be called') },
      } : {}),
    })
    t.after(() => engine.dispose())
    const server = createServer(async (request, response) => {
      let body = ''
      for await (const chunk of request) body += chunk
      const index = requests.push(JSON.parse(body)) - 1
      const step = scenario.steps[index]
      if (step === undefined) { response.writeHead(500).end(); return }
      const delta = Array.isArray(step) ? { tool_calls: step.map((call, i) => ({
        index: i, id: `call_${index}_${i}`, function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      })) } : { content: step }
      sendSse(response, [{ choices: [{ delta, finish_reason: Array.isArray(step) ? 'tool_calls' : 'stop' }] },
        { choices: [], usage: { prompt_tokens: 4, completion_tokens: 1 } }])
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => { server.closeAllConnections(); server.close() })
    await engine.config.update({ preferences: { maxRounds: scenario.limit }, providers: { local: {
      settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` }, models: { mock: {} },
    } } })
    assert.equal((await engine.dataInfo()).maxRounds, scenario.limit)
    const { id } = await engine.createSession({ projectId: 'project', directory: project, title: 'Bounded read' })
    await engine.prompt(id, {
      text: 'Read the sample', messageId: 'request', turnId: 'reply', model: { providerID: 'local', id: 'mock' },
      mode: scenario.mode ?? 'full-access', language: 'zh-CN',
    })
    const finish = await waiter(events, (event) => event.type === 'turn-finish' || event.type === 'turn-error')
    assert.equal(finish.type, 'turn-finish')
    assert.equal(requests.length, scenario.steps.length)
    assert.ok(finish.message.content.startsWith(scenario.done))
    assert.equal(finish.message.metrics.usage.totalTokens, requests.length * 5)
    assert.equal(finish.message.metrics.requests.rounds, requests.length)
    assert.equal(finish.message.metrics.requests.http, requests.length)
    assert.equal(finish.message.parts.find(({ type }) => type === 'notice')?.id, scenario.reason)
    const final = requests.at(-1)
    if (scenario.reason) {
      assert.equal(final.tools, undefined)
      assert.match(final.messages[0].content, /best final answer from the evidence already available/)
    } else {
      assert.ok(final.tools.some(({ function: tool }) => tool.name === 'read_file'))
    }
    if (scenario.reason === 'workspace-recap') {
      assert.ok(final.messages.some(({ content }) => /Tool skipped after repeated workspace boundary errors/.test(content)))
    } else {
      assert.ok(final.messages.some(({ role, content }) => role === 'tool' && content.includes('sample from the project')))
    }
    await assert.rejects(stat(path.join(project, 'unexpected.txt')), { code: 'ENOENT' })
    if (scenario.parallel) {
      const activity = events.filter(({ type }) => type === 'tool-start' || type === 'tool-end')
      assert.deepEqual(activity.slice(0, 6).map(({ type, part }) => [type, part.name]), [
        ['tool-start', 'web_search'], ...Array.from({ length: 5 }, () => ['tool-start', 'read_file']),
      ])
      assert.ok(activity.slice(6, 12).every(({ type }) => type === 'tool-end'))
      assert.deepEqual(activity.slice(12).map(({ type, part }) => [type, part.name]), [
        ['tool-start', 'read_file'], ['tool-end', 'read_file'], ['tool-start', 'write_file'], ['tool-end', 'write_file'],
      ])
      assert.deepEqual(final.messages.filter(({ role }) => role === 'tool').map(({ tool_call_id }) => tool_call_id),
        Array.from({ length: 8 }, (_, index) => 'call_0_' + index))
      const names = requests[0].tools.map(({ function: tool }) => tool.name)
      assert.deepEqual(names, [...names].sort())
      assert.equal(names.some((name) => name.startsWith('computer_') || name === 'github_api'), false)
      assert.equal(JSON.stringify(requests[0].tools), JSON.stringify(final.tools))
      assert.match(final.messages.find((message) => message.tool_call_id === 'call_0_0').content, /Fake-IP regression fixture/)
      assert.equal(await readFile(path.join(project, 'ordered.txt'), 'utf8'), 'unexpected')
    }
  })
})

test('HTTP compatibility retries spend the turn budget before any tool can run', async (t) => {
  const data = await temporary(t)
  const directory = await temporary(t)
  const events = []
  const requests = []
  const engine = new ZEngine(data, (event) => events.push(event), { credentialVault })
  t.after(() => engine.dispose())
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const input = JSON.parse(body)
    requests.push(input)
    if (input.reasoning_effort) { response.writeHead(422).end('Unsupported reasoning_effort'); return }
    if (input.stream_options) { response.writeHead(400).end('Unsupported stream_options'); return }
    response.writeHead(500).end('Unexpected third request')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  await engine.config.update({ preferences: { maxRounds: 2 }, providers: { mock: {
    settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` }, models: { assistant: {} },
  } } })
  const { id } = await engine.createSession({ projectId: 'project', directory, title: 'Compatibility budget' })
  await engine.prompt(id, { text: 'Inspect the code', messageId: 'request', turnId: 'reply',
    model: { providerID: 'mock', id: 'assistant' }, mode: 'full-access', language: 'en-US', thinking: 'high' })
  const terminal = await waiter(events, ({ type }) => type === 'turn-error' || type === 'turn-finish')
  assert.equal(terminal.type, 'turn-error')
  assert.equal(terminal.error.code, 'request-limit')
  assert.equal(requests.length, 2)
  assert.deepEqual(requests.map(({ reasoning_effort }) => reasoning_effort), ['high', undefined])
  assert.equal(terminal.message.metrics.requests.rounds, 1)
  assert.equal(terminal.message.metrics.requests.http, 2)
  assert.equal(events.some(({ type }) => type === 'tool-start'), false)
})

async function verifyCheckpointResume(t, switchModel) {
  const data = await temporary(t)
  const directory = await temporary(t)
  await writeFile(path.join(directory, 'checkpoint.txt'), 'checkpoint evidence')
  const requests = []
  let online = false
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    requests.push(JSON.parse(Buffer.concat(chunks).toString()))
    if (requests.length === 1) {
      sendSse(response, [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'checkpoint_call',
        function: { name: 'read_file', arguments: JSON.stringify({ path: 'checkpoint.txt' }) } }] }, finish_reason: 'tool_calls' }] }])
    } else if (online) {
      sendSse(response, [{ choices: [{ delta: { content: 'Recovered.' }, finish_reason: 'stop' }] }])
    } else response.writeHead(522, { 'Retry-After': '0' }).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const events = []
  const engine = new ZEngine(data, (event) => events.push(event), { credentialVault })
  t.after(() => engine.dispose())
  await engine.config.update({ providers: { mock: {
    settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` }, models: { assistant: {}, replacement: {} },
  } } })
  const { id } = await engine.createSession({ projectId: 'project', directory, title: 'Checkpoint recovery' })
  await engine.prompt(id, { text: 'Read the file', messageId: 'request', turnId: 'reply',
    model: { providerID: 'mock', id: 'assistant' }, mode: 'plan', language: 'en-US' })
  const failed = await waiter(events, ({ type }) => type === 'turn-error')
  assert.equal(failed.message.canResume, true)
  assert.equal(events.filter(({ type }) => type === 'retry-status').length, 6)
  assert.equal(events.findLast(({ type }) => type === 'retry-status').retry, undefined)
  assert.equal(events.filter(({ type }) => type === 'tool-start').length, 1)
  const checkpoint = (await engine.sessions.get(id)).resume
  assert.equal(checkpoint.completedSteps, 1)
  assert.match(checkpoint.history.at(-1).content, /checkpoint evidence/)
  await engine.dispose()

  online = true
  const resumedEvents = []
  const reopened = new ZEngine(data, (event) => resumedEvents.push(event), { credentialVault })
  t.after(() => reopened.dispose())
  assert.equal((await reopened.getSession(id)).messages.at(-1).canResume, true)
  await reopened.resumeTurn(id, 'reply', 'full-access', 'en-US', switchModel ? { providerID: 'mock', id: 'replacement' } : undefined)
  const finished = await waiter(resumedEvents, ({ type }) => type === 'turn-finish' || type === 'turn-error')
  assert.equal(finished.type, 'turn-finish')
  assert.equal(finished.message.content, 'Recovered.')
  assert.equal(resumedEvents.some(({ type }) => type === 'tool-start'), false)
  const sent = requests.at(-1)
  assert.match(sent.messages[0].content, /Plan mode/)
  assert.equal(sent.model, switchModel ? 'replacement' : 'assistant')
  if (switchModel) {
    assert.match(sent.messages[0].content, /read_file checkpoint\.txt \(completed\)/)
    assert.ok(sent.messages.every(({ role }) => role !== 'tool'))
    assert.equal(finished.message.modelName, 'replacement')
  } else {
    assert.equal(sent.messages.at(-1).tool_call_id, 'checkpoint_call')
    assert.match(sent.messages.at(-1).content, /checkpoint evidence/)
  }
  const saved = await reopened.sessions.get(id)
  assert.equal(saved.messages.length, 2)
  assert.equal(saved.turns.length, 1)
  assert.equal(saved.turns[0].completedSteps, 2)
  assert.equal(saved.resume, undefined)
}

test('a network-exhausted turn resumes from disk without re-running completed tool steps', (t) => verifyCheckpointResume(t, false))
test('a restarted turn can resume with a new model and portable evidence', (t) => verifyCheckpointResume(t, true))

test('engine probes without a project, runs an approved turn, reverts snapshots, aborts HTTP, and deletes sessions', async (t) => {
  const data = await temporary(t)
  const project = await temporary(t)
  const file = path.join(project, 'sample.js')
  await writeFile(file, 'export const value = 1\n')
  const events = []
  const requests = []
  const engine = new ZEngine(data, (event) => events.push(event), { credentialVault })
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
    if (last.content === 'stop now\n\n<turn_style>code</turn_style>') {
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
          index: 1, id: 'call_verify', function: {
            name: 'run_command',
            arguments: JSON.stringify({
              command: process.platform === 'win32' ? 'echo verified& exit /b 7' : 'printf verified; exit 7',
            }),
          },
        }] }, finish_reason: 'tool_calls' }],
      }, { choices: [], usage: { ...usage, prompt_cache_hit_tokens: 0 } }])
      return
    }
    sendSse(response, [{ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] }, { choices: [], usage }])
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  await engine.initialize()
  assert.deepEqual(engine.status(), { status: 'connected', version: VERSION })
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
  if (process.platform !== 'win32') {
    assert.equal((await stat(path.join(data, 'config.json'))).mode & 0o777, 0o600)
  }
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
  assert.match(requests[1].messages[0].content, /Reply detail preference: concise/)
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
  const cmdPreview = await engine.commandLogs.preview(id, 'turn-1', command.part.id)
  assert.deepEqual({ text: cmdPreview.text.trim(), truncated: cmdPreview.truncated }, { text: 'verified', truncated: false })
  assert.equal(finish.message.metrics.usage.totalTokens, 10)
  assert.equal(finish.message.metrics.usage.inputTokens, 6)
  assert.equal(finish.message.metrics.usage.cacheReadTokens, 1)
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
  assert.match(requests.at(-1).messages[0].content, /Reply detail preference: detailed/)
  assert.match(requests.at(-1).messages[0].content, /Do not narrate, announce, or comment on tool calls/)
  assert.deepEqual(requests.at(-1).tools.map(({ function: tool }) => tool.name), ['git_changes', 'list_dir', 'read_file', 'search_text', 'typescript_symbols', 'web_fetch', 'web_search'])
  assert.equal(await engine.abort(id), true)
  await disconnected
  const stopped = events.find((event) => event.type === 'turn-aborted')
  assert.equal(stopped.message.content, 'Partial final answer.')
  const reloaded = new ZEngine(data, () => {}, { credentialVault })
  const savedMessages = (await reloaded.getSession(id)).messages
  assert.equal(savedMessages.length, 4)
  assert.equal(savedMessages[1].content, 'Done.')
  assert.equal(savedMessages[1].parts.find((part) => part.id === finish.message.parts[0].id)?.phase, 'process')
  assert.deepEqual(await reloaded.draft(id, 'user-1'), { text: 'change a file', pastes: [paste], references: ['sample.js'], files: [attachment] })
  assert.equal(await engine.resolveSessionFile(id, 'sample.js'), file)
  await assert.rejects(engine.resolveSessionFile(id, '../outside.txt'), /outside/)
  assert.equal((await engine.dataInfo()).summary.today.totalTokens, 20)
  assert.deepEqual(finish.message.metrics.context, { providerId: 'local', modelId: 'mock', inputTokens: 3, outputTokens: 2, cacheReadTokens: 1 })
  assert.deepEqual(savedMessages[1].metrics.context, finish.message.metrics.context)
  await engine.updateSession(id, { title: 'Renamed', pinned: true })
  assert.equal((await reloaded.listSessions())[0].title, 'Renamed')
  assert.equal((await reloaded.listSessions())[0].pinned, true)
  await assert.rejects(engine.updateSession(id, { title: ' ' }), /Invalid conversation/)
  const handlers = new Map()
  const { registerEngineIpc } = createRequire(import.meta.url)('../electron/engine-ipc.cjs')
  const exported = path.join(data, 'shared.md')
  let cancelExport = true
  registerEngineIpc({ handle: (name, handler) => handlers.set(name, handler) }, {}, engine, () => {}, async () => ({
    canceled: cancelExport, filePath: exported,
  }))
  assert.equal(await handlers.get('zengine:session:export')({}, id, 'en'), false)
  await assert.rejects(stat(exported), { code: 'ENOENT' })
  cancelExport = false
  assert.equal(await handlers.get('zengine:session:export')({}, id, 'en'), true)
  const transcript = await readFile(exported, 'utf8')
  assert.match(transcript, /^# Renamed/)
  assert.match(transcript, /Done[.]/)
  assert.match(transcript, /log one/)
  assert.doesNotMatch(transcript, /test-key|Fixture tool narration|printf verified/)
  await engine.config.update({ providers: { local: null } })
  assert.equal((await engine.config.catalog()).models.length, 0)
  assert.equal(await engine.config.connection('local'), undefined)
  await engine.deleteSession(id)
  assert.deepEqual(await engine.listSessions(), [])
  await assert.rejects(stat(path.join(data, 'sessions', `${id}.json`)), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(data, 'checkpoints', id)), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(data, 'command-logs', id)), { code: 'ENOENT' })
})
