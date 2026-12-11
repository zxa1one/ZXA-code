import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ZEngine } from '../dist-electron/index.js'
import { skillMention } from '../dist-electron/composer.js'
import { permissionFor } from '../dist-electron/core/permissions.js'
import { Hooks, parseHookConfig } from '../dist-electron/ecosystem/hooks.js'
import { McpManager, mcpPermission, mcpToolName, parseMcpConfig } from '../dist-electron/ecosystem/mcp.js'
import { Skills, parseSkillFrontmatter } from '../dist-electron/ecosystem/skills.js'
import { ConfigStore } from '../dist-electron/storage/config.js'
import { fixtureServer } from './fixtures/mcp-server.mjs'

const fixture = fileURLToPath(new URL('./fixtures/mcp-server.mjs', import.meta.url))
const signal = () => new AbortController().signal
const stdio = (env = {}) => ({ command: process.execPath, args: [fixture], cwd: process.cwd(), env })

async function temporary(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'zcode-ecosystem-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

async function until(read, message, timeout = 4000) {
  const stop = Date.now() + timeout
  while (Date.now() < stop) {
    const value = await read()
    if (value) return value
    await delay(15)
  }
  assert.fail(message)
}

const findServer = (mcp, name) => mcp.snapshot().servers.find((server) => server.name === name)

test('MCP parses shared configs, normalizes transport aliases and namespaces tools without collisions', () => {
  const raw = { mcpServers: {
    fetch: { command: 'uvx', args: ['mcp-server-fetch'], env: { PATH: '/example' } },
    context7: { type: 'streamable-http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer sample' }, enabled: false },
    legacy: { url: 'https://example.com/sse' },
  } }
  const { mcpServers } = parseMcpConfig(raw)
  assert.equal(mcpServers.fetch.type, 'stdio')
  assert.deepEqual(mcpServers.fetch.args, ['mcp-server-fetch'])
  assert.equal(mcpServers.fetch.enabled, true)
  assert.equal(mcpServers.context7.type, 'http')
  assert.equal(mcpServers.context7.enabled, false)
  assert.equal(mcpServers.legacy.type, 'sse')
  assert.throws(() => parseMcpConfig({ servers: {} }), /mcpServers/)
  assert.throws(() => parseMcpConfig({ mcpServers: { bad: { command: 'node', args: 'file.js' } } }), /bad: args/)
  assert.throws(() => parseMcpConfig({ mcpServers: { bad: { url: 'file:///tmp/sample' } } }), /HTTP/)
  assert.equal(mcpToolName('fetch', 'fetch'), 'mcp__fetch__fetch')
  assert.notEqual(mcpToolName('a__b', 'c'), mcpToolName('a', 'b__c'))
  assert.notEqual(mcpToolName('a_', 'b'), mcpToolName('a', '_b'))
  assert.match(mcpToolName('Server name'.repeat(12), 'tool name/变体'), /^[\w-]{1,64}$/)
  assert.equal(mcpToolName('x.y', 'tool'), mcpToolName('x.y', 'tool'))
})

test('MCP and read_skill obey the permission table', () => {
  const expected = { plan: 'deny', ask: 'ask', 'auto-edit': 'ask', 'full-access': 'ask' }
  for (const [mode, mutable] of Object.entries(expected)) {
    assert.equal(mcpPermission(mode, true), 'ask', mode)
    assert.equal(mcpPermission(mode, false), mutable, mode)
    assert.equal(permissionFor(mode, 'read_skill'), 'allow', mode)
  }
})

test('MCP stdio discovers paginated tools, isolates connection failure and cleans up on toggle or reload', { skip: process.platform === 'win32' }, async (t) => {
  const root = await temporary(t)
  const config = path.join(root, 'mcp.json')
  const good = stdio({ ZCODE_TEST_MCP_TRACK_PID: '1', ZCODE_TEST_MCP_PREFIX: 'env-ok' })
  const marker = 'mcp-test-' + randomUUID()
  if (process.platform === 'linux') good.args.push(marker)
  await writeFile(config, JSON.stringify({ mcpServers: {
    stalled: { command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] },
    good,
    invalid: { args: [7] },
  } }))
  const mcp = new McpManager(root, undefined, 800)
  t.after(() => mcp.dispose())
  await mcp.initialize()
  await until(() => findServer(mcp, 'good')?.status === 'online', 'stdio fixture did not connect')
  assert.equal(findServer(mcp, 'invalid').status, 'error')
  assert.deepEqual([...mcp.tools('plan').keys()], ['mcp__good__inspect'])
  assert.deepEqual([...mcp.tools('ask').keys()], ['mcp__good__inspect', 'mcp__good__update'])
  const [inspect] = mcp.tools('plan').values()
  assert.equal((await mcp.call(inspect, { value: 'yes' }, signal())).output, 'env-ok:inspect:yes')
  await until(() => findServer(mcp, 'stalled')?.status === 'error', 'unresponsive MCP server did not time out')
  assert.match(findServer(mcp, 'stalled').error, /timed out/)
  const procMatches = async (pid) => (await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0').includes(marker)
  const readPids = async () => {
    if (process.platform !== 'linux') return (await mcp.call(
      mcp.tools('plan').get('mcp__good__inspect'), { value: '__test_pids' }, signal(),
    )).output.split(' ').map(Number)
    const matches = await Promise.all((await readdir('/proc')).filter((id) => /^\d+$/.test(id))
      .map(async (pid) => await procMatches(pid) ? Number(pid) : undefined))
    const pids = matches.filter(Boolean)
    assert.ok(pids.length >= 2, 'Host process table should show the isolated fixture')
    return pids.sort((a, b) => a - b)
  }
  const exited = async (pids) => process.platform === 'linux'
    ? !(await Promise.all(pids.map(procMatches))).some(Boolean)
    : pids.every((pid) => {
    try { process.kill(pid, 0); return false } catch (error) { assert.equal(error.code, 'ESRCH'); return true }
    })
  const originalPids = await readPids()
  await mcp.setEnabled('good', false)
  assert.equal(findServer(mcp, 'good').status, 'disabled')
  assert.equal(mcp.tools('plan').size, 0)
  await assert.rejects(mcp.call(inspect, {}, signal()), /disconnected/)
  await until(() => exited(originalPids), 'stdio process group did not close')

  await mcp.importJson(JSON.stringify({ mcpServers: { good } }))
  await until(() => findServer(mcp, 'good')?.status === 'online', 'imported service did not reconnect')
  const importedPids = await readPids()
  assert.notEqual(importedPids[0], originalPids[0])
  await mcp.reconnect('good')
  await until(() => findServer(mcp, 'good')?.status === 'online', 'explicit reconnect failed')
  await until(() => exited(importedPids), 'explicit reconnect left a process running')
  const reconnectedPids = await readPids()

  await writeFile(config, JSON.stringify({ mcpServers: { good: { ...good, enabled: false } } }))
  await until(() => findServer(mcp, 'good')?.status === 'disabled', 'on-disk reload was not applied')
  await until(() => exited(reconnectedPids), 'on-disk disable left a process running')
  assert.equal(findServer(mcp, 'stalled'), undefined)
  assert.equal((await stat(config)).isFile(), true)
  await mcp.remove('good')
  assert.deepEqual(mcp.snapshot().servers, [])
  await mcp.save('good', good)
  await until(() => findServer(mcp, 'good')?.status === 'online', 'service did not reconnect for shutdown test')
  const shutdownPids = await readPids()
  await mcp.dispose()
  await until(() => exited(shutdownPids), 'disposing the engine left stdio processes running')
})

test('MCP connects over authenticated Streamable HTTP and legacy SSE with automatic fallback', async (t) => {
  const root = await temporary(t)
  const remoteCalls = []
  const seen = []
  const transports = new Map()
  const connections = new Set()
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost')
      const headers = request.headers
      seen.push({ path: url.pathname, method: request.method, auth: headers.authorization, custom: headers['x-zcode-test'] })
      if (headers.authorization !== 'Bearer fixture-key' || headers['x-zcode-test'] !== 'fixture') {
        response.writeHead(401).end()
        return
      }
      if (url.pathname === '/mcp') {
        let transport = transports.get(headers['mcp-session-id'])
        if (!transport) {
          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: randomUUID,
            enableJsonResponse: false,
            onsessioninitialized: (id) => { transports.set(id, transport) },
          })
          connections.add(transport)
          await fixtureServer({ calls: remoteCalls, prefix: 'http' }).connect(transport)
        }
        await transport.handleRequest(request, response)
        return
      }
      if (['/legacy', '/auto-legacy'].includes(url.pathname) && request.method === 'GET') {
        const transport = new SSEServerTransport('/messages', response)
        connections.add(transport)
        transports.set(transport.sessionId, transport)
        await fixtureServer({ calls: remoteCalls, prefix: 'sse' }).connect(transport)
        return
      }
      const transport = transports.get(url.searchParams.get('sessionId'))
      if (url.pathname === '/messages' && transport) {
        await transport.handlePostMessage(request, response)
        return
      }
      response.writeHead(405).end()
    } catch (error) {
      if (!response.headersSent) response.writeHead(500)
      response.end(String(error))
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const mcp = new McpManager(root, undefined, 1500)
  t.after(async () => {
    await mcp.dispose()
    await Promise.allSettled([...connections].map((transport) => transport.close()))
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  const base = `http://127.0.0.1:${server.address().port}`
  const headers = { Authorization: 'Bearer fixture-key', 'X-Zcode-Test': 'fixture' }
  await mcp.initialize(undefined, false)
  await mcp.importJson(JSON.stringify({ mcpServers: {
    http: { type: 'http', url: `${base}/mcp?token=hidden`, headers },
    sse: { type: 'sse', url: `${base}/legacy`, headers },
    fallback: { url: `${base}/auto-legacy`, headers },
  } }))
  await until(() => mcp.snapshot().servers.every((entry) => entry.status === 'online'),
    `remote transports did not connect: ${JSON.stringify(mcp.snapshot())}`)
  assert.doesNotMatch(JSON.stringify(mcp.snapshot()), /fixture-key|token=hidden/)
  for (const [name, prefix] of [['http', 'http'], ['sse', 'sse'], ['fallback', 'sse']]) {
    const entry = mcp.tools('plan').get(`mcp__${name}__inspect`)
    assert.equal((await mcp.call(entry, { value: name }, signal())).output, `${prefix}:inspect:${name}`)
  }
  assert.equal(remoteCalls.length, 3)
  assert.ok(seen.every(({ auth, custom }) => auth === 'Bearer fixture-key' && custom === 'fixture'))
  assert.deepEqual(seen.filter(({ path }) => path === '/auto-legacy').map(({ method }) => method), ['POST', 'GET'])
})

async function skillFile(dir, name, description, text) {
  const folder = path.join(dir, name)
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: "${description}"\n---\n\n${text}\n`)
  return folder
}

test('Skills parse YAML frontmatter, preserve project precedence, read bounded references and persist enable state', async (t) => {
  const data = await temporary(t)
  const project = await temporary(t)
  const config = new ConfigStore(data)
  const skills = new Skills(data, config)
  assert.deepEqual(parseSkillFrontmatter('\uFEFF---\r\nname: example\r\ndescription: >-\r\n  Review code\r\n  and verify it.\r\n---\r\nBody'), {
    name: 'example', description: 'Review code and verify it.',
  })
  assert.throws(() => parseSkillFrontmatter('No YAML here.'), /frontmatter/)
  assert.throws(() => parseSkillFrontmatter('---\nname: first\nname: second\ndescription: duplicate\n---'), /Invalid/)

  const global = await skillFile(path.join(data, 'skills'), 'review', 'Global checklist', 'global-only instructions')
  await writeFile(path.join(global, 'checklist.md'), 'Verify behavior\n')
  await skillFile(path.join(project, '.zcode/skills'), 'review', 'Project checklist', 'project-only instructions')
  await skillFile(path.join(project, '.claude/skills'), 'lint', 'Claude lint', 'claude-only instructions')
  await skillFile(path.join(project, '.codex/skills'), 'format', 'Codex format', 'codex-only instructions')
  await skillFile(path.join(data, 'skills'), 'metadata-only', 'Scanned without body', 'x'.repeat(100_000))
  await symlink(path.join(project, '.zcode/skills/review'), path.join(data, 'skills/external'))

  const catalog = await skills.list(project)
  assert.deepEqual(catalog.map(({ name }) => name), ['review', 'lint', 'format', 'metadata-only', 'review'])
  assert.doesNotMatch(JSON.stringify(catalog), /only instructions/)
  const projectReview = catalog[0]
  const globalReview = catalog.at(-1)
  assert.equal((await skills.available(project)).find(({ name }) => name === 'review').id, projectReview.id)
  assert.match(await skills.readByName('review', project), /project-only instructions/)
  assert.match(await skills.readByName('review', project, 'checklist.md', [globalReview]), /Verify behavior/)
  await assert.rejects(skills.readByName('review', project, '../../private', [globalReview]), /outside/)
  assert.match(await skills.selectedContext([globalReview], project), /global-only instructions[\s\S]*checklist.md/)
  await skills.setEnabled(projectReview.id, false, project)
  assert.equal((await new Skills(data, config).available(project)).find(({ name }) => name === 'review').id, globalReview.id)
  await assert.rejects(skills.selectedContext([projectReview], project), /disabled/)
  assert.equal(await skills.folderForRemoval(globalReview.id, project), global)
  const created = await skills.create({
    name: 'new-skill', description: 'Explain APIs', instructions: '# Steps\nRead the tests.', scope: 'project',
  }, project)
  assert.equal(created.scope, 'project')
  assert.match(await readFile(created.path, 'utf8'), /^---\nname: new-skill/)
  assert.deepEqual(skillMention('Please use /rv', 14), { query: 'rv', start: 11, end: 14 })
  assert.equal(skillMention('https://example.com/something', 29), null)
  assert.equal(skillMention('Open /usr/bin', 9), null)
})

test('Hooks pass lifecycle variables, block on stderr, bound process lifetime and write diagnostics', { skip: process.platform === 'win32' }, async (t) => {
  const data = await temporary(t)
  const project = await temporary(t)
  const target = path.join(project, 'file.txt')
  const callbacks = []
  const hooks = new Hooks(data, undefined, (log) => callbacks.push(log))
  t.after(() => hooks.dispose())
  assert.equal(parseHookConfig({ post_edit: 'printf example' }).hooks.post_edit[0].command, 'printf example')
  assert.throws(() => parseHookConfig({ hooks: { post_edit: { command: 'test 1', timeoutMs: -4 } } }), /timeoutMs/)
  await hooks.save('post_edit', { command: 'printf "%s\\n%s\\n" "$ZCODE_FILE_PATH" "$ZCODE_PROJECT_DIR" > hook-env' })
  await hooks.save('pre_command', { command: 'printf "blocked %s" "$ZCODE_COMMAND" >&2; exit 9' })
  await hooks.save('turn_finish', { command: 'sleep 120', timeoutMs: 60 })
  const context = { root: project, file: target, command: 'printf main', mode: 'full-access', signal: signal(), sessionId: 'session' }
  assert.equal((await hooks.run('post_edit', context)).ran, true)
  assert.equal(await readFile(path.join(project, 'hook-env'), 'utf8'), `${target}\n${project}\n`)
  assert.match((await hooks.run('pre_command', context)).blocked, /blocked printf main/)
  assert.equal((await hooks.run('pre_command', { ...context, mode: 'plan' })).ran, false)
  await hooks.run('turn_finish', { ...context, outcome: 'completed' })
  assert.deepEqual(callbacks.map(({ status, exitCode }) => [status, exitCode]), [['passed', 0], ['failed', 9], ['timed-out', null]])
  assert.equal(callbacks[1].stderr, 'blocked printf main')
  assert.equal(callbacks[0].sessionId, 'session')
  const history = (await readFile(hooks.logPath, 'utf8')).trimEnd().split('\n').map(JSON.parse)
  assert.deepEqual(history, callbacks)
  assert.equal((await hooks.snapshot()).recent[0].status, 'timed-out')
  await hooks.setEnabled(false)
  assert.deepEqual(await hooks.run('pre_command', context), { ran: false })
})

const call = (name, params, id = name) => ({ id, function: { name, arguments: JSON.stringify(params) } })

async function engineFixture(t, respond) {
  const data = await temporary(t)
  const project = await temporary(t)
  const events = []
  const requests = []
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    const input = JSON.parse(raw)
    requests.push(input)
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const choice = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`)
    const result = respond(input)
    if (Array.isArray(result)) {
      choice({ tool_calls: result.map((tool, index) => ({ ...tool, index })) }, 'tool_calls')
    } else if (result === null) {
      choice({ reasoning_content: 'Waiting' })
      return
    } else {
      choice({ content: result }, 'stop')
    }
    response.end('data: [DONE]\n\n')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const engine = new ZEngine(data, (event) => events.push(event))
  t.after(async () => {
    await engine.dispose()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  await engine.initialize()
  await engine.config.update({ providers: {
    local: { settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` }, models: { fixture: {} } },
  } })
  const { id } = await engine.createSession({ projectId: 'local', directory: project, title: 'Extension turn' })
  const prompt = (turn, text, mode, other) => engine.prompt(id, {
    mode, language: 'en-US', model: { providerID: 'local', id: 'fixture' },
    messageId: `user-${turn}`, turnId: turn, text, ...other,
  })
  const event = (type, turnId) => until(
    () => events.find((item) => item.type === type && (item.turnId === turnId || item.log?.turnId === turnId)),
    `Missing ${type} for ${turnId}`,
  )
  return { data, project, engine, id, events, requests, prompt, event }
}

test('Z Engine advertises permission-filtered MCP tools and routes approval and rejection through the active turn', async (t) => {
  const { engine, id, events, requests, prompt, event } = await engineFixture(t, ({ messages }) => {
    const last = messages.at(-1)
    if (last.role === 'tool') return last.content
    const name = last.content === 'Read fixture\n\n<turn_style>code</turn_style>' ? 'inspect' : 'update'
    return [call(`mcp__test__${name}`, { value: 'sample' })]
  })
  if (process.platform === 'win32') {
    const transports = new Map()
    const mcpHttp = createServer(async (request, response) => {
      const sid = request.headers['mcp-session-id']
      let transport = sid ? transports.get(sid) : undefined
      if (!transport) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: randomUUID,
          enableJsonResponse: false,
          onsessioninitialized: (sessionId) => { transports.set(sessionId, transport) },
        })
        await fixtureServer({ prefix: 'fixture' }).connect(transport)
      }
      await transport.handleRequest(request, response)
    })
    mcpHttp.listen(0, '127.0.0.1')
    await once(mcpHttp, 'listening')
    t.after(() => { mcpHttp.closeAllConnections(); mcpHttp.close() })
    await engine.mcp.save('test', { type: 'http', url: `http://127.0.0.1:${mcpHttp.address().port}/mcp` })
  } else {
    await engine.mcp.save('test', stdio())
  }
  await until(() => findServer(engine.mcp, 'test')?.status === 'online', 'engine MCP fixture did not connect')

  await prompt('plan-read', 'Read fixture', 'plan')
  const planApproval = await event('approval-request', 'plan-read')
  assert.equal(engine.approvals.reply(planApproval.sessionId, planApproval.request.id, 'allow'), true)
  const read = await event('turn-finish', 'plan-read')
  assert.match(read.message.content, /fixture:inspect:sample/)
  assert.equal(requests[0].tools.some((entry) => entry.function.name === 'mcp__test__update'), false)
  await prompt('plan-denied', 'Update fixture', 'plan')
  assert.match((await event('turn-finish', 'plan-denied')).message.content, /not available/)

  await prompt('approved', 'Update fixture', 'ask')
  const approval = await event('approval-request', 'approved')
  assert.deepEqual(approval.request.plugin, { server: 'test', tool: 'update', arguments: '{\n  "value": "sample"\n}' })
  assert.ok(!events.some((item) => item.type === 'tool-end' && item.turnId === 'approved'))
  assert.equal(engine.approvals.reply(id, approval.request.id, 'allow'), true)
  assert.match((await event('turn-finish', 'approved')).message.content, /fixture:update:sample/)

  await prompt('rejected', 'Update fixture', 'auto-edit')
  const reject = await event('approval-request', 'rejected')
  assert.equal(engine.approvals.reply(id, reject.request.id, 'reject'), true)
  assert.match((await event('turn-finish', 'rejected')).message.content, /user rejected/)

  await prompt('direct', 'Update fixture', 'full-access')
  const fullApproval = await event('approval-request', 'direct')
  assert.equal(engine.approvals.reply(id, fullApproval.request.id, 'allow'), true)
  assert.match((await event('turn-finish', 'direct')).message.content, /fixture:update:sample/)
  assert.deepEqual(events.filter(({ type }) => type === 'approval-request').map(({ turnId }) => turnId), ['plan-read', 'approved', 'rejected', 'direct'])
})

test('Z Engine loads only skill metadata until read_skill or an explicit selection and persists it for draft editing', async (t) => {
  const { engine, id, requests, prompt, event } = await engineFixture(t, ({ messages }) => {
    const last = messages.at(-1)
    if (last.role === 'tool' || String(last.content).includes('User-selected skill')) return 'Done.'
    return [call('read_skill', { name: 'audit' })]
  })
  const skill = await engine.skills.create({
    scope: 'global', name: 'audit', description: 'Inspect a fixture for correctness.',
    instructions: 'FULL-SKILL-DETAIL\n' + 'x'.repeat(17_000) + '\nSKILL-END',
  })
  await prompt('lazy', 'Inspect fixture.', 'plan')
  await event('turn-finish', 'lazy')
  assert.match(requests[0].messages[0].content, /audit.*Inspect a fixture/)
  assert.doesNotMatch(JSON.stringify(requests[0]), /FULL-SKILL-DETAIL/)
  assert.ok(requests[0].tools.some(({ function: entry }) => entry.name === 'read_skill'))
  const loaded = requests[1].messages.at(-1).content
  assert.match(loaded, /FULL-SKILL-DETAIL/)
  assert.ok(loaded.endsWith('SKILL-END\n'))
  assert.ok(loaded.includes('x'.repeat(17_000)))

  const selection = [{ id: skill.id, name: skill.name }]
  await prompt('chosen', '', 'plan', { skills: selection })
  await event('turn-finish', 'chosen')
  assert.match(requests.at(-1).messages.at(-1).content, /User-selected skill "audit"[\s\S]*FULL-SKILL-DETAIL/)
  assert.deepEqual((await engine.draft(id, 'user-chosen')).skills, selection)
})

test('Z Engine runs hooks at turn boundaries, blocks the original command, and rolls back formatted edits', { skip: process.platform === 'win32' }, async (t) => {
  const { engine, id, project, events, prompt, event } = await engineFixture(t, ({ messages }) => {
    const last = messages.at(-1)
    if (last.role === 'tool') return 'Done.'
    if (last.content === 'Pause\n\n<turn_style>code</turn_style>') return null
    return [
      call('edit_file', { path: 'sample.txt', old_text: 'old', new_text: 'updated' }),
      call('run_command', { command: 'printf unauthorized > sentinel' }),
    ]
  })
  const target = path.join(project, 'sample.txt')
  await writeFile(target, 'old\n')
  await engine.hooks.save('post_edit', { command: 'printf "formatted\\n" > "$ZCODE_FILE_PATH"' })
  await engine.hooks.save('pre_command', { command: 'printf "blocked by project rule" >&2; exit 4' })
  await engine.hooks.save('turn_finish', { command: 'printf "%s\\n" "$ZCODE_TURN_STATUS" > "$ZCODE_TURN_ID.outcome"' })

  await prompt('hooks-turn', 'Make an edit', 'full-access')
  const finish = await event('turn-finish', 'hooks-turn')
  assert.equal(await readFile(target, 'utf8'), 'formatted\n')
  assert.match(finish.message.parts.find(({ name }) => name === 'edit_file').diff, /\+formatted/)
  assert.match(finish.message.parts.find(({ name }) => name === 'run_command').error, /blocked by project rule/)
  await assert.rejects(stat(path.join(project, 'sentinel')), { code: 'ENOENT' })
  await until(() => events.find(({ log }) => log?.event === 'turn_finish' && log.turnId === 'hooks-turn'), 'finish hook did not run')
  assert.equal(await readFile(path.join(project, 'hooks-turn.outcome'), 'utf8'), 'completed\n')
  await engine.revertTurn(id, 'hooks-turn')
  assert.equal(await readFile(target, 'utf8'), 'old\n')

  await prompt('stopped-turn', 'Pause', 'ask')
  await event('reasoning-delta', 'stopped-turn')
  await engine.abort(id)
  await event('turn-aborted', 'stopped-turn')
  await until(() => events.find(({ log }) => log?.event === 'turn_finish' && log.turnId === 'stopped-turn'), 'aborted turn did not schedule its finish hook')
  assert.equal(await readFile(path.join(project, 'stopped-turn.outcome'), 'utf8'), 'aborted\n')
})

test('projects containing engine credentials are rejected before a turn can access them', async (t) => {
  const { engine, data } = await engineFixture(t, () => 'Done.')
  const before = await readFile(engine.hooks.path, 'utf8')
  await assert.rejects(engine.createSession({ projectId: 'ancestor', directory: path.dirname(data), title: 'Ancestor workspace' }),
    /outside the engine data directory/)
  assert.equal(await readFile(engine.hooks.path, 'utf8'), before)
})
