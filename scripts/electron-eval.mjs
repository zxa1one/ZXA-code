const cdpBase = process.env.ZCODE_CDP_URL || 'http://127.0.0.1:9222'
const expression = process.argv.slice(2).join(' ')

if (!expression) {
  console.error('Usage: node scripts/electron-eval.mjs "<javascript expression>"')
  process.exit(1)
}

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

const result = await new Promise((resolve, reject) => {
  const id = 1
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id !== id) return
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  })
  socket.send(
    JSON.stringify({
      id,
      method: 'Runtime.evaluate',
      params: {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      },
    }),
  )
})

socket.close()

if (result.exceptionDetails) {
  console.error(
    result.exceptionDetails.exception?.description ||
      result.exceptionDetails.text ||
      'Evaluation failed',
  )
  process.exit(1)
}

console.log(JSON.stringify(result.result.value, null, 2))