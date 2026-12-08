import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { complete } from '../dist-electron/core/provider.js'

const fakeKey = ['private', 'fixture', 'key', 'abcdef'].join('-')
const input = () => ({ connection: { baseURL: 'https://example.test/v1', apiKey: fakeKey },
  model: 'test', messages: [{ role: 'user', content: 'Test' }], signal: new AbortController().signal, retryBaseMs: 10 })
const frame = (data) => `data: ${JSON.stringify(data)}\n\n`
const delta = (data) => frame({ choices: [{ delta: data }] })
const done = 'data: [DONE]\n\n'
const ok = () => new Response(delta({ content: 'ok' }) + done)
function disconnected(frames) {
  let sent = false
  return new Response(new ReadableStream({ pull(controller) {
    if (sent) controller.error(Object.assign(new Error('socket disconnected'), { code: 'ECONNRESET' }))
    else {
      sent = true
      controller.enqueue(new TextEncoder().encode(frames))
    }
  } }))
}

// Exercise the first-packet timeout and the real HTTP dispatcher rather than a fetch stub.
test('a zombie connection is aborted without cancelling the turn; retry uses a clean socket', async (t) => {
  const requests = []
  const server = createServer((request, response) => {
    requests.push({ socket: request.socket, connection: request.headers.connection })
    request.resume()
    if (requests.length === 1) return
    response.end(delta({ content: 'recovered' }) + done)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const opts = input()
  const retries = []
  const result = await complete({ ...opts, connection: { baseURL: `http://127.0.0.1:${server.address().port}` }, idleTimeoutMs: 250,
    onRetry: (info) => retries.push(info) })
  assert.equal(result.text, 'recovered')
  assert.equal(opts.signal.aborted, false)
  assert.equal(requests.length, 2)
  assert.notEqual(requests[0].socket, requests[1].socket)
  assert.notEqual(requests[0].connection, 'close')
  assert.equal(requests[1].connection, 'close')
  assert.equal(retries[0].reason, 'IDLE_TIMEOUT')
})

test('Cloudflare and relay failures trigger a new connection and respect Retry-After', async () => {
  const statuses = [522, 524, 529]
  const headers = []
  const retries = []
  let reconnected = 0
  assert.equal((await complete({ ...input(), fetcher: async (_url, request) => {
    headers.push(new Headers(request.headers).get('Connection'))
    const status = statuses.shift()
    return status ? new Response('', { status, headers: { 'Retry-After': '0' } }) : ok()
  }, onRetry: (info) => retries.push(info), onReconnect: () => { reconnected++ } })).text, 'ok')
  assert.deepEqual(headers, [null, 'close', 'close', 'close'])
  assert.deepEqual(retries.map(({ attempt, maxRetries, delayMs, reason }) => [attempt, maxRetries, delayMs, reason]),
    [[1, 5, 0, 'HTTP 522'], [2, 5, 0, 'HTTP 524'], [3, 5, 0, 'HTTP 529']])
  assert.equal(reconnected, 1)
})

test('interrupted thinking and tool fragments are discarded before the step restarts', async () => {
  for (const fragment of ['', delta({ tool_calls: [{ index: 0, id: 'incomplete', function: { name: 'read_file', arguments: '{' } }] })]) {
    const seen = []
    const resets = []
    let requests = 0
    const opts = input()
    const result = await complete({ ...opts, fetcher: async (_url, request) => {
      assert.deepEqual(JSON.parse(request.body).messages, opts.messages)
      return requests++ ? ok() : disconnected(delta({ reasoning_content: 'stale' }) + fragment)
    }, onDelta: (kind, value) => seen.push([kind, value]), onAttemptReset: (keepText) => { resets.push(keepText); seen.length = 0 } })
    assert.deepEqual(resets, [false])
    assert.deepEqual(seen, [['text', 'ok']])
    assert.deepEqual(result.toolCalls, [])
    assert.equal(result.reasoning, '')
  }
})

test('partial final text auto-continues twice without repeated text or tool calls', async () => {
  const requests = []
  const chunks = []
  const result = await complete({ ...input(), tools: [{ type: 'function', function: { name: 'read_file', description: '', parameters: {} } }],
    fetcher: async (_url, request) => {
      requests.push(JSON.parse(request.body))
      if (requests.length === 1) return disconnected(delta({ content: 'One sentence.' }))
      if (requests.length === 2) return new Response(delta({ content: 'One sentence. Next sentence.' }))
      return new Response(delta({ content: 'Next sentence. The end.' }) + done)
    }, onDelta: (_kind, value) => chunks.push(value) })
  assert.equal(result.text, 'One sentence. Next sentence. The end.')
  assert.equal(chunks.join(''), result.text)
  assert.equal(requests.length, 3)
  assert.ok(requests[0].tools)
  assert.equal(requests[1].messages.at(-2).content, 'One sentence.')
  assert.equal(requests[2].messages.at(-2).content, 'One sentence. Next sentence.')
  assert.equal(requests[2].tools, undefined)
})

test('automatic continuation stops after two attempts without losing newly received text', async () => {
  const chunks = []
  let requests = 0
  await assert.rejects(complete({ ...input(), fetcher: async () => {
    const content = ['First section.', ' Second section.', ' Third section.'][requests++]
    return disconnected(delta({ content }))
  }, onDelta: (_kind, value) => chunks.push(value) }), (error) => error.details.code === 'network')
  assert.equal(requests, 3)
  assert.equal(chunks.join(''), 'First section. Second section. Third section.')
})

test('SSE ignores dirty frames and retries embedded 5xx, rate-limit and overloaded errors', async () => {
  const errors = [{ status_code: 502 }, { code: 'rate_limit_exceeded' }, { message: 'engine overloaded' }, { status: 507 }]
  const retries = []
  const result = await complete({ ...input(), fetcher: async () => {
    const error = errors.shift()
    return error ? new Response(frame({ error }), { headers: { 'Retry-After': '0' } })
      : new Response(': heartbeat\n\ndata:\n\ndata: {broken}\n\n' + delta({ content: 'ok' }) + done)
  }, onRetry: (info) => retries.push(info.reason) })
  assert.equal(result.text, 'ok')
  assert.deepEqual(retries, ['HTTP 502', 'provider-transient', 'provider-transient', 'HTTP 507'])
  await assert.rejects(complete({ ...input(), fetcher: async () => new Response('data: {broken}\n\n' + done) }),
    (error) => error.details.code === 'protocol')
})

test('retry notifications and provider failures redact credentials and respect user cancellation', async () => {
  const opts = input()
  const retries = []
  const bearer = ['private', 'bearer', 'value'].join('-')
  const raw = () => new TypeError(`ECONNRESET ${opts.connection.apiKey} Authorization: ${'Bearer'} ${bearer} refresh_token=private-refresh-value`)
  const assertSafe = (value) => assert.doesNotMatch(JSON.stringify(value), /private-fixture|private-bearer|private-refresh/)
  await assert.rejects(complete({ ...opts, maxRetries: 1, fetcher: async () => { throw raw() }, onRetry: (info) => retries.push(info) }), (error) => {
    assertSafe(error.details)
    return error.details.code === 'network'
  })
  assert.equal(retries.length, 1)
  assert.match(retries[0].reason, /ECONNRESET/)
  assertSafe(retries[0])
  const abort = new AbortController()
  let requests = 0
  await assert.rejects(complete({ ...opts, signal: abort.signal, fetcher: async () => { requests++; throw raw() },
    onRetry: () => abort.abort() }), (error) => error.details.code === 'aborted')
  assert.equal(requests, 1)
})

test('unsupported max and xhigh values downgrade individually, retaining custom mappings', async () => {
  for (const custom of [false, true]) {
    const opts = input()
    const key = custom ? 'custom_effort' : 'reasoning_effort'
    const values = custom ? { max: '1000', xhigh: '500', high: '250' } : { max: 'max', xhigh: 'xhigh', high: 'high' }
    if (custom) opts.connection.reasoning = { parameter: key, values }
    const efforts = []
    assert.equal((await complete({ ...opts, thinking: 'max', fetcher: async (_url, request) => {
      const effort = JSON.parse(request.body)[key]
      efforts.push(effort)
      if (effort === values.max) return new Response(`Invalid enum for ${key}: ${effort}`, { status: 400 })
      if (effort === values.xhigh) return Response.json({ error: { message: `Value ${effort} is not supported`, ...(custom ? { param: key } : {}) } }, { status: 422 })
      return ok()
    } })).text, 'ok')
    assert.deepEqual(efforts, [values.max, values.xhigh, values.high])
  }
})

test('HTTP/2 reset indicators in both SSE errors and transport failures reconnect without stale tools', async () => {
  for (const [label, transport] of [
    ['stream was reset: INTERNAL_ERROR', true], ['RST_STREAM', false], ['GOAWAY', false], ['server_error', false],
  ]) {
    for (const protocol of ['chat-completions', 'responses']) {
      const native = protocol === 'responses'
      const stale = native ? frame({ type: 'response.output_item.added', output_index: 0,
        item: { type: 'function_call', call_id: 'stale', name: 'read_file', arguments: '' },
      }) : delta({ tool_calls: [{ index: 0, id: 'stale', function: { name: 'read_file', arguments: '{' } }] })
      const recovered = native ? frame({ type: 'response.completed', response: { output: [
        { type: 'message', content: [{ type: 'output_text', text: 'recovered' }] },
      ] } }) : delta({ content: 'recovered' }) + done
      const retries = []
      const opts = input()
      let count = 0
      const result = await complete({ ...opts, connection: { ...opts.connection, protocol },
        onRetry: (entry) => retries.push(entry),
        fetcher: async () => {
          if (count++) return new Response(recovered, { headers: { 'content-type': 'text/event-stream' } })
          if (!transport) return new Response(stale + frame(native ? { type: 'error', code: label } : { error: { code: label } }))
          let pushed = false
          return new Response(new ReadableStream({
            pull(controller) {
              if (pushed) controller.error(new Error(label))
              else { pushed = true; controller.enqueue(new TextEncoder().encode(stale)) }
            },
          }))
        },
      })
      assert.equal(count, 2)
      assert.equal(retries.length, 1)
      assert.equal(result.text, 'recovered')
      assert.deepEqual(result.toolCalls, [])
    }
  }
})
