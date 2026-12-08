import assert from 'node:assert/strict'
import { execFile as execFileCallback } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createGitHub, createKeychain, parseGitHubRemote } from '../electron/github.cjs'
import { executableEnvironment } from '../dist-electron/ecosystem/process.js'

const execFile = promisify(execFileCallback)
const classic = 'ghp_zcode_fixture_classic'
const fineGrained = 'github_pat_zcode_fixture_fine_grained'
const user = { login: 'octo-fixture', name: 'Octo Fixture', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }
const missingGh = (command, args, options) => {
  if (command === 'gh') return Promise.reject(Object.assign(new Error('missing executable'), { code: 'ENOENT' }))
  return execFile(command, args, options)
}

function memoryKeychain(initial = null) {
  let value = initial
  const writes = []
  return {
    writes,
    read: async () => value,
    write: async (token) => { writes.push(token); value = token },
    remove: async () => { value = null },
  }
}

async function tempFolder(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'zcode-github-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

async function repoFixture(t, remotes) {
  const directory = await tempFolder(t)
  await execFile('git', ['init', '-q'], { cwd: directory })
  for (const [name, remote] of Object.entries(remotes)) {
    await execFile('git', ['remote', 'add', name, remote], { cwd: directory })
  }
  return directory
}

test('GitHub remotes recognize HTTPS, scp-style and SSH URLs and return clean coordinates', () => {
  for (const remote of [
    'https://github.com/octo-org/my_repo.git\n',
    'git@github.com:octo-org/my_repo.git',
    'ssh://git@GITHUB.COM/octo-org/my_repo.git/',
    'ssh://git@ssh.github.com:443/octo-org/my_repo.git',
    'https://git:placeholder@github.com/octo-org/my_repo.git',
  ]) assert.deepEqual(parseGitHubRemote(remote), { owner: 'octo-org', repo: 'my_repo' })
  for (const remote of [
    '', undefined, 'https://github.com.example.net/octo/repo.git', 'file://github.com/octo/repo',
    'https://example.com/github.com/octo/repo', 'git@github.com:octo/repo/extra',
    'https://github.com/octo/repo?next=host', 'git@github.com:octo/..', 'git@github.com:octo/.git',
  ]) assert.equal(parseGitHubRemote(remote), null)
})

test('model GitHub availability requires both a selected GitHub repository and local authorization', async (t) => {
  const directory = await repoFixture(t, { origin: 'git@github.com:fixture/project.git' })
  const unbound = await repoFixture(t, { origin: 'https://example.test/fixture/project.git' })
  let connected = false
  let checks = 0
  const keychain = memoryKeychain()
  const github = createGitHub({
    keychain,
    run: (command, args, options) => {
      if (command !== 'gh') return execFile(command, args, options)
      checks++
      assert.deepEqual(args, ['auth', 'status', '--hostname', 'github.com', '--active'])
      return connected ? Promise.resolve({ stdout: '' }) : Promise.reject(new Error('not logged in'))
    },
  })
  const signal = new AbortController().signal
  assert.equal(await github.isAvailable(directory, signal), false)
  connected = true
  assert.equal(await github.isAvailable(directory, signal), true)
  await keychain.write(classic)
  assert.equal(await github.isAvailable(directory, signal), true)
  assert.equal(await github.isAvailable(unbound, signal), false)
  assert.equal(checks, 2)
})

test('engine GitHub requests stay in the project repository and an invalid PAT cannot switch accounts', async (t) => {
  const directory = await repoFixture(t, { origin: 'git@github.com:fork/repo.git' })
  let authenticatedRequests = 0
  const github = createGitHub({
    keychain: memoryKeychain(classic),
    run: (command, args, options) => {
      assert.notEqual(command, 'gh')
      return execFile(command, args, options)
    },
    fetch: async (url, options) => {
      authenticatedRequests++
      assert.equal(url.pathname, '/repos/fork/repo/actions/runs')
      assert.equal(options.redirect, 'error')
      assert.equal(options.headers.Authorization, 'Bearer ' + classic)
      return new Response(null, { status: 401 })
    },
  })
  for (const route of ['/user', '/repos/fork/other/actions/runs', '../other/actions/runs', 'issues/%2F..', 'https://api.github.com/repos/fork/repo']) {
    await assert.rejects(github.apiRequest({ directory, route }), /active project|Invalid GitHub|relative route/)
  }
  assert.equal(authenticatedRequests, 0)
  await assert.rejects(github.apiRequest({ directory, route: 'actions/runs' }), { code: 'invalid-token' })
  assert.equal(authenticatedRequests, 1)
})

test('repository discovery reads the selected Git config, prefers origin then upstream, and reports missing projects', async (t) => {
  const directory = await repoFixture(t, { upstream: 'https://github.com/source/project.git', origin: 'git@github.com:fork/repo.git' })
  const plain = await tempFolder(t)
  const opened = []
  const github = createGitHub({ keychain: memoryKeychain(), open: async (url) => opened.push(url) })
  const subfolder = path.join(directory, 'packages')
  await mkdir(subfolder)
  assert.deepEqual(await github.getRepository(subfolder), { owner: 'fork', repo: 'repo', webUrl: 'https://github.com/fork/repo' })
  assert.equal(await github.openRepository(directory), 'https://github.com/fork/repo')
  await assert.rejects(github.openExternal('https://github.com.evil.invalid/fork/repo'), { code: 'open-url' })
  assert.deepEqual(opened, ['https://github.com/fork/repo'])

  await execFile('git', ['remote', 'set-url', 'origin', 'https://gitlab.example/fork/repo.git'], { cwd: directory })
  assert.deepEqual(await github.getRepository(directory), { owner: 'source', repo: 'project', webUrl: 'https://github.com/source/project' })
  await assert.rejects(github.getRepository(), { code: 'project-required' })
  await assert.rejects(github.getRepository(path.join(plain, 'gone')), { code: 'project-unavailable' })
  await assert.rejects(github.getRepository(plain), { code: 'no-remote' })
  await execFile('git', ['remote', 'remove', 'upstream'], { cwd: directory })
  await assert.rejects(github.getRepository(directory), { code: 'no-remote' })
})

test('classic and fine-grained PATs validate once before a write and return the server profile', async () => {
  const keychain = memoryKeychain()
  const requests = []
  const github = createGitHub({
    keychain, run: missingGh, fetch: async (url, options) => {
      requests.push([url.pathname, options.headers.Authorization])
      return [`Bearer ${classic}`, `Bearer ${fineGrained}`].includes(options.headers.Authorization)
        ? Response.json(user) : new Response(null, { status: 401 })
    },
  })
  for (const token of [classic, fineGrained]) {
    const status = await github.connectPat(` ${token}\n`)
    assert.deepEqual([status.source, status.login, status.name, status.avatarUrl], ['pat', user.login, user.name, user.avatar_url])
  }
  assert.deepEqual(requests, [['/user', `Bearer ${classic}`], ['/user', `Bearer ${fineGrained}`]])
  await assert.rejects(github.connectPat('github_pat_'), { code: 'token-format' })
  await assert.rejects(github.connectPat('ghp_rejected'), { code: 'invalid-token' })
  assert.deepEqual(keychain.writes, [classic, fineGrained])
  assert.equal((await github.getStatus()).patPresent, true)
  assert.equal((await github.disconnectPat()).patPresent, false)
  assert.equal(await keychain.read(), null)
})

test('PAT validation distinguishes network, timeout, forbidden, rate-limit and malformed responses', async (t) => {
  const responses = [
    [async () => { throw new TypeError('fetch failed') }, 'network'],
    [async () => new Response(null, { status: 403 }), 'forbidden'],
    [async () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }), 'rate-limit'],
    [async () => new Response(null, { status: 429 }), 'rate-limit'],
    [async () => Response.json({ login: null }), 'response'],
  ]
  for (const [request, code] of responses) {
    const keychain = memoryKeychain()
    const github = createGitHub({ keychain, fetch: request })
    await assert.rejects(github.connectPat(classic), { code })
    assert.deepEqual(keychain.writes, [])
  }

  const server = createServer(() => {})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const stalled = createGitHub({ keychain: memoryKeychain(), apiUrl: `http://127.0.0.1:${server.address().port}`, requestTimeout: 40 })
  await assert.rejects(stalled.connectPat(classic), { code: 'timeout' })
})

test('PR REST calls the selected repository directly and preserves API errors for the sidebar', async (t) => {
  const directory = await repoFixture(t, { origin: 'git@github.com:example/ssh-repo.git' })
  const requests = []
  let result = Response.json([{ number: 8, title: 'Review this change', html_url: 'https://github.com/example/ssh-repo/pull/8',
    head: { ref: 'feature' }, draft: true }])
  const github = createGitHub({ keychain: memoryKeychain(fineGrained), run: missingGh, fetch: async (url, { headers }) => {
    requests.push([url.href, headers.Authorization])
    return result
  } })
  assert.deepEqual(await github.listPullRequests(directory), [{ number: 8, title: 'Review this change',
    branch: 'feature', url: 'https://github.com/example/ssh-repo/pull/8', draft: true }])
  assert.deepEqual(requests, [['https://api.github.com/repos/example/ssh-repo/pulls?state=open&per_page=30', `Bearer ${fineGrained}`]])
  result = Response.json([])
  assert.deepEqual(await github.listPullRequests(directory), [])
  result = new Response(null, { status: 404 })
  await assert.rejects(github.listPullRequests(directory), { code: 'repo-access' })
  result = new Response(null, { status: 403 })
  await assert.rejects(github.listPullRequests(directory), { code: 'forbidden' })
  result = new Response(null, { status: 401 })
  await assert.rejects(github.listPullRequests(directory), { code: 'invalid-token' })
})

test('gh detection, auth and PR commands share the macOS PATH and use the same repo as the REST lookup', { skip: process.platform === 'win32' }, async (t) => {
  const directory = await repoFixture(t, { origin: 'https://github.com/example/fixture.git' })
  const bin = path.join(directory, 'custom-bin')
  await mkdir(bin)
  const commands = path.join(directory, 'gh-commands')
  await writeFile(path.join(bin, 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> "${commands}"
case "$1" in
  --version) printf '%s\\n' 'gh version fixture';;
  auth) exit 0;;
  api) printf '%s\\n' '${JSON.stringify(user)}';;
  pr) printf '%s\\n' '[{"number":3,"title":"CLI fixture","headRefName":"patch","url":"https://github.com/example/fixture/pull/3","isDraft":false}]';;
  *) exit 1;;
esac
`, { mode: 0o700 })
  const environment = () => executableEnvironment({ PATH: bin, GIT_DIR: '/invalid-parent-git-dir' })
  assert.ok(environment().PATH.split(path.delimiter).includes('/opt/homebrew/bin'))
  assert.ok(environment().PATH.split(path.delimiter).includes('/usr/local/bin'))
  const github = createGitHub({ keychain: memoryKeychain(), environment })
  const status = await github.getStatus()
  assert.equal(status.ghInstalled, true)
  assert.equal(status.ghAuthenticated, true)
  assert.equal(status.source, 'gh')
  assert.equal((await github.listPullRequests(directory))[0].branch, 'patch')
  const { stdout } = await execFile('cat', [commands])
  assert.match(stdout, /^--version\nauth status --hostname github\.com --active\napi --hostname github\.com user\n/m)
  assert.match(stdout, /^pr list --repo github\.com\/example\/fixture --state open --limit 30 --json /m)
})

test('macOS Keychain stores and reopens both PAT formats and deletes the disposable item', { skip: process.platform !== 'darwin' }, async (t) => {
  const directory = await tempFolder(t)
  const file = path.join(directory, 'test.keychain')
  const run = (args) => execFile('/usr/bin/security', args, { timeout: 5000 })
  await run(['create-keychain', '-p', 'disposable-keychain-password', file])
  try {
    await run(['unlock-keychain', '-p', 'disposable-keychain-password', file])
    const keychain = createKeychain({ file })
    assert.equal(await keychain.read(), null)
    for (const token of [classic, fineGrained]) {
      await keychain.write(token)
      assert.equal(await createKeychain({ file }).read(), token)
    }
    await keychain.remove()
    await keychain.remove()
    assert.equal(await keychain.read(), null)
  } finally {
    await run(['delete-keychain', file])
  }
})
