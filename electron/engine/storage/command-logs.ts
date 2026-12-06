import { constants } from 'node:fs'
import { lstat, mkdir, open, rm } from 'node:fs/promises'
import path from 'node:path'
import { identifier } from './files.js'

const INLINE_LOG_BYTES = 128 * 1024

export class CommandLogs {
  readonly directory: string

  constructor(directory: string) {
    this.directory = directory
  }

  #path(sessionId: string, turnId: string, partId: string) {
    return path.join(this.directory, identifier(sessionId), identifier(turnId), `${identifier(partId)}.txt`)
  }

  async capture(sessionId: string, turnId: string, partId: string) {
    const file = this.#path(sessionId, turnId, partId)
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
    return (await open(file, 'wx', 0o600)).createWriteStream()
  }

  async preview(sessionId: string, turnId: string, partId: string) {
    const file = await open(this.#path(sessionId, turnId, partId), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const { size } = await file.stat()
      const offset = Math.max(0, size - INLINE_LOG_BYTES)
      const buffer = Buffer.allocUnsafe(size - offset)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset)
      let start = 0
      if (offset) {
        while (start < bytesRead && (buffer[start] & 0xc0) === 0x80) start++
      }
      return { text: buffer.toString('utf8', start, bytesRead), truncated: offset > 0 }
    } finally {
      await file.close()
    }
  }

  async existingPath(sessionId: string, turnId: string, partId: string) {
    const file = this.#path(sessionId, turnId, partId)
    if (!(await lstat(file)).isFile()) throw new Error('Command log is unavailable.')
    return file
  }

  async removeSession(sessionId: string) {
    await rm(path.join(this.directory, identifier(sessionId)), { recursive: true, force: true })
  }
}
