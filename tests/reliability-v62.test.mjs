import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { HttpRequestBudget } from '../dist-electron/core/request-budget.js'
import { SubAgentRuntime } from '../dist-electron/core/subagents.js'
import { Sessions } from '../dist-electron/storage/sessions.js'
import { StorageMigrations } from '../dist-electron/storage/migrations.js'
import { sandboxDiagnostics } from '../dist-electron/safety/process-sandbox.js'
import update from '../electron/update-check.cjs'

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'zxa-reliability-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('sub-agent HTTP attempts include retries and reserve the parent’s final request', async (t) => {
  const project = await fixture(t)
  const runtime = new SubAgentRuntime()
  runtime.updateConfig({ enabled: true })
  const budget = new HttpRequestBudget(4)
  budget.consume()
  let requests = 0
  const task = runtime.runTask({
    title: 'Inspect the fixture', prompt: 'Read the sample', directory: project, parentMode: 'auto-edit',
    modelId: 'fixture', connection: { baseURL: 'https://example.test' }, parentBudget: budget,
    fetcher: async () => {
      requests++
      return new Response('temporarily unavailable', { status: 429, headers: { 'Retry-After': '0' } })
    },
  })
  await assert.rejects(task, (error) => error.details?.code === 'request-limit')
  assert.equal(requests, 2)
  assert.equal(runtime.listTasks()[0].requestsUsed, 2)
  assert.equal(budget.remaining, 1)
  budget.consume()
  assert.throws(() => budget.consume(), (error) => error.details?.code === 'request-limit')
})

test('Windows does not trust a filesystem executable supplied through the environment', async (t) => {
  const directory = await fixture(t)
  const file = path.join(directory, 'placeholder.exe')
  await writeFile(file, 'test fixture', { mode: 0o700 })
  const previous = process.env.ZXA_WIN_SANDBOX_BIN
  process.env.ZXA_WIN_SANDBOX_BIN = file
  t.after(() => {
    if (previous === undefined) delete process.env.ZXA_WIN_SANDBOX_BIN
    else process.env.ZXA_WIN_SANDBOX_BIN = previous
  })
  const diag = await sandboxDiagnostics('win32')
  if (process.platform === 'win32' && diag.available) {
    assert.equal(diag.backend, 'windows-appcontainer')
    const { prepareSandbox } = await import('../dist-electron/safety/process-sandbox.js')
    const prep = await prepareSandbox({ command: 'cmd.exe', args: ['/d', '/q', '/c', 'exit 0'], cwd: directory })
    try {
      assert.notEqual(path.resolve(prep.executable), path.resolve(file))
    } finally {
      await prep.cleanup()
    }
  } else {
    assert.equal(diag.available, false)
  }
})

test('a corrupt session stays on disk while healthy conversations remain available', async (t) => {
  const directory = await fixture(t)
  const sessions = new Sessions(directory)
  const healthy = await sessions.create({ projectId: 'sample', directory, title: 'Healthy' })
  const broken = path.join(directory, 'corrupt.json')
  await writeFile(broken, '{invalid')
  assert.deepEqual((await sessions.list()).map(({ id }) => id), [healthy.id])
  await assert.rejects(sessions.get('corrupt'), (error) => error.details?.code === 'session-corrupt')
  assert.equal(await readFile(broken, 'utf8'), '{invalid')
})

test('backup integrity is checked before replacing live files', async (t) => {
  const directory = await fixture(t)
  const migrations = new StorageMigrations(directory)
  const config = path.join(directory, 'config.json')
  await writeFile(config, '{"value":1}')
  const backup = await migrations.createBackup()
  await writeFile(config, '{"value":2}')
  await writeFile(path.join(backup.path, 'config.json'), '{"value":3}')
  await assert.rejects(migrations.restoreBackup(backup.id), /Backup integrity check failed/)
  assert.equal(await readFile(config, 'utf8'), '{"value":2}')
})

test('update metadata is bounded to the release repository without assuming install trust', async () => {
  const release = { tag_name: 'v6.2.1', draft: false, prerelease: false, body: 'Fixture notes', html_url: 'https://example.test/' }
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/zxa1one/ZXA-code-release/releases/latest')
    assert.equal(options.redirect, 'error')
    return Response.json(release)
  }
  const result = await update.checkLatestRelease('6.2.0', fetcher)
  assert.equal(result.url, 'https://github.com/zxa1one/ZXA-code-release/releases/tag/v6.2.1')
  assert.equal(result.verification, 'release-metadata-only')
  assert.equal(result.available, true)
  assert.equal((await update.checkLatestRelease('6.3.0', fetcher)).available, false)
})

test('update verification rejects invalid trust roots, rollback, and modified assets', async (t) => {
  const directory = await fixture(t)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const trusted = publicKey.export({ type: 'spki', format: 'pem' })
  const payload = Buffer.from('fixture installer bytes')
  const filename = 'ZXA.code-6.2.1-x64-setup.exe'
  const installer = path.join(directory, filename)
  await writeFile(installer, payload)
  const document = Buffer.from(JSON.stringify({ schema: 1, version: '6.2.1', sourceSha: 'a'.repeat(40), assets: {
    'win32-x64': { name: filename, size: payload.length, sha256: createHash('sha256').update(payload).digest('hex') },
  } }))
  const signature = sign(null, document, privateKey)
  const metadata = update.verifyUpdateManifest(document, signature, trusted, '6.2.0', 'win32-x64')
  await update.verifyUpdateAsset(installer, metadata)
  assert.throws(() => update.verifyUpdateManifest(document, signature, trusted, '6.3.0', 'win32-x64'), /version or source/)
  assert.throws(() => update.verifyUpdateManifest(document, Buffer.alloc(64), trusted, '6.2.0', 'win32-x64'), /signature/)
  await writeFile(installer, Buffer.alloc(payload.length))
  await assert.rejects(update.verifyUpdateAsset(installer, metadata), /checksum/)
})
