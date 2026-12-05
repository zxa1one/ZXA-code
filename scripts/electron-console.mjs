const cdpBase = process.env.ZCODE_CDP_URL || 'http://127.0.0.1:9222'
const durationMs = Number(process.env.ZCODE_CONSOLE_MS || 9000)

const targets = await fetch(`${cdpBase}/json`).then((response) => response.json())
const page = targets.find((target) => target.type === 'page')
if (!page) {
  console.error(`No page target found at ${cdpBase}`)
  process.exit(1)
}

const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})

let nextId = 1
const pending = new Map()
const events = []

socket.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data))
  if (message.id) {
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    if (message.error) entry.reject(new Error(message.error.message))
    else entry.resolve(message.result)
    return
  }

  if (message.method === 'Runtime.exceptionThrown') {
    const details = message.params.exceptionDetails
    events.push({
      kind: 'exception',
      text:
        details.exception?.description ||
        details.text ||
        'Unknown exception',
    })
  }

  if (message.method === 'Runtime.consoleAPICalled') {
    events.push({
      kind: `console.${message.params.type}`,
      text: message.params.args
        .map((arg) => arg.value ?? arg.description ?? arg.type)
        .join(' '),
    })
  }

  if (message.method === 'Log.entryAdded') {
    const entry = message.params.entry
    events.push({
      kind: `log.${entry.level}`,
      text: `${entry.source}: ${entry.text}`,
    })
  }
})

function call(method, params = {}) {
  const id = nextId
  nextId += 1
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

await call('Runtime.enable')
await call('Log.enable')
await call('Page.enable')
await call('Page.reload', { ignoreCache: true })
await new Promise((resolve) => setTimeout(resolve, durationMs))

const result = await call('Runtime.evaluate', {
  expression: `({
    text: document.body.innerText.slice(-1400),
    engineNotice: document.body.innerText.includes('无法') || document.body.innerText.includes('失败'),
    modelButton: document.querySelector('[aria-label="选择模型"]')?.innerText ?? null,
  })`,
  returnByValue: true,
})
socket.close()

console.log(JSON.stringify({ events, state: result.result.value }, null, 2))