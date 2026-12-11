import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ZEngine } from '../dist-electron/index.js'
import { appendTurnStyleTag, STATIC_OUTPUT_STYLE_PROMPT } from '../dist-electron/outputStyle.js'

test('chat guidance keeps open-ended replies focused, scannable, and conversational', () => {
  const chat = STATIC_OUTPUT_STYLE_PROMPT.split('\nchat: ')[1].split('\ncode: ')[0]
  assert.match(chat, /180–300 characters/)
  assert.match(chat, /exactly two central points/)
  assert.ok(chat.includes('**bold**'))
  assert.match(chat, /2–3 short bullets.*1–2 sentences per bullet/)
  assert.match(chat, /paragraph to 2–3 lines at most/)
  assert.match(chat, /Close with one natural sentence.*specific question.*two brief, concrete directions/)
})

test('a style tag is appended after multimodal content on a new array', () => {
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }
  const message = [image]
  assert.deepEqual(appendTurnStyleTag(message, 'chat'), [image, { type: 'text', text: '<turn_style>chat</turn_style>' }])
  assert.deepEqual(message, [image])
})

test('mode changes only the request tag and keeps document tools and MAX available', async (t) => {
  const temporary = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-output-style-')))
  const root = path.join(temporary, 'project')
  await mkdir(root)
  await writeFile(path.join(root, 'notes.md'), 'Document contents for the test.')
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    requests.push(JSON.parse(request.body))
    const delta = requests.length === 1 ? { tool_calls: [{ index: 0, id: 'read-notes', type: 'function',
      function: { name: 'read_file', arguments: JSON.stringify({ path: 'notes.md' }) },
    }] } : { content: 'Read the notes.' }
    const frame = { choices: [{ delta, finish_reason: requests.length === 1 ? 'tool_calls' : 'stop' }] }
    return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    })
  })
  let finish
  const engine = new ZEngine(path.join(temporary, 'data'), (event) => {
    if (['turn-finish', 'turn-error', 'turn-aborted'].includes(event.type)) finish(event)
  })
  t.after(async () => {
    await engine.dispose()
    await rm(temporary, { recursive: true, force: true })
  })
  await engine.initialize()
  const model = { providerID: 'mock', id: 'deepseek-v4-flash' }
  await engine.config.update({ providers: { mock: {
    settings: { baseURL: 'https://provider.test/v1', protocol: 'chat-completions' },
    models: { [model.id]: { context: 16_384 } },
  } } })
  const session = await engine.createSession({ projectId: 'project', directory: root, title: 'Style' })
  const text = '读一下 notes.md，聊聊我们应该从哪里开始。'
  for (const [messageId, turnId, outputMode] of [['user-1', 'turn-1', 'chat'], ['user-2', 'turn-2', 'code'], ['user-3', 'turn-3', undefined]]) {
    const finished = new Promise((resolve) => { finish = resolve })
    await engine.prompt(session.id, { messageId, turnId, outputMode, text, model, language: 'zh-CN', mode: 'plan', thinking: 'max' })
    const event = await finished
    assert.equal(event.type, 'turn-finish', JSON.stringify(event.error))
  }

  assert.equal(requests.length, 4)
  for (const [index, request] of requests.entries()) {
    assert.equal(request.messages[0].content, requests[0].messages[0].content)
    assert.ok(request.messages[0].content.endsWith(STATIC_OUTPUT_STYLE_PROMPT))
    assert.deepEqual(request.tools, requests[0].tools)
    assert.equal(request.reasoning_effort, 'max')
    assert.equal(Object.hasOwn(request, 'temperature'), false)
    assert.equal(request.prompt_cache_key, session.id)
    const users = request.messages.filter(({ role }) => role === 'user')
    assert.equal(users.at(-1).content, text + '\n\n<turn_style>' + (index < 2 ? 'chat' : 'code') + '</turn_style>')
    assert.ok(users.slice(0, -1).every(({ content }) => !JSON.stringify(content).includes('<turn_style>')))
  }
  const toolResult = requests[1].messages.find(({ role }) => role === 'tool')
  assert.match(toolResult?.content ?? '', /Document contents for the test/)
  const stored = await engine.sessions.get(session.id)
  assert.doesNotMatch(JSON.stringify(stored), /<turn_style>/)
  assert.deepEqual(stored.messages.filter(({ role }) => role === 'user').map(({ content }) => content), [text, text, text])
})
