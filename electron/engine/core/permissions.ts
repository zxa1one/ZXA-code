import { posix } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PendingPermission, PermissionMode } from '../contracts.js'
import { aborted } from './errors.js'

export const readOnlyTools = ['list_dir', 'read_file', 'search_text'] as const
export const mutationTools = ['write_file', 'edit_file', 'run_command'] as const
export type ToolName = typeof readOnlyTools[number] | typeof mutationTools[number] | 'read_skill' | 'github_api'

// Recognize destructive primitives even when a command uses quotes, absolute
// executable paths, wrappers, or multiple shell statements.
export function dangerousCommand(command: string): boolean {
  const normalized = command.replace(/\\\r?\n/g, '').replace(/['"\\]/g, '').replace(/\$\{IFS\}|\$IFS\b/g, ' ')
  const separator = /[\s;&|()\[\]<>\x60]/u
  const words = normalized.split(separator).filter(Boolean)
  const device = /(?:^|=)\/dev\/(?:r?disk|sd|vd|hd|nvme|mmcblk)[\w/.-]*$/i
  const universal = /^(?:(?:\/\.)?\/(?:\*{1,2}|\.)?|~(?:\/\*{1,2}|\/)?|\$HOME(?:\/\*{1,2}|\/)?)$/
  const system = /^\/(?:System|Library|usr|etc|bin|sbin|private|var|Users|Volumes|Applications)(?:\/\*{1,2}|\/?)(?:\/)?$/
  // Windows drive roots, environment roots and wildcards behave like `/` and `~` above.
  const volume = /^(?:[a-z]:|%systemroot%|%windir%|%programfiles(?:\(x86\))?%|\$env:(?:systemroot|windir)|%)?[\\/]*(?:\*{1,2}|\.)?$/i
  for (const statement of normalized.split(/[\n;&|()`]/)) {
    const tokens = statement.trim().split(/\s+/)
    for (const [index, token] of tokens.entries()) {
      const executable = token.slice(Math.max(token.lastIndexOf('/'), token.lastIndexOf('\\')) + 1).toLowerCase()
      const args = tokens.slice(index + 1)
      if (/^(?:mkfs(?:\.[\w-]+)?|newfs(?:_[\w-]+)?|wipefs|shutdown|reboot|halt|poweroff)$/.test(executable)) return true
      if (/^(?:format|diskpart|bcdedit|restart-computer|stop-computer)$/.test(executable)) return true
      if (executable === 'diskutil' && args.some((arg) => /^(?:erase|partition|zero|random|secureErase)/i.test(arg))) return true
      if (executable === 'cipher' && args.some((arg) => /^\/w/i.test(arg))) return true
      if (executable === 'dd' && args.some((arg) => /^of=/i.test(arg) && device.test(arg))) return true
      if (executable === 'rm') {
        const recursive = args.some((arg) => /^-[^-]*[rR]/.test(arg) || arg === '--recursive')
        if (recursive && args.some((arg) => {
          if (arg.startsWith('-')) return false
          const target = arg.replace(/\/{2,}/g, '/').replace(/\/\.\//g, '/')
          const resolved = target.startsWith('/') ? posix.normalize(target) : target
          return universal.test(target) || universal.test(resolved) || system.test(resolved)
        })) return true
      }
      // `rd /s`, `del /s` and `Remove-Item -Recurse` only count when they target a volume root.
      const recursiveDelete = ((executable === 'rd' || executable === 'rmdir') && args.some((arg) => /^\/s/i.test(arg)))
        || (executable === 'del' && args.some((arg) => /^\/s/i.test(arg)))
        || (/^(?:remove-item|ri|del)$/.test(executable) && args.some((arg) => /^-(?:rec(?:urse)?|force)$/i.test(arg)))
      if (recursiveDelete) {
        // Backslashes are already stripped from `normalized`, so `C:\` reaches this loop as `C:`.
        const targets = args.filter((arg) => !arg.startsWith('/') && !arg.startsWith('-'))
        if (targets.some((arg) => volume.test(arg))) return true
      }
    }
  }
  return words.some((word) => device.test(word)) && /(?:^|[^<])>(?:>|\s)*\/dev\//.test(normalized)
}

export function permissionFor(mode: PermissionMode, tool: ToolName, command = '') {
  if (tool === 'read_skill' || (readOnlyTools as readonly string[]).includes(tool)) return 'allow'
  if (tool === 'github_api') {
    const readOnly = !command || command.toUpperCase() === 'GET'
    if (readOnly) return 'allow'
    if (mode === 'plan') return 'deny'
    return 'ask'
  }
  if (!(mutationTools as readonly string[]).includes(tool) || (tool === 'run_command' && dangerousCommand(command))) return 'deny'
  if (mode === 'plan') return 'deny'
  if (mode === 'ask' || (mode === 'auto-edit' && tool === 'run_command')) return 'ask'
  return mode === 'auto-edit' || mode === 'full-access' ? 'allow' : 'deny'
}

export type ApprovalDecision = 'allow' | 'allow-session' | 'allow-project' | 'reject'

export class ApprovalGate {
  readonly pending = new Map<string, { request: PendingPermission; reply: (decision: ApprovalDecision) => void }>()

  waitDecision(input: Omit<PendingPermission, 'id' | 'createdAt'>, signal: AbortSignal, emit: (request: PendingPermission) => void) {
    signal.throwIfAborted()
    const request = { ...input, id: randomUUID(), createdAt: Date.now() }
    return new Promise<ApprovalDecision>((resolve, reject) => {
      const cleanup = () => {
        this.pending.delete(request.id)
        signal.removeEventListener('abort', stop)
      }
      const stop = () => { cleanup(); reject(aborted()) }
      signal.addEventListener('abort', stop, { once: true })
      this.pending.set(request.id, {
        request,
        reply: (decision) => { cleanup(); resolve(decision) },
      })
      try {
        emit(request)
      } catch (error) {
        cleanup()
        reject(error)
      }
    })
  }

  async wait(input: Omit<PendingPermission, 'id' | 'createdAt'>, signal: AbortSignal, emit: (request: PendingPermission) => void) {
    const decision = await this.waitDecision(input, signal, emit)
    return decision !== 'reject'
  }

  list(sessionId: string) {
    return [...this.pending.values()].map(({ request }) => request).filter((request) => request.sessionID === sessionId)
  }

  reply(sessionId: string, requestId: string, decision: ApprovalDecision) {
    const entry = this.pending.get(requestId)
    if (entry?.request.sessionID !== sessionId || !['allow', 'allow-session', 'allow-project', 'reject'].includes(decision)) return false
    entry.reply(decision)
    return true
  }
}
