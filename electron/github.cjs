const { execFile } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')
const { shell } = require('electron')

const execFileAsync = promisify(execFile)
const KEYCHAIN_SERVICE = 'com.zcode.app.github'
const KEYCHAIN_ACCOUNT = 'zcode'
const GH_CANDIDATES = [
  '/opt/homebrew/bin/gh',
  '/usr/local/bin/gh',
  '/usr/bin/gh',
  path.join(os.homedir(), '.local', 'bin', 'gh'),
  path.join(os.homedir(), 'bin', 'gh'),
]

function findGh() {
  return GH_CANDIDATES.find((candidate) => fs.existsSync(candidate)) ?? null
}

function parseGitHubRemote(remote) {
  const value = remote.trim().replace(/\.git$/, '')
  const ssh = value.match(/^git@github\.com:([^/]+)\/(.+)$/i)
  if (ssh) return { owner: ssh[1], repo: ssh[2] }
  try {
    const url = new URL(value)
    if (url.hostname.toLowerCase() !== 'github.com') return null
    const [owner, repo] = url.pathname.replace(/^\//, '').split('/')
    if (!owner || !repo) return null
    return { owner, repo }
  } catch {
    return null
  }
}

async function getRepository(directory) {
  if (typeof directory !== 'string' || !directory) {
    throw new Error('A project directory is required')
  }
  const { stdout } = await execFileAsync('/usr/bin/git', ['remote', 'get-url', 'origin'], {
    cwd: directory,
    timeout: 8000,
  })
  const parsed = parseGitHubRemote(stdout)
  if (!parsed) throw new Error('No GitHub remote repository found')
  return {
    ...parsed,
    webUrl: `https://github.com/${parsed.owner}/${parsed.repo}`,
  }
}

async function runSecurity(args, input) {
  return execFileAsync('/usr/bin/security', args, {
    timeout: 8000,
    input,
  })
}

async function readPat() {
  try {
    const { stdout } = await runSecurity([
      'find-generic-password',
      '-s',
      KEYCHAIN_SERVICE,
      '-a',
      KEYCHAIN_ACCOUNT,
      '-w',
    ])
    return stdout.trim() || null
  } catch {
    return null
  }
}

async function writePat(token) {
  await runSecurity([
    'add-generic-password',
    '-U',
    '-s',
    KEYCHAIN_SERVICE,
    '-a',
    KEYCHAIN_ACCOUNT,
    '-w',
    token,
  ])
}

async function removePat() {
  try {
    await runSecurity([
      'delete-generic-password',
      '-s',
      KEYCHAIN_SERVICE,
      '-a',
      KEYCHAIN_ACCOUNT,
    ])
  } catch {
    // Already absent.
  }
}

async function fetchGitHubUser(token) {
  const response = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'Z-code',
    },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`GitHub token validation failed (${response.status})`)
  const user = await response.json()
  return {
    login: typeof user.login === 'string' ? user.login : null,
    name: typeof user.name === 'string' ? user.name : null,
    avatarUrl: typeof user.avatar_url === 'string' ? user.avatar_url : null,
  }
}

async function ghInstalled() {
  const gh = findGh()
  if (!gh) return false
  try {
    await execFileAsync(gh, ['--version'], { timeout: 5000 })
    return true
  } catch {
    return false
  }
}

async function fetchGhUser() {
  const gh = findGh()
  if (!gh) return null
  try {
    const { stdout } = await execFileAsync(gh, ['api', 'user'], {
      timeout: 15000,
      env: process.env,
    })
    const user = JSON.parse(stdout)
    return {
      login: typeof user.login === 'string' ? user.login : null,
      name: typeof user.name === 'string' ? user.name : null,
      avatarUrl: typeof user.avatar_url === 'string' ? user.avatar_url : null,
    }
  } catch {
    return null
  }
}

async function getStatus() {
  const installed = await ghInstalled()
  const ghUser = installed ? await fetchGhUser() : null
  const pat = await readPat()
  let patUser = null
  if (pat) {
    try {
      patUser = await fetchGitHubUser(pat)
    } catch {
      patUser = null
    }
  }

  const source = patUser ? 'pat' : ghUser ? 'gh' : null
  const user = patUser ?? ghUser
  return {
    connected: Boolean(source),
    source,
    login: user?.login ?? null,
    name: user?.name ?? null,
    avatarUrl: user?.avatarUrl ?? null,
    ghInstalled: installed,
    ghAuthenticated: Boolean(ghUser),
    patPresent: Boolean(pat),
  }
}

async function connectPat(token) {
  const clean = typeof token === 'string' ? token.trim() : ''
  if (!clean || clean.length > 512) throw new Error('Invalid GitHub token')
  await fetchGitHubUser(clean)
  await writePat(clean)
  return getStatus()
}

async function disconnectPat() {
  await removePat()
  return getStatus()
}

async function listPullRequests(directory) {
  const status = await getStatus()
  if (!status.connected) throw new Error('GitHub is not connected')
  const repo = await getRepository(directory)

  if (status.source === 'pat') {
    const pat = await readPat()
    if (!pat) throw new Error('GitHub token is unavailable')
    const response = await fetch(
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/pulls?state=open&per_page=30`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${pat}`,
          'User-Agent': 'Z-code',
        },
        signal: AbortSignal.timeout(15000),
      },
    )
    if (!response.ok) throw new Error(`GitHub pull requests failed (${response.status})`)
    const items = await response.json()
    return items.map((item) => ({
      number: Number(item.number),
      title: String(item.title ?? ''),
      branch: String(item.head?.ref ?? ''),
      url: String(item.html_url ?? ''),
      draft: Boolean(item.draft),
    }))
  }

  const gh = findGh()
  if (!gh) throw new Error('GitHub CLI was not found')
  const { stdout } = await execFileAsync(
    gh,
    ['pr', 'list', '--json', 'number,title,headRefName,url,isDraft', '--limit', '30'],
    { cwd: directory, timeout: 20000, env: process.env },
  )
  const items = JSON.parse(stdout)
  return items.map((item) => ({
    number: Number(item.number),
    title: String(item.title ?? ''),
    branch: String(item.headRefName ?? ''),
    url: String(item.url ?? ''),
    draft: Boolean(item.isDraft),
  }))
}

async function openRepository(directory) {
  const repo = await getRepository(directory)
  await shell.openExternal(repo.webUrl)
  return repo.webUrl
}

async function openExternal(url) {
  if (typeof url !== 'string' || !/^https:\/\/github\.com\//i.test(url)) {
    throw new Error('Only GitHub URLs can be opened')
  }
  await shell.openExternal(url)
  return true
}

module.exports = {
  getStatus,
  connectPat,
  disconnectPat,
  listPullRequests,
  openRepository,
  openExternal,
}