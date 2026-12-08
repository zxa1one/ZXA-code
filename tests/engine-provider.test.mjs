import assert from 'node:assert/strict'
import test from 'node:test'
import { complete, endpoint, modelsFor } from '../dist-electron/core/provider.js'
import { ConfigStore } from '../dist-electron/storage/config.js'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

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

test('GPT over explicitly configured Chat Completions preserves effort values and Default', async () => {
  const requests = []
  for (const thinking of ['none', 'default', 'low', 'medium', 'high', 'xhigh', 'max']) {
    await complete({
      ...input, connection: { ...input.connection, protocol: 'chat-completions' },
      model: 'gpt-test', thinking, signal: new AbortController().signal,
      fetcher: async (_url, request) => {
        requests.push(JSON.parse(request.body).reasoning_effort)
        return new Response(event(chunk({ content: 'ok' })) + done)
      },
    })
  }
  assert.deepEqual(requests, ['none', undefined, 'low', 'medium', 'high', 'xhigh', 'max'])
})

test('provider distinguishes a reported cache miss from omitted or invalid cache usage', async () => {
  for (const [usage, expected] of [
    [{ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 50 } }, 50],
    [{ input_tokens: 100, input_tokens_details: { cached_tokens: 0 } }, 0],
    [{ prompt_tokens: 100, prompt_cache_hit_tokens: 25 }, 25],
    [{ prompt_tokens: 100 }, undefined],
    [{ prompt_tokens: 100, prompt_cache_hit_tokens: 101 }, undefined],
    [{ prompt_cache_hit_tokens: 25 }, undefined],
    [{ prompt_tokens: 0, prompt_cache_hit_tokens: 0 }, undefined],
  ]) {
    const values = []
    await complete({
      ...input, signal: new AbortController().signal,
      fetcher: async () => new Response(event(chunk({ content: 'ok' })) + event({ choices: [], usage }) + done),
      onUsage: (_stats, reportedCacheReadTokens) => values.push(reportedCacheReadTokens),
    })
    assert.deepEqual(values, [expected])
  }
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
    await assert.rejects(complete({ ...input, maxRetries: 0, signal: new AbortController().signal, fetcher: async () => new Response('rejected', { status }) }), (error) => error.details.code === code && error.details.status === status && error.details.zh && Boolean(error.details.en))
  }
  const signal = new AbortController().signal
  await assert.rejects(complete({ ...input, signal, maxRetries: 0, fetcher: async () => { throw new TypeError('connection lost') } }), (error) => error.details.code === 'network')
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
  await assert.rejects(complete({ ...input, signal, maxRetries: 0, fetcher: async () => new Response(event(chunk({ content: 'cut off' }))) }), (error) => error.details.code === 'stream-interrupted')
  const keepAlive = setInterval(() => {}, 1000)
  try {
    await assert.rejects(complete({
      ...input, signal, idleTimeoutMs: 15, maxRetries: 0,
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

test('Responses streams Unicode text, reasoning, calls and cache usage and replays function results', async () => {
  const paths = []
  const bodies = []
  const deltas = []
  let usage
  const thought = { type: 'reasoning', id: 'rs_fixture', encrypted_content: 'opaque-fixture', summary: [{ type: 'summary_text', text: '思考' }] }
  const call = { type: 'function_call', id: 'fc_fixture', call_id: 'call_fixture', name: 'read_file', arguments: '{"path":"code.ts"}' }
  const output = [
    thought, { type: 'message', content: [{ type: 'output_text', text: '看代码' }] }, call,
  ]
  const first = [
    { type: 'response.reasoning_summary_text.delta', output_index: 0, summary_index: 0, delta: '思考' },
    { type: 'response.output_item.done', output_index: 0, item: thought },
    { type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: '看代码' },
    { type: 'response.output_item.added', output_index: 2, item: { ...call, arguments: '' } },
    { type: 'response.function_call_arguments.delta', item_id: call.id, output_index: 2, delta: '{"pa' },
    { type: 'response.function_call_arguments.delta', item_id: call.id, output_index: 2, delta: 'th":"code.ts"}' },
    { type: 'response.output_item.done', output_index: 2, item: call },
    { type: 'response.completed', response: { output, usage: {
      input_tokens: 100, output_tokens: 5, input_tokens_details: { cached_tokens: 93 }, output_tokens_details: { reasoning_tokens: 2 },
    } } },
  ]
  const opts = {
    connection: { baseURL: 'https://api.openai.com' }, model: 'gpt-5-fixture', thinking: 'xhigh',
    promptCacheKey: 'same-conversation', signal: new AbortController().signal,
    messages: [{ role: 'system', content: 'Use tools.' }, { role: 'user', content: 'Review the file' }],
    tools: [{ type: 'function', function: { name: 'read_file', description: 'Read the file',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    } }],
    fetcher: async (url, request) => {
      paths.push(url.pathname)
      bodies.push(JSON.parse(request.body))
      return new Response(paths.length === 1 ? first.map(event).join('') : event({
        type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done.' }] }] },
      }), { headers: { 'content-type': 'text/event-stream' } })
    },
    onDelta: (type, value) => deltas.push([type, value]),
  }
  const result = await complete({ ...opts, onUsage: (stats, cached) => { usage = [stats, cached] } })
  assert.equal(result.text, '看代码')
  assert.equal(result.reasoning, '思考')
  assert.deepEqual(deltas, [['reasoning', '思考'], ['text', '看代码']])
  assert.deepEqual(result.toolCalls, [{ id: 'call_fixture', type: 'function', function: { name: 'read_file', arguments: '{"path":"code.ts"}' } }])
  assert.deepEqual(usage, [{ inputTokens: 100, outputTokens: 5, reasoningTokens: 2, cacheReadTokens: 93 }, 93])
  assert.deepEqual(bodies[0].reasoning, { effort: 'xhigh', summary: 'auto' })
  assert.equal(bodies[0].store, false)
  assert.equal(bodies[0].tools[0].name, 'read_file')
  assert.equal(bodies[0].tools[0].function, undefined)
  const second = await complete({ ...opts, messages: [...opts.messages,
    { role: 'assistant', content: result.text, tool_calls: result.toolCalls, response_reasoning: result.responseReasoning },
    { role: 'tool', tool_call_id: 'call_fixture', content: 'file contents' },
  ] })
  assert.deepEqual(paths, ['/v1/responses', '/v1/responses'])
  assert.equal(second.text, 'Done.')
  assert.equal(bodies[1].prompt_cache_key, 'same-conversation')
  assert.equal(JSON.stringify(bodies[1].tools), JSON.stringify(bodies[0].tools))
  assert.equal(JSON.stringify(bodies[1].input.slice(0, 2)), JSON.stringify(bodies[0].input))
  assert.equal(bodies[1].input[2].encrypted_content, 'opaque-fixture')
  assert.deepEqual(bodies[1].input.slice(-2), [
    { type: 'function_call', call_id: 'call_fixture', name: 'read_file', arguments: '{"path":"code.ts"}' },
    { type: 'function_call_output', call_id: 'call_fixture', output: 'file contents' },
  ])
})

test('Responses fallback is scoped to each unsupported endpoint and preserves the Chat cache key', async () => {
  for (const status of [404, 405, 501, 422]) {
    const requests = []
    const opts = {
      ...input, connection: { baseURL: `https://relay-${status}.test${status === 405 ? '' : '/v1/responses'}`, protocol: 'responses' },
      promptCacheKey: 'session-key', signal: new AbortController().signal, maxRetries: 0,
      fetcher: async (url, request) => {
        const body = JSON.parse(request.body)
        requests.push([url.pathname, body.prompt_cache_key])
        return url.pathname.endsWith('/responses')
          ? new Response('This relay does not support the /v1/responses endpoint', { status })
          : new Response(event(chunk({ content: 'chat fallback' })) + done)
      },
    }
    assert.equal((await complete(opts)).text, 'chat fallback')
    assert.equal((await complete(opts)).text, 'chat fallback')
    assert.deepEqual(requests, [
      ['/v1/responses', 'session-key'], ['/v1/chat/completions', 'session-key'], ['/v1/chat/completions', 'session-key'],
    ])
  }
})

test('a Responses authentication failure never falls back and other vendors default to Chat Completions', async () => {
  const paths = []
  await assert.rejects(complete({
    ...input, connection: { baseURL: 'https://responses-auth.test/v1', protocol: 'responses' },
    signal: new AbortController().signal,
    fetcher: async (url) => { paths.push(url.pathname); return new Response('invalid key', { status: 401 }) },
  }), (error) => error.details.code === 'unauthorized')
  for (const [hostname, model] of [['api.deepseek.com', 'deepseek-chat'], ['dashscope.aliyuncs.com', 'qwen-plus'], ['open.bigmodel.cn', 'glm-4.6']]) {
    await complete({ ...input, model, connection: { baseURL: `https://${hostname}/v1` }, signal: new AbortController().signal,
      fetcher: async (url) => { paths.push(url.pathname); return new Response(event(chunk({ content: 'ok' })) + done) },
    })
  }
  assert.deepEqual(paths, ['/v1/responses', ...Array(3).fill('/v1/chat/completions')])
})

test('provider transport configuration survives reload and preserves old credential URL binding', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'zxa-protocol-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const material = JSON.stringify(['openai', 'https://api.openai.com/chat/completions', 'fixture'])
  const vault = { open: async () => material, seal: async () => 'test-credential' }
  const store = new ConfigStore(folder, vault)
  await writeFile(store.path, JSON.stringify({ providers: { openai: {
    settings: { baseURL: 'https://api.openai.com' }, credential: { version: 1, ciphertext: 'test-credential' },
  } } }))
  assert.equal((await store.connection('openai')).apiKey, 'fixture')
  await store.update({ providers: { openai: { settings: { protocol: 'responses' } } } })
  const reloaded = new ConfigStore(folder, vault)
  assert.equal((await reloaded.connection('openai')).protocol, 'responses')
  assert.equal((await reloaded.connection('openai')).apiKey, 'fixture')
  assert.equal((await reloaded.read()).data.providers.openai.settings.protocol, 'responses')
  await assert.rejects(reloaded.update({ providers: { openai: { settings: { protocol: 'unsupported' } } } }), /Invalid provider transport/)
})
