import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const classic = 'ghp_zcode_smoke_classic'
const fine = 'github_pat_zcode_smoke_fine'
const invalid = 'ghp_zcode_smoke_invalid'
const slow = 'ghp_zcode_smoke_slow'
const avatar = 'https://avatars.githubusercontent.com/u/1?v=4'
const avatarPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

export async function createGitHubDesktopFixture(home) {
  const keychain = path.join(home, 'github-smoke.keychain')
  const password = 'disposable-desktop-smoke'
  const service = 'com.zcode.app.github'
  const bin = path.join(home, '.local', 'bin')
  const cliLog = path.join(home, 'github-cli.log')
  const ghPause = path.join(home, 'hold-gh-auth')
  const ghConfig = path.join(home, 'gh-config')
  await mkdir(bin, { recursive: true })
  await mkdir(ghConfig)
  const ghProgram = path.join(bin, 'gh')
  const realGh = process.env.ZCODE_SMOKE_REAL_GH
  const fakeGh = `#!/bin/sh
printf '%s\\n' "$*" >> "$ZCODE_SMOKE_GH_LOG"
case "$1" in
  --version) printf '%s\\n' 'gh version test fixture';;
  auth) while [ -f "$ZCODE_SMOKE_GH_PAUSE" ]; do sleep 0.05; done;;
  api) printf '%s\\n' '{"login":"cli-smoke","name":"CLI Fixture"}';;
  pr) printf '%s\\n' '[{"number":9,"title":"CLI pull request","headRefName":"cli","url":"https://github.com/fixture/http-project/pull/9","isDraft":false}]';;
  *) exit 1;;
esac
`
  const installFixtureCli = () => writeFile(ghProgram, fakeGh, { mode: 0o700 })
  if (realGh) await symlink(realGh, ghProgram)
  else await installFixtureCli()

  const projects = []
  for (const [id, name, remote] of [
    ['ssh-project', 'SSH fixture', 'git@github.com:fixture/ssh-project.git'],
    ['http-project', 'HTTPS fixture', 'https://github.com/fixture/http-project.git'],
    ['no-remote', 'Local fixture', 'https://gitlab.example/fixture/project.git'],
  ]) {
    const directory = path.join(home, id)
    await mkdir(directory)
    execFileSync('/usr/bin/git', ['init', '-q', directory])
    execFileSync('/usr/bin/git', ['-C', directory, 'remote', 'add', 'origin', remote])
    projects.push({ id, name, path: directory, branch: '' })
  }

  const requests = []
  let holdSsh = false
  let delayedSsh
  let denyPr = false
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url, 'http://localhost')
    const token = incoming.headers.authorization
    requests.push({ path: url.pathname, search: url.search, token })
    const json = (body) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    if (url.pathname === '/user') {
      if (token === `Bearer ${slow}`) return
      if (token === `Bearer ${classic}`) return json({ login: 'classic-smoke', name: 'Classic Fixture', avatar_url: avatar })
      if (token === `Bearer ${fine}`) return json({ login: 'fine-smoke', name: 'Fine-grained Fixture', avatar_url: avatar })
      return response.writeHead(401).end()
    }
    if (token !== `Bearer ${fine}` || !url.pathname.endsWith('/pulls')) return response.writeHead(401).end()
    if (denyPr) return response.writeHead(403).end()
    const repo = url.pathname.split('/')[3]
    const answer = () => json([{
      number: repo === 'ssh-project' ? 7 : 8,
      title: repo === 'ssh-project' ? 'SSH pull request' : 'HTTPS pull request',
      head: { ref: 'fixture-branch' },
      html_url: `https://github.com/fixture/${repo}/pull/${repo === 'ssh-project' ? 7 : 8}`,
      draft: false,
    }])
    if (repo === 'ssh-project' && holdSsh) delayedSsh = answer
    else answer()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  const security = (args) => execFileSync('/usr/bin/security', args, {
    encoding: 'utf8', timeout: 6000, stdio: ['ignore', 'pipe', 'pipe'],
  })
  try {
    security(['create-keychain', '-p', password, keychain])
    security(['unlock-keychain', '-p', password, keychain])
  } catch (error) {
    try { security(['delete-keychain', keychain]) } catch { /* Keychain may not have been created. */ }
    server.closeAllConnections()
    server.close()
    throw error
  }

  return {
    env: {
      HOME: home, GH_CONFIG_DIR: ghConfig,
      GH_TOKEN: '', GITHUB_TOKEN: '', GH_ENTERPRISE_TOKEN: '', GITHUB_ENTERPRISE_TOKEN: '',
      ZCODE_SMOKE_GH_LOG: cliLog, ZCODE_SMOKE_GH_PAUSE: ghPause, ZCODE_SMOKE_GITHUB_ORIGIN: `http://127.0.0.1:${server.address().port}`,
    },
    requests,
    projects,
    cliLog,
    pauseGhAuth: () => writeFile(ghPause, ''),
    releaseGhAuth: () => unlink(ghPause),
    usingRealGh: Boolean(realGh),
    async useFixtureCli() {
      await unlink(ghProgram)
      await installFixtureCli()
    },
    openUrl: path.join(home, 'last-github-url'),
    savedToken() {
      try {
        return security(['find-generic-password', '-a', 'zcode', '-s', service, '-w', keychain]).trim()
      } catch (error) {
        if (error.status === 44) return null
        throw error
      }
    },
    holdSsh() { holdSsh = true },
    sshReady() { return Boolean(delayedSsh) },
    releaseSsh() { holdSsh = false; delayedSsh?.() },
    denyPr() { denyPr = true },
    async close() {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
      security(['delete-keychain', keychain])
    },
  }
}

export async function verifyGitHubDesktop(fixture, { call, onProtocol, evaluate, until, click, fill, waitText }) {
  const settings = async () => { await click('打开设置'); await click('GitHub') }
  const pr = () => click('Pull requests')
  const tokenInput = 'input[aria-label="Personal Access Token"]'
  const submit = async (token) => { await fill(tokenInput, token); await click('连接') }
  const readOpened = async (expected) => until(
    () => readFile(fixture.openUrl, 'utf8').then((url) => url === expected, () => false), expected,
  )
  const choose = async (name) => { await click('项目'); await click(name, true) }

  onProtocol('Fetch.requestPaused', ({ requestId }) => {
    void call('Fetch.fulfillRequest', {
      requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: avatarPng,
    })
  })
  await call('Fetch.enable', { patterns: [{ urlPattern: 'https://avatars.githubusercontent.com/*' }] })

  await click('GitHub')
  if (fixture.usingRealGh) {
    await waitText('已安装')
    await waitText('未登录')
    assert.deepEqual(await evaluate('window.zcode.github.status().then(({ ghInstalled, ghAuthenticated }) => [ghInstalled, ghAuthenticated])'), [true, false])
    await fixture.useFixtureCli()
    await click('刷新状态')
  }
  await waitText('CLI Fixture')
  await waitText('已安装')
  await waitText('已登录')
  await waitText('请先选择本地项目。')
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent.trim() === '打开仓库')?.disabled`), true)
  await click('返回')
  await pr()
  await waitText('请先选择本地项目。')
  await settings()

  await submit(invalid)
  await waitText('GitHub 拒绝了此凭据（401）')
  assert.equal(fixture.savedToken(), null)
  await submit(slow)
  await waitText('GitHub 请求超时')
  assert.equal(fixture.savedToken(), null)
  await fixture.pauseGhAuth()
  await click('刷新状态')
  try {
    await submit(classic)
    await waitText('已连接为 classic-smoke')
    assert.equal(fixture.savedToken(), classic)
  } finally {
    await fixture.releaseGhAuth()
  }
  await until(() => evaluate(`[...document.querySelectorAll('button')].some((button) =>
    button.textContent.trim() === '刷新状态' && !button.disabled)`), 'concurrent CLI refresh complete')
  await waitText('已连接为 classic-smoke')
  await until(() => evaluate(`[...document.images].some((image) => image.src.startsWith('https://avatars.githubusercontent.com/') && image.naturalWidth > 0)`), 'GitHub avatar loaded under packaged CSP')
  await submit(fine)
  await waitText('已连接为 fine-smoke')
  assert.equal(fixture.savedToken(), fine)
  assert.deepEqual(new Set(fixture.requests.filter(({ path }) => path === '/user').map(({ token }) => token)),
    new Set([invalid, slow, classic, fine].map((token) => `Bearer ${token}`)))

  await evaluate(`localStorage.setItem('zcode.desktop.user-projects.v1', JSON.stringify(${JSON.stringify(fixture.projects)}))`)
  await call('Page.reload', {})
  await settings()
  await waitText('已连接为 fine-smoke')
  await waitText('fixture/ssh-project')
  await click('打开仓库')
  await readOpened('https://github.com/fixture/ssh-project')
  await click('返回')
  await pr()
  await waitText('SSH pull request')
  await click('#7', true)
  await readOpened('https://github.com/fixture/ssh-project/pull/7')

  await settings()
  await choose('HTTPS fixture')
  await click('GitHub')
  await waitText('fixture/http-project')
  await click('打开仓库')
  await readOpened('https://github.com/fixture/http-project')
  fixture.holdSsh()
  await choose('SSH fixture')
  await until(() => fixture.sshReady(), 'prior project PR request pending')
  await click('HTTPS fixture', true)
  await click('返回')
  await waitText('HTTPS pull request')
  fixture.releaseSsh()
  await delay(250)
  assert.equal(await evaluate(`document.body.innerText.includes('SSH pull request')`), false)

  fixture.denyPr()
  await pr()
  await pr()
  await waitText('GitHub 拒绝访问（403）')
  await settings()
  await click('断开 PAT')
  await waitText('CLI Fixture')
  assert.equal(fixture.savedToken(), null)
  await click('返回')
  await waitText('CLI pull request')
  const log = await readFile(fixture.cliLog, 'utf8')
  assert.match(log, /^--version$/m)
  assert.match(log, /^auth status --hostname github\.com --active$/m)
  assert.match(log, /^pr list --repo github\.com\/fixture\/http-project --state open /m)

  await settings()
  await choose('Local fixture')
  await click('GitHub')
  await waitText('当前项目未关联 GitHub 远程仓库。')
  await click('返回')
  await waitText('当前项目未关联 GitHub 远程仓库。')
  assert.ok(fixture.requests.some(({ search }) => search === '?state=open&per_page=30'))
  assert.ok(fixture.requests.some(({ path, token }) =>
    path === '/repos/fixture/http-project/pulls' && token === `Bearer ${fine}`))
  await call('Fetch.disable')
  await evaluate("localStorage.removeItem('zcode.desktop.user-projects.v1')")
}
