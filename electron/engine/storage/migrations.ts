import { cp, mkdir, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { missing, readJSON, writeJSON } from './files.js'

export const CURRENT_SCHEMA_VERSION = 3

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

const BACKUP_TARGETS = ['config.json', 'mcp.json', 'hooks.json', 'permissions.json', 'extensions.json', 'sessions']

export class StorageMigrations {
  readonly statePath: string
  readonly backupsDir: string
  readonly #engineDirectory: string

  constructor(engineDirectory: string) {
    this.#engineDirectory = engineDirectory
    this.statePath = path.join(engineDirectory, 'storage-state.json')
    this.backupsDir = path.join(engineDirectory, 'backups')
  }

  async createBackup(tag = 'manual'): Promise<BackupInfo> {
    const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'manual'
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${safeTag}`
    const targetDir = path.join(this.backupsDir, id)
    await mkdir(targetDir, { recursive: true, mode: 0o700 })
    const copied: string[] = []
    for (const entry of BACKUP_TARGETS) {
      const source = path.join(this.#engineDirectory, entry)
      try {
        await stat(source)
        await cp(source, path.join(targetDir, entry), { recursive: true })
        copied.push(entry)
      } catch (error) {
        if (!missing(error)) throw error
      }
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
    for (const id of entries) {
      const dir = path.join(this.backupsDir, id)
      const info = await stat(dir).catch(() => undefined)
      if (!info?.isDirectory()) continue
      const files = await readdir(dir).catch(() => [])
      items.push({ id, createdAt: info.mtimeMs, path: dir, files })
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }

  async restoreBackup(id: string): Promise<{ restored: string[] }> {
    if (!/^[a-zA-Z0-9._-]{1,120}$/.test(id) || id.includes('..')) {
      throw new Error('Invalid backup identifier.')
    }
    const sourceDir = path.join(this.backupsDir, id)
    const info = await stat(sourceDir).catch(() => undefined)
    if (!info?.isDirectory()) throw new Error(`Backup not found: ${id}`)
    const entries = await readdir(sourceDir)
    const restored: string[] = []
    for (const entry of entries) {
      if (!BACKUP_TARGETS.includes(entry)) continue
      await cp(path.join(sourceDir, entry), path.join(this.#engineDirectory, entry), { recursive: true, force: true })
      restored.push(entry)
    }
    return { restored }
  }

  async migrateIfNeeded(engineVersion: string): Promise<{ migrated: boolean; backupId?: string; schemaVersion: number }> {
    const existing = await readJSON<StorageState>(this.statePath).catch(() => undefined)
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
