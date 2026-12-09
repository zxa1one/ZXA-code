import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import type { ToolSchema } from '../core/provider.js'
import { headTail } from '../core/context.js'
import { EngineError } from '../core/errors.js'
import { computerReadOnlyTools, isWebTool, readOnlyTools, resolvePermissionPolicy } from '../core/permissions.js'
import type { ApprovalGate, ToolName } from '../core/permissions.js'
import { PermissionEngine, type PermissionAction, type PermissionCeiling } from '../safety/permission-engine.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import type { CommandCompletion, ComputerUseConfig, PendingPermission, PermissionMode, ToolActivity } from '../contracts.js'
import type { ComputerUseController } from '../computer/controller.js'
import { computerToolPermissionAction, computerToolSchemas, executeComputerTool, isComputerTool } from '../computer/tools.js'
import { computerBatchAvailable } from '../computer/batch.js'
import type { Hooks } from '../ecosystem/hooks.js'
import type { Skills } from '../ecosystem/skills.js'
import type { SkillSelection } from '../ecosystem/types.js'
import type { CheckpointChange, Checkpoints } from '../safety/checkpoint.js'
import { atomicWrite, serialQueue } from '../storage/files.js'
import type { CommandLogs } from '../storage/command-logs.js'
import { diffStatistics, editText, unifiedDiff } from './edit_file.js'
import { parsePatch, patchText } from './apply_patch.js'
import { createDocument, MAX_DOCUMENT_CONTENT } from './create-document.js'
import type { PdfRenderer } from './create-document.js'
import { documentFormat, MAX_DOCUMENT_BYTES, readDocumentText } from './document-text.js'
import { gitChanges } from './project-workflow.js'
import { typescriptSymbols } from './typescript-symbols.js'
import { listDir, readFileLines, searchText } from './read.js'
import { runCommand } from './run_command.js'
import { WebTools, webActivity } from './web.js'
import { decodeText, expandUserPath, inside, MAX_EDIT_BYTES, readState, resolvePathWithScope } from './workspace.js'

const filePath = { type: 'string', description: 'Workspace-relative or absolute path (outside-workspace access depends on permission mode and approval).' }
const text = { type: 'string' }
const integer = { type: 'integer' }
type CoreToolName = Exclude<ToolName, import('../core/permissions.js').ComputerToolName>
const schemas: Record<CoreToolName, ToolSchema['function']> = {
  web_search: {
    name: 'web_search', description: 'Search public web sources for current information. Queries go to external search providers; never include private text or secrets.',
    parameters: { type: 'object', required: ['query'], additionalProperties: false, properties: {
      query: { type: 'string', minLength: 1, maxLength: 500 },
      max_results: { type: 'integer', minimum: 1, maximum: 10, default: 6 },
      region: { type: 'string', enum: ['auto', 'cn', 'global'], default: 'auto' },
      recency: { type: 'string', enum: ['day', 'week', 'month', 'year'] },
      domains: { type: 'array', items: { type: 'string', maxLength: 253 }, maxItems: 10 },
    } },
  },
  web_fetch: {
    name: 'web_fetch', description: 'Read publicly accessible HTTP(S) text or HTML as concise Markdown. Does not execute JavaScript or authenticate.',
    parameters: { type: 'object', required: ['url'], additionalProperties: false, properties: {
      url: { type: 'string', maxLength: 4096 },
      max_chars: { type: 'integer', minimum: 1000, maximum: 30000, default: 12000 },
    } },
  },
  list_dir: {
    name: 'list_dir', description: 'List a directory tree. Common generated and Git directories are skipped.',
    parameters: { type: 'object', properties: { path: filePath, depth: integer }, additionalProperties: false },
  },
  read_file: {
    name: 'read_file', description: 'Read up to 400 numbered lines of a UTF-8 file or a PDF or Word .docx excerpt. For long PDFs select a range using start_page and end_page.',
    parameters: { type: 'object', properties: { path: filePath, start_line: integer, end_line: integer, start_page: integer, end_page: integer }, required: ['path'], additionalProperties: false },
  },
  git_changes: {
    name: 'git_changes', description: 'Review scoped staged and unstaged Git changes and list untracked files. Read-only.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  typescript_symbols: {
    name: 'typescript_symbols', description: 'Find a TypeScript or JavaScript symbol definition, references, or file diagnostics. Use 1-based line and column.',
    parameters: { type: 'object', properties: {
      path: filePath, action: { type: 'string', enum: ['definition', 'references', 'diagnostics'] },
      line: integer, column: integer,
    }, required: ['path', 'action'], additionalProperties: false },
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
  apply_patch: {
    name: 'apply_patch',
    description: 'Apply one transactional patch to workspace files. Wrap it in *** Begin Patch / *** End Patch. Use *** Add File: path with + lines, *** Delete File: path with no body, or *** Update File: path with @@ hunks (space context, - old, + new). Include unique exact context. The whole patch is undoable.',
    parameters: { type: 'object', properties: { patch: text }, required: ['patch'], additionalProperties: false },
  },
  create_document: {
    name: 'create_document',
    description: 'Create a real PDF or editable Word .docx in the workspace and return its download link. Use # headings and plain text. Existing files are protected.',
    parameters: { type: 'object', properties: {
      path: filePath, title: text, content: { type: 'string', maxLength: MAX_DOCUMENT_CONTENT },
    }, required: ['path', 'content'], additionalProperties: false },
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
  isAvailable?: (directory: string, signal: AbortSignal) => Promise<boolean>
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
  modelSupportsVision = true,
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
    ...computerToolSchemas(mode, computerConfig, modelSupportsVision),
  ].sort(compareToolNames)
}

export function compareToolNames(left: ToolSchema, right: ToolSchema) {
  const a = left.function.name
  const b = right.function.name
  return a < b ? -1 : a === b ? 0 : 1
}

export const mutateWorkspace = serialQueue()
const defaultWeb = new WebTools()

export function toolActivity(name: string, input: Record<string, unknown>, root: string, secrets: string[] = []): ToolActivity | undefined {
  if (isWebTool(name)) return webActivity(name, input, secrets)
  const target = typeof input.path === 'string' ? expandUserPath(input.path) : '.'
  const absolute = path.resolve(root, target)
  const relative = inside(root, absolute) ? path.relative(root, absolute) || '.' : target
  switch (name) {
    case 'list_dir': return { category: 'explore', kind: 'list', targetPath: relative }
    case 'read_file': return { category: 'explore', kind: 'read', targetPath: relative }
    case 'search_text': return { category: 'explore', kind: 'search', targetPath: relative, query: typeof input.query === 'string' ? input.query : undefined }
    case 'edit_file':
    case 'create_document':
    case 'write_file': return { category: 'edit', filePath: relative }
    case 'apply_patch': return { category: 'edit', filePath: 'apply_patch' }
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
  web?: WebTools
  renderPdf?: PdfRenderer
  webSecrets?: string[]
  selectedSkills?: SkillSelection[]
  beforeWrite?: (files: string[]) => Promise<void>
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
    case 'git_changes':
    case 'typescript_symbols':
    case 'search_text':
    case 'read_skill':
      return 'file:read'
    case 'web_search': return 'web:search'
    case 'web_fetch': return 'web:fetch'
    case 'create_document':
    case 'write_file':
      return 'file:create'
    case 'edit_file':
    case 'apply_patch':
      return 'file:write'
    case 'run_command':
      return 'shell:exec'
    case 'github_api':
      return !command || command.toUpperCase() === 'GET' ? 'file:read' : 'github:write'
  }
}

async function applyWorkspacePatch(patch: string, context: ToolContext): Promise<ToolResult> {
  const { root, signal, mode, sessionId, turnId } = context
  if (mode === 'plan') throw new Error('Permission mode plan blocks apply_patch.')
  const permissions = context.permissions ?? new PermissionEngine(context.engineDirectory ?? root)
  const paths = new Set<string>()
  const targets = []
  for (const change of parsePatch(patch)) {
    signal.throwIfAborted()
    // The same checkpoint journal covers the entire patch. Its paths must stay within this project.
    const { file } = await resolvePathWithScope(root, change.path, { allowMissing: change.kind === 'add' })
    assertEditableTarget(context.engineDirectory, file)
    const canonical = process.platform === 'linux' ? file : file.normalize('NFC').toLowerCase()
    if (paths.has(canonical) || [...paths].some((other) => inside(other, canonical) || inside(canonical, other))) {
      throw new Error(`Overlapping patch paths: ${change.path}`)
    }
    if (change.kind === 'delete' && path.resolve(root, expandUserPath(change.path)) !== file) {
      throw new Error(`Delete the resolved file directly: ${path.relative(root, file)}`)
    }
    paths.add(canonical)
    const action: PermissionAction = change.kind === 'add' ? 'file:create' : change.kind === 'delete' ? 'file:delete' : 'file:write'
    const evaluate = () => permissions.evaluate({ mode, action, resource: file, targetPath: file,
      projectRoot: root, sessionId, source: context.permissionCeiling ? 'subagent' : 'builtin', ceiling: context.permissionCeiling })
    const decision = evaluate()
    if (decision.decision === 'deny') throw new Error(decision.reason)
    targets.push({ change, file, relative: path.relative(root, file), decision, evaluate })
  }
  await context.beforeWrite?.(targets.map(({ file }) => file))
  let preparedBytes = 0
  const changes: (typeof targets[number] & CheckpointChange & { original: string | null; diff: string })[] = []
  for (const target of targets) {
    signal.throwIfAborted()
    const before = await readState(target.file)
    const original = before ? decodeText(before.bytes) : null
    const updated = patchText(target.change, original)
    if (updated === original) continue
    const after = updated === null ? null : Buffer.from(updated)
    if ((after?.length ?? 0) > MAX_EDIT_BYTES) throw new Error('Updated file exceeds the 4 MiB limit.')
    preparedBytes += (before?.bytes.length ?? 0) + (after?.length ?? 0)
    if (preparedBytes > 32 * 1024 * 1024) throw new Error('The combined original and patched files exceed 32 MiB.')
    changes.push({ ...target, before, original, after, diff: unifiedDiff(target.relative, original, updated) })
  }
  if (!changes.length) return { output: 'The patch made no changes.', activity: { category: 'edit', filePath: 'apply_patch', additions: 0, deletions: 0 } }
  const needsApproval = changes.some(({ decision }) => decision.decision === 'ask')
  if (needsApproval) {
    const reply = await context.approvals.waitDecision({
      sessionID: sessionId,
      action: 'apply_patch',
      resources: changes.map(({ change, relative }) => `${change.kind} ${relative}`),
      diff: headTail(changes.map(({ diff }) => diff).join('\n'), 48_000),
    }, signal, context.onApproval)
    if (reply !== 'allow') throw new Error('The user rejected the patch. Do not retry it without their direction.')
  }
  await mutateWorkspace(async () => {
    signal.throwIfAborted()
    for (const { change, file, evaluate } of changes) {
      const { file: current } = await resolvePathWithScope(root, change.path, { allowMissing: change.kind === 'add' })
      if (current !== file) throw new Error(`Patch path changed after permission evaluation: ${change.path}`)
      const { decision, reason } = evaluate()
      if (decision === 'deny' || (decision === 'ask' && !needsApproval)) throw new Error(reason)
    }
    await context.checkpoints.applyBatch(sessionId, turnId, root, changes, signal, context.onCheckpoint)
    let ranHook = false
    for (const { file, after } of changes) {
      if (after) ranHook = (await context.hooks.run('post_edit', { ...context, file })).ran || ranHook
    }
    if (ranHook) {
      for (const change of changes) {
        const after = await context.checkpoints.refreshAfterHook(sessionId, turnId, root, change.file)
        change.diff = unifiedDiff(change.relative, change.original, after ? decodeText(after.bytes) : null)
      }
    }
  })
  const diff = changes.map((change) => change.diff).join('\n')
  const files = changes.map(({ relative, diff }) => ({ filePath: relative, ...diffStatistics(diff) }))
  const totals = files.reduce((sum, file) => ({
    additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions,
  }), { additions: 0, deletions: 0 })
  return {
    output: `Patched ${files.length} file(s): ${files.map(({ filePath }) => filePath).join(', ')}.\n${headTail(diff)}`,
    activity: { category: 'edit', filePath: files[0].filePath, files, ...totals },
    diff,
  }
}

export async function executeTool(tool: string, input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { signal, root } = context
  signal.throwIfAborted()
  if (!Object.hasOwn(schemas, tool) && !isComputerTool(tool)) throw new Error(`Unknown tool: ${tool}`)
  if (tool === 'apply_patch') return applyWorkspacePatch(string(input, 'patch'), context)
  const name = tool as Exclude<ToolName, 'apply_patch'>
  const command = name === 'run_command'
    ? string(input, 'command')
    : name === 'github_api'
      ? (input.method === undefined ? 'GET' : string(input, 'method').toUpperCase())
      : isComputerTool(name)
        ? JSON.stringify(input)
        : ''
  const action = mapToolToPermissionAction(name, command)
  const creating = name === 'write_file' || name === 'create_document'
  const writing = creating || name === 'edit_file'
  const rawPath = writing || name === 'read_file' || name === 'typescript_symbols' ? string(input, 'path')
    : name === 'list_dir' || name === 'search_text' ? string(input, 'path', '.')
      : name === 'run_command' ? string(input, 'cwd', '.').trim() || '.' : undefined
  if (name === 'run_command' && (!command.trim() || command.length > 24_000)) {
    throw new Error('Command is empty or exceeds 24,000 characters.')
  }
  if (context.mode === 'plan' && (writing || name === 'run_command' ||
      isComputerTool(name) && !(computerReadOnlyTools as readonly string[]).includes(name))) {
    throw new Error(`Permission mode plan blocks ${name}.`)
  }
  const source = context.permissionCeiling ? 'subagent' : 'builtin'
  if (name === 'computer_batch' && (source !== 'builtin' || !computerBatchAvailable(context.mode, context.computer?.config()))) {
    throw new Error('Batched desktop input requires macOS, Full Access, and the Apps and Accessibility settings.')
  }
  const policy = resolvePermissionPolicy(context.mode, source)
  const allowOutside = name !== 'create_document' && policy.filesystem !== 'workspace-readonly' && !context.permissionCeiling
  // Authorize the canonical target before reading data or asking for approval.
  // Strict workspace resolution still rejects links from the project to outside it.
  const target = rawPath === undefined ? undefined : await resolvePathWithScope(root, rawPath, {
    allowOutside, allowMissing: creating,
  })
  const outsideWorkspace = target?.outsideWorkspace ?? false
  if (writing && target) assertEditableTarget(context.engineDirectory, target.file)
  const resource = name === 'run_command' ? JSON.stringify([target?.file ?? root, command])
    : name === 'github_api' ? `${command} ${string(input, 'path')}`
      : target?.file ?? (isComputerTool(name) ? `${name}:${command}` : name)
  const evaluation = (context.permissions ?? new PermissionEngine(context.engineDirectory ?? root)).evaluate({
    mode: context.mode,
    action,
    resource,
    sessionId: context.sessionId,
    projectRoot: root,
    source,
    command: name === 'run_command' || isComputerTool(name) ? command : undefined,
    readOnlyHint: isComputerTool(name) && (computerReadOnlyTools as readonly string[]).includes(name),
    outsideWorkspace,
    targetPath: writing || action === 'file:read' ? target?.file : undefined,
    cwd: name === 'run_command' ? target?.file : undefined,
    ceiling: context.permissionCeiling,
  })
  if (evaluation.decision === 'deny') throw new Error(evaluation.reason)
  const checkTarget = async () => {
    if (!target || rawPath === undefined) throw new Error(`Missing target for ${name}.`)
    const current = await resolvePathWithScope(root, rawPath, { allowOutside, allowMissing: creating })
    if (current.file !== target.file) throw new Error('Target path changed after permission evaluation. Try again with the resolved path.')
    return target
  }

  const approve = async (resources: string[], diff?: string) => {
    if (evaluation.decision !== 'ask') return
    const canRemember = Boolean(context.permissions && !evaluation.highRisk && name !== 'github_api' && context.mode !== 'plan')
    const grantDirectory = canRemember && outsideWorkspace && target && (writing || action === 'file:read')
      ? name === 'list_dir' || name === 'search_text' ? target.file : path.dirname(target.file)
      : undefined
    const reply = await context.approvals.waitDecision({
      sessionID: context.sessionId,
      action: name,
      resources,
      canRemember,
      grantDirectory,
      diff: diff ? headTail(diff, 48_000) : undefined,
    }, signal, context.onApproval)
    if (reply === 'reject') throw new Error('The user rejected the operation. Do not retry it without their direction.')
    signal.throwIfAborted()
    if (target) await checkTarget()
    if (context.permissions && canRemember && reply !== 'allow') {
      await context.permissions.grant({
        scope: reply === 'allow-session' ? 'session' : reply === 'allow-project' ? 'project' : 'directory',
        action,
        resourcePattern: reply === 'allow-directory' ? '*' : resource,
        sessionId: context.sessionId,
        projectRoot: root,
        directory: grantDirectory,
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
      confirmUpload: evaluation.policy.approval === 'auto-user' ? undefined : async (summary) => {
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
    case 'typescript_symbols': {
      const action = input.action
      if (action !== 'definition' && action !== 'references' && action !== 'diagnostics') throw new Error('Choose a TypeScript analysis action.')
      if (action !== 'diagnostics' && (!Number.isSafeInteger(input.line) || !Number.isSafeInteger(input.column))) {
        throw new Error('Provide the 1-based line and column of the symbol.')
      }
      const line = boundedInteger(input.line, 1, 1, 1_000_000)
      const column = boundedInteger(input.column, 1, 1, 1_000_000)
      await approve([resource])
      const { file, outsideWorkspace } = await checkTarget()
      if (outsideWorkspace) throw new Error('TypeScript analysis is limited to the active workspace.')
      const raw = await typescriptSymbols({ root, file, action, line, column }, signal)
      return { output: sanitizeToolOutput('workspace-file', name, raw).content }
    }
    case 'git_changes': {
      await approve([root])
      const raw = await gitChanges(root, signal)
      return { output: sanitizeToolOutput('workspace-file', 'Git diff', raw).content }
    }
    case 'web_search': return (context.web ?? defaultWeb).search(input, signal, context.webSecrets)
    case 'web_fetch': return (context.web ?? defaultWeb).fetch(input, signal, context.webSecrets)
    case 'list_dir': {
      await approve([resource])
      const { file, outsideWorkspace: isOutside } = await checkTarget()
      return { output: await listDir(root, file, boundedInteger(input.depth, 2, 1, 5), signal, false, isOutside) }
    }
    case 'read_file': {
      const start = boundedInteger(input.start_line, 1, 1, Number.MAX_SAFE_INTEGER - 400)
      const end = boundedInteger(input.end_line, start + 399, start, start + 399)
      await approve([resource])
      const { file, outsideWorkspace: isOutside } = await checkTarget()
      const targetPath = isOutside ? file : path.relative(root, file)
      const format = documentFormat(file)
      let raw: string
      if (format) {
        const state = await readState(file, MAX_DOCUMENT_BYTES)
        if (!state) throw new Error('Document not found.')
        const startPage = boundedInteger(input.start_page, 1, 1, Number.MAX_SAFE_INTEGER - 100)
        const endPage = boundedInteger(input.end_page, startPage + 99, startPage, startPage + 99)
        const excerpt = await readDocumentText(state.bytes, format, path.basename(file), 32_000, signal,
          format === 'pdf' ? { start: startPage, end: endPage } : undefined)
        raw = excerpt.split('\n').slice(start - 1, end).map((line, index) => `${start + index}\t${line}`).join('\n') ||
          `No text at line ${start} in the extracted document excerpt.`
      } else {
        raw = await readFileLines(root, targetPath, start, end, signal, false, isOutside)
      }
      const { content } = sanitizeToolOutput('workspace-file', targetPath, raw)
      return {
        output: content,
        activity: { category: 'explore', kind: 'read', targetPath },
      }
    }
    case 'search_text': {
      const query = string(input, 'query')
      if (!query || query.length > 2000) throw new Error('Search query must contain between 1 and 2000 characters.')
      await approve([resource])
      const { file, outsideWorkspace: isOutside } = await checkTarget()
      return { output: await searchText({
        root, directory: file, query, regex: input.regex === true,
        limit: boundedInteger(input.max_results, 50, 1, 150),
        allowOutside: isOutside,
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
      await approve([command, ...(outsideWorkspace && target ? [target.file] : [])])
      const { file: execCwd } = await checkTarget()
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
    case 'create_document': {
      const { file } = await checkTarget()
      await context.beforeWrite?.([file])
      const relative = path.relative(root, file)
      const format = path.extname(file).slice(1).toLowerCase()
      if (format !== 'pdf' && format !== 'docx') throw new Error('Choose a .pdf or .docx filename.')
      const title = string(input, 'title', '').trim()
      const body = string(input, 'content')
      if (!body.trim() || body.length > MAX_DOCUMENT_CONTENT || title.length > 240 ||
          (title + body).includes('\0')) throw new Error('Provide a non-empty document within the title and content limits.')
      if (await readState(file)) throw new Error('Destination already exists. Choose a new document filename.')
      await approve([relative])
      const bytes = await createDocument(format, title, body, signal, context.renderPdf)
      if (!bytes.length || bytes.length > MAX_EDIT_BYTES) throw new Error('Generated document exceeds the 4 MiB workspace write limit.')
      await mutateWorkspace(async () => {
        await checkTarget()
        if (await readState(file)) throw new Error('Destination already exists. Choose a new document filename.')
        await context.checkpoints.write(
          context.sessionId, context.turnId, root, file, null, bytes, signal, context.onCheckpoint,
        )
        const post = await context.hooks.run('post_edit', { ...context, file })
        if (post.ran) await context.checkpoints.refreshAfterHook(context.sessionId, context.turnId, root, file)
      })
      const href = './' + relative.split(path.sep).map((part) =>
        encodeURIComponent(part).replace(/[()]/g, (char) => char === '(' ? '%28' : '%29')).join('/')
      const label = path.basename(file).replace(/[\[\]\\]/g, '\\$&')
      return { output: `Created ${relative}. [${label}](${href})`, activity: { category: 'edit', filePath: relative } }
    }
    case 'write_file':
    case 'edit_file': {
      // A diff for an out-of-scope file can itself reveal its contents.
      if (outsideWorkspace && evaluation.decision === 'ask') await approve([resource])
      const { file, outsideWorkspace: isOutside } = await checkTarget()
      if (!isOutside) await context.beforeWrite?.([file])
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
      if (!outsideWorkspace) await approve([relative], diff)
      await mutateWorkspace(async () => {
        signal.throwIfAborted()
        await checkTarget()
        const state = await readState(file)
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
