import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { ZEngine, VERSION } from '../../dist-electron/index.js'
import { endpoint } from '../../dist-electron/core/provider.js'
import { ConfigStore } from '../../dist-electron/storage/config.js'
import { keychainCredentialVault } from '../../dist-electron/storage/credentials.js'
import github from '../../electron/github.cjs'

const execute = promisify(execFile)
const modelID = process.env.ZXA_BENCH_MODEL
const openCode = process.env.ZXA_BENCH_OPENCODE || 'opencode'
const localProvider = process.env.ZXA_BENCH_LOCAL_PROVIDER
const limit = 10
const deadline = 90_000
if (!modelID) throw new Error('Set ZXA_BENCH_MODEL to a tool-capable model ID.')

async function connection() {
  if (!localProvider) return { baseURL: process.env.ZXA_BENCH_URL, apiKey: process.env.ZXA_BENCH_KEY }
  if (process.platform !== 'darwin') throw new Error('Local credential reuse is supported on macOS. Set ZXA_BENCH_URL and ZXA_BENCH_KEY instead.')
  const vault = keychainCredentialVault(github.createKeychain({ service: 'com.zxacode.app.provider-credentials' }))
  return new ConfigStore(path.join(homedir(), '.zcode'), vault).connection(localProvider)
}

const configured = await connection()
if (!configured?.baseURL) throw new Error('No benchmark endpoint was configured.')
const upstream = endpoint(configured.baseURL, 'chat/completions')
if (upstream.protocol !== 'https:') throw new Error('The external benchmark endpoint must use HTTPS.')
const temporary = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-opencode-compare-')))
const records = Object.fromEntries(['zxa', 'opencode'].map((name) => [name, { requests: 0, responses: {}, usage: [] }]))

async function forward(request, response) {
  const match = /^\/(zxa|opencode)\/v1\/chat\/completions$/.exec(request.url ?? '')
  if (request.method !== 'POST' || !match) return response.writeHead(404).end()
  const stats = records[match[1]]
  if (stats.requests >= limit) return response.writeHead(429).end('Benchmark request limit reached.')
  stats.requests++
  let raw = ''
  for await (const chunk of request) {
    raw += chunk
    if (raw.length > 2_000_000) return response.writeHead(413).end()
  }
  const payload = JSON.parse(raw)
  payload.model = modelID
  if (payload.stream) payload.stream_options = { ...payload.stream_options, include_usage: true }
  const cancellation = new AbortController()
  response.once('close', () => cancellation.abort())
  const output = await fetch(upstream, {
    method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json', ...(configured.apiKey ? { authorization: `Bearer ${configured.apiKey}` } : {}) },
    body: JSON.stringify(payload), signal: AbortSignal.any([cancellation.signal, AbortSignal.timeout(45_000)]),
  })
  stats.responses[output.status] = (stats.responses[output.status] ?? 0) + 1
  response.writeHead(output.status, { 'content-type': output.headers.get('content-type') || 'application/json' })
  if (!output.ok || !output.body) return response.end('Upstream request failed.')
  let buffer = ''
  let usage
  for await (const chunk of output.body.pipeThrough(new TextDecoderStream())) {
    response.write(chunk)
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue
      try { usage = JSON.parse(line.slice(5)).usage ?? usage } catch { /* Ignore provider-specific non-JSON frames. */ }
    }
  }
  if (usage) stats.usage.push({
    prompt: Number(usage.prompt_tokens) || 0, completion: Number(usage.completion_tokens) || 0,
  })
  response.end()
}

const server = createServer((request, response) => {
  forward(request, response).catch(() => {
    if (!response.headersSent) response.writeHead(502)
    response.end()
  })
}).listen(0, '127.0.0.1')

const source = 'export const total = (items) => items.reduce((sum, item) => sum + item.price, 0);\n'
const tests = `import test from 'node:test';
import assert from 'node:assert/strict';
import { total } from './total.mjs';
test('quantity', () => assert.equal(total([{ price: 5, quantity: 3 }, { price: 4 }]), 19));
test('empty cart', () => assert.equal(total([]), 0));
test('zero quantity', () => assert.equal(total([{ price: 9, quantity: 0 }]), 0));
`
const prompt = 'Fix total.mjs so the cart total multiplies each price by quantity, defaults missing quantity to 1, and supports zero quantity. Inspect the existing source and test, edit only total.mjs, then run node --test cart.test.mjs. Work only in this fixture and report the observed test result.'
const rules = '# Instructions\nUse only local workspace tools for this task. Preserve the tests.\n'

async function project(client) {
  const directory = path.join(temporary, client)
  await mkdir(directory)
  await Promise.all([
    writeFile(path.join(directory, 'AGENTS.md'), rules),
    writeFile(path.join(directory, 'total.mjs'), source),
    writeFile(path.join(directory, 'cart.test.mjs'), tests),
  ])
  return directory
}

async function runZxa(directory, baseURL) {
  let complete
  const terminal = new Promise((resolve) => { complete = resolve })
  const engine = new ZEngine(path.join(temporary, 'engine'), (event) => {
    if (['turn-finish', 'turn-error', 'turn-aborted'].includes(event.type)) complete(event.type)
  })
  try {
    await engine.initialize()
    await engine.config.update({ providers: { fixture: { settings: { baseURL, protocol: 'chat-completions' },
      models: { [modelID]: { context: 65_536 } } } }, preferences: { maxRounds: limit } })
    const session = await engine.createSession({ projectId: 'fixture', directory, title: 'Cart benchmark' })
    await engine.prompt(session.id, { messageId: 'user', turnId: 'turn', text: prompt, model: { providerID: 'fixture', id: modelID },
      mode: 'auto-edit', language: 'en-US' })
    let timer
    try {
      return await Promise.race([terminal, new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), deadline) })])
    } finally {
      clearTimeout(timer)
    }
  } finally {
    await engine.dispose()
  }
}

async function runOpenCode(directory, baseURL) {
  const rule = (action, resource, effect) => ({ action, resource, effect })
  const config = {
    model: 'fixture/coder',
    providers: { fixture: { name: 'Benchmark relay', package: '@opencode/ai/providers/openai-compatible',
      settings: { baseURL }, models: { coder: { modelID, capabilities: { tools: true, input: ['text'], output: ['text'] },
        limit: { context: 65_536, output: 8_192 } } } } },
    permissions: [
      rule('shell', '*', 'deny'), rule('shell', 'node --test cart.test.mjs', 'allow'),
      rule('edit', '*', 'deny'), rule('edit', 'total.mjs', 'allow'), rule('external_directory', '*', 'deny'),
      ...['webfetch', 'websearch', 'subagent', 'execute', 'skill'].map((action) => rule(action, '*', 'deny')),
    ],
  }
  const configPath = path.join(directory, 'opencode.json')
  await writeFile(configPath, JSON.stringify(config))
  const { PATH, USER, SHELL, TMPDIR, LANG } = process.env
  const env = {
    PATH, USER, SHELL, TMPDIR, LANG, OPENCODE_CONFIG: configPath, OPENCODE_DISABLE_AUTOUPDATE: '1',
    XDG_CONFIG_HOME: path.join(temporary, 'config'), XDG_DATA_HOME: path.join(temporary, 'opencode-data'),
    XDG_CACHE_HOME: path.join(temporary, 'cache'), XDG_STATE_HOME: path.join(temporary, 'state'),
  }
  try {
    await execute(openCode, ['--standalone', 'run', '--model', 'fixture/coder', '--format', 'json', prompt], {
      cwd: directory, env, timeout: deadline, maxBuffer: 2 * 1024 * 1024,
    })
    return 'completed'
  } catch (error) {
    return error.killed ? 'timeout' : 'cli-error'
  }
}

try {
  await once(server, 'listening')
  for (const [client, run] of [['zxa', runZxa], ['opencode', runOpenCode]]) {
    const directory = await project(client)
    const started = performance.now()
    const status = await run(directory, `http://127.0.0.1:${server.address().port}/${client}/v1`)
    const durationMs = Math.round(performance.now() - started)
    const preserved = await readFile(path.join(directory, 'cart.test.mjs'), 'utf8').catch(() => '') === tests
    const verified = preserved && await execute(process.execPath, ['--test', 'cart.test.mjs'], { cwd: directory, timeout: 5000 })
      .then(() => true, () => false)
    const { requests, responses, usage } = records[client]
    console.log(JSON.stringify({ client, engine: client === 'zxa' ? VERSION : undefined, modelID, status, verified, durationMs,
      requests, responses, usageResponses: usage.length,
      promptTokens: usage.length ? usage.reduce((sum, entry) => sum + entry.prompt, 0) : null,
      completionTokens: usage.length ? usage.reduce((sum, entry) => sum + entry.completion, 0) : null }))
    if (!verified || !['completed', 'turn-finish'].includes(status)) process.exitCode = 1
  }
} finally {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await rm(temporary, { recursive: true, force: true })
}
