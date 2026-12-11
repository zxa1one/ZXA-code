import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'

const wordName = 'Word 报告.docx'
const pdfName = 'PDF 报告.pdf'
const sample = '文档内容验证 ZXA-703'
const answer = 'Document smoke passed.'
const formats = [
  [wordName, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  [pdfName, 'application/pdf'],
]

export async function smokeChatDocuments({ evaluate, wait, workspace }) {
  let requests = 0
  let failure
  const server = createServer(async (request, response) => {
    try {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks))
      const round = ++requests
      let delta
      if (round === 1) {
        assert.ok(body.tools.some(({ function: tool }) => tool.name === 'create_document'))
        delta = { tool_calls: formats.map(([filename], index) => ({
          index, id: `document-${index}`, function: {
            name: 'create_document', arguments: JSON.stringify({ path: filename, title: '示例报告', content: `# 验证\n${sample}` }),
          },
        })) }
      } else {
        if (round === 2) {
          const outputs = body.messages.filter(({ role }) => role === 'tool')
          assert.equal(outputs.length, 2)
          formats.forEach(([name], index) => {
            assert.ok(outputs[index].content.includes(`./${encodeURIComponent(name)}`))
          })
        } else {
          assert.equal(round, 3)
          const content = body.messages.findLast(({ role }) => role === 'user').content
          assert.deepEqual(content.at(-1), { type: 'text', text: '<turn_style>code</turn_style>' })
          const attachments = content.slice(1, -1)
          assert.equal(attachments.length, 2)
          attachments.forEach((part, index) => {
            assert.equal(part.type, 'text')
            assert.ok(part.text.includes(formats[index][0]))
            assert.ok(part.text.includes(sample), JSON.stringify(part.text))
          })
        }
        delta = { content: answer }
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`)
    } catch (error) {
      failure = error
      response.writeHead(400).end('Document fixture failed')
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const providerID = 'documents_fixture'
    await evaluate(`window.zEngine.config.update(${JSON.stringify({ providers: { [providerID]: {
      settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1`, protocol: 'chat-completions' }, models: { fixture: {} },
    } } })})`)
    const { id } = await evaluate(`window.zEngine.session.create(${JSON.stringify({
      projectId: 'documents', title: 'Document fixture', directory: workspace,
    })})`)
    const prompt = async (name, content) => {
      const turnId = `doc-${name}-reply`
      await evaluate(`window.zEngine.session.prompt(${JSON.stringify(id)},${JSON.stringify({
        ...content, messageId: `doc-${name}-request`, turnId,
        model: { id: 'fixture', providerID }, mode: 'full-access', language: 'en',
      })})`)
      await wait(async () => {
        if (failure) throw failure
        const current = await evaluate(`window.zEngine.session.get(${JSON.stringify(id)})`)
        const reply = current.messages.find((message) => message.id === turnId)
        if (!reply || current.session.busy) return false
        assert.equal(reply.content, answer, JSON.stringify(reply.parts))
        return true
      }, `document ${name}`)
    }
    await prompt('create', { text: 'Create PDF and Word documents.' })
    const files = await Promise.all(formats.map(async ([name, mime]) => {
      const bytes = await readFile(path.join(workspace, name))
      assert.ok(bytes.length > 500)
      assert.equal(bytes.toString('ascii', 0, name.endsWith('.pdf') ? 5 : 2), name.endsWith('.pdf') ? '%PDF-' : 'PK')
      return { name, uri: `data:${mime};base64,${bytes.toString('base64')}` }
    }))
    await prompt('read', { text: 'Read both documents.', files })
    assert.equal(requests, 3)
    return ['PDF and Word creation', 'download links', 'Chinese text extraction', 'both attachments sent as text']
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}
