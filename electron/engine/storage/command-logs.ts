import { constants } from 'node:fs'
import { lstat, mkdir, open, rm } from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { redactSecrets } from '../safety/redaction.js'
import { identifier } from './files.js'

const INLINE_LOG_BYTES = 128 * 1024
// Retain a sliding overlap window so secrets split across adjacent chunks are always redacted before hitting disk.
const REDACT_OVERLAP_CHARS = 256

function createRedactingStream(target: NodeJS.WritableStream) {
  let pending = ''
  const filter = new Transform({
    decodeStrings: false,
    transform(chunk, _encoding, callback) {
      pending += typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
      if (pending.length > REDACT_OVERLAP_CHARS * 2) {
        const cut = pending.length - REDACT_OVERLAP_CHARS
        const safePrefix = redactSecrets(pending.slice(0, cut))
        pending = pending.slice(cut)
        callback(null, safePrefix)
      } else {
        callback()
      }
    },
    flush(callback) {
      if (pending) {
        const flushed = redactSecrets(pending)
        pending = ''
        callback(null, flushed)
      } else {
        callback()
      }
    },
  })
  filter.pipe(target)
  target.on('error', (error) => filter.destroy(error))
  return filter
}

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
    const rawStream = (await open(file, 'wx', 0o600)).createWriteStream()
    return createRedactingStream(rawStream)
  }

  async preview(sessionId: string, turnId: string, partId: string) {
    const file = await open(this.#path(sessionId, turnId, partId), constants.O_RDONLY | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0) | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0))
    try {
      const { size } = await file.stat()
      const offset = Math.max(0, size - INLINE_LOG_BYTES)
      const buffer = Buffer.allocUnsafe(size - offset)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset)
      let start = 0
      if (offset) {
        while (start < bytesRead && (buffer[start] & 0xc0) === 0x80) start++
      }
      return { text: redactSecrets(buffer.toString('utf8', start, bytesRead)), truncated: offset > 0 }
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
