import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { selectHistory, historyHandoffs, selectToolGroups, summarizeToolProgress } from '../dist-electron/core/turn-context.js'
import { ConfigStore } from '../dist-electron/storage/config.js'
import { electronCredentialVault, keychainCredentialVault } from '../dist-electron/storage/credentials.js'
import { runCommand } from '../dist-electron/tools/run_command.js'
import { resolveTarget } from '../dist-electron/tools/workspace.js'
import { prepareSandbox } from '../dist-electron/safety/process-sandbox.js'
import { complete } from '../dist-electron/core/provider.js'

async function temporary(t) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'zengine-v2-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('session history recovers a distant referenced decision and interrupted work without replaying tool logs', () => {
  const turns = Array.from({ length: 70 }, (_, index) => ({
    messageId: 'u' + index, turnId: 'a' + index, messages: [
      { role: 'user', content: index === 0 ? 'Keep the handoff for package-migration.json.' : 'Inspect batch ' + index + ' ' + 'note '.repeat(100) },
      { role: 'assistant', content: 'intermediate', tool_calls: [{ id: 'call', function: { name: 'read_file' } }], reasoning_content: 'reasoning-secret-fixture' },
      { role: 'tool', tool_call_id: 'call', content: 'raw-log-fixture '.repeat(3000) },
      { role: 'assistant', content: index === 0 ? 'Confirmed choice is preserve-schema-v7.' : 'Batch complete ' + index },
    ],
  }))
  const messages = [
    { id: 'interrupted-user', role: 'user', content: 'Run final verification' },
    { id: 'interrupted-assistant', role: 'assistant', status: 'streaming', content: '',
      parts: [{ type: 'tool', name: 'run_command', status: 'running' }] },
    { id: 'current-user', role: 'user', content: 'Resume package-migration.json' },
    { id: 'current-assistant', role: 'assistant', status: 'streaming', content: '' },
  ]
  const built = selectHistory(historyHandoffs(turns, messages, 'current-assistant'), 2500, 'Resume package-migration.json')
  assert.match(JSON.stringify(built.messages), /preserve-schema-v7/)
  assert.match(JSON.stringify(built.messages), /Verify completed and in-flight effects/)
  assert.doesNotMatch(JSON.stringify(built.messages), /raw-log-fixture|intermediate|reasoning-secret-fixture|current-assistant/)
  assert.ok(built.tokens <= 2500)
})

test('in-turn compression preserves the tool call/result IDs and trims huge tool output', () => {
  const group = [{ role: 'assistant', content: null, reasoning_content: 'work',
    tool_calls: [{ id: 'id', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'id', content: 'START ' + 'x'.repeat(60_000) + ' END' }]
  const messages = selectToolGroups([group], 1500)
  assert.equal(messages.length, 2)
  assert.equal(messages[0].tool_calls[0].id, messages[1].tool_call_id)
  assert.match(messages[1].content, /START.*[\s\S]*END/)
  assert.ok(messages[1].content.length < 6000)
  assert.match(summarizeToolProgress([['edit_file schema.json (completed)'], ['read_file second.ts (completed)']], 1, 300)[0].content,
    /schema\.json \(completed\)$/)
  assert.deepEqual(summarizeToolProgress([['edited']], 0, 300), [])
})

test('interrupted visible turns retain their position before subsequent completed turns', () => {
  const messages = ['first', 'interrupted', 'later', 'current'].flatMap((label) => [
    { id: 'u-' + label, role: 'user', content: label },
    { id: 'a-' + label, role: 'assistant', status: label === 'interrupted' ? 'streaming' : 'complete', content: '' },
  ])
  const turns = ['first', 'later'].map((label) => ({ messageId: 'u-' + label, turnId: 'a-' + label, messages: [] }))
  assert.deepEqual(historyHandoffs(turns, messages, 'a-current').map(({ request }) => request), ['first', 'interrupted', 'later'])
})

test('provider credentials migrate atomically, stay bound to their endpoint, and fail closed', async (t) => {
  const directory = await temporary(t)
  const location = path.join(directory, 'config.json')
  const legacy = JSON.stringify({ providers: { test: { settings: { baseURL: 'https://example.test/v1' }, apiKey: 'legacy-provider-fixture' } }, preferences: { maxRounds: 123 } })
  await writeFile(location, legacy)
  const locked = new ConfigStore(directory)
  await assert.rejects(locked.connection('test'), (error) => error.details?.code === 'credential-store')
  assert.equal(await readFile(location, 'utf8'), legacy)
  const stored = new Map()
  const vault = {
    async seal(text) { stored.set('fixture-seal', text); return 'fixture-seal' },
    async open(cipher) { return stored.get(cipher) },
  }
  const config = new ConfigStore(directory, vault)
  await config.migrateCredentials()
  const disk = await readFile(location, 'utf8')
  assert.doesNotMatch(disk, /legacy-provider-fixture|"apiKey"/)
  assert.equal((await config.connection('test')).apiKey, 'legacy-provider-fixture')
  assert.equal(await config.maxRounds(), 123)
  const tampered = JSON.parse(disk)
  tampered.providers.test.settings.baseURL = 'https://elsewhere.test/v1'
  await writeFile(location, JSON.stringify(tampered))
  await assert.rejects(config.connection('test'), (error) => error.details?.code === 'credential-store')
  const fallback = electronCredentialVault({
    isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'basic_text',
    encryptStringAsync: async () => { assert.fail('weak storage must not encrypt') },
    decryptStringAsync: async () => { assert.fail('weak storage must not decrypt') },
  }, 'linux')
  await assert.rejects(fallback.seal('fixture'), (error) => error.details?.code === 'credential-store')
})

test('credentialed providers require HTTPS outside loopback before sending a request', async () => {
  await assert.rejects(complete({
    connection: { baseURL: 'http://example.test/v1', apiKey: 'fixture-key' }, model: 'mock',
    messages: [], signal: new AbortController().signal,
    fetcher: async () => assert.fail('network must not be reached'),
  }), (error) => error.details?.code === 'provider-tls')
})

test('Keychain envelope authenticates ciphertext and uses the same protected key after restart', async () => {
  let master = null
  let writes = 0
  const keychain = { read: async () => master, write: async (value) => { writes++; master = value } }
  const first = keychainCredentialVault(keychain)
  const sealed = await first.seal('fixture-provider-secret')
  const reopened = keychainCredentialVault(keychain)
  assert.equal(await reopened.open(sealed), 'fixture-provider-secret')
  const changed = Buffer.from(sealed, 'base64')
  changed[changed.length - 1] ^= 1
  await assert.rejects(reopened.open(changed.toString('base64')))
  master = null
  await assert.rejects(reopened.open(sealed))
  assert.equal(writes, 1)
})

test('workspace file protection follows symlinks and permits project templates', async (t) => {
  const root = await temporary(t)
  await writeFile(path.join(root, '.env'), 'fixture')
  await writeFile(path.join(root, '.env.example'), 'template')
  await symlink('.env', path.join(root, 'alias'))
  await assert.rejects(resolveTarget(root, '.env'), (error) => error.details?.code === 'protected-file')
  await assert.rejects(resolveTarget(root, 'alias'), (error) => error.details?.code === 'protected-file')
  assert.equal(await resolveTarget(root, '.env.example'), path.join(root, '.env.example'))
})

test('real macOS sandbox denies host files and network while retaining project writes', { skip: process.platform !== 'darwin' }, async (t) => {
  const root = await temporary(t)
  const outside = await temporary(t)
  const target = path.join(outside, 'credential.txt')
  await writeFile(target, 'outside-fixture')
  await writeFile(path.join(root, '.env'), 'private')
  await writeFile(path.join(root, '.env.example'), 'template')
  await symlink('.env', path.join(root, 'shell-alias'))
  let reached = 0
  const listener = createServer((_request, response) => { reached++; response.end('network') })
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  t.after(() => { listener.closeAllConnections(); listener.close() })
  const signal = new AbortController().signal
  const run = (command) => runCommand(command, root, signal, () => {}, 5000, { protectedPath: outside, onComplete: () => {} })
  assert.equal((await run("printf 'project write' > saved.txt")).error, undefined)
  assert.equal(await readFile(path.join(root, 'saved.txt'), 'utf8'), 'project write')
  assert.match((await run('cat ' + JSON.stringify(target))).error, /exited/)
  assert.match((await run('printf bad > ' + JSON.stringify(target))).error, /exited/)
  assert.match((await run('cat .env')).error, /exited/)
  assert.match((await run('cat shell-alias')).error, /exited/)
  assert.equal((await run('cat .env.example')).error, undefined)
  const network = await run('/usr/bin/curl --noproxy "*" -fsS --max-time 2 http://127.0.0.1:' + listener.address().port)
  assert.ok(network.error)
  assert.equal(reached, 0)
  assert.equal(await readFile(target, 'utf8'), 'outside-fixture')
  await assert.rejects(prepareSandbox({ command: '/bin/sh', args: [], cwd: path.dirname(root), protectedPath: outside }), (error) => error.details?.code === 'sandbox-scope')
})
