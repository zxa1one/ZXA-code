import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import type { ToolSchema } from '../core/provider.js'
import { headTail } from '../core/context.js'
import { EngineError } from '../core/errors.js'
import { dangerousCommand, permissionFor, readOnlyTools, resolvePermissionPolicy } from '../core/permissions.js'
import type { ApprovalGate, ToolName } from '../core/permissions.js'
import type { PermissionAction, PermissionCeiling, PermissionEngine } from '../safety/permission-engine.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import type { CommandCompletion, ComputerUseConfig, PendingPermission, PermissionMode, ToolActivity } from '../contracts.js'
import type { ComputerUseController } from '../computer/controller.js'
import { computerToolPermissionAction, computerToolSchemas, executeComputerTool, isComputerTool } from '../computer/tools.js'
import type { Hooks } from '../ecosystem/hooks.js'
import type { Skills } from '../ecosystem/skills.js'
import type { SkillSelection } from '../ecosystem/types.js'
import type { Checkpoints } from '../safety/checkpoint.js'
import { atomicWrite, serialQueue } from '../storage/files.js'
import type { CommandLogs } from '../storage/command-logs.js'
import { diffStatistics, editText, unifiedDiff } from './edit_file.js'
import { listDir, readFileLines, searchText } from './read.js'
import { runCommand } from './run_command.js'
import { decodeText, inside, MAX_EDIT_BYTES, readState, resolvePathWithScope } from './workspace.js'

const filePath = { type: 'string', description: 'Workspace-relative or absolute path (outside-workspace access depends on permission mode and approval).' }
const text = { type: 'string' }
const integer = { type: 'integer' }
type CoreToolName = Exclude<ToolName, import('../core/permissions.js').ComputerToolName>
const schemas: Record<CoreToolName, ToolSchema['function']> = {
  list_dir: {
    name: 'list_dir', description: 'List a directory tree. Common generated and Git directories are skipped.',
    parameters: { type: 'object', properties: { path: filePath, depth: integer }, additionalProperties: false },
  },
  read_file: {
    name: 'read_file', description: 'Read up to 400 numbered lines of a UTF-8 file. Line numbers are inclusive and start at 1.',
    parameters: { type: 'object', properties: { path: filePath, start_line: integer, end_line: integer }, required: ['path'], additionalProperties: false },
  },
  search_text: {
    name: 'search_text', description: 'Search UTF-8 text in the project for a literal string or JavaScript regular expression.',
    parameters: { type: 'object', properties: { path: filePath, query: text, regex: { type: 'boolean' }, max_results: integer }, required: ['query'], additionalProperties: false },
  },
  read_skill: {
    name: 'read_skill', description: 'Load an enabled skill’s full SKILL.md and reference paths. To read a listed reference, provide its skill-relative path.',
    parameters: { type: 'object', properties: { name: text, path: text }, required: ['name'], additionalProperties: false },
  },
  write_file: {
    name: 'write_file', description: 'Write a complete UTF-8 file, creating parent directories. Prefer edit_file for targeted changes.',
    parameters: { type: 'object', properties: { path: filePath, content: text }, required: ['path', 'content'], additionalProperties: false },
  },
  edit_file: {
    name: 'edit_file', description: 'Replace a unique snippet. Read the file first, include enough exact surrounding lines, and keep the original indentation.',
    parameters: { type: 'object', properties: { path: filePath, old_text: text, new_text: text }, required: ['path', 'old_text', 'new_text'], additionalProperties: false },
  },
  run_command: {
    name: 'run_command', description: 'Run a shell command. Defaults to a 60-second timeout. Optional cwd overrides the working directory when permitted.',
    parameters: { type: 'object', properties: { command: text, cwd: filePath, timeout_seconds: integer }, required: ['command'], additionalProperties: false },
  },
  github_api: {
    name: 'github_api',
    description: 'Call the GitHub REST API for the selected project repository using its authorized GitHub account in ZXA code. GET is read-only. POST, PATCH, and DELETE always require user approval.',
    parameters: {
      type: 'object',
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PATCH', 'DELETE'] },
        path: { type: 'string', description: 'Repository route such as "actions/runs", or the same repository’s absolute API route.' },
        body: { type: 'object', description: 'Optional JSON request body for POST/PATCH/DELETE.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
}

export interface GitHubBridge {
  apiRequest: (input: {
    directory: string
    method?: string
    route: string
    body?: Record<string, unknown>
    signal?: AbortSignal
  }) => Promise<{ status: number; route: string; output: string }>
}

export function toolDefinitions(
  mode: PermissionMode,
  skillsAvailable = false,
  githubAvailable = false,
  computerConfig?: ComputerUseConfig,
): ToolSchema[] {
  const definitions = mode === 'plan'
    ? [
      ...readOnlyTools,
      ...(skillsAvailable ? ['read_skill' as const] : []),
      ...(githubAvailable ? ['github_api' as const] : []),
    ].map((name) => schemas[name])
    : Object.values(schemas).filter(({ name }) => (
      (name !== 'read_skill' || skillsAvailable) && (name !== 'github_api' || githubAvailable)
    ))
  return [
    ...definitions.map((definition) => ({ type: 'function' as const, function: definition })),
    ...computerToolSchemas(mode, computerConfig),
  ]
}

export const mutateWorkspace = serialQueue()

export function toolActivity(name: string, input: Record<string, unknown>, root: string): ToolActivity | undefined {
  const target = typeof input.path === 'string' ? input.path : '.'
  const absolute = path.resolve(root, target)
  const relative = inside(root, absolute) ? path.relative(root, absolute) || '.' : target
  switch (name) {
    case 'list_dir': return { category: 'explore', kind: 'list', targetPath: relative }
    case 'read_file': return { category: 'explore', kind: 'read', targetPath: relative }
    case 'search_text': return { category: 'explore', kind: 'search', targetPath: relative, query: typeof input.query === 'string' ? input.query : undefined }
    case 'edit_file':
    case 'write_file': return { category: 'edit', filePath: relative }
    case 'run_command': return { category: 'command', command: typeof input.command === 'string' ? input.command : '', cwd: root }
  }
}

interface ToolContext {
  root: string
  engineDirectory: string
  sessionId: string
  turnId: string
  partId: string
  signal: AbortSignal
  mode: PermissionMode
  checkpoints: Checkpoints
  commandLogs: CommandLogs
  approvals: ApprovalGate
  permissions?: PermissionEngine
  permissionCeiling?: PermissionCeiling
  computer?: ComputerUseController
  modelSupportsVision?: boolean
  hooks: Hooks
  skills: Skills
  github?: GitHubBridge
  selectedSkills?: SkillSelection[]
  onApproval: (request: PendingPermission) => void
  onOutput: (stream: 'stdout' | 'stderr', chunk: string) => void
  onCheckpoint: () => void
  onCommandComplete: (result: (CommandCompletion & { logAvailable: boolean }) | undefined) => void
}

interface ToolResult {
  output: string
  diff?: string
  error?: string
  activity?: ToolActivity
}

function string(input: Record<string, unknown>, key: string, fallback?: string) {
  const value = input[key] ?? fallback
  if (typeof value !== 'string') throw new Error(`Tool parameter "${key}" must be a string.`)
  return value
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error('Expected an integer tool parameter.')
  return Math.max(min, Math.min(value, max))
}

function assertEditableTarget(directory: string, file: string) {
  // macOS and Windows resolve case and Unicode normalization differently, so the boundary check is folded the same way.
  const normalize = (location: string) => ['darwin', 'win32'].includes(process.platform) ? location.normalize('NFC').toLowerCase() : location
  // Editing locked engine configuration could otherwise start an MCP server or
  // change lifecycle hooks when the workspace contains the user data directory.
  if (inside(normalize(directory), normalize(file))) throw new EngineError(
    'engine-data-boundary',
    '请通过设置管理全局引擎配置。文件工具不能修改 Z Engine 的数据目录。',
    'Manage global engine configuration in Settings. File tools cannot modify the Z Engine data directory.',
  )
}

function mapToolToPermissionAction(name: ToolName, command: string): PermissionAction {
  if (isComputerTool(name)) return computerToolPermissionAction(name)
  switch (name) {
    case 'list_dir':
    case 'read_file':
    case 'search_text':
    case 'read_skill':
      return 'file:read'
    case 'write_file':
      return 'file:create'
    case 'edit_file':
      return 'file:write'
    case 'run_command':
      return 'shell:exec'
    case 'github_api':
      return !command || command.toUpperCase() === 'GET' ? 'file:read' : 'github:write'
  }
}

export async function executeTool(tool: string, input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { signal, root } = context
  signal.throwIfAborted()
  if (!Object.hasOwn(schemas, tool) && !isComputerTool(tool)) throw new Error(`Unknown tool: ${tool}`)
  const name = tool as ToolName
  const command = name === 'run_command'
    ? string(input, 'command')
    : name === 'github_api'
      ? (input.method === undefined ? 'GET' : string(input, 'method').toUpperCase())
      : isComputerTool(name)
        ? JSON.stringify(input).slice(0, 300)
        : ''
  const action = mapToolToPermissionAction(name, command)
  const rawPath = (name === 'list_dir' || name === 'read_file' || name === 'search_text' || name === 'write_file' || name === 'edit_file')
    ? (typeof input.path === 'string' ? input.path : '.')
    : name === 'run_command' && typeof input.cwd === 'string'
      ? input.cwd
      : undefined
  const resolvedCandidate = rawPath ? path.resolve(root, rawPath) : undefined
  const outsideWorkspace = resolvedCandidate ? !inside(root, resolvedCandidate) : false
  const resource = name === 'run_command'
    ? command
    : rawPath ?? (isComputerTool(name) ? `${name}:${command}` : name)
  const source = context.permissionCeiling ? 'subagent' : 'builtin'
  const fallbackPolicy = resolvePermissionPolicy(context.mode, source)
  const evaluation = context.permissions
    ? context.permissions.evaluate({
        mode: context.mode,
        action,
        resource,
        sessionId: context.sessionId,
        projectRoot: root,
        source,
        command: name === 'run_command' || isComputerTool(name) ? command : undefined,
        outsideWorkspace,
        targetPath: resolvedCandidate,
        ceiling: context.permissionCeiling,
      })
    : { decision: permissionFor(context.mode, name, command), reason: '', policy: fallbackPolicy, highRisk: false }
  const decision = evaluation.decision
  const allowOutside = evaluation.policy.filesystem !== 'workspace-readonly' && !context.permissionCeiling
  if (decision === 'deny') {
    if (outsideWorkspace && (action === 'file:read' || action === 'file:create' || action === 'file:write')) {
      throw new EngineError('workspace-boundary', `拒绝访问项目目录以外的路径：${resource}`, `Path is outside the project directory: ${resource}`)
    }
    throw new Error(name === 'run_command' && dangerousCommand(command)
      ? 'Blocked by the destructive system command rule.'
      : evaluation.reason || `Permission mode ${context.mode} blocks ${name}.`)
  }

  const approve = async (resources: string[], diff?: string) => {
    if (decision !== 'ask') return
    const reply = await context.approvals.waitDecision({
      sessionID: context.sessionId,
      action: name,
      resources,
      diff: diff ? headTail(diff, 48_000) : undefined,
    }, signal, context.onApproval)
    if (reply === 'reject') throw new Error('The user rejected the operation. Do not retry it without their direction.')
    if (context.permissions && !evaluation.highRisk && (reply === 'allow-session' || reply === 'allow-project')) {
      const pattern = resources[0] || resource || '*'
      await context.permissions.grant({
        scope: reply === 'allow-session' ? 'session' : 'project',
        action,
        resourcePattern: pattern,
        sessionId: context.sessionId,
        projectRoot: root,
      })
    }
    signal.throwIfAborted()
  }

  if (isComputerTool(name)) {
    if (!context.computer) throw new Error('Computer Use controller is unavailable.')
    await approve([`${name}: ${command.slice(0, 160)}`])
    return executeComputerTool(name, input, {
      controller: context.computer,
      sessionId: context.sessionId,
      signal,
      modelSupportsVision: context.modelSupportsVision,
      confirmUpload: async (summary) => {
        const reply = await context.approvals.waitDecision({
          sessionID: context.sessionId,
          action: 'computer_screenshot',
          resources: [summary],
        }, signal, context.onApproval)
        if (reply === 'reject') throw new Error('The user declined uploading the screenshot to the external model.')
      },
    })
  }

  switch (name) {
    case 'list_dir': {
      const target = string(input, 'path', '.')
      if (outsideWorkspace) await approve([resolvedCandidate ?? target])
      return { output: await listDir(root, target, boundedInteger(input.depth, 2, 1, 5), signal, false, allowOutside) }
    }
    case 'read_file': {
      const start = boundedInteger(input.start_line, 1, 1, Number.MAX_SAFE_INTEGER - 400)
      const end = boundedInteger(input.end_line, start + 399, start, start + 399)
      const requested = string(input, 'path')
      if (outsideWorkspace) await approve([resolvedCandidate ?? requested])
      const { file, outsideWorkspace: isOutside } = await resolvePathWithScope(root, requested, { allowOutside })
      const targetPath = isOutside ? file : path.relative(root, file)
      const raw = await readFileLines(root, targetPath, start, end, signal, false, allowOutside)
      const { content } = sanitizeToolOutput('workspace-file', targetPath, raw)
      return {
        output: content,
        activity: { category: 'explore', kind: 'read', targetPath },
      }
    }
    case 'search_text': {
      const query = string(input, 'query')
      const target = string(input, 'path', '.')
      if (!query || query.length > 2000) throw new Error('Search query must contain between 1 and 2000 characters.')
      if (outsideWorkspace) await approve([resolvedCandidate ?? target])
      return { output: await searchText({
        root, directory: target, query, regex: input.regex === true,
        limit: boundedInteger(input.max_results, 50, 1, 150),
        allowOutside,
      }, signal) }
    }
    case 'read_skill':
      return { output: await context.skills.readByName(
        string(input, 'name'), root, input.path === undefined ? undefined : string(input, 'path'), context.selectedSkills,
      ) }
    case 'github_api': {
      if (!context.github) throw new Error('GitHub integration is unavailable in this environment.')
      const method = command || 'GET'
      const route = string(input, 'path')
      const body = input.body === undefined
        ? undefined
        : (input.body && typeof input.body === 'object' && !Array.isArray(input.body)
          ? input.body as Record<string, unknown>
          : (() => { throw new Error('Tool parameter "body" must be a JSON object.') })())
      if (method !== 'GET') {
        await approve([`${method} ${route}`], body ? headTail(JSON.stringify(body, null, 2), 4000) : undefined)
      }
      const response = await context.github.apiRequest({ directory: root, method, route, body, signal })
      return { output: headTail(`HTTP ${response.status} ${method} ${response.route}\n${response.output}`) }
    }
    case 'run_command': {
      if (!command.trim() || command.length > 24_000) throw new Error('Command is empty or exceeds 24,000 characters.')
      await approve([command])
      const requestedCwd = typeof input.cwd === 'string' && input.cwd.trim() ? input.cwd : '.'
      const { file: execCwd } = await resolvePathWithScope(root, requestedCwd, { allowOutside })
      const timeoutMs = boundedInteger(input.timeout_seconds, 60, 1, 600) * 1000
      const pre = await context.hooks.run('pre_command', { ...context, command })
      if (pre.blocked) return { output: '', error: pre.blocked }
      signal.throwIfAborted()
      const capture = await context.commandLogs.capture(context.sessionId, context.turnId, context.partId).catch(() => undefined)
      const captureDone = capture && finished(capture, { cleanup: true }).then(() => true, () => false)
      let completion: CommandCompletion | undefined
      try {
        const res = await runCommand(command, execCwd, signal, context.onOutput, timeoutMs, {
          capture,
          protectedPath: context.engineDirectory,
          sandboxPolicy: evaluation.policy.sandbox,
          onComplete: (result) => { completion = result },
        })
        const { content } = sanitizeToolOutput('command-output', command.slice(0, 80), res.output)
        return { ...res, output: content }
      } finally {
        capture?.end()
        const logAvailable = Boolean(await captureDone)
        context.onCommandComplete(completion ? { ...completion, logAvailable } : undefined)
      }
    }
    case 'write_file':
    case 'edit_file': {
      const requested = string(input, 'path')
      const { file, outsideWorkspace: isOutside } = await resolvePathWithScope(root, requested, {
        allowOutside,
        allowMissing: name === 'write_file',
      })
      assertEditableTarget(context.engineDirectory, file)
      const relative = isOutside ? file : path.relative(root, file)
      const before = await readState(file)
      const original = before ? decodeText(before.bytes) : null
      let updated: string
      let diff: string
      if (name === 'edit_file') {
        if (original === null) throw new Error(`File not found: ${relative}`)
        const edit = editText(relative, original, string(input, 'old_text'), string(input, 'new_text'))
        updated = edit.updated
        diff = edit.diff
      } else {
        updated = string(input, 'content')
        if (Buffer.byteLength(updated) > MAX_EDIT_BYTES) throw new Error('Updated file exceeds the 4 MiB limit.')
        diff = unifiedDiff(relative, original, updated)
      }
      if (Buffer.byteLength(updated) > MAX_EDIT_BYTES) throw new Error('Updated file exceeds the 4 MiB limit.')
      if (updated === original) return {
        output: `No changes to ${relative}.`,
        activity: { category: 'edit', filePath: relative, additions: 0, deletions: 0 },
      }
      await approve([relative], diff)
      await mutateWorkspace(async () => {
        signal.throwIfAborted()
        const { file: target } = await resolvePathWithScope(root, requested, { allowOutside, allowMissing: true })
        if (target !== file) throw new Error(`Target path changed while preparing the edit: ${relative}`)
        const state = await readState(target)
        if (state?.mode !== before?.mode || (state && before && !state.bytes.equals(before.bytes))) {
          throw new Error(`File changed while preparing the edit: ${relative}. Read it again before retrying.`)
        }
        if (isOutside) {
          await mkdir(path.dirname(file), { recursive: true })
          await atomicWrite(file, Buffer.from(updated), before?.mode ?? 0o644)
        } else {
          await context.checkpoints.write(
            context.sessionId, context.turnId, root, file, before, Buffer.from(updated), signal, context.onCheckpoint,
          )
          const post = await context.hooks.run('post_edit', { ...context, file })
          if (post.ran) {
            const after = await context.checkpoints.refreshAfterHook(context.sessionId, context.turnId, root, file)
            diff = unifiedDiff(relative, original, after ? decodeText(after.bytes) : null)
          }
        }
      })
      return {
        output: `Updated ${relative}.\n${headTail(diff)}`,
        activity: { category: 'edit', filePath: relative, ...diffStatistics(diff) },
        diff,
      }
    }
  }
}
