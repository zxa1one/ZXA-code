import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [baseline, candidate = 'dist-electron/index.js', repeatsText = '5'] = process.argv.slice(2)
const repeats = Number(repeatsText)
if (!baseline || !Number.isInteger(repeats) || repeats < 1 || repeats > 30) {
  throw new Error('Usage: node scripts/benchmark-engine.mjs <baseline-engine-index> [candidate-engine-index] [repeats]')
}

const names = ['long-history', 'interrupted-resume', 'repeated-read', 'batch-read']
const expected = {
  'long-history': 'verified-schema-v7',
  'interrupted-resume': 'verified-resume',
  'repeated-read': 'verified-repeat',
  'batch-read': 'verified-batch',
}
const calls = (files) => files.map((file, index) => ({
  index, id: 'call_' + index, type: 'function', function: {
    name: 'read_file', arguments: JSON.stringify({ path: file }),
  },
}))

function fixture(scenario, input) {
  const prompt = input.messages.map(({ content }) => typeof content === 'string' ? content : '').join('\n')
  const last = input.messages.at(-1)
  switch (scenario) {
    case 'long-history':
      return { content: /confirmed-schema-v7/.test(prompt) ? expected[scenario] : 'missing earlier decision' }
    case 'interrupted-resume':
      return { content: /verify-resume\.txt/.test(prompt) && /Interrupted before a final response/.test(prompt) ? expected[scenario] : 'missing restart state' }
    case 'repeated-read':
      return input.tools?.length ? { tool_calls: calls(['sample.txt']) } : { content: expected[scenario] }
    default:
      return last.role === 'tool'
        ? { content: ['sample', 'second', 'third', 'fourth'].every((marker) => prompt.includes('fixture-' + marker)) ? expected[scenario] : 'missing batch output' }
        : { tool_calls: calls(['sample.txt', 'second.txt', 'third.txt', 'fourth.txt']) }
  }
}

async function seed(engine, id, scenario) {
  if (scenario !== 'long-history' && scenario !== 'interrupted-resume') return
  const session = await engine.sessions.get(id)
  if (scenario === 'interrupted-resume') {
    session.messages.push(
      { id: 'prior-user', role: 'user', content: 'Validate changes in verify-resume.txt', status: 'complete', createdAt: Date.now() },
      { id: 'prior-assistant', role: 'assistant', content: '', status: 'streaming', createdAt: Date.now(),
        parts: [{ id: 'in-flight', type: 'tool', name: 'run_command', status: 'running' }] },
    )
  } else {
    for (let index = 0; index < 60; index++) {
      const request = index === 0 ? 'Remember the selection for packages/schema-migration.json.' : 'Investigate batch ' + index
      const answer = index === 0 ? 'Decision: confirmed-schema-v7.' : 'Completed batch ' + index + '.'
      session.turns.push({ messageId: 'past-user-' + index, turnId: 'past-ai-' + index, messages: [
        { role: 'user', content: request },
        { role: 'assistant', content: null, tool_calls: calls(['sample.txt']) },
        { role: 'tool', tool_call_id: 'call_0', content: 'temporary tool log\n'.repeat(1800) },
        { role: 'assistant', content: answer },
      ] })
    }
  }
  await engine.sessions.save(session)
}

async function run(Engine, scenario) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'zengine-benchmark-')))
  const project = path.join(directory, 'project')
  const data = path.join(directory, 'data')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(project)
  for (const name of ['sample', 'second', 'third', 'fourth']) await writeFile(path.join(project, name + '.txt'), 'fixture-' + name)
  let requests = 0
  let tokens = 0
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    requests++
    const payload = JSON.parse(raw)
    const delta = fixture(scenario, payload)
    // This is a controlled proxy for relative input size, not a vendor tokenizer.
    const usage = { prompt_tokens: Math.ceil(JSON.stringify(payload.messages).length / 4), completion_tokens: 20 }
    tokens += usage.prompt_tokens + usage.completion_tokens
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] }) + '\n\n')
    response.end('data: ' + JSON.stringify({ choices: [], usage }) + '\n\ndata: [DONE]\n\n')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  let resolveTurn
  const finished = new Promise((resolve) => { resolveTurn = resolve })
  const engine = new Engine(data, (event) => {
    if (event.type === 'turn-finish' || event.type === 'turn-error') resolveTurn(event)
  })
  try {
    await engine.initialize()
    await engine.config.update({ providers: { mock: { settings: { baseURL: 'http://127.0.0.1:' + server.address().port + '/v1' }, models: { fixture: {} } } },
      preferences: { maxRounds: 12 } })
    const { id } = await engine.createSession({ projectId: 'fixture', directory: project, title: scenario })
    await seed(engine, id, scenario)
    const started = performance.now()
    const text = scenario === 'long-history' ? 'Recall the decision for packages/schema-migration.json.' : 'Continue the current task.'
    await engine.prompt(id, {
      messageId: 'user', turnId: 'turn', text, model: { providerID: 'mock', id: 'fixture' }, mode: 'plan', language: 'en-US',
    })
    const signal = AbortSignal.timeout(15_000)
    let expired
    const timeout = new Promise((_, reject) => {
      expired = () => reject(new Error('Benchmark turn timed out'))
      signal.addEventListener('abort', expired, { once: true })
    })
    const terminal = await Promise.race([finished, timeout])
    signal.removeEventListener('abort', expired)
    assert.equal(terminal.message.metrics?.usage?.totalTokens, tokens)
    return { requests, tokens, ms: performance.now() - started,
      success: terminal.type === 'turn-finish' && terminal.message.content.trim() === expected[scenario] }
  } finally {
    await engine.dispose()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return +((sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2).toFixed(1)
}
const table = []
for (const [version, filename] of [['v1.1', baseline], ['v2.0', candidate]]) {
  const { ZEngine } = await import(pathToFileURL(path.resolve(filename)).href)
  for (const scenario of names) {
    const samples = []
    for (let index = 0; index < repeats; index++) samples.push(await run(ZEngine, scenario))
    table.push({ version, scenario, requests: median(samples.map((sample) => sample.requests)),
      fixtureTokens: median(samples.map((sample) => sample.tokens)), medianMs: median(samples.map((sample) => sample.ms)),
      completed: samples.filter((sample) => sample.success).length, total: repeats })
  }
}
console.log(JSON.stringify(table, null, 2))
