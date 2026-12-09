import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { smokeChatCharts } from './smoke-chat-charts.mjs'
import { smokeChatDocuments } from './smoke-chat-documents.mjs'

const require = createRequire(import.meta.url)
const binary = process.env.ZXA_ELECTRON_BINARY || require('electron')
const temp = await mkdtemp(path.join(tmpdir(), 'zxa-smoke-'))
const profile = path.join(temp, 'profile')
await mkdir(profile)
const historyCounts = process.argv.includes('--history') ? [100, 500, 1000] : []
const workspace = path.join(temp, 'workspace')
await mkdir(workspace)
if (historyCounts.length) {
  const sessions = path.join(temp, '.zcode', 'sessions')
  await mkdir(sessions, { recursive: true })
  const timestamp = Date.now()
  await Promise.all(historyCounts.map((count) => {
    const id = `fixture-${count}`
    const messages = Array.from({ length: count }, (_, index) => {
      const assistant = index % 2 === 1
      const content = assistant
        ? `Result ${index}\n\nThis is a **standalone fixture**.\n\n\`\`\`text\n${'sample detail\n'.repeat(index === count - 1 ? 500 : 4)}\`\`\``
        : `Question ${index}`
      return { id: `message-${index}`, role: assistant ? 'assistant' : 'user', content,
        status: 'complete', createdAt: timestamp + index }
    })
    return writeFile(path.join(sessions, id + '.json'), JSON.stringify({ schemaVersion: 1,
      id, title: id, projectId: 'history-fixture', directory: workspace, updatedAt: timestamp, messages, turns: [] }))
  }))
}
const app = JSON.parse(await readFile('package.json', 'utf8'))
const started = performance.now()
const desktop = spawn(binary, [
  '.', '--zcode-smoke-test', `--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
  ...(process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless', '--disable-gpu'] : []),
], {
  env: { ...process.env, ZCODE_SMOKE_HOME: temp, ZCODE_DEV_SERVER_URL: '', VITE_DEV_SERVER_URL: '' },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let diagnostic = ''
let failure
desktop.stderr.on('data', (chunk) => { diagnostic = (diagnostic + chunk.toString()).slice(-2500) })
desktop.on('error', (error) => { failure = error })
const closed = once(desktop, 'close').catch(() => [])
let socket

async function wait(check, description) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (failure) throw failure
    if (desktop.exitCode !== null) throw new Error(`Electron exited with ${desktop.exitCode}\n${diagnostic}`)
    const value = await check()
    if (value) return value
    await delay(60)
  }
  throw new Error(`Desktop smoke timed out: ${description}\n${diagnostic}`)
}

try {
  const port = await wait(async () => {
    const raw = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')
    return Number(raw.split('\n')[0]) || undefined
  }, 'DevTools port')
  const target = await wait(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(500) }).catch(() => null)
    const pages = response?.ok ? await response.json() : []
    return pages.find((page) => page.type === 'page' && page.url.startsWith('file:'))
  }, 'application window')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let id = 0
  const evaluate = (expression) => new Promise((resolve, reject) => {
    const current = ++id
    const settled = (err, value) => {
      clearTimeout(timeout)
      socket.removeEventListener('message', receive)
      if (err) reject(err)
      else resolve(value)
    }
    const receive = (message) => {
      const response = JSON.parse(message.data)
      if (response.id !== current) return
      if (response.error || response.result?.exceptionDetails) {
        settled(new Error(JSON.stringify(response.error ?? response.result.exceptionDetails)))
      } else settled(null, response.result.result.value)
    }
    const timeout = setTimeout(() => settled(new Error('Renderer evaluation timed out.')), 5000)
    socket.addEventListener('message', receive)
    socket.send(JSON.stringify({ id: current, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  })

  const info = await wait(() => evaluate('window.zcode?.getAppInfo && window.zcode.getAppInfo()'), 'desktop IPC bridge')
  assert.equal(info.version, app.version)
  assert.match(info.engineVersion, /^\d+\.\d+$/)
  await wait(() => evaluate(`document.querySelector('[data-sidebar-engine]')?.textContent.trim() === ${JSON.stringify(`Z Engine v${info.engineVersion}`)}`), 'compact engine status')
  assert.equal(await evaluate("Boolean(document.querySelector('aside button[aria-label=\"Collapse to mini sidebar\"]'))"), false)
  const readyMs = Math.round(performance.now() - started)
  const histories = []
  if (historyCounts.length) {
    const projects = JSON.stringify([{ id: 'history-fixture', name: 'History fixture', path: workspace, branch: '' }])
    await evaluate(`localStorage.setItem('zcode.desktop.user-projects.v1', ${JSON.stringify(projects)}); setTimeout(() => location.reload(), 0); true`)
    await delay(150)
    for (const count of historyCounts) {
      const selector = JSON.stringify(`button[title="fixture-${count}"]`)
      await wait(() => evaluate(`Boolean(document.querySelector(${selector}))`), `history fixture ${count}`)
      const historyStarted = performance.now()
      await evaluate(`document.querySelector(${selector}).click()`)
      await wait(() => evaluate(`document.querySelectorAll('[data-chat-thread] article').length === ${count}`), `render ${count} messages`)
      const openMs = Math.round(performance.now() - historyStarted)
      const frames = await evaluate(`new Promise((resolve) => {
        const thread = document.querySelector('[data-chat-thread]');
        let scroll = thread.parentElement;
        while (scroll.parentElement && scroll.clientHeight >= scroll.scrollHeight) scroll = scroll.parentElement;
        const frames = [];
        let last;
        function measure(now) {
          if (last !== undefined) frames.push(now - last);
          last = now;
          scroll.scrollTop = frames.length % 2 ? scroll.scrollHeight : 0;
          if (frames.length === 20) resolve(frames);
          else requestAnimationFrame(measure);
        }
        requestAnimationFrame(measure);
      })`)
      histories.push({ messages: count, openMs,
        scrollFrameMedianMs: Number(frames.sort((a, b) => a - b)[10].toFixed(1)),
        scrollFrameMaxMs: Number(frames.at(-1).toFixed(1)) })
    }
  }
  const charts = await smokeChatCharts({ evaluate, wait, workspace })
  const documents = await smokeChatDocuments({ evaluate, wait, workspace })
  const visible = await wait(() => evaluate(`[...document.querySelectorAll('button[aria-label]')].some(
    (button) => /(?:settings|设置)/i.test(button.getAttribute('aria-label')))`), 'settings button')
  assert.equal(visible, true)
  await evaluate(`[...document.querySelectorAll('button[aria-label]')].find(
    (button) => /(?:settings|设置)/i.test(button.getAttribute('aria-label'))).click()`)
  const settingsStarted = performance.now()
  await wait(() => evaluate(`[...document.querySelectorAll('button')].some(
    (button) => /(?:appearance|外观)/i.test(button.textContent))`), 'settings navigation')
  const advanced = "[aria-controls=settings-advanced-pages]"
  assert.equal(await evaluate(`document.querySelector('${advanced}').getAttribute('aria-expanded')`), 'false')
  await evaluate(`document.querySelector('${advanced}').click()`)
  assert.equal(await evaluate("document.querySelector('#settings-advanced-pages').hidden"), false)
  await evaluate(`[...document.querySelectorAll('nav button')].find((button) => button.textContent.trim() === 'Appearance').click()`)
  await wait(() => evaluate("document.querySelectorAll('[data-theme-choice]').length === 5"), 'theme gallery')
  const colors = new Set()
  for (const palette of ['zxa', 'vscode', 'github', 'nord', 'paper']) {
    await evaluate(`document.querySelector('[data-theme-choice=${palette}]').click()`)
    await wait(() => evaluate(`document.documentElement.dataset.themePalette === '${palette}'`), 'theme palette ' + palette)
    colors.add(await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas-rgb').trim()"))
  }
  assert.equal(colors.size, 5)
  await evaluate("[...document.querySelectorAll('[data-settings-view] button')].find((button) => button.textContent.trim() === 'Light').click()")
  await wait(() => evaluate("document.documentElement.dataset.theme === 'light'"), 'light Paper theme')
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('zcode.desktop.preferences.v1')).themePalette"), 'paper')
  const navigation = await evaluate('performance.getEntriesByType("navigation")[0]?.domInteractive')
  console.log(JSON.stringify({ platform: process.platform, architecture: process.arch,
    app: info.version, engine: info.engineVersion, readyMs, settingsMs: Math.round(performance.now() - settingsStarted),
    documentInteractiveMs: navigation, histories, charts, documents, themePalettes: colors.size }))
} finally {
  socket?.close()
  if (desktop.exitCode === null && desktop.signalCode === null) {
    desktop.kill('SIGTERM')
    await Promise.race([closed, delay(1500)])
    if (desktop.exitCode === null && desktop.signalCode === null) desktop.kill('SIGKILL')
  }
  await closed
  await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
}
