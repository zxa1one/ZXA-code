import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { missing, readJSON, serialQueue, writeJSON } from './files.js'

export const CURRENT_SCHEMA_VERSION = 4

interface StorageState {
  schemaVersion: number
  engineVersion: string
  migratedAt: string
  previousVersion?: number
  lastBackupId?: string
}

export interface BackupInfo {
  id: string
  createdAt: number
  path: string
  files: string[]
}

const BACKUP_TARGETS = ['config.json', 'mcp.json', 'hooks.json', 'permissions.json', 'extensions.json', 'extensions', 'sessions', 'checkpoints']
const manifestFile = 'backup-integrity.json'

async function fileDigests(root: string, entries: string[]) {
  const digests: Record<string, string> = Object.create(null) as Record<string, string>
  async function visit(parts: string[]) {
    const filename = path.join(root, ...parts)
    const info = await lstat(filename)
    if (info.isDirectory()) {
      digests[parts.join('/') + '/'] = 'directory'
      for (const child of (await readdir(filename)).sort()) await visit([...parts, child])
    } else if (info.isFile()) {
      const digest = createHash('sha256')
      for await (const chunk of createReadStream(filename)) digest.update(chunk)
      digests[parts.join('/')] = digest.digest('hex')
    } else {
      throw new Error('Backup data contains a link or unsupported file type.')
    }
  }
  for (const entry of entries.sort()) await visit([entry])
  return digests
}

export class StorageMigrations {
  readonly statePath: string
  readonly backupsDir: string
  readonly #engineDirectory: string
  readonly #queue = serialQueue()

  constructor(engineDirectory: string) {
    this.#engineDirectory = engineDirectory
    this.statePath = path.join(engineDirectory, 'storage-state.json')
    this.backupsDir = path.join(engineDirectory, 'backups')
  }

  async createBackup(tag = 'manual'): Promise<BackupInfo> {
    const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'manual'
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${safeTag}-${randomUUID().slice(0, 8)}`
    const targetDir = path.join(this.backupsDir, id)
    await mkdir(this.backupsDir, { recursive: true, mode: 0o700 })
    const staged = await mkdtemp(path.join(this.backupsDir, '.backup-'))
    const copied: string[] = []
    try {
      for (const entry of BACKUP_TARGETS) {
        const source = path.join(this.#engineDirectory, entry)
        const exists = await lstat(source).then(() => true, (error) => {
          if (missing(error)) return false
          throw error
        })
        if (!exists) continue
        await cp(source, path.join(staged, entry), { recursive: true, verbatimSymlinks: true })
        copied.push(entry)
      }
      await writeJSON(path.join(staged, manifestFile), await fileDigests(staged, copied))
      await rename(staged, targetDir)
    } finally {
      await rm(staged, { force: true, recursive: true })
    }
    return { id, createdAt: Date.now(), path: targetDir, files: copied }
  }

  async listBackups(): Promise<BackupInfo[]> {
    let entries: string[]
    try {
      entries = await readdir(this.backupsDir)
    } catch (error) {
      if (missing(error)) return []
      throw error
    }
    const items: BackupInfo[] = []
    for (const id of entries.filter((entry) => !entry.startsWith('.'))) {
      const dir = path.join(this.backupsDir, id)
      const info = await stat(dir).catch(() => undefined)
      if (!info?.isDirectory()) continue
      const files = (await readdir(dir).catch(() => [])).filter((entry) => BACKUP_TARGETS.includes(entry))
      items.push({ id, createdAt: info.mtimeMs, path: dir, files })
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }

  async restoreBackup(id: string): Promise<{ restored: string[] }> {
    if (!/^[a-zA-Z0-9._-]{1,120}$/.test(id) || id.includes('..')) {
      throw new Error('Invalid backup identifier.')
    }
    return this.#queue(async () => {
      const sourceDir = path.join(this.backupsDir, id)
      const info = await lstat(sourceDir).catch(() => undefined)
      if (!info?.isDirectory()) throw new Error(`Backup not found: ${id}`)
      const entries = (await readdir(sourceDir)).filter((entry) => BACKUP_TARGETS.includes(entry))
      const expected = await readJSON<Record<string, string>>(path.join(sourceDir, manifestFile))
      const staged = await mkdtemp(path.join(this.#engineDirectory, '.restore-'))
      const replacements: Array<{ target: string; previous: string; hadPrevious: boolean; replaced: boolean }> = []
      let retainRecovery = false
      try {
        for (const entry of entries) {
          await cp(path.join(sourceDir, entry), path.join(staged, entry), { recursive: true, verbatimSymlinks: true })
        }
        const actual = await fileDigests(staged, entries)
        if (expected && JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('Backup integrity check failed.')
        for (const [index, entry] of entries.entries()) {
          const target = path.join(this.#engineDirectory, entry)
          const previous = path.join(staged, `previous-${index}`)
          const hadPrevious = await rename(target, previous).then(() => true, (error) => {
            if (missing(error)) return false
            throw error
          })
          const change = { target, previous, hadPrevious, replaced: false }
          replacements.push(change)
          await rename(path.join(staged, entry), target)
          change.replaced = true
        }
        return { restored: entries }
      } catch (error) {
        for (const change of replacements.reverse()) {
          try {
            if (change.replaced) await rm(change.target, { recursive: true, force: true })
            if (change.hadPrevious) await rename(change.previous, change.target)
          } catch {
            retainRecovery = true
          }
        }
        if (retainRecovery) throw new Error(`Restore was interrupted. Recovery files were kept in ${staged}.`, { cause: error })
        throw error
      } finally {
        if (!retainRecovery) await rm(staged, { force: true, recursive: true })
      }
    })
  }

  async migrateIfNeeded(engineVersion: string): Promise<{ migrated: boolean; backupId?: string; schemaVersion: number }> {
    const existing = await readJSON<StorageState>(this.statePath)
    if (existing && existing.schemaVersion >= CURRENT_SCHEMA_VERSION) {
      return { migrated: false, schemaVersion: existing.schemaVersion }
    }
    const previousVersion = existing?.schemaVersion ?? 2
    // Only create an automatic backup if existing data files are present.
    let hasExistingData = false
    for (const target of ['config.json', 'sessions']) {
      if (await stat(path.join(this.#engineDirectory, target)).then(() => true, () => false)) {
        hasExistingData = true
        break
      }
    }
    const backup = hasExistingData ? await this.createBackup(`v${previousVersion}-to-v${CURRENT_SCHEMA_VERSION}`) : undefined
    const nextState: StorageState = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      engineVersion,
      migratedAt: new Date().toISOString(),
      previousVersion,
      lastBackupId: backup?.id,
    }
    await writeJSON(this.statePath, nextState)
    return { migrated: true, backupId: backup?.id, schemaVersion: CURRENT_SCHEMA_VERSION }
  }
}
