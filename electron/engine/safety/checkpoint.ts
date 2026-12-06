import { createHash } from 'node:crypto'
import { rm, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, identifier, missing, readJSON, writeJSON } from '../storage/files.js'
import { createParents, missingParents, readState, resolveTarget, workspaceRoot } from '../tools/workspace.js'
import type { FileState } from '../tools/workspace.js'
import { EngineError } from '../core/errors.js'

interface Entry {
  target: string
  backup: string | null
  mode?: number
  original: string | null
  expected: string | null
  previous?: string | null
}

interface Manifest {
  root: string
  entries: Entry[]
  directories: string[]
  reverted?: boolean
}

function hash(bytes: Buffer | undefined) {
  return bytes ? createHash('sha256').update(bytes).digest('hex') : null
}

export class Checkpoints {
  readonly directory: string

  constructor(directory: string) {
    this.directory = directory
  }

  #folder(sessionId: string, turnId: string) {
    return path.join(this.directory, identifier(sessionId), identifier(turnId))
  }

  async removeSession(sessionId: string) {
    await rm(path.join(this.directory, identifier(sessionId)), { recursive: true, force: true })
  }

  async status(sessionId: string, turnId: string) {
    const manifest = await readJSON<Manifest>(path.join(this.#folder(sessionId, turnId), 'manifest.json'))
    return manifest?.entries.length ? manifest.reverted ? 'reverted' : 'available' : undefined
  }

  async write(
    sessionId: string,
    turnId: string,
    root: string,
    file: string,
    before: FileState | null,
    after: Buffer,
    signal: AbortSignal,
    onProtected?: () => void,
  ) {
    signal.throwIfAborted()
    const target = path.relative(root, file)
    const validated = await resolveTarget(root, target, true)
    if (file !== validated || !target) throw new Error('File path changed before writing.')
    const folder = this.#folder(sessionId, turnId)
    const manifestFile = path.join(folder, 'manifest.json')
    const manifest = await readJSON<Manifest>(manifestFile) ?? { root, entries: [], directories: [] }
    if (manifest.root !== root || manifest.reverted) throw new Error('Checkpoint does not match the active workspace.')
    const original = hash(before?.bytes)
    const expected = hash(after)!
    if (original === expected) return false
    let entry = manifest.entries.find((item) => item.target === target)
    if (!entry) {
      const backup = before ? `${manifest.entries.length}.backup` : null
      if (backup && before) await atomicWrite(path.join(folder, backup), before.bytes)
      entry = { target, backup, mode: before?.mode, original, expected }
      manifest.entries.push(entry)
    }
    if (original !== entry.expected && original !== entry.original && original !== entry.previous) {
      throw new Error(`File changed outside the active turn: ${target}`)
    }
    entry.previous = original
    entry.expected = expected
    manifest.directories = [...new Set([...manifest.directories, ...await missingParents(root, file)])]
    await writeJSON(manifestFile, manifest)
    onProtected?.()
    signal.throwIfAborted()
    await createParents(root, file)
    await atomicWrite(file, after, before?.mode ?? 0o644, async () => {
      signal.throwIfAborted()
      const current = await resolveTarget(root, target, true)
      const state = await readState(current)
      if (current !== file || hash(state?.bytes) !== original || state?.mode !== before?.mode) {
        throw new Error(`File changed before the edit could be applied: ${target}`)
      }
    })
    return true
  }

  async refreshAfterHook(sessionId: string, turnId: string, root: string, file: string) {
    const target = path.relative(root, file)
    const validated = await resolveTarget(root, target, true)
    if (validated !== file || !target) throw new Error('File path changed during post_edit.')
    const manifestFile = path.join(this.#folder(sessionId, turnId), 'manifest.json')
    const manifest = await readJSON<Manifest>(manifestFile)
    const entry = manifest?.entries.find((item) => item.target === target)
    if (!manifest || !entry || manifest.root !== root || manifest.reverted) throw new Error('Checkpoint no longer matches this file.')
    const state = await readState(file)
    const expected = hash(state?.bytes)
    if (entry.expected !== expected) {
      entry.previous = entry.expected
      entry.expected = expected
      await writeJSON(manifestFile, manifest)
    }
    return state
  }

  async revert(sessionId: string, turnId: string, directory: string) {
    const folder = this.#folder(sessionId, turnId)
    const manifestFile = path.join(folder, 'manifest.json')
    const manifest = await readJSON<Manifest>(manifestFile)
    if (!manifest?.entries.length) throw new EngineError('no-checkpoint', '找不到本轮快照。', 'No checkpoint exists for this turn.')
    if (manifest.reverted) return
    const root = await workspaceRoot(directory)
    if (root !== manifest.root) throw new Error('The project path no longer matches this checkpoint.')
    const entries = await Promise.all(manifest.entries.map(async (entry) => {
      const file = await resolveTarget(root, entry.target, true)
      if (file !== path.join(root, entry.target)) throw new Error(`File path changed since the checkpoint: ${entry.target}`)
      const state = await readState(file)
      const current = hash(state?.bytes)
      if (current !== entry.original && current !== entry.expected && current !== entry.previous) {
        throw new EngineError('checkpoint-conflict', `文件在本轮之后已更改，无法安全撤回：${entry.target}`, `The file changed after this turn and cannot be safely reverted: ${entry.target}`)
      }
      const backup = entry.backup ? (await readState(path.join(folder, identifier(entry.backup.replace(/\.backup$/, '')) + '.backup')))?.bytes : undefined
      if (hash(backup) !== entry.original) throw new Error(`Checkpoint backup is missing or corrupt: ${entry.target}`)
      return { entry, file, backup, current, mode: state?.mode }
    }))
    for (const { entry, file, backup, current, mode } of entries) {
      const check = async () => {
        const target = await resolveTarget(root, entry.target, true)
        const state = target === file ? await readState(target) : null
        if (target !== file || hash(state?.bytes) !== current || state?.mode !== mode) {
          throw new Error(`File changed during rollback: ${entry.target}`)
        }
      }
      if (current === entry.original && mode === entry.mode) continue
      await check()
      if (backup) {
        await createParents(root, file)
        await atomicWrite(file, backup, entry.mode, check)
      } else {
        await unlink(file).catch((error: unknown) => { if (!missing(error)) throw error })
      }
    }
    for (const directory of [...manifest.directories].sort((a, b) => b.length - a.length)) {
      const target = await resolveTarget(root, directory, true)
      if (target !== path.join(root, directory)) continue
      await rmdir(target).catch((error: NodeJS.ErrnoException) => {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code ?? '')) throw error
      })
    }
    manifest.reverted = true
    await writeJSON(manifestFile, manifest)
  }
}
