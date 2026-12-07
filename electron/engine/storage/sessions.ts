import { randomUUID } from 'node:crypto'
import { mkdir, readdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import type { ChatMessage, SessionInfo } from '../contracts.js'
import type { ProviderMessage } from '../core/provider.js'
import type { TurnHandoff } from '../core/turn-context.js'
import { EngineError } from '../core/errors.js'
import { identifier, missing, readJSON, writeJSON } from './files.js'

export interface StoredTurn {
  messageId: string
  turnId: string
  messages: ProviderMessage[]
  handoff?: TurnHandoff
}

export interface StoredSession extends Omit<SessionInfo, 'busy'> {
  schemaVersion: 1
  messages: ChatMessage[]
  turns: StoredTurn[]
}

export function sessionInfo(session: StoredSession, busy = false): SessionInfo {
  const { id, projectId, directory, title, updatedAt, pinned } = session
  return { id, projectId, directory, title, updatedAt, ...(pinned ? { pinned } : {}), busy }
}

export class Sessions {
  readonly directory: string
  constructor(directory: string) {
    this.directory = directory
  }

  #file(id: string) { return path.join(this.directory, `${identifier(id)}.json`) }

  async create(input: { projectId: string; directory: string; title: string }) {
    const session: StoredSession = {
      schemaVersion: 1,
      id: randomUUID(),
      projectId: input.projectId,
      directory: input.directory,
      title: input.title,
      updatedAt: Date.now(),
      messages: [],
      turns: [],
    }
    await this.save(session)
    return session
  }

  async get(id: string) {
    const session = await readJSON<StoredSession>(this.#file(id))
    if (!session) throw new EngineError('session-not-found', '找不到此对话。', 'Conversation not found.', 404)
    return session
  }

  async list() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const entries = await readdir(this.directory, { withFileTypes: true })
    const sessions = await Promise.all(entries.filter((entry) => (
      entry.isFile() && /^[a-zA-Z0-9_-]{1,100}\.json$/.test(entry.name)
    )).map((entry) => readJSON<StoredSession>(path.join(this.directory, entry.name))))
    return sessions.filter((session): session is StoredSession => Boolean(session)).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  save(session: StoredSession) { return writeJSON(this.#file(session.id), session) }

  async delete(id: string) {
    await unlink(this.#file(id)).catch((error: unknown) => { if (!missing(error)) throw error })
  }
}
