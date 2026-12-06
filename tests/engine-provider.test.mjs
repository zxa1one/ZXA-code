import assert from 'node:assert/strict'
import test from 'node:test'
import { complete, endpoint, modelsFor } from '../dist-electron/core/provider.js'

const input = {
  connection: { baseURL: 'https://example.test/compatible/v1', apiKey: 'fake' },
  model: 'example',
  messages: [{ role: 'user', content: 'Test' }],
}
const event = (obj) => `data: ${JSON.stringify(obj)}\r\n\r\n`
const chunk = (delta) => ({ choices: [{ index: 0, delta }] })
const done = 'data: [DONE]\r\n\r\n'

test('provider separates UTF-8 reasoning, text, fragmented tool calls and trailing usage', async () => {
  const requests = []
  const deltas = []
  let usage
  const source = event(chunk({ reasoning_content: '思考' })) + event(chunk({ content: '正文' }))
    + event(chunk({ tool_calls: [{ index: 0, id: 'call_1', function: { name: 'read_file', arguments: '' } }] }))
    + event(chunk({ tool_calls: [{ index: 0, function: { arguments: '{"pa' } }] }))
    + event(chunk({ tool_calls: [{ index: 0, function: { arguments: 'th":"file"}' } }, { index: 1, id: 'call_2', function: { name: 'list_dir', arguments: null } }] }))
    + event({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 8, completion_tokens_details: { reasoning_tokens: 4 }, prompt_tokens_details: { cached_tokens: 2 } } }) + done
  const result = await complete({
    ...input, signal: new AbortController().signal, thinking: 'high',
    fetcher: async (url, request) => {
      requests.push([String(url), JSON.parse(request.body)])
      return new Response(new ReadableStream({
        start(controller) {
          const bytes = new TextEncoder().encode(source)
          for (let offset = 0; offset < bytes.length; offset += 7) controller.enqueue(bytes.slice(offset, offset + 7))
          controller.close()
        },
      }), { headers: { 'content-type': 'text/event-stream' } })
    },
    onDelta: (kind, delta) => deltas.push([kind, delta]),
    onUsage: (stats) => { usage = stats },
  })
  assert.deepEqual(deltas, [['reasoning', '思考'], ['text', '正文']])
  assert.deepEqual(result.toolCalls.map((call) => [call.id, call.function.name, call.function.arguments]), [
    ['call_1', 'read_file', '{"path":"file"}'], ['call_2', 'list_dir', '{}'],
  ])
  assert.deepEqual(usage, { inputTokens: 5, outputTokens: 8, reasoningTokens: 4, cacheReadTokens: 2 })
  assert.equal(requests[0][0], 'https://example.test/compatible/v1/chat/completions')
  assert.deepEqual(requests[0][1].stream_options, { include_usage: true })
  assert.equal(requests[0][1].reasoning_effort, 'high')
})

test('provider retries only explicit unsupported options before streaming', async () => {
  const requests = []
  await complete({
    ...input, signal: new AbortController().signal, thinking: 'medium',
    fetcher: async (_url, request) => {
      const body = JSON.parse(request.body)
      requests.push(body)
      if (body.reasoning_effort) return new Response('Unsupported parameter: reasoning_effort', { status: 400 })
      if (body.stream_options) return new Response('Unknown field stream_options', { status: 422 })
      return new Response(event(chunk({ content: 'ok' })) + done)
    },
  })
  assert.equal(requests.length, 3)
  assert.equal(requests[0].reasoning_effort, 'medium')
  assert.ok(requests[1].stream_options)
  assert.equal(requests[2].stream_options, undefined)
  const variants = []
  await complete({
    ...input, thinking: 'low', signal: new AbortController().signal,
    connection: { baseURL: 'https://coding.dashscope.aliyuncs.com/v1' },
    fetcher: async (_url, request) => {
      variants.push(JSON.parse(request.body))
      return new Response(event(chunk({ content: 'ok' })) + done)
    },
  })
  assert.equal(variants[0].enable_thinking, true)
})

test('provider distinguishes HTTP, network, timeout, manual abort and incomplete streams', async () => {
  for (const [status, code] of [[401, 'unauthorized'], [403, 'forbidden'], [404, 'not-found'], [429, 'rate-limit']]) {
    await assert.rejects(complete({ ...input, signal: new AbortController().signal, fetcher: async () => new Response('rejected', { status }) }), (error) => error.details.code === code && error.details.status === status && error.details.zh && Boolean(error.details.en))
  }
  const signal = new AbortController().signal
  await assert.rejects(complete({ ...input, signal, fetcher: async () => { throw new TypeError('connection lost') } }), (error) => error.details.code === 'network')
  const abort = new AbortController()
  const received = []
  const pending = complete({
    ...input, signal: abort.signal,
    fetcher: async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(event({ usage: { prompt_tokens: 2 } }) + event(chunk({ content: 'partial' })) + done)) },
    })),
    onDelta: () => abort.abort(),
    onUsage: (usage) => received.push(usage),
  })
  await assert.rejects(pending, (error) => error.details.code === 'aborted')
  assert.equal(received[0].inputTokens, 2)
  await assert.rejects(complete({ ...input, signal, fetcher: async () => new Response(event(chunk({ content: 'cut off' }))) }), (error) => error.details.code === 'protocol')
  const keepAlive = setInterval(() => {}, 1000)
  try {
    await assert.rejects(complete({
      ...input, signal, idleTimeoutMs: 15,
      fetcher: async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    }), (error) => error.details.code === 'timeout')
  } finally {
    clearInterval(keepAlive)
  }
})

test('models request resolves a compatible endpoint and validates model results', async () => {
  assert.equal(endpoint('http://localhost:3210/v1/models', 'chat/completions').href, 'http://localhost:3210/v1/chat/completions')
  assert.throws(() => endpoint('https://credentials@example.test/v1', 'models'))
  const response = await modelsFor(input.connection, async (url, request) => {
    assert.equal(url.pathname, '/compatible/v1/models')
    assert.equal(request.headers.Authorization, 'Bearer fake')
    return Response.json({ data: [{ id: ' one ' }, { id: 'one' }, 'two', null] })
  })
  assert.deepEqual(response, { status: 200, models: ['one', 'two'] })
})
