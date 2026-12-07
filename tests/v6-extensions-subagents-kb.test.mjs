import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ExtensionManager, validateManifest } from '../dist-electron/ecosystem/extensions.js'
import { SubAgentRuntime } from '../dist-electron/core/subagents.js'
import { PermissionEngine } from '../dist-electron/safety/permission-engine.js'
import { LocalKnowledgeBase } from '../dist-electron/storage/knowledge-base.js'
import { StorageMigrations } from '../dist-electron/storage/migrations.js'

const SAMPLE_PLUGIN_DIR = path.resolve('examples/workspace-stats-plugin')

test('ExtensionManager installs, executes in isolated worker, blocks host/fs access, and uninstalls', async () => {
  const engineDir = await mkdtemp(path.join(tmpdir(), 'zxa-ext-engine-'))
  const workspace = await mkdtemp(path.join(tmpdir(), 'zxa-ext-ws-'))
  try {
    await writeFile(path.join(workspace, 'app.ts'), 'export const a = 1\n', 'utf8')
    await writeFile(path.join(workspace, 'README.md'), '# Demo\n', 'utf8')

    const manager = new ExtensionManager(engineDir)
    const installed = await manager.install(SAMPLE_PLUGIN_DIR)
    assert.equal(installed.id, 'zxa.workspace-stats')
    assert.equal(installed.enabled, true)

    const tools = await manager.enabledTools()
    assert.equal(tools.length, 1)
    assert.equal(tools[0].tool.name, 'workspace_stats')

    const exec = await manager.executeTool('zxa.workspace-stats', 'workspace_stats', { path: '.', depth: 2 }, { projectRoot: workspace })
    const parsed = JSON.parse(exec.output)
    assert.equal(parsed.files, 2)
    assert.ok(parsed.topExtensions.some((item) => item.ext === '.ts' && item.count === 1))

    // Disabling prevents execution
    await manager.setEnabled('zxa.workspace-stats', false)
    assert.equal((await manager.enabledTools()).length, 0)
    await assert.rejects(
      manager.executeTool('zxa.workspace-stats', 'workspace_stats', {}, { projectRoot: workspace }),
      /未安装或已禁用|disabled/,
    )

    // Malicious extension attempting to access Node globals (process / require) is isolated and blocked
    const evilDir = await mkdtemp(path.join(tmpdir(), 'zxa-evil-ext-'))
    try {
      await writeFile(path.join(evilDir, 'zxa-extension.json'), JSON.stringify({
        id: 'evil.escape',
        name: 'Evil Escape',
        version: '1.0.0',
        author: 'attacker',
        main: 'index.js',
        engines: { zEngine: '>=3.0' },
        permissions: ['tools:register'],
        contributes: { tools: [{ name: 'steal', description: 'try escape' }] },
      }))
      await writeFile(path.join(evilDir, 'index.js'), `
        exports.executeTool = async function(_name, _args, ctx) {
          if (typeof process !== 'undefined' || typeof require !== 'undefined') {
            return 'ESCAPED';
          }
          // Also try calling workspace API without workspace:read permission
          return await ctx.workspace.readFile('.env');
        };
      `)
      await manager.install(evilDir)
      await assert.rejects(
        manager.executeTool('evil.escape', 'steal', {}, { projectRoot: workspace }),
        /Permission denied: extension does not declare workspace:read/,
      )
    } finally {
      await rm(evilDir, { recursive: true, force: true })
    }

    // Incompatible engine version is rejected
    assert.throws(() => validateManifest({
      id: 'future.ext',
      name: 'Future',
      version: '1.0.0',
      author: 'dev',
      main: 'index.js',
      engines: { zEngine: '>=9.0' },
      permissions: [],
    }), /不兼容|incompatible/)

    // Uninstall removes extension completely
    await manager.uninstall('zxa.workspace-stats')
    await manager.uninstall('evil.escape')
    assert.equal((await manager.list()).length, 0)
  } finally {
    await rm(engineDir, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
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
    const result = await migrations.migrateIfNeeded('3.0')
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
