import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type {
  AttachedFile, ChatMessage, EngineEvent, EngineLanguage, FilePreview, ModelRef, NativePermissionBridge, PermissionMode, PromptContent, PromptInput, ProviderProbe, SessionUpdate,
} from './contracts.js'
import { ComputerUseController } from './computer/controller.js'
import { assemblePromptText, MAX_FILE_REFERENCES, MAX_PROMPT_LENGTH } from './composer.js'
import { aborted, EngineError, errorDetails, localize } from './core/errors.js'
import { runTurn } from './core/loop.js'
import { ApprovalGate } from './core/permissions.js'
import { Hooks } from './ecosystem/hooks.js'
import { ExtensionManager } from './ecosystem/extensions.js'
import { McpManager } from './ecosystem/mcp.js'
import { Skills } from './ecosystem/skills.js'
import { MAX_SELECTED_SKILLS } from './ecosystem/types.js'
import { complete, endpoint, modelsFor, redactProviderError } from './core/provider.js'
import type { ProviderConnection, ProviderUsage, UserContent } from './core/provider.js'
import { SubAgentRuntime } from './core/subagents.js'
import { contextWindow } from './core/turn-context.js'
import { sanitizeToolOutput } from './safety/prompt-guard.js'
import { configuredSandbox, sandboxDiagnostics } from './safety/process-sandbox.js'
import { Checkpoints } from './safety/checkpoint.js'
import { PermissionEngine } from './safety/permission-engine.js'
import { CommandLogs } from './storage/command-logs.js'
import type { CredentialVault } from './storage/credentials.js'
import { ConfigStore } from './storage/config.js'
import { LocalKnowledgeBase } from './storage/knowledge-base.js'
import { CURRENT_SCHEMA_VERSION, StorageMigrations } from './storage/migrations.js'
import { resumableTurn, Sessions, sessionInfo } from './storage/sessions.js'
import type { StoredSession } from './storage/sessions.js'
import { Telemetry } from './storage/telemetry.js'
import { identifier } from './storage/files.js'
import { mutateWorkspace } from './tools/index.js'
import type { GitHubBridge } from './tools/index.js'
import type { PdfRenderer } from './tools/create-document.js'
import { documentFormat, readDocumentText } from './tools/document-text.js'
import { createWorktree, projectShortcut } from './tools/project-workflow.js'
import { WebTools } from './tools/web.js'
import type { WebOptions } from './tools/web.js'
import { inside, decodeText, readState, workspaceRoot } from './tools/workspace.js'
import { WorkspaceFiles, referenceContext, resolveWorkspaceFile } from './tools/workspace-files.js'
import { openReplyFile } from './tools/reply-file.js'
import { VERSION } from './version.js'

export { VERSION }

interface ActiveTurn {
  controller: AbortController
  input?: PromptInput
  session?: StoredSession
  settled: Promise<void>
}

function promptText(input: PromptContent) {
  const { text, pastes = [], references = [], files = [], skills = [] } = input
  if (typeof text !== 'string' || !Array.isArray(pastes) || !Array.isArray(references) || !Array.isArray(files)) {
    throw new Error('Invalid conversation message.')
  }
  let size = text.length
  for (const paste of pastes) {
    if (!paste || typeof paste.text !== 'string' || !Number.isSafeInteger(paste.offset) || paste.offset < 0 || paste.offset > text.length) {
      throw new Error('Invalid pasted text.')
    }
    identifier(paste.id)
    size += paste.text.length
  }
  if (size > MAX_PROMPT_LENGTH) {
    throw new EngineError('prompt-size', '消息和粘贴内容合计不能超过 160,000 字符。', 'The message and pasted text together exceed 160,000 characters.')
  }
  if (references.length > MAX_FILE_REFERENCES || references.some((file) => typeof file !== 'string' || !file.trim() || file.length > 4096 || file.includes('\0'))) {
    throw new Error('Invalid workspace file reference.')
  }
  if (!Array.isArray(skills) || skills.length > MAX_SELECTED_SKILLS || skills.some((skill) =>
    !skill || !/^(global|project)-[a-f0-9]{24}$/.test(skill.id) || typeof skill.name !== 'string' || !skill.name.trim() || skill.name.length > 128,
  )) throw new Error('Invalid skill selection.')
  const joined = assemblePromptText(text, pastes)
  if (!joined.trim() && !references.length && !files.length && !skills.length) throw new Error('Message is empty.')
  return joined
}

async function inputContent(
  text: string, input: PromptContent, directory: string, skillContext: string, modelContext: number | undefined, signal: AbortSignal,
): Promise<UserContent> {
  const { files = [], references = [] } = input
  if (files.length > 4 || JSON.stringify(files).length > 56 * 1024 * 1024) {
    throw new EngineError('attachments', '附件最多 4 个，合计编码大小上限为 56 MiB。', 'Attach up to 4 files with a combined encoded size of 56 MiB.')
  }
  const context = references.length ? await referenceContext(directory, [...new Set(references)], signal) : ''
  const body = [text, context && `Selected workspace file context:\n\n${context}`, skillContext].filter(Boolean).join('\n\n')
  if (!files.length) return body
  const content: Exclude<UserContent, string> = body.trim() ? [{ type: 'text', text: body }] : []
  const documentLimit = Math.max(256, Math.min(32_000, Math.floor(contextWindow(modelContext) * 0.45 / files.length)))
  for (const file of files) {
    if (typeof file?.name !== 'string' || file.name.length > 255 || typeof file.uri !== 'string') throw new Error('Invalid attachment.')
    const match = /^data:([\w.+/-]*)(?:;charset=[\w-]+)?;base64,([A-Za-z0-9+/=]*)$/.exec(file.uri)
    if (!match) throw new Error('Invalid attachment encoding.')
    const format = documentFormat(file.name, match[1])
    if (match[1].startsWith('image/')) content.push({ type: 'image_url', image_url: { url: file.uri } })
    else if (format && !match[1].startsWith('text/')) {
      const excerpt = await readDocumentText(Buffer.from(match[2], 'base64'), format, file.name, documentLimit, signal)
      const label = JSON.stringify(file.name)
      const { content: data } = sanitizeToolOutput('attachment', label, excerpt)
      content.push({ type: 'text', text: `Attachment ${label}\n${data}` })
    }
    else if (match[1].startsWith('text/') || /\.(?:md|json|csv|ts|tsx|js|jsx|html|css|yaml|yml|py|sh|xml|txt)$/i.test(file.name)) {
      const text = new TextDecoder().decode(Buffer.from(match[2], 'base64'))
      if (text.length > 96_000) throw new Error(`Text attachment exceeds the character limit: ${file.name}`)
      content.push({ type: 'text', text: `Attachment ${JSON.stringify(file.name)}\n${text}` })
    } else content.push({ type: 'file', file: { filename: file.name, file_data: file.uri } })
  }
  return content
}

function restoreAttachments(content: UserContent | undefined, names: string[]): AttachedFile[] {
  if (!Array.isArray(content) || !names.length) return []
  return content.slice(-names.length).flatMap((part, index) => {
    const name = names[index]
    if (part.type === 'file') return [{ name, uri: part.file.file_data }]
    if (part.type === 'image_url') return [{ name, uri: part.image_url.url }]
    const header = `Attachment ${JSON.stringify(name)}\n`
    if (!part.text.startsWith(header)) return []
    const bytes = Buffer.from(part.text.slice(header.length), 'utf8')
    return [{ name, uri: `data:text/plain;base64,${bytes.toString('base64')}` }]
  })
}

export class ZEngine {
  readonly directory: string
  readonly config: ConfigStore
  readonly sessions: Sessions
  readonly telemetry: Telemetry
  readonly checkpoints: Checkpoints
  readonly commandLogs: CommandLogs
  readonly mcp: McpManager
  readonly skills: Skills
  readonly hooks: Hooks
  readonly extensions: ExtensionManager
  readonly permissions: PermissionEngine
  readonly computer: ComputerUseController
  readonly subagents: SubAgentRuntime
  readonly knowledge: LocalKnowledgeBase
  readonly migrations: StorageMigrations
  readonly workspaceFiles = new WorkspaceFiles()
  readonly approvals = new ApprovalGate()
  readonly #github?: GitHubBridge
  readonly #web: WebTools
  readonly #renderPdf?: PdfRenderer
  readonly #active = new Map<string, ActiveTurn>()
  readonly #maintenance = new Set<string>()
  readonly #deleting = new Set<string>()
  readonly #emit: (event: EngineEvent) => void
  #closed = false
  #storageRecovery = false

  constructor(
    directory: string,
    emit: (event: EngineEvent) => void,
    options?: { github?: GitHubBridge; credentialVault?: CredentialVault; nativePermissions?: NativePermissionBridge; web?: WebOptions; renderPdf?: PdfRenderer },
  ) {
    this.directory = directory
    this.#github = options?.github
    this.#renderPdf = options?.renderPdf
    this.config = new ConfigStore(directory, options?.credentialVault)
    this.#web = new WebTools({ braveKey: () => this.config.webSearchKey(), ...options?.web })
    this.sessions = new Sessions(path.join(directory, 'sessions'))
    this.telemetry = new Telemetry(directory)
    this.checkpoints = new Checkpoints(path.join(directory, 'checkpoints'))
    this.commandLogs = new CommandLogs(path.join(directory, 'command-logs'))
    this.#emit = emit
    this.permissions = new PermissionEngine(directory)
    this.computer = new ComputerUseController(directory, { bridge: options?.nativePermissions })
    this.computer.onStateChange((state) => this.#emit({ type: 'computer-state', state }))
    this.permissions.onRevoke(() => {
      this.computer.abortActive('Permission revoked by user.')
    })
    this.mcp = new McpManager(directory, () => this.notifyEcosystem('mcp'))
    this.skills = new Skills(directory, this.config)
    this.hooks = new Hooks(directory, () => this.notifyEcosystem('hooks'), (log) => this.#emit({ type: 'hook-event', log }))
    this.extensions = new ExtensionManager(directory, () => this.notifyEcosystem('extensions'))
    this.subagents = new SubAgentRuntime(this.permissions)
    this.knowledge = new LocalKnowledgeBase(directory)
    this.migrations = new StorageMigrations(directory)
  }

  status() { return { status: 'connected' as const, version: VERSION } }

  async initialize() {
    await this.migrations.migrateIfNeeded(VERSION).catch(() => {})
    await Promise.all([this.config.ensureFile(), this.telemetry.summary(), this.permissions.initialize(), this.computer.initialize()])
    const legacy = await this.config.legacyMcp().catch(() => undefined)
    await Promise.all([this.sessions.list(), this.mcp.initialize(legacy), this.hooks.ensureFile().catch(() => {}), this.config.migrateCredentials()])
    const snap = await this.config.read().catch(() => undefined)
    const prefs = (snap?.data?.preferences && typeof snap.data.preferences === 'object') ? snap.data.preferences as Record<string, unknown> : undefined
    if (prefs?.subagents && typeof prefs.subagents === 'object') {
      this.subagents.updateConfig(prefs.subagents as Record<string, unknown>)
    }
    if (typeof prefs?.knowledgeBaseEnabled === 'boolean') {
      this.knowledge.setEnabled(prefs.knowledgeBaseEnabled)
    }
  }

  notifyEcosystem(area: 'mcp' | 'skills' | 'hooks' | 'extensions') {
    this.#emit({ type: 'ecosystem-change', area })
  }

  async dataInfo() {
    const [summary, maxRounds, sandbox, diagnostics] = await Promise.all([
      this.telemetry.summary(),
      this.config.maxRounds(),
      configuredSandbox(),
      sandboxDiagnostics(),
    ])
    return {
      directory: this.directory,
      usagePath: this.telemetry.usagePath,
      summary,
      maxRounds,
      sandbox,
      sandboxDiagnostics: diagnostics,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    }
  }

  async #projectRoot(directory: string) {
    const root = await workspaceRoot(directory)
    const data = await realpath(this.directory).catch(() => path.resolve(this.directory))
    const normalized = (file: string) => process.platform === 'win32' || process.platform === 'darwin' ? file.normalize('NFC').toLowerCase() : file
    if (inside(normalized(root), normalized(data)) || inside(normalized(data), normalized(root))) {
      throw new EngineError('project-scope', '请选择不包含引擎数据的独立项目目录。', 'Select a project folder outside the engine data directory.')
    }
    return root
  }

  async createSession(input: { projectId: string; directory: string; title: string; isolate?: boolean }) {
    if (this.#closed) throw aborted()
    if (this.#storageRecovery) throw new Error('Restart ZXA code after restoring a backup.')
    if (typeof input?.projectId !== 'string' || typeof input.title !== 'string') throw new Error('Invalid conversation.')
    const directory = await this.#projectRoot(input.directory)
    if (input.isolate === true) {
      const worktree = await createWorktree(directory, path.resolve(this.directory, '..', '.zcode-worktrees'))
      return sessionInfo(await this.sessions.create({ ...input, directory: worktree.directory,
        title: input.title.trim().slice(0, 300) || 'Isolated chat', worktree: { branch: worktree.branch, source: directory },
      }))
    }
    return sessionInfo(await this.sessions.create({ ...input, directory, title: input.title.trim().slice(0, 300) || 'New chat' }))
  }

  async listSessions() {
    return (await this.sessions.list()).filter(({ id }) => !this.#deleting.has(id) || this.#active.has(id)).map(
      (session) => sessionInfo(this.#active.get(session.id)?.session ?? session, this.#active.has(session.id)),
    )
  }

  async getSession(id: string) {
    const active = this.#active.get(id)
    const session = active?.session ?? await this.sessions.get(id)
    const messages = structuredClone(session.messages)
    if (!active) {
      await Promise.all(messages.map(async (message) => {
        if (message.role !== 'assistant') return
        if (message.status === 'streaming') {
          message.status = 'complete'
          for (const part of message.parts ?? []) {
            if (part.type === 'reasoning') part.complete = true
            if (part.type === 'tool' && part.status === 'running') part.status = 'error'
          }
        }
        if (message.checkpoint !== 'reverted') {
          message.checkpoint = await this.checkpoints.status(id, message.id) ?? message.checkpoint
        }
        if (message.checkpoint !== 'reverted' && resumableTurn(session, message.id)) {
          message.canResume = true
          if (message.status !== 'error') {
            message.status = 'error'
            const zh = session.resume?.input.language === 'zh-CN'
            ;(message.parts ??= []).push({ id: 'error', type: 'error', message: zh ? '任务已中断，可从断点继续。' : 'The task was interrupted and can be resumed.' })
          }
        } else delete message.canResume
      }))
    }
    return { session: sessionInfo(session, Boolean(active)), messages, permissions: this.approvals.list(id) }
  }

  async draft(id: string, messageId: string): Promise<PromptContent> {
    const active = this.#active.get(id)
    const session = active?.session ?? await this.sessions.get(id)
    const message = session.messages.find((message) => message.id === messageId && message.role === 'user')
    if (!message) throw new Error('User message not found.')
    const previous = session.turns.find((turn) => turn.messageId === messageId)?.messages[0] ??
      (session.resume?.input.messageId === messageId ? session.resume.history[0] : undefined)
    return {
      text: message.content,
      pastes: message.pastes,
      references: message.references,
      ...(message.skills ? { skills: message.skills } : {}),
      files: active?.input?.messageId === messageId
        ? active.input.files
        : restoreAttachments(previous?.role === 'user' ? previous.content : undefined, message.attachments ?? []),
    }
  }

  async resolveSessionFile(id: string, target: string) {
    const session = this.#active.get(id)?.session ?? await this.sessions.get(id)
    return resolveWorkspaceFile(session.directory, target)
  }

  async openSessionDownload(id: string, href: string) {
    const session = this.#active.get(id)?.session ?? await this.sessions.get(id)
    return openReplyFile(session.directory, href)
  }

  async prompt(id: string, input: PromptInput) {
    if (!input || input.messageId === input.turnId) throw new Error('Invalid conversation message.')
    identifier(input.messageId)
    identifier(input.turnId)
    const prompt = promptText(input)
    await this.#startTurn(id, projectShortcut(input.text)?.name === 'review' ? { ...input, mode: 'plan' } : input, prompt)
  }

  async resumeTurn(id: string, turnId: string, mode: PermissionMode, language: EngineLanguage, model?: ModelRef) {
    identifier(turnId)
    await this.#startTurn(id, { turnId, mode, language, model })
  }

  async #startTurn(id: string, request: PromptInput | (Pick<PromptInput, 'turnId' | 'mode' | 'language'> & { model?: ModelRef }), text?: string) {
    identifier(id)
    if (this.#closed) throw aborted()
    if (this.#storageRecovery) throw new Error('Restart ZXA code after restoring a backup.')
    if (this.#active.has(id) || this.#maintenance.has(id)) throw new Error('Conversation is busy.')
    const modes: PermissionMode[] = ['plan', 'ask', 'auto-edit', 'full-access']
    if (!modes.includes(request.mode)) throw new Error('Invalid permission mode.')
    const controller = new AbortController()
    let ready: () => void = () => undefined
    let fail: (error: unknown) => void = () => undefined
    const accepted = new Promise<void>((resolve, reject) => { ready = resolve; fail = reject })
    const active: ActiveTurn = { controller, settled: Promise.resolve() }
    this.#active.set(id, active)
    active.settled = (async () => {
      let assistant: ChatMessage | undefined
      let apiKey: string | undefined
      try {
        const session = await this.sessions.get(id)
        let resume = 'messageId' in request ? undefined : resumableTurn(session, request.turnId)
        let modelChanged = false
        let input: PromptInput
        if ('messageId' in request) input = request
        else {
          if (!resume || await this.checkpoints.status(id, request.turnId) === 'reverted') throw new Error(
            request.language === 'zh-CN' ? '没有可继续的断点。' : 'No resumable checkpoint is available.',
          )
          const user = session.messages.at(-2)!
          const original = resume.input.model
          modelChanged = Boolean(request.model && (request.model.id !== original.id || request.model.providerID !== original.providerID))
          input = {
            ...resume.input, text: user.content, pastes: user.pastes, references: user.references, skills: user.skills,
            ...(modelChanged ? { model: request.model!, thinking: undefined } : {}),
            // A resume can reduce permissions, but must not silently expand the original scope.
            mode: modes[Math.min(modes.indexOf(resume.input.mode), modes.indexOf(request.mode))] ?? 'plan',
            language: request.language,
          }
        }
        active.input = input
        const [{ model, connection }, maxRounds] = await Promise.all([this.config.model(input.model), this.config.maxRounds()])
        apiKey = connection.apiKey
        if (await this.#projectRoot(session.directory) !== session.directory) throw new Error('The project directory has changed.')
        let userContent: UserContent
        if (resume) {
          const first = resume.history[0]
          if (first?.role !== 'user') throw new Error('Invalid checkpoint history.')
          userContent = first.content
          if (modelChanged && Array.isArray(userContent) && userContent.some(({ type }) => type === 'image_url') &&
              !model.capabilities.input?.includes('image')) {
            throw new EngineError('resume-vision', '请选择支持图片输入的模型继续这个断点。', 'Select a model with image input for this checkpoint.')
          }
          input.files = restoreAttachments(userContent, session.messages.at(-2)?.attachments ?? [])
          assistant = session.messages.at(-1)!
          assistant.parts = assistant.parts?.slice(0, resume.partCount) ?? []
          if (modelChanged) {
            // Tool and reasoning frames may belong to a different provider protocol.
            // Continue with the original request and the portable evidence from settled parts.
            resume = { ...resume, history: [first], groupProgress: [], stalledRounds: 0, partialText: undefined }
            assistant.modelName = model.name
          }
          assistant.content = ''
          assistant.status = 'streaming'
          delete assistant.canResume
          delete assistant.metrics
        } else {
          if (session.messages.some((message) => [input.messageId, input.turnId].includes(message.id))) throw new Error('Duplicate message identifier.')
          const skillContext = await this.skills.selectedContext(input.skills ?? [], session.directory)
          const kbContext = await this.knowledge.contextSnippet(session.directory, text ?? '').catch(() => '')
          const combinedContext = [skillContext, kbContext].filter(Boolean).join('\n\n')
          userContent = await inputContent(text ?? '', input, session.directory, combinedContext, model.limit?.context, controller.signal)
          const now = Date.now()
          assistant = {
            id: input.turnId, role: 'assistant', content: '', createdAt: now, status: 'streaming', parts: [], modelName: model.name,
          }
          delete session.resume
          session.messages.push({
            id: input.messageId, role: 'user', content: input.text, createdAt: now,
            status: 'complete', attachments: input.files?.map(({ name }) => name),
            pastes: input.pastes, references: input.references, skills: input.skills,
          }, assistant)
        }
        controller.signal.throwIfAborted()
        session.updatedAt = Date.now()
        await this.sessions.save(session)
        active.session = session
        if (resume) this.#emit({ type: 'turn-resumed', sessionId: id, turnId: input.turnId, message: structuredClone(assistant) })
        ready()
        const event = await runTurn({
          session, input, assistant, userContent, resume, model, connection, maxRounds, signal: controller.signal,
          engineDirectory: await realpath(this.directory).catch(() => path.resolve(this.directory)),
          checkpoints: this.checkpoints,
          commandLogs: this.commandLogs,
          approvals: this.approvals, permissions: this.permissions, computer: this.computer, extensions: this.extensions,
          subagents: this.subagents,
          mcp: this.mcp, skills: this.skills, hooks: this.hooks, github: this.#github, web: this.#web,
          renderPdf: this.#renderPdf,
          save: () => this.sessions.save(session),
          emit: (event) => this.#emit({ ...event, sessionId: id, turnId: input.turnId }),
          usage: (usage) => this.#recordUsage(id, input.turnId, model.providerID, model.modelID, usage),
        })
        this.#active.delete(id)
        this.#emit({ ...event, sessionId: id, turnId: input.turnId })
        this.hooks.finish({
          root: session.directory, mode: input.mode, sessionId: id, turnId: input.turnId,
          outcome: event.type === 'turn-finish' ? 'completed' : event.type === 'turn-aborted' ? 'aborted' : 'failed',
        })
      } catch (error) {
        const raw = errorDetails(error)
        const details = { ...raw, zh: redactProviderError(raw.zh, apiKey), en: redactProviderError(raw.en, apiKey) }
        if (!active.session || !assistant) fail(new Error(localize(details, request.language)))
        else {
          assistant.status = 'error'
          assistant.parts?.push({ id: 'error', type: 'error', message: localize(details, request.language) })
          this.#active.delete(id)
          this.#emit({ type: 'turn-error', sessionId: id, turnId: request.turnId, message: assistant, error: details })
        }
      } finally {
        if (this.#active.get(id) === active) this.#active.delete(id)
      }
    })()
    await accepted
  }

  async abort(id: string) {
    const active = this.#active.get(id)
    if (!active) return false
    active.controller.abort(aborted())
    await active.settled
    return true
  }

  emergencyStop() {
    const result = this.computer.emergencyStop()
    for (const active of this.#active.values()) {
      active.controller.abort(aborted())
    }
    return result
  }

  async updateSession(id: string, patch: SessionUpdate) {
    identifier(id)
    if (this.#active.has(id) || this.#maintenance.has(id)) throw new Error('Conversation is busy.')
    if (!patch || (patch.title !== undefined && (typeof patch.title !== 'string' || !patch.title.trim() || patch.title.trim().length > 120)) ||
        (patch.pinned !== undefined && typeof patch.pinned !== 'boolean') ||
        (patch.sidebarProjectId !== undefined && (typeof patch.sidebarProjectId !== 'string' || !patch.sidebarProjectId.trim()))) {
      throw new Error('Invalid conversation details.')
    }
    this.#maintenance.add(id)
    try {
      const session = await this.sessions.get(id)
      if (patch.title !== undefined) session.title = patch.title.trim()
      if (patch.pinned !== undefined) session.pinned = patch.pinned
      if (patch.sidebarProjectId !== undefined) session.sidebarProjectId = patch.sidebarProjectId
      await this.sessions.save(session)
      return sessionInfo(session)
    } finally {
      this.#maintenance.delete(id)
    }
  }

  async transcript(id: string, language: EngineLanguage) {
    const { session, messages } = await this.getSession(id)
    const zh = language === 'zh-CN'
    const dialogue = messages.flatMap((message) => {
      const text = message.role === 'user' ? assemblePromptText(message.content, message.pastes) : message.content
      if (!text.trim() || message.status === 'streaming') return []
      const speaker = message.role === 'user' ? (zh ? '你' : 'You') : 'ZXA code'
      return [`## ${speaker}

${text.trim()}`]
    })
    return [`# ${session.title.replace(/[\r\n]+/g, ' ')}`, ...dialogue].join('\n\n') + '\n'
  }

  async deleteSession(id: string) {
    identifier(id)
    if (this.#maintenance.has(id)) throw new Error('Conversation is busy.')
    this.#maintenance.add(id)
    this.#deleting.add(id)
    try {
      await this.abort(id)
      this.permissions.clearSession(id)
      await Promise.all([this.checkpoints.removeSession(id), this.commandLogs.removeSession(id)])
      await this.sessions.delete(id)
    } finally {
      this.#maintenance.delete(id)
      this.#deleting.delete(id)
    }
  }

  async readSessionFilePreview(id: string, relativePath: string): Promise<FilePreview> {
    const file = await this.resolveSessionFile(id, relativePath)
    const ext = path.extname(file).toLowerCase()
    const imageMimes: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.bmp': 'image/bmp',
      '.ico': 'image/x-icon',
    }
    if (ext in imageMimes) {
      const state = await readState(file, 8 * 1024 * 1024)
      if (!state) throw new Error(`File not found: ${relativePath}`)
      return {
        kind: 'image',
        path: relativePath,
        size: state.bytes.length,
        dataUri: `data:${imageMimes[ext]};base64,${state.bytes.toString('base64')}`,
      }
    }
    const state = await readState(file, 2 * 1024 * 1024)
    if (!state) throw new Error(`File not found: ${relativePath}`)
    let content: string
    try {
      content = decodeText(state.bytes)
    } catch {
      return { kind: 'binary', path: relativePath, size: state.bytes.length }
    }
    const maxChars = 400_000
    const truncated = content.length > maxChars
    const body = truncated ? content.slice(0, maxChars) : content
    if (ext === '.html' || ext === '.htm') return { kind: 'html', path: relativePath, size: state.bytes.length, content: body, truncated }
    if (ext === '.svg') return { kind: 'svg', path: relativePath, size: state.bytes.length, content: body, truncated }
    if (ext === '.md' || ext === '.mdx') return { kind: 'markdown', path: relativePath, size: state.bytes.length, content: body, truncated }
    return { kind: 'code', path: relativePath, size: state.bytes.length, language: ext.replace(/^\./, '') || 'text', content: body, truncated }
  }

  async revertTurn(id: string, turnId: string, language: EngineLanguage = 'en-US') {
    identifier(id)
    identifier(turnId)
    if (this.#active.has(id) || this.#maintenance.has(id)) throw new Error('Conversation is busy.')
    this.#maintenance.add(id)
    try {
      const session = await this.sessions.get(id)
      const message = session.messages.find((item) => item.id === turnId && item.role === 'assistant')
      if (!message) throw new EngineError('no-checkpoint', '找不到本轮快照。', 'No checkpoint exists for this turn.')
      await mutateWorkspace(() => this.checkpoints.revert(id, turnId, session.directory))
      message.checkpoint = 'reverted'
      delete message.canResume
      // Reverting any earlier step invalidates the saved workspace assumptions.
      if (session.resume) {
        const resumed = session.messages.find(({ id }) => id === session.resume?.input.turnId)
        if (resumed) delete resumed.canResume
        delete session.resume
      }
      await this.sessions.save(session)
      this.#emit({ type: 'checkpoint-reverted', sessionId: id, turnId })
    } catch (error) {
      throw new Error(localize(errorDetails(error), language))
    } finally {
      this.#maintenance.delete(id)
    }
  }

  async #recordUsage(sessionId: string, messageId: string, provider: string, model: string, usage: ProviderUsage) {
    const summary = await this.telemetry.record({ sessionId, messageId, provider, model, ...usage })
    this.#emit({ type: 'token-usage', summary })
  }

  async probe(input: ProviderProbe) {
    const mode = input?.mode
    let usage: ProviderUsage | undefined
    let selected: string | undefined
    try {
      if (!['test', 'models'].includes(mode)) throw new Error('Invalid provider probe.')
      const baseURL = input.baseUrl.trim()
      const url = endpoint(baseURL, 'chat/completions')
      const saved = input.providerId && !input.apiKey?.trim() ? await this.config.connection(input.providerId) : undefined
      const sameEndpoint = saved && endpoint(saved.baseURL, 'chat/completions').href === url.href
      const connection: ProviderConnection = {
        baseURL, apiKey: input.apiKey?.trim() || (sameEndpoint ? saved?.apiKey : undefined),
        protocol: input.protocol ?? (sameEndpoint ? saved?.protocol : undefined),
      }
      if (mode === 'models' || !input.model?.trim()) {
        const result = await modelsFor(connection)
        return { ...result, ok: true, message: '' }
      }
      selected = input.model.trim()
      await complete({
        connection, model: selected, messages: [{ role: 'user', content: 'Reply with OK.' }],
        signal: AbortSignal.timeout(20_000), idleTimeoutMs: 15_000, maxTokens: 32,
        onUsage: (stats) => { usage = stats },
      })
      return { ok: true, status: 200, models: [], message: '' }
    } catch (error) {
      const details = errorDetails(error)
      return {
        ok: false, status: details.status ?? 0, models: [],
        message: localize(details.code === 'aborted'
          ? { code: 'timeout', zh: '提供方请求超时。', en: 'The provider request timed out.' }
          : details, input?.language),
      }
    } finally {
      if (usage && selected) {
        await this.#recordUsage('provider-test', 'provider-test', input.providerId || 'custom', selected, usage)
      }
    }
  }

  async restoreBackup(id: string) {
    if (this.#storageRecovery || this.#active.size || this.#maintenance.size || this.#deleting.size) {
      throw new Error('Close running tasks before restoring a backup.')
    }
    this.#storageRecovery = true
    try {
      await this.migrations.createBackup('before-restore')
      return await this.migrations.restoreBackup(id)
    } catch (error) {
      this.#storageRecovery = false
      throw error
    }
  }

  async dispose() {
    this.#closed = true
    this.subagents.cancelAll()
    await Promise.all([this.mcp.dispose(), this.hooks.dispose(), ...[...this.#active.keys()].map((id) => this.abort(id))])
  }
}
