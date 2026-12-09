import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ApprovalGate } from '../dist-electron/core/permissions.js'
import { Checkpoints } from '../dist-electron/safety/checkpoint.js'
import { PermissionEngine } from '../dist-electron/safety/permission-engine.js'
import { readDocumentText } from '../dist-electron/tools/document-text.js'
import { executeTool, toolDefinitions } from '../dist-electron/tools/index.js'
import { openReplyFile } from '../dist-electron/tools/reply-file.js'
import { referenceContext } from '../dist-electron/tools/workspace-files.js'

function blankPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources <<>> >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  return Buffer.from(pdf + `xref\n0 4\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`)
}

test('Word creation respects workspace permissions, returns a working link, and can be reverted', async (t) => {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-documents-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = path.join(directory, 'project')
  const engineDirectory = path.join(root, 'engine-data')
  await mkdir(root)
  const checkpoints = new Checkpoints(path.join(directory, 'checkpoints'))
  const context = {
    root, engineDirectory, mode: 'auto-edit', checkpoints, sessionId: 'document-session', turnId: 'document-turn',
    signal: new AbortController().signal, permissions: new PermissionEngine(engineDirectory),
    approvals: new ApprovalGate(), hooks: { run: async () => ({ ran: false }) },
    onApproval() { assert.fail('Unnecessary approval') },
  }
  const input = { path: 'reports/中文 (1).docx', title: '验证', content: '# 正文\n测试报告 703' }
  await assert.rejects(executeTool('create_document', input, { ...context, mode: 'plan' }), /plan blocks/)
  assert.ok(!toolDefinitions('plan').some(({ function: item }) => item.name === 'create_document'))
  await assert.rejects(executeTool('create_document', { ...input, path: '../outside.docx' }, { ...context, mode: 'full-access' }),
    /outside the project/)
  await assert.rejects(executeTool('create_document', { ...input, path: 'engine-data/protected.docx' }, context), /data directory/)
  await assert.rejects(executeTool('create_document', input, {
    ...context, mode: 'ask', onApproval(request) { context.approvals.reply(context.sessionId, request.id, 'reject') },
  }), /user rejected/)
  await assert.rejects(stat(path.join(root, input.path)), { code: 'ENOENT' })

  const result = await executeTool('create_document', input, context)
  const link = result.output.match(/\((\.\/[^)]+)\)$/)?.[1]
  assert.ok(link)
  const download = await openReplyFile(root, link)
  try {
    const bytes = await download.handle.readFile()
    assert.equal(bytes.toString('ascii', 0, 2), 'PK')
    assert.deepEqual(bytes, await readFile(path.join(root, input.path)))
  } finally {
    await download.handle.close()
  }
  const readback = await executeTool('read_file', { path: input.path }, context)
  assert.match(readback.output, /测试报告 703/)
  assert.match(await referenceContext(root, [input.path], context.signal), /测试报告 703/)
  await assert.rejects(executeTool('create_document', { ...input, content: 'different' }, context), /already exists/)
  await checkpoints.revert(context.sessionId, context.turnId, root)
  await assert.rejects(stat(path.join(root, input.path)), { code: 'ENOENT' })
})

test('broken documents and legacy Word inputs fail with actionable messages', async () => {
  const signal = new AbortController().signal
  await assert.rejects(readDocumentText(Buffer.from('not a Word package'), 'docx', 'broken.docx', 2048, signal),
    (error) => error.details.code === 'attachment-invalid')
  await assert.rejects(readDocumentText(Buffer.from('old file'), 'doc', 'legacy.doc', 2048, signal),
    /Save the legacy Word document.*as \.docx/)
  await assert.rejects(readDocumentText(Buffer.alloc(10 * 1024 * 1024 + 1), 'pdf', 'large.pdf', 2048, signal),
    /exceeds 10 MiB/)
  await assert.rejects(readDocumentText(blankPdf(), 'pdf', 'scan.pdf', 2048, signal), /No selectable text.*OCR/)
  await assert.rejects(readDocumentText(blankPdf(), 'pdf', 'sample.pdf', 2048, signal, { start: 2, end: 2 }),
    /does not contain the requested starting page/)
})
