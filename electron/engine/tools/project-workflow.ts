import { execFile } from 'node:child_process'
import { mkdir, realpath } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'
import { headTail } from '../core/context.js'
import { executableEnvironment } from '../ecosystem/process.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import { decodeText, inside, protectedWorkspaceEntry, readState, resolveTarget } from './workspace.js'

const run = promisify(execFile)

export async function projectRules(root: string, target: string, seen: Set<string>, signal: AbortSignal, providerKey?: string) {
  const absolute = path.resolve(root, target)
  if (!inside(root, absolute)) return ''
  const directories = ['.']
  const names = path.relative(root, absolute).split(path.sep).filter(Boolean).slice(0, 7)
  for (let depth = 1; depth <= names.length; depth++) directories.push(names.slice(0, depth).join(path.sep))
  const excerpts: string[] = []
  for (const directory of directories) {
    signal.throwIfAborted()
    const relative = path.join(directory, 'AGENTS.md')
    if (seen.has(relative) || seen.size >= 12) continue
    try {
      const file = await resolveTarget(root, relative)
      const bytes = await readState(file, 64_000)
      if (!bytes || seen.has(relative) || seen.size >= 12) continue
      const text = headTail(decodeText(bytes.bytes).trim(), 5_000)
      seen.add(relative)
      if (text) excerpts.push(`${relative}\n${sanitizeToolOutput('workspace-file', relative, text, providerKey ? [providerKey] : undefined).content}`)
    } catch {
      signal.throwIfAborted()
    }
  }
  return excerpts.length ? 'Project guidance for these paths, subordinate to user intent and engine permissions:\n' + excerpts.join('\n\n') : ''
}

export function projectShortcut(text: string) {
  const match = /^\s*\/(test|review)(?:\s+([\s\S]*))?$/u.exec(text)
  if (!match) return undefined
  return { name: match[1] as 'test' | 'review', target: match[2]?.trim() ?? '' }
}

export async function testCommandHint(root: string) {
  try {
    const file = await resolveTarget(root, 'package.json')
    const state = await readState(file, 150_000)
    if (state) {
      const manifest = JSON.parse(decodeText(state.bytes))
      const manager = /^((?:npm|pnpm|yarn|bun))@/.exec(manifest.packageManager ?? '')?.[1] ?? 'npm'
      if (typeof manifest.scripts?.test === 'string') return `${manager} test`
    }
  } catch { /* Inspect another supported project layout. */ }
  for (const [file, command] of [['go.mod', 'go test ./...'], ['Cargo.toml', 'cargo test'], ['pyproject.toml', 'python -m pytest']]) {
    try {
      await resolveTarget(root, file)
      return command
    } catch { /* Not this project type. */ }
  }
  return ''
}

async function git(directory: string, args: string[], signal?: AbortSignal, timeout = 12_000) {
  const env: NodeJS.ProcessEnv = executableEnvironment()
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name]
  const result = await run('git', ['--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-C', directory, ...args], {
    env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    windowsHide: true, timeout, maxBuffer: 2 * 1024 * 1024, signal,
  })
  return result.stdout
}

export async function gitChanges(root: string, signal: AbortSignal) {
  const patch = ['diff', '--relative', '--no-ext-diff', '--no-textconv', '--no-renames']
  async function paths(data: string) {
    const kept: string[] = []
    for (const file of data.split('\0').filter(Boolean).slice(0, 100)) {
      if (file.split(/[\\/]/).some(protectedWorkspaceEntry)) continue
      try {
        await resolveTarget(root, file, true)
        kept.push(file)
      } catch {
        signal.throwIfAborted()
      }
    }
    return kept
  }
  async function diff(extra: string[]) {
    const names = await paths(await git(root, [...patch, ...extra, '--name-only', '-z', '--', '.'], signal))
    return names.length ? git(root, [...patch, ...extra, '--', ...names], signal) : ''
  }
  const [untracked, staged, local] = await Promise.all([
    paths(await git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.'], signal)),
    diff(['--cached']), diff([]),
  ])
  return headTail(`Untracked files:\n${untracked.join('\n') || '(none)'}\nStaged diff:\n${staged || '(none)'}\nUnstaged diff:\n${local || '(none)'}`, 16_000)
}

export async function createWorktree(project: string, parent: string) {
  const repo = await realpath((await git(project, ['rev-parse', '--show-toplevel'])).trim())
  if (!inside(repo, project)) throw new Error('Project is outside its Git repository.')
  const projectPath = path.relative(repo, project)
  if (projectPath && (await git(repo, ['cat-file', '-t', `HEAD:${projectPath.split(path.sep).join('/')}`]).catch(() => '')).trim() !== 'tree') {
    throw new Error('Commit the project folder before opening an isolated chat.')
  }
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const location = await realpath(parent)
  if (inside(repo, location)) throw new Error('Managed worktrees must live outside the source Git repository.')
  const id = randomUUID()
  const directory = path.join(location, id)
  const hooks = path.join(location, '.no-hooks')
  await mkdir(hooks, { recursive: true, mode: 0o700 })
  const branch = 'zxa/' + id.slice(0, 12)
  let filters = ''
  try {
    filters = await git(repo, ['config', '--name-only', '--get-regexp', '^filter\\.'])
  } catch (error) {
    if ((error as { code?: number }).code !== 1) throw error
  }
  const keys = [...new Set(filters.split('\n').map((key) => /^(filter\.[\w.-]+)\.(?:process|smudge|required)$/.exec(key)?.[1]).filter(Boolean))]
  const disableFilters = keys.flatMap((key) => ['-c', `${key}.process=`, '-c', `${key}.smudge=`, '-c', `${key}.required=false`])
  await git(repo, ['-c', `core.hooksPath=${hooks}`, ...disableFilters, 'worktree', 'add', '-b', branch, directory, 'HEAD'], undefined, 90_000)
  return { directory: await realpath(path.join(directory, projectPath)), branch }
}
