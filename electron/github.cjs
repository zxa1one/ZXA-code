const { execFile } = require('node:child_process')
const { mkdir, readFile, rename, rm, stat, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')
const { executableEnvironment } = require('../dist-electron/ecosystem/process.js')

const exec = promisify(execFile)
const GH_HOST = 'github.com'
const API_URL = 'https://api.github.com'
const PR_LIMIT = '30'
const KEYCHAIN_SERVICE = 'com.zcode.app.github'
const KEYCHAIN_ACCOUNT = 'zcode'
const AVATAR_ORIGIN = 'https://avatars.githubusercontent.com'

const messages = {
  'project-required': 'Select a local project first.',
  'project-unavailable': 'The selected project folder is unavailable.',
  'no-remote': 'The selected project has no GitHub remote.',
  'git-unavailable': 'Git could not read the selected project.',
  'token-format': 'Enter a classic or fine-grained GitHub Personal Access Token.',
  'invalid-token': 'GitHub rejected the token (401). Check that it is valid and has not expired.',
  'forbidden': 'GitHub denied access. Check token permissions and organization authorization.',
  'repo-access': 'The repository is unavailable to the connected GitHub account.',
  'rate-limit': 'GitHub rate limit reached. Try again later.',
  'timeout': 'The GitHub request timed out. Check your connection and retry.',
  'network': 'Could not reach GitHub. Check your network connection.',
  'service': 'GitHub could not complete the request. Try again later.',
  'response': 'GitHub returned an unexpected response.',
  'keychain-read': 'The saved token could not be read. Unlock the local credential store and retry.',
  'keychain-write': 'The token could not be saved to the local credential store.',
  'keychain-delete': 'The token could not be removed from the local credential store.',
  'gh-command': 'GitHub CLI could not complete the request.',
  'not-connected': 'Connect GitHub in Settings or sign in with gh auth login.',
  'open-url': 'The GitHub page could not be opened.',
}

class GitHubError extends Error {
  constructor(code) {
    super(`[github:${code}] ${messages[code]}`)
    this.code = code
  }
}

function parseGitHubRemote(remote) {
  if (typeof remote !== 'string') return null
  const value = remote.trim()
  const scp = /^(?:git@)?github\.com:([^\s]+)$/i.exec(value)
  let pathname = scp?.[1]
  if (!pathname) {
    try {
      const { protocol, hostname, pathname: urlPath, search, hash } = new URL(value)
      const host = hostname.toLowerCase()
      const githubSsh = protocol === 'ssh:' && host === 'ssh.github.com'
      if (!['https:', 'http:', 'ssh:', 'git:'].includes(protocol) ||
          (host !== GH_HOST && !githubSsh) || search || hash) return null
      pathname = urlPath.replace(/^\//, '')
    } catch {
      return null
    }
  }
  const match = /^([a-z0-9_-]+)\/([a-z0-9._-]+)\/?$/i.exec(pathname)
  if (!match) return null
  const [, owner, name] = match
  const repo = name.replace(/\.git$/i, '')
  if (!repo || repo === '.' || repo === '..') return null
  return { owner, repo }
}

function githubUrl(input, origin = 'https://github.com') {
  if (typeof input !== 'string') return null
  try {
    const url = new URL(input)
    if (url.origin === origin && !url.username && !url.password) return url.href
  } catch {
    // Malformed addresses are not displayed or opened.
  }
  return null
}

function userProfile(data) {
  if (typeof data?.login !== 'string' || !data.login.trim()) throw new GitHubError('response')
  return {
    login: data.login,
    name: typeof data.name === 'string' && data.name.trim() ? data.name : null,
    avatarUrl: githubUrl(data.avatar_url, AVATAR_ORIGIN),
  }
}

function normalizePullRequests(data, source) {
  if (!Array.isArray(data)) throw new GitHubError('response')
  return data.flatMap((item) => {
    const cli = source === 'gh'
    const url = githubUrl(cli ? item?.url : item?.html_url)
    if (!Number.isSafeInteger(item?.number) || item.number < 1 || !url ||
        typeof item.title !== 'string') return []
    const branch = cli ? item.headRefName : item.head?.ref
    return [{ number: item.number, title: item.title, branch: typeof branch === 'string' ? branch : '',
      url, draft: (cli ? item.isDraft : item.draft) === true }]
  })
}

function createKeychain({ service = KEYCHAIN_SERVICE, file } = {}) {
  const selectors = ['-a', KEYCHAIN_ACCOUNT, '-s', service]
  const keychains = file ? [file] : []
  const run = (args) => exec('/usr/bin/security', args, { timeout: 8000, maxBuffer: 64 * 1024 })

  async function read() {
    try {
      const { stdout } = await run(['find-generic-password', ...selectors, '-w', ...keychains])
      return stdout.trim() || null
    } catch (error) {
      if (error.code === 44) return null
      throw new GitHubError('keychain-read')
    }
  }

  return {
    read,
    async write(token) {
      // Pass the command over stdin to keep the secret out of argv and exec errors.
      const quote = (arg) => `"${arg.replace(/[\\"]/g, '\\$&')}"`
      const args = ['add-generic-password', '-U', ...selectors, '-w', token, ...keychains]
      const command = exec('/usr/bin/security', ['-i', '-q'], { timeout: 8000, maxBuffer: 64 * 1024 })
      command.child.stdin.on('error', () => {})
      command.child.stdin.end(`${args.map(quote).join(' ')}\n`)
      try {
        await command
        if (await read() !== token) throw new Error('Keychain verification failed.')
      } catch {
        throw new GitHubError('keychain-write')
      }
    },
    async remove() {
      try {
        await run(['delete-generic-password', ...selectors, ...keychains])
      } catch (error) {
        if (error.code !== 44) throw new GitHubError('keychain-delete')
      }
    },
  }
}

// Windows has no Keychain: DPAPI-encrypted bytes live next to the engine data instead.
function createWindowsCredentialStore({ file } = {}) {
  if (!file) throw new Error('createWindowsCredentialStore needs a file path')

  function encryption() {
    // Required lazily so this module stays importable outside the Electron main process.
    const { safeStorage } = require('electron')
    if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function' ||
        !safeStorage.isEncryptionAvailable()) return null
    return safeStorage
  }

  async function read() {
    let raw
    try {
      raw = await readFile(file)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw new GitHubError('keychain-read')
    }
    const safeStorage = encryption()
    if (!safeStorage) throw new GitHubError('keychain-read')
    try {
      return safeStorage.decryptString(raw) || null
    } catch {
      throw new GitHubError('keychain-read')
    }
  }

  return {
    read,
    async write(token) {
      const safeStorage = encryption()
      if (!safeStorage) throw new GitHubError('keychain-write')
      try {
        await mkdir(path.dirname(file), { recursive: true })
        const temporary = `${file}.${process.pid}.tmp`
        await writeFile(temporary, safeStorage.encryptString(token), { mode: 0o600 })
        await rename(temporary, file)
      } catch {
        throw new GitHubError('keychain-write')
      }
      if (await read() !== token) throw new GitHubError('keychain-write')
    },
    async remove() {
      try {
        await rm(file, { force: true })
      } catch {
        throw new GitHubError('keychain-delete')
      }
    },
  }
}

// macOS keeps the token in Keychain; other platforms use the encrypted local file.
function createCredentialStore({ file, directory, platform = process.platform } = {}) {
  if (platform === 'darwin') return createKeychain({ file })
  return createWindowsCredentialStore({
    file: file ?? path.join(directory ?? process.cwd(), 'github-token.bin'),
  })
}

function httpError(status, rateLimited = false) {
  if (status === 401) return new GitHubError('invalid-token')
  if (status === 429 || (status === 403 && rateLimited)) return new GitHubError('rate-limit')
  if (status === 403) return new GitHubError('forbidden')
  if (status === 404) return new GitHubError('repo-access')
  return new GitHubError('service')
}

function cliError(error) {
  if (error.killed || error.signal === 'SIGTERM') return new GitHubError('timeout')
  const output = String(error.stderr ?? '')
  const status = /(?:HTTP|status code)\s+(\d{3})\b/i.exec(output)
  if (status) return httpError(Number(status[1]), /rate limit/i.test(output))
  if (error.code === 'ENOENT' || error.code === 4 || /not logged|auth login|no (?:oauth )?token/i.test(output)) {
    return new GitHubError('not-connected')
  }
  if (/timeout|timed out|deadline exceeded/i.test(output)) return new GitHubError('timeout')
  if (/connection|could not resolve|no such host|dial tcp|network|tls/i.test(output)) return new GitHubError('network')
  return new GitHubError('gh-command')
}

const repoRank = (name) => name === 'origin' ? 0 : name === 'upstream' ? 1 : 2

function createGitHub({
  keychain = createKeychain(),
  fetch: request = globalThis.fetch,
  apiUrl = API_URL,
  requestTimeout = 15_000,
  run = exec,
  environment = executableEnvironment,
  open = async () => { throw new GitHubError('open-url') },
} = {}) {
  let ghStatus = { ghInstalled: false, ghAuthenticated: false }
  let ghCheck
  let statusCheck
  let credentialQueue = Promise.resolve()

  function commandEnvironment() {
    const env = { ...environment() }
    if (env.PATH) env.PATH = env.PATH.split(path.delimiter).filter((entry) => path.isAbsolute(entry)).join(path.delimiter)
    // Resolve Git metadata from the selected workspace instead of an inherited git context.
    for (const name of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_CONFIG', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS']) {
      delete env[name]
    }
    return env
  }

  function gh(args, options = {}) {
    return run('gh', args, {
      timeout: 15_000, maxBuffer: 1024 * 1024, ...options,
      env: { ...commandEnvironment(), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1' },
    })
  }

  function parseJson(text) {
    try { return JSON.parse(text) } catch { throw new GitHubError('response') }
  }

  async function getRepository(directory) {
    if (!directory) throw new GitHubError('project-required')
    if (typeof directory !== 'string' || !path.isAbsolute(directory) || directory.includes('\0') ||
        !(await stat(directory).catch(() => null))?.isDirectory()) {
      throw new GitHubError('project-unavailable')
    }

    let stdout
    try {
      ({ stdout } = await run('git', ['config', '--local', '--includes', '--null', '--get-regexp', '^remote\\..*\\.url$'], {
        cwd: directory, env: commandEnvironment(), timeout: 5000, maxBuffer: 256 * 1024,
      }))
    } catch (error) {
      if ((error.code === 1 && !error.stderr) || /not a git repository|can only be used inside a git repository/i.test(error.stderr ?? '')) {
        throw new GitHubError('no-remote')
      }
      throw new GitHubError('git-unavailable')
    }
    const remotes = stdout.split('\0').flatMap((entry) => {
      const end = entry.indexOf('\n')
      if (end === -1) return []
      const match = /^remote\.(.+)\.url$/i.exec(entry.slice(0, end))
      const coordinates = parseGitHubRemote(entry.slice(end + 1))
      return match && coordinates ? [{ ...coordinates, remote: match[1] }] : []
    })
    const chosen = remotes.sort((a, b) => repoRank(a.remote) - repoRank(b.remote))[0]
    if (!chosen) throw new GitHubError('no-remote')
    const { owner, repo } = chosen
    return { owner, repo, webUrl: `https://${GH_HOST}/${owner}/${repo}` }
  }

  async function getJson(route, token) {
    const signal = AbortSignal.timeout(requestTimeout)
    let response
    try {
      response = await request(new URL(route, apiUrl), { signal, headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'Z-code',
        'X-GitHub-Api-Version': '2022-11-28',
      } })
    } catch {
      throw new GitHubError(signal.aborted ? 'timeout' : 'network')
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw httpError(response.status, response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'))
    }
    try {
      return await response.json()
    } catch {
      throw new GitHubError(signal.aborted ? 'timeout' : 'response')
    }
  }

  async function checkGh() {
    try {
      await gh(['--version'], { timeout: 5000 })
    } catch (error) {
      return { ghInstalled: false, ghAuthenticated: false,
        ...(error.code === 'ENOENT' ? {} : { ghError: cliError(error).code }) }
    }
    try {
      await gh(['auth', 'status', '--hostname', GH_HOST, '--active'])
    } catch (error) {
      const reason = cliError(error)
      if (reason.code === 'not-connected') return { ghInstalled: true, ghAuthenticated: false }
      if (reason.code === 'timeout' || reason.code === 'network') {
        return { ghInstalled: true, ghAuthenticated: false, ghError: reason.code }
      }
      // Older gh versions lack --active. The direct profile lookup also resolves
      // ambiguity when a different account on github.com is signed out.
    }
    try {
      const { stdout } = await gh(['api', '--hostname', GH_HOST, 'user'])
      return { ghInstalled: true, ghAuthenticated: true, ghUser: userProfile(parseJson(stdout)) }
    } catch (error) {
      const reason = error instanceof GitHubError ? error : cliError(error)
      return { ghInstalled: true, ghAuthenticated: false,
        ...(reason.code === 'not-connected' ? {} : { ghError: reason.code }) }
    }
  }

  function refreshGh() {
    if (!ghCheck) {
      ghCheck = checkGh().then((next) => (ghStatus = next)).finally(() => { ghCheck = undefined })
    }
    return ghCheck
  }

  function makeStatus({ ghUser, ...cli }, patPresent, patUser, patError) {
    const user = patUser ?? ghUser
    return {
      ...cli, patPresent, ...(patError ? { patError } : {}),
      connected: Boolean(user), source: patUser ? 'pat' : ghUser ? 'gh' : null,
      login: user?.login ?? null, name: user?.name ?? null, avatarUrl: user?.avatarUrl ?? null,
    }
  }

  async function checkPat() {
    let token
    try {
      token = await keychain.read()
      if (!token) return { present: false }
      return { present: true, user: userProfile(await getJson('/user', token)) }
    } catch (error) {
      return { present: Boolean(token), error: error instanceof GitHubError ? error.code : 'keychain-read' }
    }
  }

  function getStatus() {
    if (!statusCheck) {
      statusCheck = Promise.all([refreshGh(), checkPat()]).then(([cli, pat]) =>
        makeStatus(cli, pat.present, pat.user, pat.error),
      ).finally(() => { statusCheck = undefined })
    }
    return statusCheck
  }

  function updateCredential(operation) {
    // Keep the validation/write/read-back transaction ordered with disconnects.
    const pending = credentialQueue.then(operation)
    credentialQueue = pending.catch(() => {})
    return pending
  }

  function connectPat(token) {
    return updateCredential(async () => {
      const clean = typeof token === 'string' ? token.trim() : ''
      if (!/^[a-z0-9_-]{1,512}$/i.test(clean) || /^(ghp_|github_pat_)$/.test(clean)) throw new GitHubError('token-format')
      const user = userProfile(await getJson('/user', clean))
      await keychain.write(clean)
      return makeStatus(ghStatus, true, user)
    })
  }

  function disconnectPat() {
    return updateCredential(async () => {
      await keychain.remove()
      return makeStatus(await refreshGh(), false)
    })
  }

  async function listWithGh(repo) {
    let stdout
    try {
      ({ stdout } = await gh(['pr', 'list', '--repo', `${GH_HOST}/${repo.owner}/${repo.repo}`,
        '--state', 'open', '--limit', PR_LIMIT, '--json', 'number,title,headRefName,url,isDraft'], { timeout: 20_000 }))
    } catch (error) {
      throw cliError(error)
    }
    return normalizePullRequests(parseJson(stdout), 'gh')
  }

  async function listPullRequests(directory) {
    const repo = await getRepository(directory)
    let patError
    let token
    try {
      token = await keychain.read()
    } catch (error) {
      patError = error
    }
    if (token) {
      try {
        const route = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/pulls?state=open&per_page=${PR_LIMIT}`
        return normalizePullRequests(await getJson(route, token), 'pat')
      } catch (error) {
        if (error.code !== 'invalid-token') throw error
        patError = error
      }
    }

    try {
      return await listWithGh(repo)
    } catch (error) {
      if (patError && error.code === 'not-connected') throw patError
      throw error
    }
  }

  async function openExternal(input) {
    const url = githubUrl(input)
    if (!url) throw new GitHubError('open-url')
    try { await open(url) } catch { throw new GitHubError('open-url') }
    return true
  }

  async function openRepository(directory) {
    const { webUrl } = await getRepository(directory)
    await openExternal(webUrl)
    return webUrl
  }

  async function apiRequest({ directory, method = 'GET', route, body, signal } = {}) {
    const verb = String(method || 'GET').toUpperCase()
    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(verb)) {
      throw new Error('Unsupported GitHub HTTP method. Use GET, POST, PATCH, or DELETE.')
    }
    const raw = typeof route === 'string' ? route.trim() : ''
    if (!raw || /[\r\n\0]/.test(raw) || /^https?:\/\//i.test(raw) || raw.startsWith('//')) {
      throw new Error('GitHub API path must be a relative route such as "actions/runs" or "/repos/owner/repo/releases".')
    }
    const repo = await getRepository(directory)
    const prefix = '/repos/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo)
    const resolved = raw.startsWith('/') ? raw : prefix + '/' + raw
    if (/[\\#]/.test(resolved) || /%(?:2e|2f|5c|25)/i.test(resolved.split('?')[0])) throw new Error('Invalid GitHub repository route.')
    const base = new URL(apiUrl)
    const target = new URL(resolved, base)
    const location = target.pathname.toLowerCase()
    if (target.origin !== base.origin || (location !== prefix.toLowerCase() && !location.startsWith(prefix.toLowerCase() + '/'))) {
      throw new Error('GitHub tools can access only the active project repository.')
    }

    const token = await keychain.read()

    const redact = (value) => (token ? String(value).replaceAll(token, '[redacted]') : String(value))
      .replace(/Bearer\s+[^\s"',]+/gi, 'Bearer [redacted]')

    if (token) {
      const timeoutSignal = AbortSignal.timeout(Math.max(requestTimeout, 20_000))
      const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
      let response
      try {
        response = await request(target, {
          method: verb,
          signal: combined,
          redirect: 'error',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'Z-code',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        })
      } catch (error) {
        if (signal?.aborted) throw error
        throw new GitHubError(timeoutSignal.aborted ? 'timeout' : 'network')
      }
      const text = await response.text().catch(() => '')
      const clean = redact(text)
      if (!response.ok) {
        if (response.status === 401) throw new GitHubError('invalid-token')
        let detail = clean
        try {
          const parsed = JSON.parse(clean)
          if (parsed?.message) detail = parsed.message
        } catch { /* Keep raw text. */ }
        throw new Error(`GitHub API ${verb} ${resolved} failed (HTTP ${response.status}): ${detail.slice(0, 600)}`)
      } else {
        let formatted = clean
        try { formatted = clean ? JSON.stringify(JSON.parse(clean), null, 2) : '(empty response)' } catch { /* Keep text. */ }
        return { status: response.status, route: resolved, output: formatted }
      }
    }

    try {
      const args = ['api', '--hostname', GH_HOST, '-X', verb, resolved]
      if (body !== undefined) {
        for (const [key, value] of Object.entries(body)) {
          if (typeof value === 'string') args.push('-f', `${key}=${value}`)
          else args.push('-F', `${key}=${JSON.stringify(value)}`)
        }
      }
      const { stdout } = await gh(args, { timeout: 25_000, maxBuffer: 2 * 1024 * 1024, signal })
      let formatted = stdout
      try { formatted = stdout.trim() ? JSON.stringify(JSON.parse(stdout), null, 2) : '(empty response)' } catch { /* Keep text. */ }
      return { status: 200, route: resolved, output: formatted }
    } catch (error) {
      if (signal?.aborted) throw error
      const detail = redact(error?.stderr || error?.message || 'GitHub API request failed.')
      throw new Error(`GitHub API ${verb} ${resolved} failed: ${detail.slice(0, 600)}`)
    }
  }

  async function isAvailable(directory, signal) {
    try {
      signal?.throwIfAborted()
      await getRepository(directory)
      if (await keychain.read()) return true
      // A short authentication check avoids advertising an unconfigured tool.
      await gh(['auth', 'status', '--hostname', GH_HOST, '--active'], { timeout: 1500, signal })
      return true
    } catch {
      return false
    }
  }

  return { getStatus, connectPat, disconnectPat, getRepository, listPullRequests, openRepository, openExternal, apiRequest, isAvailable }
}

module.exports = { createGitHub, createKeychain, createCredentialStore, createWindowsCredentialStore, parseGitHubRemote }
