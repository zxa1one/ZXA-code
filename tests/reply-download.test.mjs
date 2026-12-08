import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { openReplyFile } from '../dist-electron/tools/reply-file.js'
import { replyLinkType } from '../dist-electron/reply-links.js'
import { registerEngineIpc } from '../electron/engine-ipc.cjs'
import { openWebLink, webLink } from '../electron/web-link.cjs'

test('external reply links use the default browser for web downloads and reject custom protocols', async () => {
  const opened = []
  const href = 'https://example.com/releases/download/report.pdf'
  assert.equal(replyLinkType(href), 'web')
  assert.equal(await openWebLink({ openExternal: (url) => opened.push(url) }, href), true)
  assert.deepEqual(opened, [href])
  for (const input of ['file:///Users/report.pdf', 'javascript:alert(1)', 'https://user:secret@example.com', '//example.com']) {
    assert.throws(() => webLink(input))
  }
  assert.equal(replyLinkType('javascript:alert(1)'), undefined)
})

test('reply downloads save a byte-exact local artifact after confirmation and block out-of-scope files', async (t) => {
  const temp = await realpath(await mkdtemp(path.join(tmpdir(), 'zxa-download-')))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = path.join(temp, 'project')
  await mkdir(root)
  const name = '报告 test.zip'
  const binary = Buffer.from([80, 75, 3, 4, 0, 255, 88])
  const source = path.join(root, name)
  const destination = path.join(temp, 'saved.zip')
  await writeFile(source, binary)
  await writeFile(path.join(temp, 'outside.zip'), binary)
  await writeFile(path.join(root, '.env'), 'private')

  const handlers = new Map()
  let confirmed = false
  let shown = 0
  registerEngineIpc({ handle: (key, handler) => handlers.set(key, handler) }, {},
    { openSessionDownload: (_sessionId, href) => openReplyFile(root, href) },
    () => {},
    async (options) => {
      shown++
      assert.equal(options.defaultPath, name)
      return confirmed ? { filePath: destination } : { canceled: true }
    })
  const save = (url) => handlers.get('zengine:workspace:saveReplyFile')({}, 'session-1', url, 'en')
  const href = './' + encodeURIComponent(name)
  assert.equal(await save(href), false)
  await assert.rejects(readFile(destination), { code: 'ENOENT' })
  confirmed = true
  for (const link of [href, 'zxa-file:' + encodeURIComponent(name), pathToFileURL(source).href]) {
    assert.equal(await save(link), true)
    assert.deepEqual(await readFile(destination), binary)
  }
  await assert.rejects(save('../outside.zip'), /outside the project/)
  await assert.rejects(save('.env'), /protected/)
  await assert.rejects(save('sandbox:/mnt/data/report.zip'), /save the file in the current project/)
  if (process.platform !== 'win32') {
    await symlink('../outside.zip', path.join(root, 'outside.zip'))
    await assert.rejects(save('./outside.zip'), /outside the project/)
  }
  assert.equal(shown, 4)
})
