import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { PermissionAction, PermissionGrant, PermissionMode, PermissionPolicy } from '../contracts.js'
import { blockedOperation, highRiskOperation, routineDevelopmentCommand, resolvePermissionPolicy } from '../core/permissions.js'
import { readJSON, serialQueue, writeJSON } from '../storage/files.js'
import { inside } from '../tools/workspace.js'

export type { PermissionAction, PermissionGrant }
export type GrantScope = 'once' | 'session' | 'project' | 'directory'
export type PermissionDecision = 'allow' | 'ask' | 'deny'

export interface PermissionAuditEntry {
  id: string
  timestamp: number
  action: PermissionAction
  decision: PermissionDecision
  source: 'builtin' | 'mcp' | 'plugin' | 'subagent' | 'hook'
  sessionId?: string
  projectRoot?: string
  resource: string
  reason: string
}

export interface PermissionCeiling {
  allowedActions: ReadonlySet<PermissionAction>
  allowNetwork?: boolean
  allowShell?: boolean
  allowWrite?: boolean
}

export interface PermissionEvaluationRequest {
  mode: PermissionMode
  action: PermissionAction
  resource: string
  sessionId?: string
  projectRoot?: string
  source?: PermissionAuditEntry['source']
  command?: string
  readOnlyHint?: boolean
  outsideWorkspace?: boolean
  targetPath?: string
  cwd?: string
  ceiling?: PermissionCeiling
}

export interface PermissionEvaluationResult {
  decision: PermissionDecision
  reason: string
  policy: PermissionPolicy
  highRisk?: boolean
  matchedGrantId?: string
}

interface StoredGrantsFile {
  version: 1
  grants: PermissionGrant[]
}

const MAX_AUDIT_ENTRIES = 250

const COMPUTER_READ_ACTIONS = new Set<PermissionAction>(['computer:screenshot', 'computer:window', 'computer:process'])
const COMPUTER_MUTATION_ACTIONS = new Set<PermissionAction>(['computer:input', 'computer:app', 'computer:browser'])

function normalizeResource(resource: string): string {
  return resource.trim().replace(/\\/g, '/')
}

function normalizePathKey(location: string): string {
  const resolved = path.resolve(location)
  return process.platform === 'darwin' || process.platform === 'win32'
    ? resolved.normalize('NFC').toLowerCase()
    : resolved
}

function matchesGrant(grant: PermissionGrant, action: PermissionAction, resource: string, targetPath?: string): boolean {
  if (grant.action !== action) return false
  if (grant.scope === 'directory') {
    return Boolean(grant.directory && targetPath && inside(normalizePathKey(grant.directory), normalizePathKey(targetPath)))
  }
  // Command grants include their working directory and must match byte for byte.
  if (action === 'shell:exec' && grant.resourcePattern.startsWith('[')) return resource === grant.resourcePattern
  if (grant.resourcePattern === '*') return true
  const normalized = normalizeResource(resource)
  const pattern = normalizeResource(grant.resourcePattern)
  if (pattern.endsWith('/*')) {
    const prefix = pattern.slice(0, -1)
    return normalized.startsWith(prefix)
  }
  return normalized === pattern
}

export class PermissionEngine {
  readonly filePath: string
  readonly #queue = serialQueue()
  readonly #sessionGrants = new Map<string, PermissionGrant[]>()
  #persistedGrants: PermissionGrant[] = []
  #loaded = false
  readonly #audit: PermissionAuditEntry[] = []
  readonly #revokeListeners = new Set<(info: { grantId?: string; all?: boolean }) => void>()

  constructor(engineDirectory: string) {
    this.filePath = path.join(engineDirectory, 'permissions.json')
  }

  onRevoke(listener: (info: { grantId?: string; all?: boolean }) => void): () => void {
    this.#revokeListeners.add(listener)
    return () => { this.#revokeListeners.delete(listener) }
  }

  #notifyRevoke(info: { grantId?: string; all?: boolean }) {
    for (const listener of this.#revokeListeners) {
      try { listener(info) } catch { /* ignore listener errors */ }
    }
  }

  async initialize(): Promise<void> {
    if (this.#loaded) return
    await this.#queue(async () => {
      if (this.#loaded) return
      const stored = await readJSON<StoredGrantsFile>(this.filePath).catch(() => undefined)
      this.#persistedGrants = Array.isArray(stored?.grants)
        ? stored.grants.filter((item) => item && typeof item.id === 'string' && (item.scope === 'project' || item.scope === 'directory'))
        : []
      this.#loaded = true
    })
  }

  #recordAudit(request: PermissionEvaluationRequest, decision: PermissionDecision, reason: string) {
    this.#audit.unshift({
      id: randomUUID(),
      timestamp: Date.now(),
      action: request.action,
      decision,
      source: request.source ?? 'builtin',
      sessionId: request.sessionId,
      projectRoot: request.projectRoot,
      resource: request.resource.slice(0, 300),
      reason,
    })
    if (this.#audit.length > MAX_AUDIT_ENTRIES) {
      this.#audit.length = MAX_AUDIT_ENTRIES
    }
  }

  evaluate(request: PermissionEvaluationRequest): PermissionEvaluationResult {
    const source = request.source ?? 'builtin'
    const policy = resolvePermissionPolicy(request.mode, source)
    const computerAction = COMPUTER_READ_ACTIONS.has(request.action) || COMPUTER_MUTATION_ACTIONS.has(request.action)
    const finish = (
      decision: PermissionDecision,
      reason: string,
      opts?: { matchedGrantId?: string; highRisk?: boolean },
    ): PermissionEvaluationResult => {
      this.#recordAudit(request, decision, reason)
      return { decision, reason, policy, highRisk: opts?.highRisk, matchedGrantId: opts?.matchedGrantId }
    }

    const guardOptions = {
      mode: request.mode,
      cwd: request.cwd,
      projectRoot: request.projectRoot,
      protectedPath: path.dirname(this.filePath),
    }
    const riskResource = request.action.startsWith('file:') ? request.targetPath ?? request.resource : request.resource
    const blocked = blockedOperation(request.action, riskResource, request.command, guardOptions)
    if (blocked) return finish('deny', blocked)

    // 3. Enforce delegation ceiling so plugins and subagents cannot escalate privileges.
    const publicWeb = request.action === 'web:search' || request.action === 'web:fetch'
    if (request.ceiling) {
      if (!request.ceiling.allowedActions.has(request.action)) {
        return finish('deny', `Delegation ceiling denies ${request.action}.`)
      }
      if ((request.action === 'network:request' || publicWeb) && !request.ceiling.allowNetwork) {
        return finish('deny', 'Delegation ceiling denies network access.')
      }
      if (request.action === 'shell:exec' && !request.ceiling.allowShell) {
        return finish('deny', 'Delegation ceiling denies shell execution.')
      }
      if ((request.action === 'file:create' || request.action === 'file:write' || request.action === 'file:delete') && !request.ceiling.allowWrite) {
        return finish('deny', 'Delegation ceiling denies workspace writes.')
      }
    }

    if (publicWeb) {
      return (source === 'builtin' || source === 'subagent' && request.ceiling?.allowNetwork === true) &&
        ['plan', 'ask', 'auto-edit', 'full-access'].includes(request.mode)
        ? finish('allow', 'Read-only public web access allowed.')
        : finish('deny', 'Public web actions are reserved for first-party tools with network access.')
    }

    // 4. Plan mode: read-only analysis; no state mutations, no shell, no computer control writes.
    if (request.mode === 'plan') {
      if (request.action === 'file:read') {
        if (request.outsideWorkspace) {
          return finish('deny', 'Plan mode restricts file reads to the active workspace.')
        }
        return finish('allow', 'Read-only workspace access allowed in plan mode.')
      }
      if (request.action === 'mcp:call' && request.readOnlyHint) {
        return finish('ask', 'Read-only MCP tool still requires approval in plan mode.')
      }
      if (COMPUTER_READ_ACTIONS.has(request.action) &&
          (request.action !== 'computer:window' || request.readOnlyHint === true)) {
        return finish('ask', 'Read-only computer inspection requires approval in plan mode.')
      }
      return finish('deny', `Permission mode plan blocks ${request.action}.`)
    }

    // Full access authorizes the first-party computer controls for the turn.
    // The controller still checks its capability switches and stops on revocation.
    if (computerAction && policy.approval === 'auto-user') {
      return finish('allow', `${request.action} allowed in full-access mode (first-party).`)
    }

    // 5. Require confirmation for the remaining high-risk operations before consulting saved grants.
    const highRiskReason = highRiskOperation(request.action, riskResource, request.command, guardOptions)
    if (highRiskReason) {
      return finish('ask', highRiskReason, { highRisk: true })
    }

    // Remote mutations always require explicit approval, before saved grants.
    if (request.action === 'github:write' || request.action === 'git:write' || request.action === 'network:request') {
      return finish('ask', `${request.action} requires explicit user approval.`, { highRisk: true })
    }

    if (request.action === 'file:read' && !request.outsideWorkspace && source !== 'mcp' && source !== 'plugin') {
      return finish('allow', 'Workspace file read allowed.')
    }

    // 7. Check explicit session / project / directory grants (never bypasses dangerousCommand, plan mode, ceiling, or high-risk confirmation).
    if (request.sessionId) {
      const sessionRules = this.#sessionGrants.get(request.sessionId) ?? []
      const hit = sessionRules.find((grant) => matchesGrant(grant, request.action, request.resource, request.targetPath))
      if (hit) return finish('allow', 'Allowed by active session grant.', { matchedGrantId: hit.id })
    }
    const targetForDir = request.targetPath ?? (path.isAbsolute(request.resource) ? request.resource : undefined)
    if (targetForDir) {
      const dirHit = this.#persistedGrants.find(
        (grant) => grant.scope === 'directory' && matchesGrant(grant, request.action, request.resource, targetForDir),
      )
      if (dirHit) return finish('allow', 'Allowed by approved directory grant.', { matchedGrantId: dirHit.id })
    }
    if (request.projectRoot) {
      const normalizedProject = normalizePathKey(request.projectRoot)
      const hit = this.#persistedGrants.find(
        (grant) =>
          grant.scope === 'project' &&
          grant.projectRoot &&
          normalizePathKey(grant.projectRoot) === normalizedProject &&
          matchesGrant(grant, request.action, request.resource, targetForDir),
      )
      if (hit) return finish('allow', 'Allowed by project grant.', { matchedGrantId: hit.id })
    }

    // 9. Third-party MCP & plugin execution ALWAYS require approval unless an explicit grant matched above.
    //    full-access NEVER automatically grants third-party plugins or MCP servers.
    if (request.action === 'mcp:call' || request.action === 'plugin:exec' || source === 'mcp' || source === 'plugin') {
      return finish('ask', `${request.action} requires explicit user approval (third-party trust boundary).`)
    }

    // 10. Subagent spawning requires explicit approval in ask mode.
    if (request.action === 'subagent:spawn') {
      if (request.mode === 'ask') return finish('ask', 'Sub-agent execution requires approval in ask mode.')
      return finish('allow', `Sub-agent execution allowed in ${request.mode} mode.`)
    }

    // 11. Outside-workspace file reads: allowed in full-access, requires approval in ask / auto-edit.
    if (request.action === 'file:read' && request.outsideWorkspace) {
      return policy.filesystem === 'user-home-and-system'
        ? finish('allow', 'Outside-workspace file read allowed in full-access mode.')
        : finish('ask', `Outside-workspace file read requires approval in ${request.mode} mode.`)
    }

    // 12. Ask and auto-edit require explicit authorization for Computer Use.
    if (computerAction) {
      return finish('ask', `${request.action} requires user approval in ${request.mode} mode.`)
    }

    // 13. Auto-approved development commands remain confined to the project sandbox.
    if (request.action === 'shell:exec') {
      if (policy.approval === 'auto-user') {
        return finish('allow', 'Shell execution allowed in full-access mode (host user permissions).')
      }
      if (policy.approval === 'auto-workspace' && !request.outsideWorkspace && routineDevelopmentCommand(request.command ?? '', guardOptions)) {
        return finish('allow', 'Routine sandboxed development command allowed in auto-edit mode.')
      }
      return finish('ask', `Shell execution${request.outsideWorkspace ? ' outside workspace' : ''} requires approval in ${request.mode} mode.`)
    }

    // 14. File mutations:
    //     - auto-edit: auto inside workspace, ask outside workspace
    //     - full-access: auto inside current user permissions (high-risk paths caught in step 5)
    //     - ask: always ask
    if (request.action === 'file:create' || request.action === 'file:write') {
      if (policy.approval === 'auto-user') {
        return finish('allow', `${request.action} allowed in full-access mode.`)
      }
      if (policy.approval === 'auto-workspace' && !request.outsideWorkspace) {
        return finish('allow', `${request.action} allowed inside workspace in auto-edit mode.`)
      }
      return finish('ask', `${request.action}${request.outsideWorkspace ? ' outside workspace' : ''} requires approval in ${request.mode} mode.`)
    }

    // Deletions that survived the high-risk check only target the project or a temp directory.
    if (request.action === 'file:delete') {
      return policy.approval === 'auto-user'
        ? finish('allow', 'File deletion inside the project or a temp directory is allowed in full-access mode.')
        : finish('ask', `Deleting ${request.resource} requires approval in ${request.mode} mode.`)
    }

    return finish('deny', `Unhandled permission action: ${request.action}`)
  }

  async grant(input: {
    scope: 'session' | 'project' | 'directory'
    action: PermissionAction
    resourcePattern: string
    sessionId?: string
    projectRoot?: string
    directory?: string
  }): Promise<PermissionGrant> {
    if (input.action === 'credential:read') {
      throw new Error('Cannot grant credential:read permission.')
    }
    const grant: PermissionGrant = {
      id: randomUUID(),
      scope: input.scope,
      action: input.action,
      resourcePattern: input.resourcePattern.trim() || '*',
      sessionId: input.scope === 'session' ? input.sessionId : undefined,
      projectRoot: input.scope === 'project' && input.projectRoot ? path.resolve(input.projectRoot) : undefined,
      directory: input.scope === 'directory' && input.directory ? path.resolve(input.directory) : undefined,
      createdAt: Date.now(),
    }
    if (input.scope === 'session') {
      if (!grant.sessionId) throw new Error('Session ID is required for session-scoped grants.')
      const existing = this.#sessionGrants.get(grant.sessionId) ?? []
      existing.push(grant)
      this.#sessionGrants.set(grant.sessionId, existing)
      return grant
    }
    if (input.scope === 'project' && !grant.projectRoot) {
      throw new Error('Project root is required for project-scoped grants.')
    }
    if (input.scope === 'directory' && !grant.directory) {
      throw new Error('Directory path is required for directory-scoped grants.')
    }
    await this.initialize()
    await this.#queue(async () => {
      this.#persistedGrants.push(grant)
      await writeJSON(this.filePath, { version: 1, grants: this.#persistedGrants } satisfies StoredGrantsFile)
    })
    return grant
  }

  async revoke(grantId: string): Promise<boolean> {
    let removed = false
    for (const [sessionId, grants] of this.#sessionGrants.entries()) {
      const next = grants.filter((item) => item.id !== grantId)
      if (next.length !== grants.length) {
        removed = true
        if (next.length) this.#sessionGrants.set(sessionId, next)
        else this.#sessionGrants.delete(sessionId)
      }
    }
    if (removed) {
      this.#notifyRevoke({ grantId })
      return true
    }
    await this.initialize()
    const persistedRemoved = await this.#queue(async () => {
      const next = this.#persistedGrants.filter((item) => item.id !== grantId)
      if (next.length === this.#persistedGrants.length) return false
      this.#persistedGrants = next
      await writeJSON(this.filePath, { version: 1, grants: this.#persistedGrants } satisfies StoredGrantsFile)
      return true
    })
    if (persistedRemoved) this.#notifyRevoke({ grantId })
    return persistedRemoved
  }

  async revokeAll(): Promise<void> {
    this.#sessionGrants.clear()
    await this.initialize()
    await this.#queue(async () => {
      this.#persistedGrants = []
      await writeJSON(this.filePath, { version: 1, grants: [] } satisfies StoredGrantsFile)
    })
    this.#notifyRevoke({ all: true })
  }

  clearSession(sessionId: string): void {
    this.#sessionGrants.delete(sessionId)
  }

  async listGrants(): Promise<PermissionGrant[]> {
    await this.initialize()
    const session = [...this.#sessionGrants.values()].flat()
    return [...session, ...this.#persistedGrants].sort((a, b) => b.createdAt - a.createdAt)
  }

  auditLog(limit = 100): PermissionAuditEntry[] {
    return this.#audit.slice(0, Math.max(1, Math.min(limit, MAX_AUDIT_ENTRIES)))
  }
}
