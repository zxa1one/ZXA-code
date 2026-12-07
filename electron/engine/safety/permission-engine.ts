import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { PermissionMode } from '../contracts.js'
import { dangerousCommand } from '../core/permissions.js'
import { readJSON, serialQueue, writeJSON } from '../storage/files.js'

export type PermissionAction =
  | 'file:read'
  | 'file:create'
  | 'file:write'
  | 'file:delete'
  | 'shell:exec'
  | 'network:request'
  | 'git:write'
  | 'github:write'
  | 'mcp:call'
  | 'plugin:exec'
  | 'subagent:spawn'
  | 'credential:read'

export type GrantScope = 'once' | 'session' | 'project'
export type PermissionDecision = 'allow' | 'ask' | 'deny'

export interface PermissionGrant {
  id: string
  scope: 'session' | 'project'
  action: PermissionAction
  resourcePattern: string
  sessionId?: string
  projectRoot?: string
  createdAt: number
}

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
  ceiling?: PermissionCeiling
}

export interface PermissionEvaluationResult {
  decision: PermissionDecision
  reason: string
  matchedGrantId?: string
}

interface StoredGrantsFile {
  version: 1
  grants: PermissionGrant[]
}

const MAX_AUDIT_ENTRIES = 250

function normalizeResource(resource: string): string {
  return resource.trim().replace(/\\/g, '/')
}

function normalizeProjectKey(projectRoot: string): string {
  const resolved = path.resolve(projectRoot)
  return process.platform === 'darwin' || process.platform === 'win32'
    ? resolved.normalize('NFC').toLowerCase()
    : resolved
}

function matchesGrant(grant: PermissionGrant, action: PermissionAction, resource: string): boolean {
  if (grant.action !== action) return false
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
  #projectGrants: PermissionGrant[] = []
  #loaded = false
  readonly #audit: PermissionAuditEntry[] = []

  constructor(engineDirectory: string) {
    this.filePath = path.join(engineDirectory, 'permissions.json')
  }

  async initialize(): Promise<void> {
    if (this.#loaded) return
    await this.#queue(async () => {
      if (this.#loaded) return
      const stored = await readJSON<StoredGrantsFile>(this.filePath).catch(() => undefined)
      this.#projectGrants = Array.isArray(stored?.grants)
        ? stored.grants.filter((item) => item && typeof item.id === 'string' && item.scope === 'project')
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
    const finish = (decision: PermissionDecision, reason: string, matchedGrantId?: string): PermissionEvaluationResult => {
      this.#recordAudit(request, decision, reason)
      return { decision, reason, matchedGrantId }
    }

    // 1. Sensitive credentials are never readable by models, plugins, or subagents.
    if (request.action === 'credential:read') {
      return finish('deny', 'Direct credential access is blocked by Security Engine.')
    }

    // 2. Destructive shell commands are always denied regardless of mode or prior grants.
    if (request.action === 'shell:exec' && request.command && dangerousCommand(request.command)) {
      return finish('deny', 'Blocked by destructive system command policy.')
    }

    // 3. Enforce delegation ceiling so plugins and subagents cannot escalate privileges.
    if (request.ceiling) {
      if (!request.ceiling.allowedActions.has(request.action)) {
        return finish('deny', `Delegation ceiling denies ${request.action}.`)
      }
      if (request.action === 'network:request' && !request.ceiling.allowNetwork) {
        return finish('deny', 'Delegation ceiling denies network access.')
      }
      if (request.action === 'shell:exec' && !request.ceiling.allowShell) {
        return finish('deny', 'Delegation ceiling denies shell execution.')
      }
      if ((request.action === 'file:create' || request.action === 'file:write' || request.action === 'file:delete') && !request.ceiling.allowWrite) {
        return finish('deny', 'Delegation ceiling denies workspace writes.')
      }
    }

    // 4. Plan mode blocks all mutating, shell, git/github write, and non-readOnly MCP actions.
    if (request.mode === 'plan') {
      if (request.action === 'file:read') return finish('allow', 'Read-only access allowed in plan mode.')
      if (request.action === 'mcp:call' && request.readOnlyHint) {
        return finish('ask', 'Read-only MCP tool still requires approval in plan mode.')
      }
      return finish('deny', `Permission mode plan blocks ${request.action}.`)
    }

    // 5. Read-only workspace inspection is allowed in non-restricted contexts.
    if (request.action === 'file:read') {
      return finish('allow', 'Workspace file read allowed.')
    }

    // 6. Check explicit session/project grants (never bypasses dangerousCommand, plan mode, or ceiling).
    if (request.sessionId) {
      const sessionRules = this.#sessionGrants.get(request.sessionId) ?? []
      const hit = sessionRules.find((grant) => matchesGrant(grant, request.action, request.resource))
      if (hit) return finish('allow', 'Allowed by active session grant.', hit.id)
    }
    if (request.projectRoot) {
      const normalizedProject = normalizeProjectKey(request.projectRoot)
      const hit = this.#projectGrants.find(
        (grant) => grant.projectRoot && normalizeProjectKey(grant.projectRoot) === normalizedProject && matchesGrant(grant, request.action, request.resource),
      )
      if (hit) return finish('allow', 'Allowed by project grant.', hit.id)
    }

    // 7. High-risk external writes always require approval (even in full-access).
    if (request.action === 'github:write' || request.action === 'git:write' || request.action === 'network:request') {
      return finish('ask', `${request.action} requires explicit user approval.`)
    }

    // 8. MCP & plugin execution always require approval unless an explicit session/project grant matched above.
    if (request.action === 'mcp:call' || request.action === 'plugin:exec') {
      return finish('ask', `${request.action} requires explicit user approval.`)
    }

    // 9. Subagent spawning requires explicit enablement/approval in ask mode.
    if (request.action === 'subagent:spawn') {
      if (request.mode === 'ask') return finish('ask', 'Sub-agent execution requires approval in ask mode.')
      return finish('allow', `Sub-agent execution allowed in ${request.mode} mode.`)
    }

    // 10. Workspace mutations & shell execution follow mode matrix.
    if (request.action === 'shell:exec') {
      return request.mode === 'full-access'
        ? finish('allow', 'Shell execution allowed in full-access mode.')
        : finish('ask', `Shell execution requires approval in ${request.mode} mode.`)
    }

    if (request.action === 'file:create' || request.action === 'file:write' || request.action === 'file:delete') {
      if (request.mode === 'auto-edit' || request.mode === 'full-access') {
        return finish('allow', `${request.action} allowed in ${request.mode} mode.`)
      }
      return finish('ask', `${request.action} requires approval in ${request.mode} mode.`)
    }

    return finish('deny', `Unhandled permission action: ${request.action}`)
  }

  async grant(input: {
    scope: 'session' | 'project'
    action: PermissionAction
    resourcePattern: string
    sessionId?: string
    projectRoot?: string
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
      createdAt: Date.now(),
    }
    if (input.scope === 'session') {
      if (!grant.sessionId) throw new Error('Session ID is required for session-scoped grants.')
      const existing = this.#sessionGrants.get(grant.sessionId) ?? []
      existing.push(grant)
      this.#sessionGrants.set(grant.sessionId, existing)
      return grant
    }
    if (!grant.projectRoot) throw new Error('Project root is required for project-scoped grants.')
    await this.initialize()
    await this.#queue(async () => {
      this.#projectGrants.push(grant)
      await writeJSON(this.filePath, { version: 1, grants: this.#projectGrants } satisfies StoredGrantsFile)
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
    if (removed) return true
    await this.initialize()
    return await this.#queue(async () => {
      const next = this.#projectGrants.filter((item) => item.id !== grantId)
      if (next.length === this.#projectGrants.length) return false
      this.#projectGrants = next
      await writeJSON(this.filePath, { version: 1, grants: this.#projectGrants } satisfies StoredGrantsFile)
      return true
    })
  }

  clearSession(sessionId: string): void {
    this.#sessionGrants.delete(sessionId)
  }

  async listGrants(): Promise<PermissionGrant[]> {
    await this.initialize()
    const session = [...this.#sessionGrants.values()].flat()
    return [...session, ...this.#projectGrants].sort((a, b) => b.createdAt - a.createdAt)
  }

  auditLog(limit = 100): PermissionAuditEntry[] {
    return this.#audit.slice(0, Math.max(1, Math.min(limit, MAX_AUDIT_ENTRIES)))
  }
}
