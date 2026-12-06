import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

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
    await chmod(temporary, mode)
    await beforeRename?.()
    await rename(temporary, file)
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!missing(error)) throw error
    })
  }
}

export function writeJSON(file: string, contents: unknown): Promise<void> {
  return atomicWrite(file, `${JSON.stringify(contents, null, 2)}\n`)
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
