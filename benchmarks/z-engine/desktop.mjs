import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [baselineFile, candidateFile = 'dist-electron/index.js'] = process.argv.slice(2)
if (!baselineFile || process.platform !== 'darwin') {
  throw new Error('On macOS, run: node benchmarks/z-engine/desktop.mjs <baseline-index.js> [candidate-index.js]')
}

const app = 'Calculator'
const controls = ['C', '3', '7', '×', '1', '9', '=']
const clicks = controls.map((_, index) => ({ x: index * 10 + 5, y: 10 }))
const tool = (name, args) => ({ name: 'computer_' + name, args })
const inspect = [tool('ui_tree', { app, max_depth: 5 })]
const start = [[tool('launch_app', { app })], inspect]
const readResult = 'The Calculator shows 703.'
const individual = clicks.map((point) => tool('click', point))
const programs = {
  'baseline-sequential': [...start, ...individual.map((click) => [click]), inspect, readResult],
  'baseline-grouped': [...start, [...individual, ...inspect], readResult],
  'candidate-batch': [...start, [tool('batch', {
    app, actions: clicks.map((point) => ({ action: 'click', ...point })), inspect_after: true,
  })], readResult],
}

async function run(filename, scenario) {
  const file = path.resolve(filename)
  const { ZEngine } = await import(pathToFileURL(file).href)
  const { macosComputerAdapter } = await import(pathToFileURL(path.join(path.dirname(file), 'computer/macos.js')).href)
  const temp = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-desktop-bench-')))
  const directory = path.join(temp, 'workspace')
  await mkdir(directory)
  let screen = '0'
  const pressed = []
  const fixtures = {
    async launchApp() { return 'Launched Calculator.' },
    async getWindows() {
      return [{ app, title: app, pid: 42, focused: true, bounds: { x: 0, y: 0, width: 100, height: 40 } }]
    },
    async uiTree() {
      return [{ role: 'AXWindow', title: app, children: [
        { role: 'AXStaticText', value: screen },
        ...controls.map((title, index) => ({
          role: 'AXButton', title, bounds: { x: index * 10, y: 5, width: 10, height: 10 },
        })),
      ] }]
    },
    async click({ x }) {
      const label = controls[Math.floor(x / 10)]
      assert.ok(label)
      pressed.push(label)
      if (label === 'C') screen = '0'
      else if (label === '=') {
        const [left, right] = screen.split('×').map(Number)
        screen = String(left * right)
      } else screen = screen === '0' ? label : screen + label
      return `Clicked at (${x}, 10).`
    },
  }
  const originals = Object.fromEntries(Object.keys(fixtures).map((name) => [name, macosComputerAdapter[name]]))
  Object.assign(macosComputerAdapter, fixtures)
  let finish
  const terminal = new Promise((resolve) => { finish = resolve })
  const engine = new ZEngine(path.join(temp, 'data'), (event) => {
    if (['turn-finish', 'turn-error', 'turn-aborted'].includes(event.type)) finish(event)
  })
  const program = programs[scenario]
  let timeout
  let requests = 0
  let requestBytes = 0
  let fault
  const server = createServer(async (request, response) => {
    try {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const bytes = Buffer.concat(chunks)
      requestBytes += bytes.length
      const input = JSON.parse(bytes)
      const step = program[requests++]
      const calls = Array.isArray(step)
      assert.ok(step)
      if (calls) {
        for (const { name } of step) {
          assert.ok(input.tools.some(({ function: definition }) => definition.name === name), name)
        }
      } else {
        const evidence = input.messages.filter(({ role }) => role === 'tool').at(-1)?.content
        assert.match(evidence, /"value"\s*:\s*"703"/)
      }
      const delta = calls ? { tool_calls: step.map(({ name, args }, index) => ({
        index, id: `desktop-${requests}-${index}`, function: { name, arguments: JSON.stringify(args) },
      })) } : { content: step }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`)
    } catch (error) {
      fault = error
      response.writeHead(400).end('Desktop benchmark rejected the request.')
    }
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    await engine.config.update({ providers: { mock: {
      settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` }, models: { fixture: {} },
    } } })
    await engine.computer.updateConfig({ enabled: true, capabilities: { apps: true, accessibility: true } })
    const { id } = await engine.createSession({ projectId: 'fixture', directory, title: scenario })
    await engine.prompt(id, {
      text: 'Open Calculator, clear it, click 37 × 19 =, and verify the displayed result.',
      messageId: 'user', turnId: 'answer', mode: 'full-access', language: 'en-US',
      model: { providerID: 'mock', id: 'fixture' },
    })
    const result = await Promise.race([terminal, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Desktop benchmark timed out.')), 15_000)
      timeout.unref()
    })])
    if (fault) throw fault
    assert.equal(result.type, 'turn-finish')
    assert.equal(result.message.content, readResult)
    assert.deepEqual(pressed, controls)
    assert.equal(requests, program.length)
    assert.equal(requests, result.message.metrics.requests.http)
    return { scenario, requests, requestBytes, desktopToolCalls: result.message.parts.filter((part) => part.type === 'tool').length }
  } finally {
    clearTimeout(timeout)
    await engine.dispose()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    Object.assign(macosComputerAdapter, originals)
    await rm(temp, { recursive: true, force: true })
  }
}

console.log(JSON.stringify({
  provider: 'scripted localhost',
  desktop: 'simulated Calculator',
  rows: [
    await run(baselineFile, 'baseline-sequential'),
    await run(baselineFile, 'baseline-grouped'),
    await run(candidateFile, 'candidate-batch'),
  ],
}, null, 2))
