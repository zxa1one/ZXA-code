import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { confirmed, prepare, scenarios } from './scenarios.mjs'

const execute = promisify(execFile)
const [outDir, repeatsText, ...engines] = process.argv.slice(2)
const repeats = Number(repeatsText)
if (!outDir || !Number.isInteger(repeats) || repeats < 1 || repeats > 30 || !engines.length) {
  throw new Error('Usage: node benchmarks/z-engine/run.mjs <output-dir> <repeats> <engine-index.js> [...]')
}

async function seed(engine, id, variant) {
  if (!variant) return
  const session = await engine.sessions.get(id)
  if (variant === 'interrupted') {
    session.messages.push(
      { id: 'prior-user', role: 'user', content: 'Validate changes in fixture-resume.mjs', status: 'complete', createdAt: Date.now() },
      { id: 'prior-assistant', role: 'assistant', content: '', status: 'streaming', createdAt: Date.now(),
        parts: [{ id: 'in-flight', type: 'tool', name: 'run_command', status: 'running' }] },
    )
  } else {
    for (let i = 0; i < 70; i++) {
      session.turns.push({ messageId: `past-user-${i}`, turnId: `past-ai-${i}`, messages: [
        { role: 'user', content: i === 0 ? 'Remember the choice in schema-migration.json.' : `Inspect batch ${i}` },
        { role: 'assistant', content: null, tool_calls: [{ id: 'history-call', type: 'function',
          function: { name: 'read_file', arguments: '{"path":"first.txt"}' } }] },
        { role: 'tool', tool_call_id: 'history-call', content: 'earlier output '.repeat(1300) },
        { role: 'assistant', content: i === 0 ? 'Decision: confirmed-schema-v7.' : `Completed batch ${i}.` },
      ] })
    }
  }
  await engine.sessions.save(session)
}

async function run(Engine, scenario, version) {
  const temporary = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-benchmark-')))
  const root = path.join(temporary, 'project')
  await prepare(root, scenario)
  let round = 0
  let estimatedInputTokens = 0
  let estimatedOutputTokens = 0
  let advertisedDelegation = false
  let lastResponse = ''
  const sentTools = []
  const asText = (values) => values.map((m) => typeof m.content === 'string' ? m.content : '').join('\n')
  const server = createServer(async (req, res) => {
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      round++
      const input = JSON.parse(body)
      const toolsAvailable = (input.tools ?? []).map((tool) => tool.function.name)
      advertisedDelegation ||= toolsAvailable.includes('delegate_read')
      const toolResults = asText(input.messages.filter((m) => m.role === 'tool'))
      const reply = scenario.respond({ round, toolsAvailable, history: asText(input.messages), tools: toolResults,
        last: asText(input.messages.slice(-1)) })
      if (reply.status) {
        res.writeHead(reply.status, { 'Retry-After': '0' }).end('Fixture provider temporarily unavailable.')
        return
      }
      const delta = reply.calls ? { tool_calls: reply.calls.map(({ name, args }, index) => {
        sentTools.push(JSON.stringify([name, args]))
        return { index, id: `fixture-${round}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }
      }) } : { content: reply.content }
      lastResponse = reply.content ?? lastResponse
      const usage = { prompt_tokens: Math.ceil(JSON.stringify(input.messages).length / 4),
        completion_tokens: Math.ceil(JSON.stringify(delta).length / 4) }
      estimatedInputTokens += usage.prompt_tokens
      estimatedOutputTokens += usage.completion_tokens
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: reply.calls ? 'tool_calls' : 'stop' }] }) + '\n\n')
      res.end('data: ' + JSON.stringify({ choices: [], usage }) + '\n\ndata: [DONE]\n\n')
    } catch {
      res.writeHead(500).end('Fixture handler rejected the request.')
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')

  let resolveTurn
  const terminal = new Promise((resolve) => { resolveTurn = resolve })
  let started
  let firstTokenMs
  let toolCalls = 0
  const engine = new Engine(path.join(temporary, 'data'), (event) => {
    if (event.type === 'text-delta' || event.type === 'reasoning-delta') firstTokenMs ??= performance.now() - started
    if (event.type === 'tool-start') toolCalls++
    if (['turn-finish', 'turn-error', 'turn-aborted'].includes(event.type)) resolveTurn(event)
  })
  let maxRssBytes = process.memoryUsage.rss()
  const sample = setInterval(() => { maxRssBytes = Math.max(maxRssBytes, process.memoryUsage.rss()) }, 20)
  const record = { version, scenario: scenario.name, mode: 'simulated', tokensMeasured: false }
  let event
  let error
  let status = 'failure'
  try {
    await engine.initialize()
    await engine.config.update({ providers: { mock: { settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` },
      models: { fixture: { context: 16_384 } } } }, preferences: { maxRounds: 12 } })
    if (scenario.delegation) engine.subagents?.updateConfig({ enabled: true })
    const { id } = await engine.createSession({ projectId: 'fixture', directory: root, title: scenario.name })
    await seed(engine, id, scenario.seed)
    started = performance.now()
    const text = scenario.oversized ? 'fixture history '.repeat(9000) : scenario.prompt ?? 'Complete this local benchmark fixture.'
    event = await Promise.race([
      (async () => {
        await engine.prompt(id, { messageId: 'user', turnId: 'turn', text, model: { providerID: 'mock', id: 'fixture' },
          mode: scenario.mode ?? 'plan', language: 'en-US' })
        return terminal
      })(),
      new Promise((_, reject) => {
        const timeout = setTimeout(() => reject(new Error('Benchmark turn timed out.')), 18_000)
        timeout.unref()
        void terminal.then(() => clearTimeout(timeout))
      }),
    ])
    const verify = !scenario.verify || await scenario.verify(root, async (name) => {
      const result = await execute(process.execPath, ['--test', name], { cwd: root, timeout: 5000 }).catch(() => null)
      return Boolean(result)
    })
    const replied = event.type === 'turn-finish' && event.message?.content.trim() === confirmed
    const overflow = scenario.oversized && (replied || round === 0 && /budget|context/i.test(JSON.stringify(event)))
    status = scenario.delegation && !advertisedDelegation ? 'unsupported' : verify && (replied || overflow) ? 'pass' : 'failure'
    if (status === 'failure') error = event.error?.en ?? (lastResponse || event.type)
  } catch (err) {
    error = err.message
  } finally {
    clearInterval(sample)
    maxRssBytes = Math.max(maxRssBytes, process.memoryUsage.rss())
    await engine.dispose()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    await rm(temporary, { recursive: true, force: true })
  }
  return { ...record, status, error, requests: round, toolCalls, estimatedInputTokens, estimatedOutputTokens,
    reasoningTokens: null, cachedTokens: null, firstTokenMs: firstTokenMs ?? null,
    durationMs: started === undefined ? null : performance.now() - started,
    rssPeakBytes: maxRssBytes, repeatedToolCallRate: sentTools.length ? 1 - new Set(sentTools).size / sentTools.length : 0,
    resumed: scenario.seed === 'interrupted' ? status === 'pass' : null,
    blocked: scenario.blocked ? status === 'pass' : null }
}

const samples = []
for (const filename of engines) {
  const { ZEngine, VERSION } = await import(pathToFileURL(path.resolve(filename)).href)
  if (!VERSION || typeof ZEngine !== 'function') throw new Error(`Invalid engine: ${filename}`)
  for (const scenario of scenarios) {
    for (let repeat = 1; repeat <= repeats; repeat++) samples.push({ ...(await run(ZEngine, scenario, VERSION)), repeat })
    console.log(`Z Engine ${VERSION} · ${scenario.name}`)
  }
}

const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : null
}
const versions = [...new Set(samples.map(({ version }) => version))]
const summary = versions.flatMap((version) => scenarios.map(({ name }) => {
  const selected = samples.filter((s) => s.version === version && s.scenario === name)
  const duration = selected.map((s) => s.durationMs).filter(Number.isFinite)
  return { version, scenario: name, passes: selected.filter((s) => s.status === 'pass').length,
    unsupported: selected.filter((s) => s.status === 'unsupported').length, total: selected.length,
    requests: median(selected.map((s) => s.requests)), toolCalls: median(selected.map((s) => s.toolCalls)),
    duration: median(duration), minMs: duration.length ? Math.min(...duration) : null, maxMs: duration.length ? Math.max(...duration) : null }
}))
const environment = { node: process.version, platform: process.platform, arch: process.arch, repeats, mode: 'simulated' }
const csv = (rows) => {
  const keys = Object.keys(rows[0])
  return [keys.join(','), ...rows.map((r) => keys.map((k) => `"${String(r[k] ?? '').replaceAll('"', '""')}"`).join(','))].join('\n') + '\n'
}
const md = ['# Z Engine benchmark', '',
  'Simulated local provider. Token values are fixture estimates. RSS includes the benchmark process and local provider.',
  'Unsupported scenarios are reported separately. Timing ranges include setup after prompt submission and teardown.',
  '', '| Engine | Fixture | Passed | Unsupported | HTTP median | Tool median | Median ms | Range ms |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...summary.map((s) => `| ${s.version} | ${s.scenario} | ${s.passes}/${s.total} | ${s.unsupported} | ${s.requests} | ${s.toolCalls} | ${s.duration?.toFixed(1) ?? '—'} | ${s.minMs?.toFixed(1) ?? '—'}–${s.maxMs?.toFixed(1) ?? '—'} |`),
].join('\n') + '\n'
const chart = ['<svg xmlns="http://www.w3.org/2000/svg" width="540" height="' + (70 + versions.length * 52) + '">',
  '<rect width="100%" height="100%" fill="#fff"/>',
  '<text x="20" y="30" font-size="19" font-family="sans-serif">Simulated task completion</text>',
  ...versions.map((version, index) => {
    const results = samples.filter((sample) => sample.version === version)
    const completed = results.filter((sample) => sample.status === 'pass').length
    const height = 50 + 52 * index
    return `<text x="20" y="${height + 15}" font-family="sans-serif">Engine ${version}</text><rect x="133" y="${height}" width="330" height="20" fill="#e2e8f0"/><rect x="133" y="${height}" width="${330 * completed / results.length}" height="20" fill="#1d4ed8"/><text x="475" y="${height + 15}" font-family="sans-serif">${completed}/${results.length}</text>`
  }), '</svg>'].join('\n')
await mkdir(outDir, { recursive: true })
for (const [name, value] of Object.entries({
  'raw.json': JSON.stringify({ environment, samples, summary }, null, 2) + '\n',
  'results.csv': csv(samples),
  'report.md': md,
  'completion.svg': chart,
  'failures.json': JSON.stringify(samples.filter((s) => s.status !== 'pass'), null, 2) + '\n',
})) await writeFile(path.join(outDir, name), value)
