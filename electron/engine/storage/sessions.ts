import { randomUUID } from 'node:crypto'
import { mkdir, readdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import type { ChatMessage, PromptInput, SessionInfo } from '../contracts.js'
import type { ProviderMessage } from '../core/provider.js'
import type { TurnHandoff } from '../core/turn-context.js'
import type { OutputModeSetting } from '../outputStyle.js'
import { EngineError } from '../core/errors.js'
import { identifier, missing, readJSON, writeJSON } from './files.js'

export interface StoredTurn {
  messageId: string
  turnId: string
  messages: ProviderMessage[]
  handoff?: TurnHandoff
  completedSteps?: number
}

// Only settled model/tool exchanges belong here. Never replay a tool batch with
// an unknown outcome (including a process crash while the batch is in flight).
export interface TurnResume {
  outputMode?: OutputModeSetting
  input: Pick<PromptInput, 'model' | 'messageId' | 'turnId' | 'mode' | 'thinking' | 'replyStyle' | 'language'>
  history: ProviderMessage[]
  completedSteps: number
  groupProgress: string[][]
  observations: string[]
  workspaceDenials: number
  stalledRounds: number
  softLimit: number
  partCount: number
  state: 'waiting-model' | 'running-tools' | 'failed'
  partialText?: string
  projectRules?: string[]
}

export interface StoredSession extends Omit<SessionInfo, 'busy'> {
  schemaVersion: 1
  messages: ChatMessage[]
  turns: StoredTurn[]
  resume?: TurnResume
}

export function resumableTurn(session: StoredSession, turnId: string) {
  const checkpoint = session.resume
  const latest = session.messages.at(-1)
  if (!checkpoint || !['waiting-model', 'failed'].includes(checkpoint.state) || checkpoint.input.turnId !== turnId ||
      latest?.id !== turnId || latest.role !== 'assistant' || latest.checkpoint === 'reverted' ||
      session.messages.at(-2)?.id !== checkpoint.input.messageId || checkpoint.history[0]?.role !== 'user') return
  return checkpoint
}

export function sessionInfo(session: StoredSession, busy = false): SessionInfo {
  const { id, projectId, sidebarProjectId, directory, title, updatedAt, pinned, worktree } = session
  return { id, projectId, directory, title, updatedAt, busy,
    ...(sidebarProjectId ? { sidebarProjectId } : {}), ...(pinned ? { pinned } : {}), ...(worktree ? { worktree } : {}) }
}

export class Sessions {
  readonly directory: string
  constructor(directory: string) {
    this.directory = directory
  }

  #file(id: string) { return path.join(this.directory, `${identifier(id)}.json`) }

  async #read(id: string) {
    try {
      const session = await readJSON<StoredSession>(this.#file(id))
      if (session === undefined) return undefined
      if (session?.schemaVersion !== 1 || session.id !== id || typeof session.title !== 'string' ||
          typeof session.directory !== 'string' || typeof session.projectId !== 'string' ||
          !Number.isFinite(session.updatedAt) || !Array.isArray(session.messages) || !Array.isArray(session.turns)) {
        throw new SyntaxError('Invalid conversation data.')
      }
      return session
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      throw new EngineError('session-corrupt', '会话数据损坏，原文件已保留。可从备份恢复。', 'Conversation data is damaged. The original file was kept and can be recovered from backup.')
    }
  }

  async create(input: Pick<SessionInfo, 'projectId' | 'directory' | 'title' | 'worktree'>) {
    const session: StoredSession = {
      schemaVersion: 1,
      id: randomUUID(),
      projectId: input.projectId,
      directory: input.directory,
      title: input.title,
      ...(input.worktree ? { worktree: input.worktree } : {}),
      updatedAt: Date.now(),
      messages: [],
      turns: [],
    }
    await this.save(session)
    return session
  }

  async get(id: string) {
    const session = await this.#read(id)
    if (!session) throw new EngineError('session-not-found', '找不到此对话。', 'Conversation not found.', 404)
    return session
  }

  async list() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const entries = await readdir(this.directory, { withFileTypes: true })
    const candidates = entries.filter((entry) => (
      entry.isFile() && /^[a-zA-Z0-9_-]{1,100}\.json$/.test(entry.name)
    ))
    const sessions: StoredSession[] = []
    for (let offset = 0; offset < candidates.length; offset += 16) {
      const results = await Promise.allSettled(candidates.slice(offset, offset + 16).map((entry) => this.#read(entry.name.slice(0, -5))))
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) sessions.push(result.value)
        if (result.status === 'rejected' && result.reason?.details?.code !== 'session-corrupt') throw result.reason
      }
    }
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  save(session: StoredSession) { return writeJSON(this.#file(session.id), session) }

  async delete(id: string) {
    await unlink(this.#file(id)).catch((error: unknown) => { if (!missing(error)) throw error })
  }
}
