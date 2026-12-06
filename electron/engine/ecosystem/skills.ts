import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { parseDocument, stringify } from 'yaml'
import { EngineError } from '../core/errors.js'
import type { ConfigStore } from '../storage/config.js'
import { atomicWrite, missing } from '../storage/files.js'
import { decodeText, readState, resolveTarget, workspaceRoot } from '../tools/workspace.js'
import type { SkillDraft, SkillInfo, SkillSelection } from './types.js'

const FRONTMATTER_BYTES = 16 * 1024
const SKILL_BYTES = 64 * 1024
const DELIMITED = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u
const STANDARD_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
type Entry = SkillInfo & { folder: string; base: string }
type Scope = SkillInfo['scope']

export function parseSkillFrontmatter(text: string) {
  const match = DELIMITED.exec(text)
  if (!match) throw new Error('SKILL.md requires YAML frontmatter.')
  const document = parseDocument(match[1], { uniqueKeys: true })
  if (document.errors.length) throw new Error('Invalid SKILL.md YAML frontmatter.')
  const data = document.toJS({ maxAliasCount: 0 }) as { name?: unknown; description?: unknown } | null
  const name = typeof data?.name === 'string' ? data.name.trim() : ''
  const description = typeof data?.description === 'string' ? data.description.trim() : ''
  if (!name || name.length > 128 || !description || description.length > 2048) {
    throw new Error('SKILL.md must have a name and a description.')
  }
  return { name, description }
}

async function scanMetadata(file: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!(await handle.stat()).isFile()) throw new Error('Skill entry must be a regular file.')
    const buffer = Buffer.allocUnsafe(FRONTMATTER_BYTES)
    const { bytesRead } = await handle.read(buffer)
    return parseSkillFrontmatter(buffer.toString('utf8', 0, bytesRead))
  } finally {
    await handle.close()
  }
}

async function baseExists(root: string, relative: string) {
  const target = await resolveTarget(root, relative, true)
  if (target !== path.resolve(root, relative)) throw new Error('Skill directory must be inside its configured root.')
  try {
    return (await lstat(target)).isDirectory() ? target : undefined
  } catch (error) {
    if (!missing(error)) throw error
    return undefined
  }
}

async function readReferences(folder: string) {
  const files: string[] = []
  const dirs = ['.']
  for (let index = 0; index < dirs.length && index < 100 && files.length < 250; index++) {
    const actual = await resolveTarget(folder, dirs[index])
    const entries = await readdir(actual, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const relative = path.join(dirs[index], entry.name)
      if (entry.isDirectory() && dirs.length < 100) dirs.push(relative)
      if (entry.isFile() && relative !== 'SKILL.md') files.push(relative)
      if (files.length >= 250) break
    }
  }
  return files.sort()
}

export class Skills {
  readonly #directory: string
  readonly #config: ConfigStore

  constructor(directory: string, config: ConfigStore) {
    this.#directory = directory
    this.#config = config
  }

  async #bases(directory?: string) {
    const roots: Array<{ scope: Scope; root: string; relative: string }> = []
    if (directory) {
      const root = await workspaceRoot(directory)
      for (const relative of ['.zcode/skills', '.claude/skills', '.codex/skills']) roots.push({ scope: 'project', root, relative })
    }
    try {
      roots.push({ scope: 'global', root: await realpath(this.#directory), relative: 'skills' })
    } catch (error) {
      if (!missing(error)) throw error
    }
    return roots
  }

  async #scan(directory?: string): Promise<Entry[]> {
    const [roots, disabled] = await Promise.all([this.#bases(directory), this.#config.disabledSkills()])
    const grouped = await Promise.all(roots.map(async ({ scope, root, relative }) => {
      const base = await baseExists(root, relative).catch(() => undefined)
      if (!base) return []
      const directories = await readdir(base, { withFileTypes: true }).catch(() => [])
      const results = await Promise.all(directories.filter((entry) => entry.isDirectory()).map(async (entry) => {
        try {
          const folder = await resolveTarget(base, entry.name)
          if (folder !== path.join(base, entry.name)) return
          const file = await resolveTarget(folder, 'SKILL.md')
          const { name, description } = await scanMetadata(file)
          const identity = scope === 'global' ? entry.name : folder
          const id = `${scope}-${createHash('sha256').update(identity).digest('hex').slice(0, 24)}`
          return { id, name, description, scope, path: file, enabled: !disabled.has(id), folder, base }
        } catch {
          return undefined
        }
      }))
      return results.filter((entry): entry is Entry => entry !== undefined).sort((a, b) => a.name.localeCompare(b.name))
    }))
    return grouped.flat()
  }

  async list(directory?: string): Promise<SkillInfo[]> {
    return (await this.#scan(directory)).map(({ id, name, description, scope, path, enabled }) => ({ id, name, description, scope, path, enabled }))
  }

  async available(directory: string) {
    const available = new Map<string, SkillInfo>()
    for (const skill of await this.list(directory)) {
      if (skill.enabled && !available.has(skill.name)) available.set(skill.name, skill)
    }
    return [...available.values()]
  }

  async #find(id: string, directory?: string) {
    const entry = (await this.#scan(directory)).find((skill) => skill.id === id)
    if (!entry) throw new EngineError('skill-missing', '找不到此技能。', 'The skill is no longer available.')
    return entry
  }

  async #read(entry: Entry, reference?: string) {
    const target = await resolveTarget(entry.folder, reference ?? 'SKILL.md')
    const content = await readState(target, SKILL_BYTES)
    if (!content) throw new Error('Skill file is missing.')
    return { text: decodeText(content.bytes), references: reference === undefined ? await readReferences(entry.folder) : [] }
  }

  async read(id: string, directory?: string) {
    return this.#read(await this.#find(id, directory))
  }

  async readByName(name: string, directory: string, reference?: string, selected: SkillSelection[] = []) {
    const entries = await this.#scan(directory)
    const enabled = entries.filter((skill) => skill.enabled && skill.name === name)
    const entry = enabled.find((skill) => selected.some((item) => item.id === skill.id)) ?? enabled[0]
    if (!entry) throw new EngineError('skill-disabled', '技能不存在或已停用。', 'The skill does not exist or is disabled.')
    const content = await this.#read(entry, reference)
    return [`Skill ${JSON.stringify(entry.name)}${reference ? ` — ${reference}` : ''}`, content.text,
      ...(content.references.length ? [`Skill-relative reference paths:\n${content.references.join('\n')}`] : []),
    ].join('\n\n')
  }

  async selectedContext(selected: SkillSelection[], directory: string) {
    if (!selected.length) return ''
    const entries = await this.#scan(directory)
    const context = await Promise.all([...new Set(selected.map((skill) => skill.id))].map(async (id) => {
      const entry = entries.find((skill) => skill.id === id && skill.enabled)
      if (!entry) throw new EngineError('skill-disabled', '所选技能不存在或已停用。', 'A selected skill is missing or disabled.')
      const content = await this.#read(entry)
      return `User-selected skill ${JSON.stringify(entry.name)}\n${content.text}${content.references.length
        ? `\nSkill-relative references (use read_skill with path):\n${content.references.join('\n')}` : ''}`
    }))
    return context.join('\n\n')
  }

  async setEnabled(id: string, enabled: boolean, directory?: string) {
    const entry = await this.#find(id, directory)
    await this.#config.setSkillEnabled(entry.id, enabled === true)
  }

  async openPath(id: string, directory?: string) {
    const entry = await this.#find(id, directory)
    return resolveTarget(entry.folder, 'SKILL.md')
  }

  async folderForRemoval(id: string, directory?: string) {
    const entry = await this.#find(id, directory)
    const folder = await resolveTarget(entry.base, path.basename(entry.folder))
    if (folder !== entry.folder) throw new Error('Skill folder changed.')
    return folder
  }

  async openFolder(scope: Scope = 'global', directory?: string) {
    if (scope !== 'global' && scope !== 'project') throw new Error('Invalid skill scope.')
    if (scope === 'project' && !directory) throw new Error('Select a local project first.')
    if (scope === 'global') await this.#config.ensureDirectory()
    const root = await workspaceRoot(scope === 'project' ? directory! : this.#directory)
    const relative = scope === 'project' ? '.zcode/skills' : 'skills'
    const base = await resolveTarget(root, relative, true)
    if (base !== path.join(root, relative)) throw new Error('Skill directory must be inside its configured root.')
    await mkdir(base, { recursive: true, mode: 0o700 })
    return base
  }

  async create(input: SkillDraft, directory?: string) {
    const name = typeof input?.name === 'string' ? input.name.trim() : ''
    const description = typeof input?.description === 'string' ? input.description.trim() : ''
    if (!STANDARD_NAME.test(name) || name.length > 64 || !description || description.length > 1024 ||
        typeof input.instructions !== 'string' || !input.instructions.trim()) {
      throw new EngineError('skill-form', '请填写有效的技能名称、描述和指令。', 'Enter a valid skill name, description, and instructions.')
    }
    const text = `---\n${stringify({ name, description })}---\n\n${input.instructions.trim()}\n`
    if (Buffer.byteLength(text) > SKILL_BYTES) throw new Error('SKILL.md exceeds the maximum supported size.')
    const base = await this.openFolder(input.scope, directory)
    const folder = path.join(base, name)
    await mkdir(folder, { mode: 0o700 })
    try {
      await atomicWrite(path.join(folder, 'SKILL.md'), text)
    } catch (error) {
      await rmdir(folder).catch(() => {})
      throw error
    }
    const created = (await this.list(directory)).find((entry) => entry.path === path.join(folder, 'SKILL.md'))
    if (!created) throw new Error('Could not read the saved skill.')
    await this.#config.setSkillEnabled(created.id, true)
    return { ...created, enabled: true }
  }
}
