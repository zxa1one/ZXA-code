import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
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
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      if (!/Inspected target navigated or closed|Cannot find context with specified id|Execution context was destroyed/.test(error.message)) throw error
    }
    await delay(60)
  }
  throw new Error(`Desktop smoke timed out: ${description}\n${diagnostic}`)
}

async function smokeSidebar(evaluate) {
  const project = { id: 'sidebar-fixture', name: 'Sidebar fixture', path: workspace, branch: '' }
  const sessionDirectory = path.join(temp, '.zcode', 'sessions')
  const oldWorkspace = path.join(temp, 'removed-workspace')
  const fixtures = [
    { id: 'sidebar-pinned', title: 'Pinned fixture', projectId: project.id, directory: workspace, pinned: true },
    { id: 'sidebar-recent', title: 'Older recent chat', projectId: 'retired-project', directory: oldWorkspace },
    { id: 'sidebar-move', title: 'Move fixture', projectId: 'retired-project', directory: oldWorkspace },
  ]
  await mkdir(sessionDirectory, { recursive: true })
  const timestamp = Date.now()
  await Promise.all(fixtures.map((fixture, index) => writeFile(path.join(sessionDirectory, fixture.id + '.json'),
    JSON.stringify({ schemaVersion: 1, updatedAt: timestamp + index, messages: [], turns: [], ...fixture }))))

  await evaluate(`{
    const key = 'zcode.desktop.user-projects.v1';
    const projects = JSON.parse(localStorage.getItem(key) || '[]').filter(({ path }) => path !== ${JSON.stringify(workspace)});
    localStorage.setItem(key, JSON.stringify([...projects, ${JSON.stringify(project)}]));
    localStorage.setItem('zcode.desktop.preferences.v1', JSON.stringify({ language: 'en', themePalette: 'paper', themeMode: 'light', accentColor: '#946336' }));
    setTimeout(() => location.reload(), 0);
    true;
  }`)
  const row = (id, section = 'aside') => JSON.stringify(`${section} [data-sidebar-session="sidebar-${id}"]`)
  const heading = (name) => `[aria-labelledby="sidebar-${name}-heading"]`
  const pinned = heading('pinned')
  const projects = heading('projects')
  const recent = heading('recent')
  const moveRow = row('move', projects)
  const recentMoveRow = row('move', recent)
  const deleteRow = row('recent', recent)
  await wait(() => evaluate(`Boolean(document.querySelector(${recentMoveRow}))`), 'unassigned conversation in Recent')
  await wait(() => evaluate(`(() => {
    const root = document.documentElement;
    return root?.dataset.themePalette === 'claude' && root.dataset.theme === 'light' &&
      root.style.getPropertyValue('--accent-primary') === '#C26745';
  })()`), 'migrated Paper theme and accent')
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('aside section > h2, aside section > div > h2'), (node) => node.textContent)"), ['Pinned', 'Projects', 'Recent'])
  assert.equal(await evaluate(`document.querySelectorAll(${row('pinned')}).length`), 1)
  assert.equal(await evaluate(`Boolean(document.querySelector(${row('pinned', pinned)}))`), true)
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(recent + ' button')}), (node) => node.dataset.sidebarSession)`),
    ['sidebar-move', 'sidebar-recent'])

  const menuClick = (label) => wait(() => evaluate(`(() => {
    const button = Array.from(document.querySelectorAll('[role="menuitem"]')).find((node) => node.textContent.trim() === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`), label)
  const confirm = (label) => wait(() => evaluate(`(() => {
    const button = Array.from(document.querySelectorAll('[role="dialog"] button')).find((node) => node.textContent.trim() === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`), label)

  const projectRow = JSON.stringify('[data-sidebar-project="sidebar-fixture"]')
  const pointer = (selector, type, options = {}) => evaluate(`(() => {
    const node = document.querySelector(${selector});
    const coords = node.getBoundingClientRect();
    node.dispatchEvent(new PointerEvent(${JSON.stringify(type)}, {
      bubbles: true, pointerType: 'mouse', clientX: coords.left + 12, clientY: coords.top + 12, ...${JSON.stringify(options)}
    }));
  })()`)
  const detailText = () => evaluate("document.querySelector('#sidebar-row-details')?.textContent ?? ''")
  assert.equal(await evaluate(`document.querySelector(${projectRow}).parentElement.querySelectorAll(':scope > button').length`), 1)
  await pointer(projectRow, 'pointerover')
  assert.equal(await detailText(), '')
  await wait(async () => (await detailText()).includes(workspace), 'project details after hover delay')
  assert.match(await detailText(), new RegExp(`Sidebar fixture.*${historyCounts.length + 1} conversation`))
  await pointer(projectRow, 'contextmenu', { button: 2, cancelable: true })
  await wait(() => evaluate(`Boolean(document.querySelector('[role=menu][aria-label="Project actions"]'))`), 'project context menu')
  assert.equal(await detailText(), '')
  assert.equal(await evaluate("[...document.querySelectorAll('[role=menuitem]')].some(node => node.textContent === 'New isolated chat')"), true)
  await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
  await wait(() => evaluate("!document.querySelector('[role=menu]')"), 'project context menu closed')
  await pointer(recentMoveRow, 'pointerover')
  await wait(async () => (await detailText()).includes(oldWorkspace), 'conversation title and current workspace on hover')
  assert.match(await detailText(), /Move fixture/)
  await pointer(recentMoveRow, 'pointerout')
  assert.equal(await detailText(), '')
  await pointer(recentMoveRow, 'contextmenu', { button: 2, cancelable: true })
  await menuClick('Move to project')
  await confirm('Move')
  await wait(() => evaluate(`Boolean(document.querySelector(${moveRow}))`), 'moved conversation in project')
  const moved = await evaluate("window.zEngine.session.get('sidebar-move').then(({ session }) => session)")
  assert.equal(moved.sidebarProjectId, project.id)
  assert.equal(moved.projectId, 'retired-project')
  assert.equal(moved.directory, oldWorkspace)

  await evaluate(`document.querySelector(${deleteRow}).dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }))`)
  await menuClick('Delete conversation')
  // Put a directory in the fixture's place to make the first unlink fail on every platform.
  const deleteFile = path.join(sessionDirectory, 'sidebar-recent.json')
  const retryFile = path.join(temp, 'sidebar-recent.json')
  await rename(deleteFile, retryFile)
  await mkdir(deleteFile)
  await confirm('Delete permanently')
  await wait(() => evaluate("Boolean(document.querySelector('[role=dialog] [role=alert]'))"), 'deletion failure keeps confirmation open')
  assert.equal(await evaluate(`Boolean(document.querySelector(${deleteRow}))`), true)
  await rmdir(deleteFile)
  await rename(retryFile, deleteFile)
  await confirm('Delete permanently')
  await wait(() => evaluate(`!document.querySelector(${row('recent')})`), 'deleted conversation removed from sidebar')
  await assert.rejects(stat(deleteFile), { code: 'ENOENT' })

  await evaluate('setTimeout(() => location.reload(), 0); true')
  await delay(150)
  await wait(() => evaluate(`Boolean(document.querySelector(${moveRow}))`), 'moved conversation after reload')
  assert.equal(await evaluate(`Boolean(document.querySelector(${row('recent')}))`), false)
  await evaluate(`Promise.all(${JSON.stringify(fixtures.map(({ id }) => id))}.map((id) => window.zEngine.session.delete(id)))`)
  return { sections: 3, movePersisted: true, deleteRetried: true, deletePersisted: true }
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
  await wait(() => evaluate("document.querySelector('aside[data-sidebar-mode]')?.textContent.includes('ZXA code')"), 'sidebar branding')
  assert.equal(await evaluate("document.querySelector('aside[data-sidebar-mode]').textContent.includes('Z Engine')"), false)
  assert.equal(await evaluate("Boolean(document.querySelector('aside button[aria-label=\"Collapse to mini sidebar\"]'))"), false)
  const readyMs = Math.round(performance.now() - started)
  const histories = []
  if (historyCounts.length) {
    const projects = JSON.stringify([{ id: 'history-fixture', name: 'History fixture', path: workspace, branch: '' }])
    await evaluate(`localStorage.setItem('zcode.desktop.user-projects.v1', ${JSON.stringify(projects)}); setTimeout(() => location.reload(), 0); true`)
    await delay(150)
    for (const count of historyCounts) {
      const selector = JSON.stringify(`[data-sidebar-session="fixture-${count}"]`)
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
  const sidebar = await smokeSidebar(evaluate)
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
  const nav = (label) => evaluate(`[...document.querySelectorAll('nav button')].find((button) => button.textContent.trim() === ${JSON.stringify(label)}).click()`)
  await nav('Data & engine')
  await wait(() => evaluate(`document.querySelector('[data-engine-version]')?.textContent.trim() === ${JSON.stringify(`Z Engine v${info.engineVersion}`)}`), 'engine version in settings')
  await wait(() => evaluate("document.querySelector('[data-engine-state]')?.dataset.engineState === 'online'"), 'engine connection in settings')
  const settingsButton = (label) => evaluate(`[...document.querySelectorAll('[data-settings-view] button:enabled')].find((button) => button.textContent.trim() === ${JSON.stringify(label)}).click()`)
  await settingsButton('Check connection')
  await wait(() => evaluate("Boolean(document.querySelector('[data-engine-state=online]'))"), 'engine connection check')
  await evaluate(`document.querySelector('${advanced}').click()`)
  assert.equal(await evaluate("document.querySelector('#settings-advanced-pages').hidden"), false)
  await nav('Appearance')
  await wait(() => evaluate("document.querySelectorAll('[data-theme-choice]').length === 2"), 'theme gallery')
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('[data-theme-choice]'), ({ dataset }) => dataset.themeChoice)"), ['github', 'claude'])
  const colors = new Set()
  for (const mode of ['Dark', 'Light']) {
    await settingsButton(mode)
    for (const palette of ['github', 'claude']) {
      await evaluate(`document.querySelector('[data-theme-choice=${palette}]').click()`)
      await wait(() => evaluate(`document.documentElement.dataset.themePalette === '${palette}' && document.documentElement.dataset.theme === '${mode.toLowerCase()}'`), `${palette} ${mode}`)
      colors.add(await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas-rgb').trim()"))
      const [body, code] = await evaluate(`[
        getComputedStyle(document.body).fontFamily,
        getComputedStyle(document.querySelector('[data-codeblock-kind] pre')).fontFamily,
      ]`)
      assert.match(body, /Songti SC/)
      assert.match(code, /monospace/)
    }
  }
  assert.equal(colors.size, 4)
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('zcode.desktop.preferences.v1')).themePalette"), 'claude')
  const settingsMs = Math.round(performance.now() - settingsStarted)
  await evaluate('setTimeout(() => location.reload(), 0); true')
  await wait(() => evaluate("document.querySelector('main textarea') && document.documentElement.dataset.themePalette === 'claude'"), 'Claude theme after reload')
  assert.match(await evaluate("getComputedStyle(document.querySelector('main textarea')).fontFamily"), /Songti SC/)
  const navigation = await evaluate('performance.getEntriesByType("navigation")[0]?.domInteractive')
  console.log(JSON.stringify({ platform: process.platform, architecture: process.arch,
    app: info.version, engine: info.engineVersion, readyMs, settingsMs,
    documentInteractiveMs: navigation, histories, sidebar, charts, documents, themePalettes: 2, themeVariants: colors.size }))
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
