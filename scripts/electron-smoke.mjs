import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createGitHubDesktopFixture, verifyGitHubDesktop } from '../tests/fixtures/github-desktop.mjs'

const application = process.argv[2]
if (!application) throw new Error('Usage: node scripts/electron-smoke.mjs "/path/to/ZXA code.app"')
const home = await realpath(await mkdtemp(path.join(tmpdir(), 'zcode-desktop-')))
const project = path.join(home, 'workspace')
await mkdir(project)
await writeFile(path.join(project, 'sample.txt'), 'original\n')
await writeFile(path.join(project, 'sample-other.txt'), 'second match\n')
const editorBin = path.join(home, 'bin')
const editorArgs = path.join(home, 'editor-args.txt')
await mkdir(editorBin)
await writeFile(path.join(editorBin, 'code'), '#!/bin/sh\nprintf "%s\n" "$@" > "$ZCODE_SMOKE_EDITOR_ARGS"\n', { mode: 0o700 })
const mcpFixture = fileURLToPath(new URL('../tests/fixtures/mcp-server.mjs', import.meta.url))
const pasted = Array.from({ length: 14 }, (_, i) => `log ${i + 1} 二进制`).join('\r\n')

const events = []
const requests = []
const advertised = []
let releaseExplore
let releaseHeld
let publishStopText
const streamed = 'Frame: ' + 'streamed segment '.repeat(90).trimEnd()
let usageTotal = 0
const requestUsage = { prompt_tokens: 3, completion_tokens: 2 }
const mock = createServer(async (request, response) => {
  if (request.headers.authorization !== 'Bearer smoke-key') {
    response.writeHead(401).end()
    return
  }
  if (request.url === '/v1/models') {
    events.push('models')
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ data: [{ id: 'smoke-model' }] }))
    return
  }
  let body = ''
  for await (const chunk of request) body += chunk
  const { messages, tools } = JSON.parse(body)
  requests.push(messages)
  advertised.push(tools)
  const last = messages.at(-1)
  const message = last.content
  const sse = (data) => response.write(`data: ${JSON.stringify(data)}\n\n`)
  const choice = (delta, finish_reason) => sse({ choices: [{ delta, finish_reason }] })
  const tool = (index, id, name, args) => ({
    index, id, function: { name, arguments: JSON.stringify(args) },
  })
  const finish = () => {
    usageTotal += requestUsage.prompt_tokens + requestUsage.completion_tokens
    sse({ choices: [], usage: requestUsage })
    response.end('data: [DONE]\n\n')
  }
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  if (message === 'Stop this reply') {
    events.push('streaming')
    response.once('close', () => events.push('stream closed'))
    choice({ reasoning_content: 'Still thinking' })
    publishStopText = () => choice({ content: streamed })
    return
  }
  if (message === 'Hold first') {
    events.push('holding')
    choice({ reasoning_content: 'Waiting for queued instructions' })
    releaseHeld = () => { choice({ content: 'First finished.' }, 'stop'); finish() }
    return
  }
  if (last.role === 'user' && typeof message === 'string' && message.startsWith('Edit the sample')) {
    choice({ reasoning_content: 'Inspecting the sample' })
    releaseExplore = () => {
      choice({ content: 'Fixture intermediate narration.' })
      choice({ tool_calls: [
        tool(0, 'call_read', 'read_file', { path: 'sample.txt' }),
        tool(1, 'call_list', 'list_dir', { path: '.' }),
      ] }, 'tool_calls')
      finish()
    }
    return
  }
  if (message === 'Call the extension') {
    choice({ tool_calls: [tool(0, 'call_mcp', 'mcp__smoke__update', { value: 'desktop-test' })] }, 'tool_calls')
  } else if (last.tool_call_id === 'call_mcp') {
    choice({ content: 'Extension finished.' }, 'stop')
  } else if (typeof message === 'string' && message.startsWith('Use a skill')) {
    choice({ content: 'Skill loaded.' }, 'stop')
  } else if (typeof message === 'string' && message.endsWith('只输出改写后的正文')) {
    choice({ content: '**改写正文**\n\n保持原意，保留 `HBase`。' }, 'stop')
  } else if (message === 'Run a failing check') {
    choice({ tool_calls: [tool(0, 'call_failed', 'run_command', { command: 'printf fixture-failure >&2; exit 7' })] }, 'tool_calls')
  } else if (last.tool_call_id === 'call_failed') {
    choice({ content: 'Check reported a failure.' }, 'stop')
  } else if (message === 'Read with the saved budget') {
    choice({ tool_calls: [tool(0, 'call_budget_read', 'read_file', { path: 'sample.txt' })] }, 'tool_calls')
  } else if (last.tool_call_id === 'call_budget_read') {
    choice({ content: 'Read finished within the budget.' }, 'stop')
  } else if (last.tool_call_id === 'call_list') {
    choice({ reasoning_content: 'Narrowing the search', tool_calls: [
      tool(0, 'call_search', 'search_text', { query: 'original' }),
    ] }, 'tool_calls')
  } else if (last.tool_call_id === 'call_search') {
    choice({ tool_calls: [
      tool(0, 'call_edit', 'edit_file', { path: 'sample.txt', old_text: 'original', new_text: 'updated' }),
      tool(1, 'call_verify', 'run_command', { command: "printf 'verified sample\\n'; sleep 1.2" }),
    ] }, 'tool_calls')
  } else if (last.tool_call_id === 'call_verify') {
    choice({ content: 'Sample updated. `sample.txt:1`\n\n- Verification passed.\n\n```sh\nprintf verified\n```' }, 'stop')
  } else {
    events.push(message === 'Reply with OK.' ? 'probe' : message)
    choice({ content: message === 'Reply with OK.' ? 'OK' : `Received ${message}.` }, 'stop')
  }
  finish()
})
mock.listen(0, '127.0.0.1')
await once(mock, 'listening')
const mockUrl = `http://127.0.0.1:${mock.address().port}/v1`

const probePort = net.createServer().listen(0, '127.0.0.1')
await once(probePort, 'listening')
const port = probePort.address().port
await new Promise((resolve, reject) => probePort.close((error) => error ? reject(error) : resolve()))

const github = await createGitHubDesktopFixture(home)
let appLog = ''
let startupError
function startDesktop() {
  appLog = ''
  startupError = undefined
  const processHandle = spawn(path.join(application, 'Contents/MacOS/ZXA code'), [
    '--zcode-smoke-test', `--user-data-dir=${path.join(home, 'profile')}`, `--remote-debugging-port=${port}`,
  ], { env: {
    ...process.env, ...github.env, ZCODE_SMOKE_HOME: home, ZCODE_SMOKE_EDITOR_ARGS: editorArgs,
    PATH: `${editorBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
  }, stdio: ['ignore', 'ignore', 'pipe'] })
  processHandle.stderr.setEncoding('utf8').on('data', (text) => { appLog += text })
  processHandle.once('error', (error) => { startupError = error })
  return processHandle
}
let child = startDesktop()

async function stopDesktop() {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  await Promise.race([exited, delay(2500)])
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await exited
  }
}

async function until(action, label) {
  const end = Date.now() + 12_000
  while (Date.now() < end) {
    if (startupError) throw startupError
    if (child.exitCode !== null) throw new Error(`Electron exited (${child.exitCode}): ${appLog}`)
    const value = await action()
    if (value) return value
    await delay(75)
  }
  throw new Error(`Desktop smoke check timed out: ${label}\n${appLog}`)
}

let socket
async function connectPage() {
  const target = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(500) }).catch(() => null)
    const targets = response?.ok ? await response.json() : []
    return targets.find(({ type }) => type === 'page')
  }, 'Electron page')
  const connection = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    connection.addEventListener('open', resolve, { once: true })
    connection.addEventListener('error', reject, { once: true })
  })
  return connection
}
try {
  const pending = new Map()
  const protocolListeners = new Map()
  const onProtocol = (method, listener) => protocolListeners.set(method, listener)
  let nextId = 0
  function onMessage({ data }) {
    const message = JSON.parse(data)
    protocolListeners.get(message.method)?.(message.params)
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.error) entry.reject(new Error(message.error.message))
    else entry.resolve(message.result)
  }
  socket = await connectPage()
  socket.addEventListener('message', onMessage)
  function call(method, params) {
    const id = ++nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} timed out`)) }, 5000)
      pending.set(id, { resolve, reject, timer })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const selector = (label, partial = false) => `[...document.querySelectorAll('button')].find((button) => {
    const labels = [button.getAttribute('aria-label') || '', button.textContent.trim()]
    return !button.disabled && button.getClientRects().length > 0 && labels.some((value) => ${partial ? 'value.includes(' : 'value === ('}${JSON.stringify(label)}))
  })`
  const click = (label, partial) => until(() => evaluate(`(() => { const button = ${selector(label, partial)}; if (!button) return false; button.click(); return true })()`), label)
  const openSessionMenu = () => evaluate(`(() => {
    const row = document.querySelector('aside button[aria-haspopup="menu"]')
    if (!row) throw new Error('Conversation row is missing')
    const bounds = row.getBoundingClientRect()
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: bounds.left + 16, clientY: bounds.top + 12 }))
  })()`)
  const waitText = (text) => until(() => evaluate(`document.body?.innerText.includes(${JSON.stringify(text)})`), text)
  const fill = (query, value) => evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(query)})
    if (!node) throw new Error('Input unavailable')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, ${JSON.stringify(value)})
    if (node instanceof HTMLTextAreaElement) {
      node.focus()
      node.setSelectionRange(node.value.length, node.value.length)
    }
    node.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)

  const key = async (name, modifiers = 0) => {
    const virtualKeys = { Enter: 13, ArrowDown: 40, ArrowUp: 38, Escape: 27 }
    const params = { key: name, code: name, modifiers, windowsVirtualKeyCode: virtualKeys[name] }
    await call('Input.dispatchKeyEvent', {
      ...params, type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', ...(name === 'Enter' ? { text: '\r' } : {}),
    })
    await call('Input.dispatchKeyEvent', { ...params, type: 'keyUp' })
  }
  const clickElement = (query) => until(() => evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(query)})
    if (!element || !element.getClientRects().length) return false
    element.click()
    return true
  })()`), query)
  const clickQueue = (name, label) => until(() => evaluate(`(() => {
    const row = [...document.querySelectorAll('section[aria-label="排队中"] li')].find((node) =>
      node.textContent.includes(${JSON.stringify(name)}))
    const button = row?.querySelector('button[aria-label=' + JSON.stringify(${JSON.stringify(label)}) + ']')
    if (!button || button.disabled) return false
    button.click()
    return true
  })()`), `${label}: ${name}`)
  const focusMessage = async () => {
    await evaluate(`document.querySelector('article[aria-label="你"]')?.scrollIntoView({block: 'start'})`)
  }
  const activity = (index = -1) => evaluate(`[...document.querySelectorAll('button[data-turn-activity]')].at(${index})?.getAttribute('aria-expanded')`)
  const toggleActivity = (index = -1) => until(() => evaluate(`(() => {
    const button = [...document.querySelectorAll('button[data-turn-activity]')].at(${index})
    if (!button) return false
    button.click()
    return true
  })()`), 'toggle activity')
  const measureBubble = (index = 0) => evaluate(`(() => {
    const bubble = [...document.querySelectorAll('article[aria-label="你"]')].at(${index})
    if (!bubble) return null
    const rect = bubble.getBoundingClientRect()
    const row = bubble.parentElement.getBoundingClientRect()
    const style = getComputedStyle(bubble)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const luminance = (color) => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      const rgb = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((channel) => {
        const normalized = channel / 255
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    }
    const contrast = (a, b) => {
      const values = [luminance(a), luminance(b)]
      return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
    }
    const bar = document.querySelector('button[data-turn-activity]')
    const themeCanvas = 'rgb(' + getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas-rgb').trim() + ')'
    return {
      width: rect.width, height: rect.height, maxWidth: row.width * 0.78, offset: row.right - rect.right,
      color: style.backgroundColor, bubbleContrast: contrast(style.color, style.backgroundColor),
      progressContrast: bar ? contrast(getComputedStyle(bar).color, themeCanvas) : null,
    }
  })()`)
  const expectContrast = async (name) => {
    const bubble = await measureBubble()
    assert.ok(bubble.bubbleContrast >= 4.5 && bubble.progressContrast >= 4.5, name + ' chat text contrast')
    assert.ok(Math.abs(bubble.offset) <= 1 && bubble.width <= bubble.maxWidth + 1, name + ' bubble alignment')
    return bubble
  }
  const snapshot = async (name) => {
    const directory = process.env.ZCODE_SMOKE_THEME_SHOTS
    if (!directory) return
    await mkdir(directory, { recursive: true })
    await delay(240)
    const captured = await call('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await writeFile(path.join(directory, `${name}.png`), Buffer.from(captured.data, 'base64'))
  }

  await waitText('在线 · Z Engine v2.0')
  assert.equal(await evaluate('window.zcode.getAppInfo().then((info) => info.isPackaged)'), true)
  assert.equal(await evaluate('window.zcode.getAppInfo().then((info) => info.version)'), '5.1.0')
  assert.equal(await evaluate('window.zEngine.session.list().then((list) => list.length)'), 0)
  await click('打开设置')
  await click('通用')
  await waitText('后台任务完成时通知')
  await clickElement('button[role="switch"][aria-label="后台任务完成时通知"]')
  await until(() => evaluate('window.zEngine.config.read().then(({ data }) => data.preferences?.completionNotifications === false)'), 'notification disabled')
  await clickElement('button[role="switch"][aria-label="后台任务完成时通知"]')
  await until(() => evaluate('window.zEngine.config.read().then(({ data }) => data.preferences?.completionNotifications === true)'), 'notification enabled')
  await click('提供方')
  await click('添加自定义接口', true)
  await fill('input[placeholder="https://api.example.com/v1"]', mockUrl)
  await fill('input[type="password"]', 'smoke-key')
  await click('拉取模型列表')
  await waitText('已从端点拉取')
  await click('测试连通性')
  await waitText('模型已响应')
  await click('同步并保存')
  await until(() => evaluate('window.zEngine.providers.catalog().then(({ models }) => models.length === 1)'), 'saved provider')
  assert.deepEqual(events.slice(0, 2), ['models', 'probe'])
  const configLocation = path.join(home, '.zcode', 'config.json')
  const savedConfig = await readFile(configLocation, 'utf8')
  assert.doesNotMatch(savedConfig, /smoke-key|"apiKey"/)
  assert.ok(Object.values(JSON.parse(savedConfig).providers).some(({ credential }) => credential?.version === 1))

  await verifyGitHubDesktop(github, { call, onProtocol, evaluate, until, click, fill, waitText })
  console.log('Packaged GitHub checks passed: CLI, macOS Keychain, profile/avatar, repository links, and project switching.')

  // Seed the disposable app profile with a fixture project, then exercise the normal composer.
  await evaluate(`localStorage.setItem('zcode.desktop.user-projects.v1', JSON.stringify([${JSON.stringify({
    id: `project:${project}`, path: project, name: 'Smoke workspace', branch: '',
  })}]))`)
  await call('Page.reload', {})
  await waitText('Smoke workspace')
  await until(() => evaluate("Boolean(document.querySelector('textarea'))"), 'composer')
  await clickElement('button[aria-haspopup="dialog"][aria-label="选择模型"]')
  await until(() => evaluate(`[...document.querySelectorAll('img[data-provider-mark]')]
    .some((image) => image.dataset.providerMark === 'deepseek' && image.complete && image.naturalWidth > 0)`), 'packaged model brand logo')
  await clickElement('button[aria-haspopup="dialog"][aria-label="选择模型"]')
  await fill('textarea', 'Keep this')
  await key('Enter', 8)
  assert.equal(await evaluate("document.querySelector('textarea').value"), 'Keep this\n')
  assert.equal(await evaluate('window.zEngine.session.list().then((list) => list.length)'), 0)
  await evaluate(`(() => {
    const field = document.querySelector('textarea')
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '中' }))
    field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', isComposing: true }))
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中' }))
  })()`)
  assert.equal(await evaluate('window.zEngine.session.list().then((list) => list.length)'), 0)

  const instruction = 'Edit the sample. Report: before  after.' + ' Verify the change and preserve the exact error details from the attached log.'.repeat(4)
  await fill('textarea', instruction + ' @smpl')
  await until(() => evaluate(`[...document.querySelectorAll('[role="option"]')].some((option) => option.textContent.includes('sample.txt'))`), 'fuzzy file match')
  const initialOption = await evaluate(`document.querySelector('[role="option"][aria-selected="true"]').textContent`)
  await key('ArrowDown')
  assert.notEqual(await evaluate(`document.querySelector('[role="option"][aria-selected="true"]').textContent`), initialOption)
  await key('ArrowUp')
  await key('Enter')
  await waitText('@ sample.txt')
  assert.equal(await evaluate('window.zEngine.session.list().then((list) => list.length)'), 0)
  const offset = instruction.indexOf('  after') + 1
  const pastedVerbatim = await evaluate(`(() => {
    const field = document.querySelector('textarea')
    field.setSelectionRange(${offset}, ${offset})
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', ${JSON.stringify(pasted)})
    const cancelled = !field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    return cancelled && clipboardData.getData('text/plain')
  })()`)
  assert.equal(pastedVerbatim, pasted)
  await waitText('粘贴文本 · 14 行')
  assert.equal((await evaluate("document.querySelector('textarea').value")).trimEnd(), instruction)
  await click('粘贴文本 · 14 行')
  await until(() => evaluate(`document.querySelector('[aria-label="编辑粘贴文本"]')?.value.includes('log 14')`), 'editable paste preview')
  await click('取消')
  await until(() => evaluate(`!document.querySelector('[role="dialog"]')`), 'closed paste preview')
  await evaluate(`document.querySelector('textarea').focus()`)
  await key('Enter')
  await waitText('思考与执行中')
  assert.equal(await activity(), 'false')
  assert.equal(await evaluate("document.body.innerText.includes('Inspecting the sample')"), false)
  await until(() => evaluate(`/[1-9]\\d* 秒/.test(document.querySelector('button[data-turn-activity]').textContent)`), 'live turn timer')
  await toggleActivity()
  await waitText('Inspecting the sample')
  assert.equal((await evaluate(`getComputedStyle([...document.querySelectorAll('article div')].find((node) =>
    node.textContent === 'Inspecting the sample' && node.className.includes('italic'))).fontStyle`)), 'italic')
  assert.match(requests.at(-1)[0].content, /Reply style: concise/)
  assert.match(requests.at(-1)[0].content, /Do not narrate, announce, or comment on tool calls/)
  assert.ok(releaseExplore)
  assert.match(requests.at(-1).at(-1).content, /Workspace file "sample.txt"\noriginal/)
  assert.ok(requests.at(-1).at(-1).content.startsWith(instruction.slice(0, offset) + pasted + instruction.slice(offset)))
  releaseExplore()
  await waitText('需要权限确认')
  await waitText('+updated')
  assert.equal(await readFile(path.join(project, 'sample.txt'), 'utf8'), 'original\n')
  await click('允许')
  await until(() => evaluate(`[...document.querySelectorAll('button')].some((button) =>
    button.textContent.trim() === '允许' && button.closest('.border-line-strong')?.innerText.includes('verified sample'))`), 'command approval')
  await click('允许')
  await waitText('正在运行命令…')
  await until(() => evaluate(`[...document.querySelectorAll('pre[aria-label="终端日志"]')].some((node) =>
    node.textContent.includes('verified sample'))`), 'live command log')
  await waitText('Sample updated.')
  assert.equal(await readFile(path.join(project, 'sample.txt'), 'utf8'), 'updated\n')
  await until(() => evaluate(`document.querySelectorAll('button[data-turn-activity]').length === 1 &&
    document.querySelector('button[data-turn-activity]').getAttribute('aria-expanded') === 'false' &&
    !document.querySelector('pre[aria-label="终端日志"]') &&
    !document.body.innerText.includes('Fixture intermediate narration.')`), 'finished activity collapsed into a single row')
  assert.match(await evaluate("document.querySelector('button[data-turn-activity]').textContent"), /^用时 \d+(?: 分 \d+)? 秒$/)
  await waitText('20 Token')
  await toggleActivity()
  await waitText('已思考')
  await waitText('已探索')
  await waitText('1 个文件')
  await waitText('1 次搜索')
  await waitText('读取 sample.txt')
  await waitText('Fixture intermediate narration.')
  await waitText('+updated')
  await waitText('退出码 0')
  const fileLink = `document.querySelector('button[aria-label="在默认编辑器中打开 sample.txt:1"]')`
  assert.match(await evaluate(`${fileLink}.textContent`), /sample\.txt\s*（第 1 行）/)
  assert.equal(await evaluate(`Boolean(${fileLink}.querySelector('svg'))`), true)
  await click('在默认编辑器中打开 sample.txt:1')
  await until(() => readFile(editorArgs, 'utf8').catch(() => false), 'default editor invocation')
  assert.deepEqual((await readFile(editorArgs, 'utf8')).trimEnd().split('\n'), ['--goto', `${project}/sample.txt:1`])

  await toggleActivity()
  await focusMessage()
  const darkBubble = await expectContrast('dark')
  assert.ok(darkBubble.height >= 64, 'long text with attachments wraps within the bubble')
  assert.ok(darkBubble.width > darkBubble.maxWidth * 0.88, 'long bubble reaches its width limit')
  await snapshot('dark')
  await click('打开设置')
  await click('外观')
  await click('白天')
  await click('返回')
  await focusMessage()
  assert.equal(await evaluate("document.documentElement.dataset.theme"), 'light')
  const lightBubble = await expectContrast('light')
  assert.notEqual(lightBubble.color, darkBubble.color)
  await snapshot('light')
  await click('打开设置')
  await click('外观')
  await waitText('用户聊天气泡颜色')
  const previewColor = () => evaluate("getComputedStyle(document.querySelector('.chat-user-bubble')).backgroundColor")
  const colors = new Set()
  for (const preset of ['跟随强调色', '柔绿', '晴蓝', '柔和灰']) {
    await click(preset)
    colors.add(await previewColor())
  }
  assert.equal(colors.size, 4)
  await fill('input[type="color"][aria-label="自定义用户气泡颜色"]', '#ffba52')
  await until(() => evaluate(`JSON.parse(localStorage.getItem('zcode.desktop.preferences.v1')).userBubbleCustomColor === '#FFBA52'`), 'custom chat bubble tint persists')
  await fill('input[type="range"][aria-label="窗口背景透明度"]', '78')
  await click('毛玻璃模糊（Vibrancy）')
  await click('跟随系统')
  await click('返回')
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await until(() => evaluate("document.documentElement.dataset.theme === 'dark'"), 'system theme follows dark')
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
  await until(() => evaluate("document.documentElement.dataset.theme === 'light'"), 'system theme follows light')
  await focusMessage()
  const theme = await evaluate(`(() => {
    const prefs = JSON.parse(localStorage.getItem('zcode.desktop.preferences.v1'))
    return [prefs.themeMode, prefs.vibrancy, document.documentElement.style.getPropertyValue('--bg-opacity'), document.documentElement.dataset.theme]
  })()`)
  assert.deepEqual(theme, ['system', true, '0.78', 'light'])
  const glassBubble = await expectContrast('glass')
  assert.notEqual(glassBubble.color, lightBubble.color)
  await snapshot('glass')
  const activityTop = () => evaluate("document.querySelector('button[data-turn-activity]').getBoundingClientRect().top")
  const collapsedTop = await activityTop()
  await toggleActivity()
  await waitText('+updated')
  await delay(400)
  assert.ok(Math.abs(await activityTop() - collapsedTop) <= 2, 'opening activity keeps its toggle in view')
  await snapshot('glass-activity')
  await toggleActivity()
  console.log('Chat contrast ratios:', JSON.stringify({ dark: darkBubble, light: lightBubble, glass: glassBubble }))
  await click('撤回本轮修改')
  await click('确认撤回')
  await waitText('已恢复本轮快照')
  assert.equal(await readFile(path.join(project, 'sample.txt'), 'utf8'), 'original\n')

  await click('打开设置')
  await click('通用')
  await click('详细')
  await click('返回')
  await fill('textarea', '继续')
  await key('Enter')
  await waitText('Received 继续.')
  assert.match(requests.at(-1)[0].content, /Reply style: detailed/)
  const shortBubble = await measureBubble(-1)
  assert.ok(shortBubble.width < 100 && Math.abs(shortBubble.offset) <= 1, 'short bubble is compact and right-aligned')
  await snapshot('short-bubble')

  await focusMessage()
  const hover = await evaluate(`(() => {
    const { x, y, width, height } = document.querySelector('article[aria-label="你"]').getBoundingClientRect()
    return { x: x + width / 2, y: y + height / 2 }
  })()`)
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover })
  await until(() => evaluate(`(() => {
    const bubble = document.querySelector('article[aria-label="你"]')
    const actions = bubble.querySelector('button[aria-label="编辑重发"]').parentElement
    return Number(getComputedStyle(actions).opacity) === 1 &&
      actions.getBoundingClientRect().top >= bubble.getBoundingClientRect().bottom - 1
  })()`), 'message actions appear below the hovered bubble')
  await evaluate(`navigator.clipboard.writeText = async (text) => { window.smokeCopiedPrompt = text }`)
  await click('复制指令')
  assert.ok((await evaluate('window.smokeCopiedPrompt')).includes(pasted))
  await fill('textarea', 'Keep unsent work')
  await click('编辑重发')
  await until(() => evaluate(`document.querySelector('textarea')?.value.startsWith('Edit the sample')`), 'historical draft text')
  await waitText('正在编辑历史指令')
  await click('取消编辑')
  assert.equal(await evaluate("document.querySelector('textarea').value"), 'Keep unsent work')

  await fill('textarea', 'Run a failing check')
  await key('Enter')
  await click('允许')
  await waitText('Check reported a failure.')
  assert.equal(await activity(), 'false')
  await toggleActivity()
  await until(() => evaluate(`[...document.querySelectorAll('pre[aria-label="终端日志"]')].some((log) =>
    log.textContent === 'fixture-failure')`), 'automatically revealed command error output')
  await waitText('退出码 7')

  await fill('textarea', 'Hold first')
  await key('Enter')
  await until(() => Boolean(releaseHeld), 'first request remains active')
  await waitText('思考与执行中')
  for (const text of ['Second original', 'Move first', 'Discard me']) {
    await fill('textarea', text)
    await key('Enter')
  }
  await clickQueue('Move first', '插队为下一条')
  await clickQueue('Discard me', '取消待发送指令')
  await fill('textarea', 'Keep this draft')
  await clickQueue('Second original', '编辑待发送指令')
  assert.equal(await evaluate("document.querySelector('textarea').value"), 'Second original')
  await fill('textarea', 'Second revised')
  await key('Enter')
  assert.equal(await evaluate("document.querySelector('textarea').value"), 'Keep this draft')
  assert.ok(releaseHeld)
  releaseHeld()
  await waitText('Received Move first.')
  await waitText('Received Second revised.')
  assert.ok(events.indexOf('Move first') >= 0)
  assert.ok(events.indexOf('Move first') < events.indexOf('Second revised'))
  assert.ok(!events.includes('Second original') && !events.includes('Discard me'))

  await fill('textarea', 'Stop this reply')
  await key('Enter')
  await until(() => events.includes('streaming'), 'active HTTP stream')
  await toggleActivity()
  await waitText('Still thinking')
  await fill('textarea', 'After stopping')
  await key('Enter')
  await evaluate(`(() => {
    window.smokeFrameLengths = []
    window.smokeFrameObserver = new MutationObserver(() => {
      const paragraph = [...document.querySelectorAll('article p')].find((node) => node.textContent.startsWith('Frame: '))
      if (paragraph) window.smokeFrameLengths.push(paragraph.textContent.length)
    })
    window.smokeFrameObserver.observe(document.body, { subtree: true, childList: true, characterData: true })
  })()`)
  publishStopText()
  await until(() => evaluate(`window.smokeFrameLengths.some((length) => length > 0 && length < ${streamed.length})`), 'text advanced across animation frames')
  await click('停止生成')
  await evaluate('window.smokeFrameObserver.disconnect()')
  await waitText('已停止生成')
  await waitText(streamed)
  await waitText('队列已暂停')
  await until(() => events.includes('stream closed'), 'closed HTTP stream')
  assert.ok(!events.includes('After stopping'))
  await click('继续发送')
  await waitText('Received After stopping.')
  await click('打开设置')
  await click('通用')
  await click('English')
  await click('Concise')
  await click('Back')
  await waitText('Took ')
  await toggleActivity(0)
  await waitText('Thought for')
  await waitText('Explored')
  await waitText('Pasted text · 14 lines')
  await click('Open settings')
  await click('General')
  await click('简体中文')
  await click('返回')
  const budgetField = 'input[aria-label="单轮模型请求上限"]'
  const openBudget = async (value) => {
    await click('打开设置')
    await click('数据与引擎')
    await until(() => evaluate(`document.querySelector(${JSON.stringify(budgetField)})?.value === '${value}'`), 'persisted request limit')
  }
  const saveBudget = async (value) => {
    await fill(budgetField, String(value))
    await click('保存')
    await waitText('请求上限已保存')
    assert.equal((await evaluate('window.zEngine.data.info()')).maxRounds, value)
  }
  await openBudget(100)
  await saveBudget(2)
  await click('返回')
  const budgetStart = requests.length
  await fill('textarea', 'Read with the saved budget')
  await key('Enter')
  await waitText('Read finished within the budget.')
  await waitText('本轮达到 2 次模型请求上限')
  assert.equal(requests.length - budgetStart, 2)
  assert.equal(advertised.at(-1), undefined)
  assert.match(requests.at(-1).at(-1).content, /original/)
  await openBudget(2)
  await saveBudget(100)
  await click('返回')
  const contextLabel = () => evaluate("document.querySelector('[data-context-remaining]')?.textContent")
  const beforeDraftContext = await contextLabel()
  await fill('textarea', '实验记录说明了服务部署过程。这个段落有原始事实和格式，请保留实验名称和结果。只输出改写后的正文')
  assert.notEqual(await contextLabel(), beforeDraftContext)
  await key('Enter')
  await waitText('保持原意，保留')
  assert.equal(advertised.at(-1), undefined)
  assert.match(requests.at(-1)[0].content, /return only the finished rewritten text/)
  const copiedSelection = await evaluate(`(() => {
    const content = [...document.querySelectorAll('[data-answer-copy]')].at(-1)
    const range = document.createRange()
    range.selectNodeContents(content)
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    const clipboardData = new DataTransfer()
    const automaticallyCopied = document.dispatchEvent(new ClipboardEvent('copy', { clipboardData, cancelable: true, bubbles: true }))
    selection.removeAllRanges()
    return { automaticallyCopied, types: Array.from(clipboardData.types), text: clipboardData.getData('text/plain') }
  })()`)
  assert.equal(copiedSelection.automaticallyCopied, false)
  assert.deepEqual(copiedSelection.types, ['text/plain'])
  assert.match(copiedSelection.text, /保持原意/)
  const [{ id }] = await evaluate('window.zEngine.session.list()')
  await openSessionMenu()
  await click('重命名')
  await fill('[role="dialog"] input[aria-label="重命名"]', 'Smoke renamed')
  await click('保存')
  await waitText('Smoke renamed')
  await until(() => evaluate('!document.querySelector("[role=dialog]")'), 'rename dialog closed')
  await openSessionMenu()
  await click('置顶')
  await until(() => evaluate('window.zEngine.session.list().then(([item]) => item?.title === "Smoke renamed" && item.pinned)'), 'pin persisted')
  await openSessionMenu()
  await click('复制对话')
  await waitText('已复制对话')
  assert.match(await evaluate('window.smokeCopiedPrompt'), /# Smoke renamed/)
  await openSessionMenu()
  await click('取消置顶')
  await until(() => evaluate('window.zEngine.session.list().then(([item]) => item && !item.pinned)'), 'unpin persisted')
  await openSessionMenu()
  await click('删除对话')
  await click('彻底删除')
  await until(() => evaluate('window.zEngine.session.list().then((list) => list.length === 0)'), 'deleted session')
  await assert.rejects(stat(path.join(home, '.zcode', 'sessions', `${id}.json`)), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(home, '.zcode', 'checkpoints', id)), { code: 'ENOENT' })
  await assert.rejects(stat(path.join(home, '.zcode', 'command-logs', id)), { code: 'ENOENT' })
  await click('打开设置')
  await click('数据与引擎')
  await waitText('今日 Token 总量')
  await waitText('token-usage.jsonl')
  await waitText('macOS Seatbelt')
  assert.equal((await evaluate('window.zEngine.data.info()')).summary.today.totalTokens, usageTotal)
  await click('MCP 与技能')
  await waitText('尚未配置 MCP 服务')
  await click('添加 MCP 服务')
  await click('粘贴 JSON')
  await fill('section[role="dialog"] textarea', JSON.stringify({ mcpServers: { smoke: { command: process.execPath, args: [mcpFixture], cwd: process.cwd() } } }))
  await click('解析并保存')
  await click('2 个工具')
  await waitText('Inspect fixture state.')
  assert.equal(await evaluate('window.zEngine.ecosystem.mcp.list().then(({ servers }) => servers[0].status)'), 'online')
  await click('启用 smoke')
  await waitText('已停用')
  await click('启用 smoke')
  await until(() => evaluate('window.zEngine.ecosystem.mcp.list().then(({ servers }) => servers[0].status === "online")'), 'enabled MCP service')
  await click('重连 smoke')
  await until(() => evaluate('window.zEngine.ecosystem.mcp.list().then(({ servers }) => servers[0].status === "online")'), 'reconnected MCP service')
  await snapshot('extensions-glass')
  await click('外观')
  await click('夜晚')
  await click('MCP 与技能')
  await waitText('2 个工具')
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'dark')
  await snapshot('extensions-dark')
  await click('外观')
  await click('白天')
  await click('MCP 与技能')
  await waitText('2 个工具')
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'light')
  await snapshot('extensions-light')

  await click('技能')
  await waitText('全局技能')
  await click('新建技能')
  await fill('section[role="dialog"] input[placeholder="code-review"]', 'smoke-skill')
  await fill('section[role="dialog"] textarea[rows="2"]', 'Smoke fixture skill')
  await fill('section[role="dialog"] textarea[rows="7"]', 'Fixture-only instructions')
  await click('保存')
  await until(() => evaluate(`!document.querySelector('section[role="dialog"]')`), 'closed skill creation form')
  const installed = (checked) => evaluate(`document.querySelector('[aria-label="启用技能 smoke-skill"]')?.getAttribute('aria-checked') === '${checked}'`)
  await click('启用技能 smoke-skill')
  await until(() => installed(false), 'disabled skill')
  await click('启用技能 smoke-skill')
  await until(() => installed(true), 'enabled skill')
  await click('查看 smoke-skill')
  await until(() => evaluate(`document.querySelector('section[role="dialog"] pre')?.textContent.includes('Fixture-only instructions')`), 'skill preview')
  await clickElement('section[role="dialog"] button[aria-label="关闭"]')
  await until(() => evaluate(`!document.querySelector('section[role="dialog"]')`), 'closed skill preview')
  await click('钩子')
  await click('添加钩子')
  await evaluate(`(() => {
    const node = document.querySelector('section[role="dialog"] select')
    node.value = 'turn_finish'
    node.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await fill('section[role="dialog"] textarea', 'printf "%s" "$ZCODE_TURN_STATUS" > hook-finish-smoke')
  await click('保存')
  await until(() => evaluate(`!document.querySelector('section[role="dialog"]')`), 'closed hook form')
  await waitText('hook-finish-smoke')
  await click('返回')

  await fill('textarea', 'Use a skill /smsk')
  await until(() => evaluate(`document.querySelector('[role="option"][aria-selected="true"]')?.textContent.includes('smoke-skill')`), 'fuzzy skill suggestion')
  await clickElement('[role="option"][aria-selected="true"]')
  await until(() => evaluate(`!!document.querySelector('button[aria-label*="smoke-skill"]')`), 'attached skill pill')
  await key('Enter')
  await waitText('Skill loaded.')
  assert.match(requests.at(-1)[0].content, /smoke-skill.*Smoke fixture skill/)
  assert.match(requests.at(-1).at(-1).content, /User-selected skill "smoke-skill"[\s\S]*Fixture-only instructions/)
  assert.equal(await until(() => readFile(path.join(project, 'hook-finish-smoke'), 'utf8').catch(() => false), 'run completion hook'), 'completed')
  assert.equal(await evaluate('window.zEngine.session.list().then(async ([session]) => (await window.zEngine.session.get(session.id)).messages[0].skills[0].name)'), 'smoke-skill')
  await fill('textarea', 'Call the extension')
  await key('Enter')
  await waitText('smoke 请求调用工具 update')
  await waitText('desktop-test')
  await click('允许')
  await waitText('Extension finished.')
  assert.equal(requests.at(-1).at(-1).content, 'fixture:update:desktop-test')
  assert.ok(advertised.at(-2).some(({ function: entry }) => entry.name === 'mcp__smoke__update'))
  await click('打开设置')
  await click('通用')
  await click('English')
  await click('MCP & skills')
  await waitText('MCP plugins')
  await click('Hooks')
  await waitText('Recent runs')
  await waitText('Passed')
  await click('MCP plugins')
  await click('Remove smoke')
  await click('Remove')
  await waitText('No MCP servers configured')
  await click('Providers')
  await click('Remove DeepSeek')
  await click('Confirm provider removal')
  await waitText('Restore the DeepSeek preset')
  await click('Restore the DeepSeek preset')
  await clickElement('button[aria-label^="Remove 自定义"], button[aria-label^="Remove Custom"]')
  await click('Confirm provider removal')
  await until(() => evaluate('window.zEngine.providers.catalog().then(({ models }) => models.length === 0)'), 'removed provider models')
  if (process.env.ZCODE_SMOKE_SCREENSHOT) {
    const screenshot = await call('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await writeFile(process.env.ZCODE_SMOKE_SCREENSHOT, Buffer.from(screenshot.data, 'base64'))
  }
  socket.close()
  await stopDesktop()
  const oldConfig = JSON.parse(await readFile(configLocation, 'utf8'))
  oldConfig.providers.legacy = { name: 'Legacy provider', apiKey: 'smoke-key', settings: { baseURL: mockUrl }, models: { 'smoke-model': {} } }
  await writeFile(configLocation, JSON.stringify(oldConfig), { mode: 0o600 })
  child = startDesktop()
  socket = await connectPage()
  socket.addEventListener('message', onMessage)
  await waitText('Z Engine v2.0')
  const encrypted = await until(async () => {
    const provider = JSON.parse(await readFile(configLocation, 'utf8')).providers.legacy
    return provider?.credential ? provider : undefined
  }, 'legacy provider credential migrated')
  assert.equal(encrypted.apiKey, undefined)
  assert.equal(encrypted.credential.version, 1)
  socket.close()
  await stopDesktop()
  child = startDesktop()
  socket = await connectPage()
  socket.addEventListener('message', onMessage)
  await waitText('Z Engine v2.0')
  const probe = await evaluate(`window.zEngine.providers.probe(${JSON.stringify({ mode: 'models', providerId: 'legacy', baseUrl: mockUrl, language: 'en-US' })})`)
  assert.deepEqual(probe.models, ['smoke-model'])
  console.log('Packaged provider credentials passed Keychain migration and decryption across a full restart.')
  console.log('Packaged ZXA code passed request budget and chat recap, keyboard, paste, file links, chat bubbles, collapsed activity, reply style, editor, approvals, queue, rollback, stop, themes, deletion, usage, GitHub and MCP/Skills/Hooks checks.')
} catch (error) {
  console.error('Mock events:', events, 'model requests:', requests.length)
  throw error
} finally {
  socket?.close()
  await stopDesktop()
  mock.closeAllConnections()
  mock.close()
  try { await github.close() }
  finally { await rm(home, { recursive: true, force: true }) }
}
