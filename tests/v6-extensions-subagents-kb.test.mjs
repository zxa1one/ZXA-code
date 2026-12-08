import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { extensionIsolation } from '../dist-electron/safety/extension-sandbox.js'
import { ExtensionManager, validateManifest } from '../dist-electron/ecosystem/extensions.js'
import { SubAgentRuntime } from '../dist-electron/core/subagents.js'
import { PermissionEngine } from '../dist-electron/safety/permission-engine.js'
import { LocalKnowledgeBase } from '../dist-electron/storage/knowledge-base.js'
import { StorageMigrations } from '../dist-electron/storage/migrations.js'
import { VERSION } from '../dist-electron/version.js'

const SAMPLE_PLUGIN_DIR = path.resolve('examples/workspace-stats-plugin')

test('ExtensionManager requires permission review and preserves an installed revision when a source changes', async (t) => {
  const engineDir = await mkdtemp(path.join(tmpdir(), 'zxa-ext-engine-'))
  const workspace = await mkdtemp(path.join(tmpdir(), 'zxa-ext-project-'))
  const source = await mkdtemp(path.join(tmpdir(), 'zxa-ext-source-'))
  t.after(() => Promise.all([engineDir, workspace, source].map((dir) => rm(dir, { recursive: true, force: true }))))
  const manager = new ExtensionManager(engineDir)
  const { digest, manifest } = await manager.inspect(SAMPLE_PLUGIN_DIR)
  assert.deepEqual(manifest.permissions, ['workspace:read', 'tools:register', 'ui:settings-panel'])
  const installed = await manager.install(SAMPLE_PLUGIN_DIR, { expectedDigest: digest })
  assert.equal(installed.id, 'zxa.workspace-stats')
  assert.equal(installed.enabled, true)
  const entry = path.join(source, manifest.main)
  await writeFile(path.join(source, 'zxa-extension.json'), JSON.stringify({ ...manifest, permissions: ['tools:register'] }))
  await writeFile(entry, 'exports.executeTool = () => "initial"')
  const next = await manager.inspect(source)
  assert.deepEqual(next.previousPermissions, manifest.permissions)
  await writeFile(entry, 'exports.executeTool = () => "changed"')
  await assert.rejects(manager.update(installed.id, source, next.digest), /changed after review/)
  assert.equal((await manager.list())[0].installPath, installed.installPath)

  await writeFile(path.join(installed.installPath, manifest.main), 'exports.executeTool = () => "modified"')
  assert.match((await manager.list())[0].lastError, /files changed/)
  await assert.rejects(manager.executeTool(installed.id, 'workspace_stats', {}, { projectRoot: workspace }), /files changed/)
  await manager.uninstall(installed.id)
  assert.deepEqual(await manager.list(), [])
})

test('ExtensionHost uses verified isolation and a bounded, permission-checked workspace RPC', async (t) => {
  const engineDir = await mkdtemp(path.join(tmpdir(), 'zxa-ext-engine-'))
  const workspace = await mkdtemp(path.join(tmpdir(), 'zxa-ext-project-'))
  const source = await mkdtemp(path.join(tmpdir(), 'zxa-ext-source-'))
  t.after(() => Promise.all([engineDir, workspace, source].map((dir) => rm(dir, { recursive: true, force: true }))))
  await writeFile(path.join(workspace, 'app.ts'), 'export const a = 1\n')
  await writeFile(path.join(workspace, 'README.md'), '# Demo\n')
  const manager = new ExtensionManager(engineDir)
  const installed = await manager.install(SAMPLE_PLUGIN_DIR)
  const execute = (id, tool, args = {}, options = {}) => manager.executeTool(id, tool, args, { projectRoot: workspace, ...options })
  const isolation = await extensionIsolation()
  if (!isolation.available) {
    assert.deepEqual(await manager.enabledTools(), [])
    await assert.rejects(execute(installed.id, 'workspace_stats'), (error) => error.details?.code === 'extension-isolation')
    t.diagnostic(isolation.reason)
    return
  }
  assert.equal(isolation.backend, process.platform === 'darwin' ? 'seatbelt' : 'bubblewrap')
  assert.equal((await manager.enabledTools())[0].tool.name, 'workspace_stats')
  const { output } = await execute(installed.id, 'workspace_stats', { path: '.', depth: 2 })
  assert.equal(JSON.parse(output).files, 2)
  await assert.rejects(execute(installed.id, 'workspace_stats', { path: '../other', depth: 2 }), /relative workspace path/)
  await assert.rejects(execute(installed.id, 'not_declared'), /not declared/)
  await assert.rejects(execute(installed.id, 'workspace_stats', {}, { authorize: () => false }), /revoked/)

  await writeFile(path.join(source, 'zxa-extension.json'), JSON.stringify({
    ...installed.manifest, id: 'fixture.no-workspace', permissions: ['tools:register'],
  }))
  await writeFile(path.join(source, installed.manifest.main),
    'exports.executeTool = async (_name, _args, ctx) => ctx.workspace.readFile("README.md")')
  const denied = await manager.install(source)
  await assert.rejects(execute(denied.id, 'workspace_stats'), /does not declare workspace:read/)
  const audit = (await readFile(path.join(engineDir, 'extension-audit.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  assert.deepEqual(audit.map(({ method, allowed }) => [method, allowed]), [
    ['listFiles', true], ['listFiles', false], ['readFile', false],
  ])
  await manager.setEnabled(installed.id, false)
  await assert.rejects(execute(installed.id, 'workspace_stats'), /disabled/)
  const quality = await manager.install(path.resolve('examples/project-quality-plugin'))
  assert.equal(JSON.parse((await execute(quality.id, 'quality_files')).output).readme, true)
  await manager.setEnabled(quality.id, false)
  await assert.rejects(execute(quality.id, 'quality_files'), /disabled/)
  await manager.uninstall(quality.id)
  const documents = await manager.install(path.resolve('examples/local-documents-plugin'))
  assert.deepEqual(JSON.parse((await execute(documents.id, 'find_document_text', {
    path: 'README.md', query: 'demo',
  })).output).matches, ['1 | # Demo'])
  await manager.setEnabled(documents.id, false)
  await assert.rejects(execute(documents.id, 'find_document_text'), /disabled/)
  await manager.uninstall(documents.id)

  // Verify AbortSignal cancellation cleanly terminates isolated extension process
  const slowSource = await mkdtemp(path.join(tmpdir(), 'zxa-ext-slow-'))
  try {
    await writeFile(path.join(slowSource, 'zxa-extension.json'), JSON.stringify({
      ...installed.manifest, id: 'fixture.slow', permissions: ['tools:register'],
    }))
    await writeFile(path.join(slowSource, installed.manifest.main),
      'exports.executeTool = async () => new Promise(() => {})')
    const slow = await manager.install(slowSource)
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 120)
    await assert.rejects(execute(slow.id, 'workspace_stats', {}, { signal: ac.signal }), (err) => err.details?.code === 'aborted')
    await manager.uninstall(slow.id)
  } finally {
    await rm(slowSource, { recursive: true, force: true })
  }
})

test('Extension manifest accepts the current engine and rejects a newer requirement', () => {
  const manifest = {
    id: 'fixture.compat', name: 'Compatibility test', version: '1.0.0', author: 'dev', main: 'index.js',
    engines: { zEngine: '>=3.4' }, permissions: [],
  }
  assert.equal(validateManifest(manifest).engines.zEngine, '>=3.4')
  assert.equal(validateManifest({ ...manifest, engines: { zEngine: '>=4.0' } }).engines.zEngine, '>=4.0')
  const [major, minor] = VERSION.split('.').map(Number)
  const current = `>=${VERSION}`
  assert.equal(validateManifest({ ...manifest, engines: { zEngine: current } }).engines.zEngine, current)
  assert.throws(() => validateManifest({ ...manifest, engines: { zEngine: `>=${major}.${minor + 1}` } }), /不兼容|incompatible/)
})

test('SubAgentRuntime is disabled by default, blocks infinite recursion, and runs parallel batches', async () => {
  const engineDir = await mkdtemp(path.join(tmpdir(), 'zxa-sub-engine-'))
  const workspace = await mkdtemp(path.join(tmpdir(), 'zxa-sub-ws-'))
  try {
    const permissions = new PermissionEngine(engineDir)
    const runtime = new SubAgentRuntime(permissions)
    assert.equal(runtime.getConfig().enabled, false)

    const baseTask = {
      title: 'Inspect module',
      prompt: 'Summarize',
      directory: workspace,
      parentMode: 'ask',
      approved: true,
      modelId: 'demo',
      connection: { baseURL: 'https://example.test/v1' },
      fetcher: async () => new Response('data: {"choices":[{"index":0,"delta":{"content":"done"}}]}\n\ndata: [DONE]\n\n'),
    }

    // Disabled by default
    await assert.rejects(runtime.runTask(baseTask), /默认关闭|disabled by default/)

    // Enable and enforce recursion depth cap
    runtime.updateConfig({ enabled: true, maxConcurrency: 2, maxDepth: 1 })
    await assert.rejects(runtime.runTask({ ...baseTask, depth: 2 }), /最大递归深度|recursion depth/)

    // Parallel batch succeeds and summarizes
    const batch = await runtime.runBatch([
      { ...baseTask, title: 'Task A' },
      { ...baseTask, title: 'Task B' },
      { ...baseTask, title: 'Task C' },
    ])
    assert.equal(batch.results.length, 3)
    assert.ok(batch.results.every((item) => item.status === 'completed' && item.summary === 'done'))
    assert.equal(runtime.listTasks().length, 3)
  } finally {
    await rm(engineDir, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})

test('LocalKnowledgeBase indexes incrementally, skips secrets & external symlinks, and searches locally', async () => {
  const engineDir = await mkdtemp(path.join(tmpdir(), 'zxa-kb-engine-'))
  const workspace = await mkdtemp(path.join(tmpdir(), 'zxa-kb-ws-'))
  const outside = await mkdtemp(path.join(tmpdir(), 'zxa-kb-outside-'))
  try {
    await writeFile(path.join(workspace, 'architecture.md'), '# 安全沙箱架构\nZXA code v6.0 使用统一 PermissionEngine 与 Seatbelt 沙箱。\n', 'utf8')
    await writeFile(path.join(workspace, '.env'), 'OPENAI_API_KEY=sk-live-secret12345678901234567890\n', 'utf8')
    await writeFile(path.join(outside, 'secret.txt'), 'OUTSIDE_SECRET_DATA', 'utf8')
    await symlink(path.join(outside, 'secret.txt'), path.join(workspace, 'escape.txt'))

    const kb = new LocalKnowledgeBase(engineDir)
    const first = await kb.indexWorkspace(workspace)
    assert.equal(first.documentCount, 1)
    assert.equal(first.indexed, 1)

    // Second incremental run skips unchanged files
    const second = await kb.indexWorkspace(workspace)
    assert.equal(second.indexed, 0)
    assert.equal(second.skipped, 1)

    const hits = await kb.search(workspace, '安全沙箱 PermissionEngine')
    assert.equal(hits.length, 1)
    assert.equal(hits[0].relativePath, 'architecture.md')

    // External symlink and .env must never appear in search results
    assert.equal((await kb.search(workspace, 'OUTSIDE_SECRET_DATA')).length, 0)
    assert.equal((await kb.search(workspace, 'OPENAI_API_KEY')).length, 0)

    kb.setEnabled(true)
    const snippet = await kb.contextSnippet(workspace, 'Seatbelt')
    assert.ok(snippet.includes('architecture.md'))

    await kb.removeWorkspace(workspace)
    assert.equal(await kb.status(workspace), null)
  } finally {
    await rm(engineDir, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('StorageMigrations backs up existing data before upgrade and restores cleanly on rollback', async () => {
  const engineDir = await mkdtemp(path.join(tmpdir(), 'zxa-mig-'))
  try {
    await mkdir(path.join(engineDir, 'sessions'), { recursive: true })
    await writeFile(path.join(engineDir, 'config.json'), JSON.stringify({ preferences: { maxRounds: 88 } }), 'utf8')

    const migrations = new StorageMigrations(engineDir)
    const result = await migrations.migrateIfNeeded('3.1')
    assert.equal(result.migrated, true)
    assert.ok(result.backupId)

    // Mutate config then restore from backup
    await writeFile(path.join(engineDir, 'config.json'), JSON.stringify({ preferences: { maxRounds: 12 } }), 'utf8')
    const restored = await migrations.restoreBackup(result.backupId)
    assert.ok(restored.restored.includes('config.json'))
    const { readFile } = await import('node:fs/promises')
    const after = JSON.parse(await readFile(path.join(engineDir, 'config.json'), 'utf8'))
    assert.equal(after.preferences.maxRounds, 88)
  } finally {
    await rm(engineDir, { recursive: true, force: true })
  }
})
