import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

export async function readJSON<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
}

// Windows antivirus and indexers briefly lock files, so the replacing rename is retried there.
const transientRename = new Set(['EPERM', 'EACCES', 'EBUSY'])

async function renameWithRetry(from: string, to: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (process.platform !== 'win32' || !transientRename.has(code) || attempt >= 4) throw error
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1) ** 2))
    }
  }
}

export async function atomicWrite(
  file: string,
  contents: string | Buffer,
  mode = 0o600,
  beforeRename?: () => Promise<void>,
): Promise<void> {
  const temporary = `${file}.zcode-${randomUUID()}.tmp`
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  try {
    await writeFile(temporary, contents, { mode, flag: 'wx', flush: true })
    // Windows only distinguishes read-only and read/write, so POSIX permission bits are applied on macOS and Linux.
    if (process.platform !== 'win32') await chmod(temporary, mode)
    await beforeRename?.()
    await renameWithRetry(temporary, file)
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!missing(error)) throw error
    })
  }
}

export function writeJSON(file: string, contents: unknown): Promise<void> {
  return atomicWrite(file, `${JSON.stringify(contents, null, 2)}\n`)
}

export async function saveStream(file: string, input: Readable) {
  const temporary = `${file}.zcode-${randomUUID()}.tmp`
  try {
    await pipeline(input, createWriteStream(temporary, { mode: 0o600, flags: 'wx', flush: true }))
    await renameWithRetry(temporary, file)
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!missing(error)) throw error
    })
  }
}

export function serialQueue() {
  let pending = Promise.resolve()
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation)
    pending = result.then(() => undefined, () => undefined)
    return result
  }
}

export function identifier(id: string): string {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid identifier')
  return id
}
