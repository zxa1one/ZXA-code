import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import path, { posix } from 'node:path'
import { randomUUID } from 'node:crypto'
import { expandUserPath, inside, protectedWorkspaceEntry } from '../tools/workspace.js'
import type { PendingPermission, PermissionAction, PermissionMode, PermissionPolicy } from '../contracts.js'
import { aborted } from './errors.js'

export const webTools = ['web_search', 'web_fetch'] as const
export const readOnlyTools = ['git_changes', 'list_dir', 'read_file', 'search_text', 'typescript_symbols', ...webTools] as const
export const isWebTool = (name: string): name is typeof webTools[number] => name === 'web_search' || name === 'web_fetch'
export const mutationTools = ['write_file', 'edit_file', 'apply_patch', 'create_document', 'run_command'] as const
export const computerReadOnlyTools = [
  'computer_screenshot',
  'computer_get_windows',
  'computer_ui_tree',
  'computer_process_list',
] as const
export const computerActionTools = [
  'computer_batch',
  'computer_click',
  'computer_move',
  'computer_scroll',
  'computer_drag',
  'computer_type',
  'computer_hotkey',
  'computer_focus_window',
  'computer_launch_app',
  'computer_browser',
] as const
export type ComputerToolName = typeof computerReadOnlyTools[number] | typeof computerActionTools[number]
export type ToolName =
  | typeof readOnlyTools[number]
  | typeof mutationTools[number]
  | 'read_skill'
  | 'github_api'
  | ComputerToolName

export type ExecutionSource = 'builtin' | 'mcp' | 'plugin' | 'subagent' | 'hook'

/**
 * Resolve the three independent permission layers:
 * 1. User approval policy
 * 2. Filesystem access scope
 * 3. OS sandbox policy
 *
 * Third-party extensions, MCP servers, hooks, and subagents NEVER inherit full-access
 * host execution or unrestricted filesystem scope.
 */
export function resolvePermissionPolicy(
  mode: PermissionMode,
  source: ExecutionSource = 'builtin',
): PermissionPolicy {
  if (source !== 'builtin') {
    return {
      approval: mode === 'plan' ? 'deny' : 'ask',
      filesystem: 'workspace-readonly',
      sandbox: 'sandbox-required',
    }
  }
  switch (mode) {
    case 'plan':
      return {
        approval: 'deny',
        filesystem: 'workspace-readonly',
        sandbox: 'sandbox-required',
      }
    case 'ask':
      return {
        approval: 'ask',
        filesystem: 'workspace-and-approved',
        sandbox: 'sandbox-required',
      }
    case 'auto-edit':
      return {
        approval: 'auto-workspace',
        filesystem: 'workspace-and-approved',
        sandbox: 'sandbox-required',
      }
    case 'full-access':
      return {
        approval: 'auto-user',
        filesystem: 'user-home-and-system',
        sandbox: 'host-user',
      }
    default:
      return {
        approval: 'deny',
        filesystem: 'workspace-readonly',
        sandbox: 'sandbox-required',
      }
  }
}

export interface HighRiskOptions {
  mode?: PermissionMode
  projectRoot?: string
  cwd?: string
  protectedPath?: string
}

const TEMP_PATH_PREFIXES = ['/tmp', '/private/tmp'] as const
const SYSTEM_PATHS = /^(?:\/(?:private\/)?etc|\/library\/(?:launchdaemons|launchagents)|[a-z]:\/windows)(?:\/|$)/i
const DELETE_COMMAND = /(?:^|[\s;&|(`'"/\\])(?:rm|rmdir|unlink|srm|shred|del|erase|rd|remove-item)(?:\.exe)?(?=[\s'";&|)`]|$)|\bfind\b[^\n;&|]*\s-delete\b/i

function pathKey(file: string) {
  return process.platform === 'linux' ? file : file.normalize('NFC').toLowerCase()
}

// Check lexical and canonical spellings, including the parent of a new output file.
function pathVariants(raw: string, cwd?: string): string[] {
  const expanded = expandUserPath(raw.replace(/^\$(?:HOME\b|\{HOME\})/, '~'))
  const portable = expanded.replace(/\\/g, '/')
  if (/^[a-z]:\//i.test(portable) && process.platform !== 'win32') return [posix.normalize(portable)]
  if (!cwd && !path.isAbsolute(expanded)) return []
  const resolved = path.resolve(cwd ?? '/', expanded)
  const variants = [resolved]
  let current = resolved
  const tail: string[] = []
  for (;;) {
    try {
      variants.push(path.join(realpathSync(current), ...tail))
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break
      const parent = path.dirname(current)
      if (parent === current) break
      tail.unshift(path.basename(current))
      current = parent
    }
  }
  return variants
}

function systemPath(file: string) {
  return SYSTEM_PATHS.test(file.replace(/\\/g, '/'))
}

function protectedPath(file: string, enginePath?: string) {
  const normalized = file.replace(/\\/g, '/')
  return normalized.split('/').some((entry) => entry.toLowerCase() !== '.git' && protectedWorkspaceEntry(entry)) ||
    /(?:^|\/)library\/keychains(?:\/|$)/i.test(normalized) ||
    Boolean(enginePath && inside(pathKey(enginePath), pathKey(file)))
}

function safeDeletionTarget(raw: string, options: HighRiskOptions): boolean {
  const variants = pathVariants(raw, options.cwd ?? options.projectRoot)
  const roots = options.projectRoot ? pathVariants(options.projectRoot) : []
  return variants.length > 0 && !raw.split(/[\\/]/).includes('..') && variants.every((file) => {
    if (systemPath(file) || protectedPath(file, options.protectedPath)) return false
    return TEMP_PATH_PREFIXES.some((prefix) => file !== prefix && inside(prefix, file)) ||
      roots.some((root) => file !== root && inside(root, file))
  })
}

function safeCleanup(command: string, options: HighRiskOptions): boolean {
  const text = command.trim()
  // An isolated EXIT trap cannot set the variable itself. Do not trust its name:
  // an inherited value must itself resolve to a safe deletion target.
  const trap = /^trap\s+'rm\s+-rf\s+--\s+"\$\{?(\w+)\}?"'\s+EXIT$/.exec(text)
  if (trap && process.platform !== 'win32') {
    const value = process.env[trap[1]]
    return value ? path.isAbsolute(value) && safeDeletionTarget(value, options) : true
  }
  // Only a single literal deletion is eligible for unattended cleanup.
  if (/[\n\r;&|`<>$%!*?\[\]{}()]/.test(text)) return false
  const match = /^(?:\/(?:usr\/)?bin\/)?(?:rm|rmdir|unlink)\s+(.+)$/i.exec(text)
  if (!match) return false
  const argPattern = /"[^"\\]*"|'[^']*'|[^\s'"\\]+/
  if (!new RegExp(`^(?:${argPattern.source})(?:\\s+(?:${argPattern.source}))*$`).test(match[1])) return false
  const args = match[1].match(new RegExp(argPattern.source, 'g')) ?? []
  const targets = args.filter((arg) => !/^(?:--|-[rfR]+|--recursive|--force)$/.test(arg))
  return targets.length > 0 && targets.every((arg) => !arg.startsWith('-') && safeDeletionTarget(arg.replace(/^(['"])(.*)\1$/, '$2'), options))
}

// Inspect literal shell path operands. This is a command guard, not shell emulation.
function shellPathOperands(command: string, cwd?: string) {
  const tokens = command.match(/"[^"]*"|'[^']*'|[^\s;&|`<>()[\]'"=]+/g) ?? []
  return tokens.flatMap((token) => {
    const value = token.replace(/^(['"])(.*)\1$/, '$2')
    if (!/[\\/]/.test(value) && !protectedWorkspaceEntry(value)) return []
    return pathVariants(value, cwd)
  })
}

/**
 * Identify high-risk operations for the approval policy. The permission engine
 * handles the first-party Computer Use policy before applying this check.
 *
 * Full-access deliberately auto-approves cleanup of temp directories and build
 * artefacts inside the project; deleting anything else under the user's home
 * still pauses for confirmation.
 */
export function highRiskOperation(
  action: PermissionAction,
  resource: string,
  command = '',
  options: HighRiskOptions = {},
): string | undefined {
  if (action === 'file:delete') {
    return options.mode === 'full-access' && safeDeletionTarget(resource, options)
      ? undefined
      : 'Deleting files requires explicit confirmation.'
  }
  if (action === 'shell:exec' && command) {
    const lower = command.toLowerCase().replace(/['"]/g, '')
    if (/(?:^|[\s;&|(`\/\\])(?:sudo|su|doas|runas)(?:\.exe)?(?=\s|[;&|)`]|$)/.test(lower)) {
      return 'Privilege elevation commands require explicit confirmation.'
    }
    if (/\b(?:defaults\s+write|launchctl\b|sc(?:\.exe)?\s+(?:config|delete)|reg(?:\.exe)?\s+(?:add|delete)|sysctl\s+-w|networksetup\b|pmset\b|spctl\b|csrutil\b)/.test(lower)) {
      return 'System configuration changes require explicit confirmation.'
    }
    if (shellPathOperands(command, options.cwd ?? options.projectRoot).some(systemPath) &&
        !/^(?:cat|head|tail|stat|ls|type)\s+[^\n\r;&|`<>$%()]+$/.test(command.trim())) {
      return 'Modifying system configuration paths requires explicit confirmation.'
    }
    if (DELETE_COMMAND.test(command) && !(options.mode === 'full-access' && safeCleanup(command, options))) {
      return 'File deletion commands require explicit confirmation.'
    }
  }
  if ((action === 'file:write' || action === 'file:create') &&
      pathVariants(resource, options.projectRoot).some(systemPath)) {
    return 'Modifying system configuration paths requires explicit confirmation.'
  }
  if (action === 'computer:input' || action === 'computer:browser' || action === 'computer:app') {
    const lower = `${resource} ${command}`.toLowerCase()
    if (/^computer_(?:click|hotkey):/.test(resource) ||
        /(?:\b(?:pay|payment|checkout|transfer|purchase)\b|confirm.?order|支付|转账|付款|下单|确认交易|发送消息|send.?message|send.?email|^(?:computer_\w+:)?[^ ]*(?:mailto|sms):)/.test(lower)) {
      return 'Actions that can submit messages, payments, or transactions require explicit confirmation.'
    }
  }
  return undefined
}

// Statically recognizable protected resources are blocked even for host commands.
export function blockedOperation(action: PermissionAction, resource: string, command = '', options: HighRiskOptions = {}): string | undefined {
  if (action === 'credential:read') return 'Direct credential access is blocked by Security Engine.'
  if (action === 'shell:exec' && command) {
    if (dangerousCommand(command, options.cwd ?? options.projectRoot)) return 'Blocked by destructive system command policy.'
    if (/\b(?:security\s+(?:find-(?:generic|internet)-password|dump-keychain)|secret-tool\s+(?:lookup|search)|(?:git\s+)?credential(?:-\w+)?\s+(?:get|fill)|cmdkey\s+\/list)\b/i.test(command) ||
        shellPathOperands(command, options.cwd ?? options.projectRoot).some((file) => protectedPath(file, options.protectedPath))) {
      return 'Direct access to credentials or the Z Engine data directory is blocked.'
    }
  }
  if (action === 'file:read' || action === 'file:create' || action === 'file:write' || action === 'file:delete') {
    if (pathVariants(resource, options.projectRoot).some((file) => protectedPath(file, options.protectedPath))) {
      return 'Direct access to credentials or the Z Engine data directory is blocked.'
    }
  }
}

// Recognize destructive primitives even when a command uses quotes, absolute
// executable paths, wrappers, or multiple shell statements.
export function dangerousCommand(command: string, cwd?: string): boolean {
  const normalized = command.replace(/\\\r?\n/g, '').replace(/['"\\]/g, '').replace(/\$\{IFS\}|\$IFS\b/g, ' ')
  const separator = /[\s;&|()\[\]<>\x60]/u
  const words = normalized.split(separator).filter(Boolean)
  const device = /(?:^|=)\/dev\/(?:r?disk|sd|vd|hd|nvme|mmcblk)[\w/.-]*$/i
  const universal = /^(?:(?:\/\.)?\/(?:\*{1,2}|\.)?|~(?:\/\*{1,2}|\/)?|\$HOME(?:\/\*{1,2}|\/)?)$/
  const system = /^\/(?:System|Library|usr|etc|bin|sbin|private|var|Users|Volumes|Applications)(?:\/\*{1,2}|\/?)(?:\/)?$/i
  const home = pathKey(path.resolve(homedir()))
  const configuredHome = pathKey(path.resolve(expandUserPath('~')))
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
          return universal.test(target) || universal.test(resolved) || system.test(resolved) ||
            pathVariants(target.replace(/\/\*{1,2}$/, ''), cwd).some((file) => {
              const key = pathKey(file)
              return key === home || key === configuredHome || key === path.parse(key).root || system.test(file)
            })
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

// --- Sandboxed development commands (auto-edit auto-approval) ---------------
// Tests and builds execute project code and may write project outputs. Never
// auto-approve their shell wrappers, arbitrary scripts, or out-of-scope paths.
const WRITE_FLAG = /^(?:--(?:write|fix|fix-dry-run|in-place|output|out-file|output-file)(?:=.*)?|[wW])$/
const PACKAGE_WRITE_FLAG = /^(?:--(?:save|save-dev|save-peer|save-optional|save-exact|global|force|prefix|workspace-root|script-shell|userconfig|globalconfig|cwd)(?:=.*)?|-[a-zA-Z]*[iogfD])$/
const DEVELOPMENT_SCRIPTS = new Set([
  'test', 'tests', 'lint', 'typecheck', 'type-check', 'tsc', 'check', 'coverage', 'verify', 'fmt:check', 'build',
])
const GIT_READ_ONLY = new Set([
  'status', 'diff', 'log', 'show', 'branch', 'rev-parse', 'rev-list', 'describe', 'blame', 'remote',
  'config', 'ls-files', 'ls-tree', 'shortlog', 'reflog', 'stash', 'worktree', 'grep', 'cat-file',
  'show-ref', 'for-each-ref', 'merge-base', 'cherry', 'whatchanged', 'count-objects', 'version', 'help',
])
const PLAIN_READ_ONLY = new Set([
  'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'stat', 'file', 'du', 'df', 'diff', 'sort',
  'uniq', 'jq', 'tree', 'nl', 'cut', 'tr', 'column', 'which', 'whoami', 'id', 'date', 'uname',
  'basename', 'dirname', 'realpath', 'true', 'false',
])

function gitReadOnly(args: string[]): boolean {
  const [subcommand, ...rest] = args
  if (args.length === 1 && subcommand === '--version') return true
  if (!subcommand || !GIT_READ_ONLY.has(subcommand)) return false
  if (rest.some((arg) => /^--(?:ext-diff|textconv|output)(?:=.*)?$/.test(arg))) return false
  const any = (pattern: RegExp) => rest.some((arg) => pattern.test(arg))
  switch (subcommand) {
    case 'branch':
      return rest.every((arg) => /^(?:--list|--show-current|--all|--remotes|-[arv]+)$/.test(arg))
    case 'config':
      return /^(?:--get|--get-all|--get-regexp|--list|-l)$/.test(rest[0] ?? '') &&
        !rest.slice(1).some((arg) => arg.startsWith('-'))
    case 'remote':
      return rest.length === 0 || /^(?:-v|--verbose|show|get-url)$/.test(rest[0])
    case 'stash':
      return ['list', 'show'].includes(rest[0] ?? '')
    case 'reflog':
      return rest.length === 0 || ['show', 'exists'].includes(rest[0] ?? '')
    case 'worktree':
      return rest.length === 0 || rest[0] === 'list'
    case 'grep':
    case 'ls-files':
    case 'ls-tree':
      return !any(/^(?:--output|--format|--full-name=.*\.patch)$/)
    default:
      return true
  }
}

function packageManagerReadOnly(args: string[]): boolean {
  const [subcommand, ...rest] = args
  if (!subcommand) return false
  if (subcommand === '--version' || subcommand === '-v') return rest.length === 0
  if (rest.some((arg) => WRITE_FLAG.test(arg) || PACKAGE_WRITE_FLAG.test(arg))) return false
  if (subcommand === 'test') return true
  if (subcommand === 'run' || subcommand === 'run-script') {
    return DEVELOPMENT_SCRIPTS.has(rest[0] ?? '')
  }
  return ['ls', 'list', 'why', 'outdated', 'view', 'info'].includes(subcommand)
}

export function routineDevelopmentCommand(command: string, options: HighRiskOptions = {}): boolean {
  const trimmed = command.trim()
  if (!trimmed || trimmed.length > 2000 || /[\n\r;|&<>`$%!*?()[\]{}'"\\]/.test(trimmed)) return false
  const [bin, ...args] = trimmed.split(/\s+/)
  if (!/^[a-z][a-z\d.-]*$/.test(bin) || args.some((arg) => WRITE_FLAG.test(arg))) return false
  const cwd = options.cwd ?? options.projectRoot
  if (options.projectRoot && cwd) {
    const roots = pathVariants(options.projectRoot)
    // Inspect separate and --option=path arguments, including linked targets.
    if (args.some((arg) => {
      const value = arg.startsWith('-') && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg
      if (/^~(?:[\\/]|$)/.test(value)) return true
      return !value.startsWith('-') && pathVariants(value, cwd).some((file) => !roots.some((root) => inside(root, file)))
    })) return false
  }
  if (bin === 'git') return gitReadOnly(args)
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(bin)) return packageManagerReadOnly(args)
  if (bin === 'node') {
    return args.length === 1 && /^(?:-v|--version)$/.test(args[0]) ||
      args[0] === '--test' && args.slice(1).every((arg) => !arg.startsWith('-'))
  }
  if (bin === 'deno') return args.length === 1 && /^(?:-v|--version)$/.test(args[0])
  if (bin === 'tsc') return args.length === 0 || args.some((arg) => /^(?:--noemit|--version|-v)$/i.test(arg))
  if (bin === 'eslint' || bin === 'stylelint') return !args.some((arg) => /^--fix|^--output-file/.test(arg))
  if (bin === 'prettier') return args.includes('--check') && !args.includes('--write')
  if (bin === 'biome') return ['check', 'lint', 'format'].includes(args[0] ?? '') && !args.includes('--write')
  if (bin === 'vitest') return args[0] === 'run'
  if (bin === 'jest') return !args.some((arg) => /^(?:-u|--updateSnapshot|--watch|-w)$/.test(arg))
  if (bin === 'pytest' || bin === 'py.test' || bin === 'mypy' || bin === 'pyright') return true
  if (bin === 'python' || bin === 'python3') {
    return args.length === 0 ? false : /^(?:-V|--version)$/.test(args[0]) || (args[0] === '-m' && ['pytest', 'unittest', 'mypy', 'ruff'].includes(args[1] ?? ''))
  }
  if (bin === 'ruff') return args[0] === 'check' && !args.includes('--fix')
  if (bin === 'go') return ['test', 'vet', 'list', 'version', 'env'].includes(args[0] ?? '')
  if (bin === 'cargo') return ['test', 'check', 'clippy', 'metadata', 'tree', 'version'].includes(args[0] ?? '')
  return PLAIN_READ_ONLY.has(bin)
}

export function permissionFor(mode: PermissionMode, tool: ToolName, command = '', options: HighRiskOptions = {}) {
  if (tool === 'read_skill' || (readOnlyTools as readonly string[]).includes(tool)) return 'allow'
  if (tool === 'github_api') {
    const readOnly = !command || command.toUpperCase() === 'GET'
    if (readOnly) return 'allow'
    if (mode === 'plan') return 'deny'
    return 'ask'
  }
  if ((computerReadOnlyTools as readonly string[]).includes(tool)) {
    return mode === 'full-access' ? 'allow' : 'ask'
  }
  if ((computerActionTools as readonly string[]).includes(tool)) {
    if (mode === 'plan') return 'deny'
    return mode === 'full-access' ? 'allow' : 'ask'
  }
  if (!(mutationTools as readonly string[]).includes(tool) || mode === 'plan') return 'deny'
  if (tool === 'run_command') {
    const shellOptions = { ...options, mode }
    if (blockedOperation('shell:exec', command, command, shellOptions)) return 'deny'
    if (highRiskOperation('shell:exec', command, command, shellOptions)) return 'ask'
    if (mode === 'full-access') return 'allow'
    if (mode === 'auto-edit') return routineDevelopmentCommand(command, options) ? 'allow' : 'ask'
    return 'ask'
  }
  return mode === 'ask' ? 'ask' : 'allow'
}

export type ApprovalDecision = 'allow' | 'allow-session' | 'allow-project' | 'allow-directory' | 'reject'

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
    if (entry?.request.sessionID !== sessionId) return false
    if (decision === 'allow-session' || decision === 'allow-project') {
      if (!entry.request.canRemember) return false
    } else if (decision === 'allow-directory') {
      if (!entry.request.canRemember || !entry.request.grantDirectory) return false
    } else if (decision !== 'allow' && decision !== 'reject') return false
    entry.reply(decision)
    return true
  }
}
