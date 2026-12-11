import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'

const models = [
  { id: 'deepseek-fixture', name: 'DeepSeek', route: 'chat/completions', type: 'line' },
  { id: 'kimi-k3.1-pro-fixture', name: 'Kimi K3.1 Pro', route: 'chat/completions', type: 'bar' },
  { id: 'gpt-6.2-sol-fixture', name: '6.2 Sol', route: 'responses', type: 'area' },
]
const event = (data) => 'data: ' + JSON.stringify(data) + '\n\n'
const fence = '```zxa-chart\n'
const title = 'Interactive chart smoke'
const scoreRequest = '给我的软件打分'
const scoreTitle = '软件评分'

export async function smokeChatCharts({ evaluate, wait, workspace }) {
  const requests = []
  let finishFirst
  const firstCanFinish = new Promise((resolve) => { finishFirst = resolve })
  const server = createServer(async (request, response) => {
    try {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      const model = models.find(({ id }) => id === body.model)
      requests.push({ model: body.model, url: request.url, body })
      if (!model || request.url !== '/v1/' + model.route) {
        response.writeHead(400).end('Unexpected model or protocol')
        return
      }
      const chart = JSON.stringify(model.type === 'bar'
        ? { type: 'bar', title: scoreTitle, unit: '满分 100', labels: ['功能', '易用性', '稳定性'],
          series: [{ name: '评分', values: [86, 80, null] }] }
        : { type: model.type, title: model.name, unit: 'ms', labels: ['Jan', 'Feb', 'Mar'],
          series: [{ name: 'Latency', values: [12, 24, 36] }, { name: 'Baseline', values: [10, null, 30] }] })
      const tail = chart + '\n```' + (model.type === 'bar' ? '\n\n' + fence + '{"bad":true}\n```' : '')
        + (model.type === 'line' ? '\n\n[Download project report](./report.pdf) · [Unavailable download](sandbox:/mnt/data/report.pdf)' : '')
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      if (model.route === 'responses') {
        response.end(event({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: fence + tail }) +
          event({ type: 'response.completed', response: { output: [
            { type: 'message', content: [{ type: 'output_text', text: fence + tail }] },
          ] } }))
      } else {
        const text = (content) => event({ choices: [{ index: 0, delta: { content } }] })
        response.write(text(fence))
        if (model.type === 'line') await firstCanFinish
        response.end(text(tail) + 'data: [DONE]\n\n')
      }
    } catch {
      response.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const baseURL = 'http://127.0.0.1:' + server.address().port + '/v1'
    const config = {
      providers: {
        chart_chat: { name: 'Chart Chat', settings: { baseURL, protocol: 'chat-completions' },
          models: Object.fromEntries(models.slice(0, 2).map(({ id, name }) => [id, { name, tools: false }])) },
        chart_responses: { name: 'Chart Responses', settings: { baseURL, protocol: 'responses' },
          models: { [models[2].id]: { name: models[2].name, tools: false } } },
      },
      preferences: { defaultModelId: 'chart_chat/' + models[0].id, language: 'en' },
    }
    await evaluate(`window.zEngine.config.update(${JSON.stringify(config)})`)
    const projectId = 'chart-fixture'
    const session = await evaluate(`window.zEngine.session.create(${JSON.stringify({ projectId, title, directory: workspace })})`)
    const sessionId = JSON.stringify(session.id)
    const project = JSON.stringify({ id: projectId, name: 'Chart fixture', path: workspace, branch: '' })
    const selector = JSON.stringify(`[data-sidebar-session="${session.id}"]`)
    await evaluate(`{
      const key = 'zcode.desktop.user-projects.v1';
      const projects = JSON.parse(localStorage.getItem(key) || '[]').filter(({ path }) => path !== ${JSON.stringify(workspace)});
      localStorage.setItem(key, JSON.stringify([...projects, ${project}]));
      localStorage.setItem('zcode.desktop.preferences.v1', JSON.stringify({ language: 'en' }));
      setTimeout(() => location.reload(), 0);
      true;
    }`)
    const openSession = async () => {
      await wait(() => evaluate(`Boolean(document.querySelector(${selector}))`), 'chart session')
      await evaluate(`document.querySelector(${selector}).click()`)
    }
    await openSession()
    await evaluate(`{
      const input = document.querySelector('form textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Show the example as an interactive chart.');
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }`)
    await wait(() => evaluate("Boolean(document.querySelector('form button[type=submit]:enabled'))"), 'chart prompt is ready')
    await evaluate("document.querySelector('form button[type=submit]:enabled').click()")
    await wait(() => evaluate("Boolean([...document.querySelectorAll('[role=status]')].find((item) => item.textContent === 'Preparing chart…'))"), 'streaming placeholder')
    assert.equal(await evaluate("document.querySelectorAll('[data-zxa-chart]').length"), 0)
    finishFirst()
    await wait(() => evaluate("document.querySelectorAll('[data-chart-canvas]').length === 1"), 'first chart after streaming')

    const finish = async (id) => wait(async () => {
      const result = await evaluate(`window.zEngine.session.get(${sessionId})`)
      if (result.session.busy) return false
      const message = result.messages.find((entry) => id ? entry.id === id : entry.role === 'assistant')
      if (!message) return false
      assert.equal(message.status, 'complete', JSON.stringify(message.parts))
      return true
    }, 'chart reply persisted')
    await finish()
    for (const model of models.slice(1)) {
      const turnId = 'chart-turn-' + model.type
      const input = {
        messageId: 'chart-message-' + model.type, turnId, text: model.type === 'bar' ? scoreRequest : 'Make an interactive chart.',
        model: { id: model.id, providerID: model.route === 'responses' ? 'chart_responses' : 'chart_chat' },
        thinking: 'default', mode: 'plan', language: 'en',
      }
      await evaluate(`window.zEngine.session.prompt(${sessionId}, ${JSON.stringify(input)})`)
      await finish(turnId)
    }

    assert.deepEqual(requests.map(({ model, url }) => [model, url]), models.map(({ id, route }) => [id, '/v1/' + route]))
    for (const { body } of requests) {
      assert.match(JSON.stringify(body), /even when the user does not explicitly ask for one/)
      assert.match(JSON.stringify(body), /chart the scored dimensions on a shared scale/)
      assert.match(JSON.stringify(body), /fenced zxa-chart block/)
      assert.ok(!body.tools?.length)
    }
    assert.equal(requests[1].body.messages.findLast(({ role }) => role === 'user').content, scoreRequest + '\n\n<turn_style>code</turn_style>')

    await evaluate('window.chartSmokeBeforeReload = true; setTimeout(() => location.reload(), 0); true')
    await wait(() => evaluate('!window.chartSmokeBeforeReload'), 'chart session reload')
    await openSession()
    await wait(() => evaluate("document.querySelectorAll('[data-chart-canvas]').length === 3"), 'three persisted charts')
    assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-zxa-chart] h3')].map((heading) => heading.textContent)"), [models[0].name, scoreTitle, models[2].name])
    assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-chart-type]')].map(({ value }) => value)"), models.map(({ type }) => type))
    assert.equal(await evaluate("[...document.querySelectorAll('summary')].filter((summary) => summary.textContent.includes('Invalid chart data')).length"), 1)
    const download = (label) => `[...document.querySelectorAll('[data-answer-copy] button')].find((button) => button.textContent.trim() === ${JSON.stringify(label)})`
    assert.equal(await evaluate(`Boolean(${download('Download project report')})`), true)
    await evaluate(`${download('Unavailable download')}.click()`)
    await wait(() => evaluate("[...document.querySelectorAll('[role=status]')].some((el) => el.textContent.includes('save the file in the current project'))"), 'localized missing artifact message')

    await evaluate(`{
      const canvas = document.querySelector('[data-chart-canvas]');
      const rect = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + rect.width * 0.52, clientY: rect.top + 90 }));
    }`)
    await wait(() => evaluate("document.querySelector('[data-chart-tooltip]')?.textContent.includes('FebLatency24')"), 'hover data point')
    await evaluate(`document.querySelector('[data-chart-canvas]').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))`)
    await wait(() => evaluate("document.querySelector('[data-chart-tooltip]')?.textContent.includes('MarLatency36')"), 'keyboard data point')

    await evaluate(`{
      const chart = document.querySelector('[data-zxa-chart]');
      chart.querySelectorAll('[data-chart-series]')[1].click();
      const slider = chart.querySelector('[data-chart-range-start]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '1');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      const picker = chart.querySelector('[data-chart-type]');
      picker.value = 'bar';
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      chart.querySelector('[data-chart-view]').click();
    }`)
    assert.deepEqual(await evaluate("[...document.querySelector('[data-zxa-chart]').querySelectorAll('tbody tr')].map((row) => row.textContent)"), ['Feb24', 'Mar36'])
    assert.equal(await evaluate("document.querySelector('[data-chart-type]').value"), 'bar')
    const csv = await evaluate(`(async () => {
      const createObjectURL = URL.createObjectURL;
      const click = HTMLAnchorElement.prototype.click;
      let blob, filename;
      try {
        URL.createObjectURL = (value) => { blob = value; return createObjectURL(value); };
        HTMLAnchorElement.prototype.click = function () { filename = this.download; };
        document.querySelector('[data-chart-export]').click();
        return [filename, await blob.text()];
      } finally {
        URL.createObjectURL = createObjectURL;
        HTMLAnchorElement.prototype.click = click;
      }
    })()`)
    assert.deepEqual(csv, ['ZXA-chart.csv', '"Category","Latency"\r\n"Feb",24\r\n"Mar",36\r\n'])

    await evaluate(`{
      document.querySelector('[data-chart-reset]').click();
      document.querySelector('[data-chart-view]').click();
    }`)
    assert.equal(await evaluate("document.querySelector('[data-chart-range-start]').value"), '0')
    const palette = () => evaluate("document.querySelector('[data-chart-series] span').style.backgroundColor")
    const before = await palette()
    const theme = await evaluate('document.documentElement.dataset.theme')
    await evaluate("document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'")
    await wait(async () => (await palette()) !== before, 'theme-aware chart')
    const drawn = await evaluate(`{
      const canvas = document.querySelector('[data-chart-canvas]');
      canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(
        (value, index) => index % 4 === 3 && value === 255);
    }`)
    assert.equal(drawn, true)
    await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
    return { models: models.map(({ name }) => name), checks: ['streaming', 'persisted charts', 'hover', 'keyboard', 'range', 'series', 'type', 'table', 'CSV', 'theme', 'invalid chart'] }
  } finally {
    finishFirst()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}
