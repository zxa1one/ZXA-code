import type {
  ChatMessage, ChatMessagePart, EngineEvent, LocalizedError, ModelInfo, PromptInput, TokenCounts, ToolMessagePart,
} from '../contracts.js'
import type { ComputerUseController } from '../computer/controller.js'
import { isComputerTool } from '../computer/tools.js'
import type { Hooks } from '../ecosystem/hooks.js'
import type { ExtensionManager } from '../ecosystem/extensions.js'
import { mcpPermission } from '../ecosystem/mcp.js'
import type { McpManager, McpTool } from '../ecosystem/mcp.js'
import type { Skills } from '../ecosystem/skills.js'
import { partitionReply } from '../reply.js'
import { appendTurnStyleTag, DEFAULT_OUTPUT_MODE, STATIC_OUTPUT_STYLE_PROMPT } from '../outputStyle.js'
import type { Checkpoints } from '../safety/checkpoint.js'
import type { PermissionEngine } from '../safety/permission-engine.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import type { CommandLogs } from '../storage/command-logs.js'
import type { StoredSession, StoredTurn, TurnResume } from '../storage/sessions.js'
import { compareToolNames, executeTool, toolActivity, toolDefinitions } from '../tools/index.js'
import type { GitHubBridge } from '../tools/index.js'
import type { PdfRenderer } from '../tools/create-document.js'
import { projectRules, projectShortcut, testCommandHint } from '../tools/project-workflow.js'
import path from 'node:path'
import { complete, isRecoverableProviderFailure, redactProviderError } from './provider.js'
import type { ProviderConnection, ProviderMessage, ProviderUsage, ToolSchema, UserContent } from './provider.js'
import { isWebTool, readOnlyTools } from './permissions.js'
import type { ApprovalGate } from './permissions.js'
import type { WebTools } from '../tools/web.js'
import { progressFingerprint } from './progress.js'
import { EngineError, errorDetails, localize } from './errors.js'
import { estimateTextTokens, headTail } from './context.js'
import { contextWindow, HISTORY_CAP, HISTORY_SHARE, handoffFor, historyHandoffs, planToolContext, requestInputBudget, selectHistory, summarizeToolProgress, toolProgress, userTokens } from './turn-context.js'
import { isProseRewrite, proseRewritePrompt } from './rewrite.js'
import { environmentDescription, systemPrompt } from './system-prompt.js'
import { HttpRequestBudget } from './request-budget.js'
import type { SubAgentRuntime } from './subagents.js'

type TurnEvent = Extract<EngineEvent, { turnId: string }> extends infer E
  ? E extends { turnId: string } ? Omit<E, 'turnId' | 'sessionId'> : never : never
type ReasoningPart = Extract<ChatMessagePart, { type: 'reasoning' }>
type TextPart = Extract<ChatMessagePart, { type: 'text' }>
type RecapReason = 'budget' | 'adaptive' | 'workspace' | 'loop'
const workspaceDenialLimit = 2
const stalledRoundLimit = 3
const readConcurrency = 6

interface LoopInput {
  session: StoredSession
  engineDirectory: string
  input: PromptInput
  assistant: ChatMessage
  userContent: UserContent
  resume?: TurnResume
  model: ModelInfo
  connection: ProviderConnection
  maxRounds: number
  signal: AbortSignal
  checkpoints: Checkpoints
  commandLogs: CommandLogs
  approvals: ApprovalGate
  permissions?: PermissionEngine
  computer?: ComputerUseController
  extensions?: ExtensionManager
  subagents?: SubAgentRuntime
  mcp: McpManager
  skills: Skills
  hooks: Hooks
  github?: GitHubBridge
  web?: WebTools
  renderPdf?: PdfRenderer
  save: () => Promise<void>
  emit: (event: TurnEvent) => void
  usage: (usage: ProviderUsage) => Promise<void>
}

export function recentHistory(turns: StoredTurn[], budget: number) {
  return selectHistory(historyHandoffs(turns, [], ''), budget).messages
}

function argumentsObject(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Tool arguments must be a JSON object.')
  return parsed as Record<string, unknown>
}

export async function runTurn(parameters: LoopInput) {
  const {
    session, input, assistant, userContent, resume, model, connection, maxRounds, signal, checkpoints, commandLogs, approvals,
    permissions, computer, extensions, subagents, engineDirectory, mcp, skills, hooks, github, web, renderPdf, emit, save, usage,
  } = parameters
  const parts = assistant.parts ??= []
  const startingStep = resume?.completedSteps ?? 0
  let completedSteps = startingStep
  let durablePartCount = resume?.partCount ?? parts.length
  let partialText = resume?.partialText
  let failedPrefix: string | undefined
  let recoverable = false
  const environment = environmentDescription(input.mode)
  const rollbackContext = session.messages.some((message) => message.checkpoint === 'reverted')
    ? '\nThe user has reverted earlier file changes in this conversation. Read current file contents before relying on previously shown edits.'
    : ''
  const contextBudget = requestInputBudget(contextWindow(model.limit?.context))
  const handoffs = historyHandoffs(session.turns.filter(({ turnId }) => turnId !== assistant.id), session.messages, assistant.id)
  const user: ProviderMessage = { role: 'user', content: userContent }
  const outputMode = resume?.outputMode ?? input.outputMode ?? DEFAULT_OUTPUT_MODE
  const requestUser: ProviderMessage = { role: 'user', content: appendTurnStyleTag(user.content, outputMode) }
  const inputTokens = userTokens(requestUser.content)
  const history: ProviderMessage[] = resume ? [...resume.history] : [user]
  const toolGroups: ProviderMessage[][] = []
  for (const message of history.slice(1)) {
    if (message.role === 'assistant' && message.tool_calls?.length) toolGroups.push([message])
    else if (message.role === 'tool') toolGroups.at(-1)?.push(message)
  }
  const groupProgress: string[][] = resume ? [...resume.groupProgress] : []
  // Groups released by batch compaction, together with their progress lines. The summary keeps
  // covering exactly these, so its text stays byte-identical between steps.
  const droppedProgress: string[][] = []
  const supportsReasoningHistory = /deepseek|kimi|moonshot|dashscope/i.test(`${model.modelID} ${connection.baseURL}`)
  let terminal: 'turn-finish' | 'turn-aborted' | 'turn-error' = 'turn-finish'
  let terminalError: LocalizedError | undefined
  const turnStarted = performance.now()
  let modelRequests = 0
  const httpBudget = new HttpRequestBudget(maxRounds)
  let modelMs = 0
  let toolsMs = 0
  let toolsStarted: number | undefined
  let carried = { included: 0, total: handoffs.length }
  let softLimit = resume?.softLimit ?? Math.min(maxRounds, 12)
  let stalledRounds = resume?.stalledRounds ?? 0
  const scopedRules = new Set(resume?.projectRules ?? [])
  const observations = new Set(resume?.observations)
  let usageReports = 0
  let context: NonNullable<ChatMessage['metrics']>['context']
  let workspaceDenials = resume?.workspaceDenials ?? 0
  let recapReason: RecapReason | undefined
  const tokens: TokenCounts = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, totalTokens: 0 }
  let reasoning: { part: ReasoningPart; started: number } | undefined

  async function recordUsage(consumed: ProviderUsage) {
    usageReports++
    tokens.inputTokens += consumed.inputTokens
    tokens.outputTokens += consumed.outputTokens
    tokens.reasoningTokens += consumed.reasoningTokens
    tokens.cacheReadTokens += consumed.cacheReadTokens
    tokens.totalTokens = tokens.inputTokens + tokens.outputTokens
    await usage(consumed)
  }

  function finishReasoning() {
    if (!reasoning) return
    const { part, started } = reasoning
    reasoning = undefined
    part.complete = true
    part.reasoningDurationMs = Math.max(0, Math.round(performance.now() - started))
    emit({ type: 'reasoning-end', partId: part.id, reasoningDurationMs: part.reasoningDurationMs })
  }
  function refreshAssistant() {
    assistant.content = partitionReply(parts, assistant.status === 'streaming').answer
    session.updatedAt = Date.now()
  }
  function archiveStep(state: TurnResume['state'], prefix?: string) {
    const { model, messageId, turnId, mode, thinking, replyStyle, language } = input
    session.resume = {
      state, input: { model, messageId, turnId, mode, thinking, replyStyle, language }, outputMode,
      history: [user, ...toolGroups.flat()], completedSteps, partCount: durablePartCount,
      groupProgress: [...groupProgress], observations: [...observations], workspaceDenials, stalledRounds, softLimit,
      projectRules: [...scopedRules],
      ...(prefix ? { partialText: prefix } : {}),
    }
    refreshAssistant()
    return save()
  }
  function setFailure(error: unknown) {
    terminal = 'turn-error'
    const details = errorDetails(error)
    terminalError = { ...details, zh: redactProviderError(details.zh, connection.apiKey), en: redactProviderError(details.en, connection.apiKey) }
    assistant.status = 'error'
    parts.push({ id: 'error', type: 'error', message: localize(terminalError, input.language) })
  }

  function setStopped() {
    terminal = 'turn-aborted'
    assistant.status = 'complete'
    parts.push({ id: 'stopped', type: 'notice', tone: 'muted', message: input.language === 'zh-CN' ? '已停止生成。' : 'Generation stopped.' })
  }

  function recordRecap(reason: RecapReason, text?: string) {
    const zh = input.language === 'zh-CN'
    const tools = parts.filter((part) => part.type === 'tool')
    if (!text) {
      const done = tools.filter((part) => part.status === 'completed').length
      const failed = tools.length - done
      text = tools.length
        ? zh ? `本轮完成 ${done} 次工具调用，${failed} 次未成功。实际工具结果可展开查看。`
          : `${done} tool calls completed and ${failed} did not succeed. Expand the activity to see the tool results.`
        : zh ? '本轮没有收到可展示的模型答复。' : 'The model returned no answer to display for this turn.'
      parts.push({ type: 'text', id: 'recap', phase: 'answer', text })
    }
    history.push({ role: 'assistant', content: text })
    if (reason === 'workspace') {
      parts.push({ type: 'notice', id: 'workspace-recap', tone: 'muted', message: zh
        ? `工具多次遇到工作区边界。当前项目为 ${session.directory}。请在包含目标文件的目录下开启对话。`
        : `Tools repeatedly hit the workspace boundary for ${session.directory}. Start a chat in the folder containing the target files.` })
    } else if (reason === 'loop') {
      parts.push({ type: 'notice', id: 'loop-recap', tone: 'muted', message: zh
        ? '检测到重复操作且没有新进展，已提前结束本轮以避免死循环。'
        : 'Stopped early because repeated tool activity yielded no new progress.' })
    } else if (reason === 'adaptive') {
      parts.push({ type: 'notice', id: 'adaptive-recap', tone: 'muted', message: zh
        ? '近期没有足够的新进展，引擎已整理结果。需要时可以在此对话继续。'
        : 'The engine summarized this turn after progress slowed. Continue in this conversation if needed.' })
    } else if (tools.length || maxRounds === 1 && model.capabilities.tools) {
      parts.push({ type: 'notice', id: 'budget-recap', tone: 'muted', message: zh
        ? `本轮达到 ${maxRounds} 次模型请求上限。可在「设置 → 数据与引擎」修改下一轮的上限。`
        : `This turn reached its ${maxRounds}-request limit. Change the limit for the next turn in Settings → Data & engine.` })
    }
  }

  async function executeMcp(entry: McpTool, args: Record<string, unknown>) {
    const readOnlyHint = entry.tool.annotations?.readOnlyHint === true
    const decision = permissions
      ? permissions.evaluate({
          mode: input.mode,
          action: 'mcp:call',
          resource: entry.qualifiedName,
          sessionId: session.id,
          projectRoot: session.directory,
          source: 'mcp',
          readOnlyHint,
        }).decision
      : mcpPermission(input.mode, readOnlyHint)
    if (decision === 'deny') throw new Error('The current mode blocks this MCP tool.')
    if (decision === 'ask') {
      const reply = await approvals.waitDecision({
        sessionID: session.id, action: entry.qualifiedName, resources: [],
        canRemember: Boolean(permissions && input.mode !== 'plan'),
        plugin: { server: entry.server, tool: entry.tool.name, arguments: headTail(JSON.stringify(args, null, 2), 4000) },
      }, signal, (request) => emit({ type: 'approval-request', request }))
      if (reply === 'reject') throw new Error('The user rejected this MCP call. Do not retry it without their direction.')
      if (permissions && (reply === 'allow-session' || reply === 'allow-project')) {
        await permissions.grant({
          scope: reply === 'allow-session' ? 'session' : 'project',
          action: 'mcp:call',
          resourcePattern: entry.qualifiedName,
          sessionId: session.id,
          projectRoot: session.directory,
        })
      }
    }
    const raw = await mcp.call(entry, args, signal)
    const sanitized = sanitizeToolOutput('mcp-result', `${entry.server}:${entry.tool.name}`, raw.output)
    return { ...raw, output: sanitized.content }
  }

  type ExtensionTool = Awaited<ReturnType<ExtensionManager['enabledTools']>>[number]
  async function executeExtensionTool(
    entry: ExtensionTool,
    args: Record<string, unknown>,
  ) {
    if (!extensions) throw new Error('Extension runtime is unavailable.')
    const evaluate = () => permissions?.evaluate({
          mode: input.mode,
          action: 'plugin:exec',
          resource: entry.resource,
          sessionId: session.id,
          projectRoot: session.directory,
          source: 'plugin',
        }).decision ?? (input.mode === 'plan' ? 'deny' : 'ask')
    const decision = evaluate()
    let approvedOnce = false
    if (decision === 'deny') throw new Error('The current mode blocks this extension tool.')
    if (decision === 'ask') {
      const reply = await approvals.waitDecision({
        sessionID: session.id,
        action: entry.qualifiedName,
        resources: [entry.extensionId],
        canRemember: Boolean(permissions),
        plugin: { server: entry.extensionName, tool: entry.tool.name, arguments: headTail(JSON.stringify(args, null, 2), 4000) },
      }, signal, (request) => emit({ type: 'approval-request', request }))
      if (reply === 'reject') throw new Error('The user rejected this extension call. Do not retry it without their direction.')
      approvedOnce = reply === 'allow' || !permissions
      if (permissions && (reply === 'allow-session' || reply === 'allow-project')) {
        await permissions.grant({
          scope: reply === 'allow-session' ? 'session' : 'project',
          action: 'plugin:exec',
          resourcePattern: entry.resource,
          sessionId: session.id,
          projectRoot: session.directory,
        })
      }
    }
    const result = await extensions.executeTool(entry.extensionId, entry.tool.name, args, {
      projectRoot: session.directory,
      signal,
      revision: entry.revision,
      authorize: () => {
        const current = evaluate()
        return current === 'allow' || (approvedOnce && current === 'ask')
      },
    })
    return { output: result.output, error: undefined }
  }

  const delegate = {
    type: 'function' as const,
    function: {
      name: 'delegate_read',
      description: 'Delegate a bounded, read-only investigation in the current workspace. Uses this turn’s request budget.',
      parameters: { type: 'object', properties: { title: { type: 'string' }, prompt: { type: 'string' },
        role: { type: 'string', enum: ['explore', 'review', 'test-plan'] },
      },
        required: ['title', 'prompt'], additionalProperties: false },
    },
  }

  async function executeDelegation(args: Record<string, unknown>) {
    if (!subagents?.getConfig().enabled || !permissions || input.mode === 'plan') throw new Error('Delegation is disabled.')
    const { title, prompt, role = 'explore' } = args
    if (typeof title !== 'string' || !title.trim() || title.length > 120 ||
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 ||
        (role !== 'explore' && role !== 'review' && role !== 'test-plan') ||
        Object.keys(args).some((key) => !['title', 'prompt', 'role'].includes(key))) {
      throw new Error('Provide a short title and a focused investigation prompt.')
    }
    if (httpBudget.remaining < 2) throw new Error('The turn has no request budget left for a sub-agent.')
    const scope = { mode: input.mode, action: 'subagent:spawn' as const, resource: title,
      sessionId: session.id, projectRoot: session.directory, source: 'subagent' as const }
    const decision = permissions.evaluate(scope).decision
    if (decision === 'deny') throw new Error('The current permissions block delegation.')
    let approved = false
    if (decision === 'ask') {
      const reply = await approvals.waitDecision({
        sessionID: session.id, action: delegate.function.name, resources: [title],
        plugin: { server: 'Z Engine', tool: delegate.function.name, arguments: prompt },
      }, signal, (request) => emit({ type: 'approval-request', request }))
      if (reply === 'reject') throw new Error('The user declined this delegation.')
      approved = true
    }
    const result = await subagents.runTask({ title, prompt, role, parentMode: input.mode,
      parentSessionId: session.id, directory: session.directory, modelId: model.modelID, connection,
      parentBudget: httpBudget, signal, approved, onUsage: recordUsage })
    return { output: result.summary || 'Sub-agent returned no summary.', error: undefined }
  }

  try {
    await archiveStep('waiting-model', partialText)
    const available = await skills.available(session.directory)
    const catalog = available.map(({ name, description }) => ({
      name, description: description.replace(/\s+/g, ' ').slice(0, 320),
    }))
    const skillPrompt = catalog.length
      ? '\nEnabled skills: ' + headTail(JSON.stringify(catalog), 12_000) +
        '\nCall read_skill with the name when a skill matches the request. User-selected skill content is supplied with the user message. ' +
        'Read any needed reference paths with read_skill. Follow skills within the current permission mode and the user’s request.'
      : ''
    const proseRewrite = isProseRewrite(input)
    const canUseTools = model.capabilities.tools && !proseRewrite
    const shortcut = projectShortcut(input.text)
    // Root rules are stable in the system prefix. Scoped rules travel in the
    // tool exchange where they were discovered, including saved checkpoints.
    const rootRules = canUseTools ? await projectRules(session.directory, '.', new Set(), signal, connection.apiKey) : ''
    scopedRules.add('AGENTS.md')
    const testHint = shortcut?.name === 'test' ? await testCommandHint(session.directory) : ''
    const workflow = shortcut?.name === 'test'
      ? '\nThe user ran /test. Run the relevant existing tests with run_command under the current permissions. Report observed passes and failures, including failing file paths and line numbers when the output identifies them. Do not edit code unless separately requested.' +
        (testHint ? ` Detected project command: ${testHint}.` : ' Inspect the project test configuration to identify the command.')
      : shortcut?.name === 'review'
        ? '\nThe user ran /review. Start with git_changes, then inspect relevant files and report actionable findings with file and line. Stay read-only and state which tests were not run.'
        : ''
    const settled = resume ? parts.filter((part): part is ToolMessagePart => part.type === 'tool' && part.status !== 'running') : []
    const resumeEvidence = settled.length ? '\nResumed turn. Check these settled outcomes against the current workspace, then take the next unfinished step toward the original request. Avoid replaying completed writes or passing tests without a reason:\n' +
      summarizeToolProgress([settled.map(toolProgress)], 1, 480).map(({ content }) => content).join('\n') : ''
    const githubAvailable = Boolean(canUseTools && await github?.isAvailable?.(session.directory, signal))
    const system: ProviderMessage = {
      role: 'system',
      content: [
        proseRewrite ? proseRewritePrompt : systemPrompt(session.directory, environment, input.mode, input.replyStyle, githubAvailable),
        ...(proseRewrite ? [] : [rollbackContext + skillPrompt, rootRules, workflow, resumeEvidence]),
        STATIC_OUTPUT_STYLE_PROMPT,
      ].filter(Boolean).join('\n'),
    }
    const builtinTools = canUseTools
      ? toolDefinitions(input.mode, available.length > 0, githubAvailable, computer?.config(), Boolean(model.capabilities.input?.includes('image')))
      : []
    for (let round = startingStep; httpBudget.remaining > 0; round++) {
      signal.throwIfAborted()
      recapReason = workspaceDenials >= workspaceDenialLimit
        ? 'workspace'
        : stalledRounds >= stalledRoundLimit
          ? 'loop'
          : httpBudget.remaining <= 1
            ? 'budget' : round >= softLimit - 1 ? 'adaptive' : undefined
      if (partialText) recapReason = undefined
      const pluginTools = new Map<string, McpTool>()
      const extTools = new Map<string, ExtensionTool>()
      const tools = recapReason ? [] : [...builtinTools]
      const canDelegate = canUseTools && !recapReason && input.mode !== 'plan' && Boolean(subagents?.getConfig().enabled) && httpBudget.remaining >= 3
      if (canDelegate) tools.push(delegate)
      if (canUseTools && !recapReason) {
        let schemaBudget = Math.min(12_000, Math.max(0, Math.floor((contextBudget - inputTokens) * 0.2)))
        const candidates: { definition: ToolSchema; mcpTool?: McpTool; extensionTool?: ExtensionTool }[] =
          [...mcp.tools(input.mode).values()].map((mcpTool) => ({ mcpTool, definition: mcp.definition(mcpTool) }))
        if (extensions && input.mode !== 'plan') {
          for (const entry of await extensions.enabledTools()) {
            const definition: ToolSchema = {
              type: 'function',
              function: {
                name: entry.qualifiedName,
                description: `[Extension ${entry.extensionName}] ${entry.tool.description}`,
                parameters: entry.tool.parameters ?? { type: 'object', properties: {}, additionalProperties: false },
              },
            }
            candidates.push({ definition, extensionTool: entry })
          }
        }
        for (const { definition, mcpTool, extensionTool } of candidates.sort((a, b) => compareToolNames(a.definition, b.definition))) {
          const size = estimateTextTokens(JSON.stringify(definition))
          if (size > schemaBudget) continue
          tools.push(definition)
          if (mcpTool) pluginTools.set(mcpTool.qualifiedName, mcpTool)
          if (extensionTool) extTools.set(extensionTool.qualifiedName, extensionTool)
          schemaBudget -= size
        }
      }
      tools.sort(compareToolNames)
      const instruction = recapReason ? {
        ...system,
        content: `${system.content}\n${recapReason === 'workspace'
          ? 'Tools repeatedly attempted to access files outside the selected workspace. Identify the folder the user needs to select from the evidence, if known.'
          : recapReason === 'loop'
            ? 'Recent tools yielded no new progress. Stop retrying and explain the blocker clearly.'
            : 'The request budget ends after this reply.'} Give the best final answer from the evidence already available. Report completed work and any unfinished steps. Do not call tools or claim unverified work.`,
      } : system
      let activePart: ReasoningPart | TextPart | undefined
      const roundStart = parts.length
      const roundText: TextPart[] = []
      if (partialText) {
        const part: TextPart = { id: `text-${round}-resumed`, type: 'text', text: partialText }
        parts.push(part)
        roundText.push(part)
        activePart = part
        emit({ type: 'text-delta', partId: part.id, delta: partialText })
      }
      let requestedTools = false
      const markProcess = () => {
        if (requestedTools) return
        requestedTools = true
        for (const part of roundText) part.phase = 'process'
      }
      let segment = 0
      let retryVisible = false
      const clearRetry = () => {
        if (retryVisible) emit({ type: 'retry-status' })
        retryVisible = false
      }
      const usageReportsForStep: ProviderUsage[] = []
      const available = contextBudget - inputTokens - estimateTextTokens(instruction.content as string) -
        (tools.length ? estimateTextTokens(JSON.stringify(tools)) : 0) - 64
      if (available < 0) {
        throw new EngineError('context-budget', '当前输入和工具定义超过了估算的模型输入预算。请缩短输入或选用更大的上下文窗口。',
          'The current input and tool definitions exceed the estimated model input budget. Shorten the input or select a larger context window.')
      }
      // One constant share keeps `previous.messages` byte-identical across steps of the same turn,
      // which is what lets the upstream prompt cache keep hitting.
      const historyLimit = Math.min(HISTORY_CAP, Math.floor(available * HISTORY_SHARE))
      const previous = selectHistory(handoffs, historyLimit, input.text)
      carried = { included: previous.included, total: previous.total }
      const toolBudget = available - previous.tokens
      const plan = planToolContext(toolGroups, toolBudget)
      if (plan.compacted) {
        // Adopt the compacted groups so the next steps append to the same base instead of
        // re-deriving a moving window from the full transcript.
        toolGroups.splice(0, toolGroups.length, ...plan.groups)
        history.splice(0, history.length, user, ...plan.groups.flat())
        droppedProgress.push(...groupProgress.splice(0, plan.dropped))
      }
      const progressBudget = Math.min(512, Math.floor(toolBudget * 0.15))
      const compressedProgress = droppedProgress.length && progressBudget >= 48
        ? summarizeToolProgress(droppedProgress, droppedProgress.length, progressBudget) : []
      const scopedHistory = plan.messages
      const result = await (async () => {
        const started = performance.now()
        try {
          modelRequests++
          return await complete({
            connection,
            model: model.modelID,
            messages: [instruction, ...previous.messages, requestUser, ...compressedProgress, ...scopedHistory],
            tools,
            thinking: input.thinking,
            signal,
            // A stable per-conversation key lets relays that support prefix caching route
            // every step to the same cache. Providers that reject it drop it automatically.
            promptCacheKey: session.id,
            continuationPrefix: partialText,
            onRetry: (retry) => {
              retryVisible = true
              emit({ type: 'retry-status', retry })
            },
            onReconnect: clearRetry,
            onAttemptReset: (keepText) => {
              reasoning = undefined
              const keep = keepText ? [...roundText] : []
              const removed = parts.splice(roundStart, parts.length - roundStart, ...keep)
              const partIds = removed.filter((part) => !keep.some(({ id }) => id === part.id)).map(({ id }) => id)
              if (partIds.length) emit({ type: 'attempt-reset', partIds })
              if (!keepText) roundText.length = 0
              activePart = keep.at(-1)
              requestedTools = false
            },
            onDelta: (type, delta) => {
              if (!activePart || activePart.type !== type) {
                finishReasoning()
                const id = `${type}-${round}-${segment++}`
                if (type === 'reasoning') {
                  const part: ReasoningPart = { id, type, text: '', complete: false }
                  reasoning = { part, started: performance.now() }
                  activePart = part
                } else {
                  activePart = { id, type, text: '', ...(requestedTools ? { phase: 'process' } : {}) }
                  roundText.push(activePart)
                }
                parts.push(activePart)
              }
              activePart.text += delta
              emit({ type: type === 'text' ? 'text-delta' : 'reasoning-delta', partId: activePart.id, delta })
            },
            onToolDelta: () => {
              markProcess()
              finishReasoning()
              activePart = undefined
            },
            onRequest: () => httpBudget.consume(),
            onUsage: (stats, reportedCacheReadTokens) => {
              usageReportsForStep.push(stats)
              context = {
                providerId: model.providerID, modelId: model.modelID,
                inputTokens: stats.inputTokens, outputTokens: stats.outputTokens,
                ...(reportedCacheReadTokens !== undefined ? { cacheReadTokens: reportedCacheReadTokens } : {}),
              }
            },
          })
        } catch (error) {
          // If a transient failure ran into the turn's HTTP budget, keep the
          // checkpoint; do not expand the budget of the current invocation.
          recoverable = isRecoverableProviderFailure(error) || (retryVisible && errorDetails(error).code === 'request-limit')
          if (recoverable && !requestedTools) failedPrefix = roundText.map(({ text }) => text).join('')
          throw error
        } finally {
          clearRetry()
          modelMs += performance.now() - started
          finishReasoning()
          for (const consumed of usageReportsForStep) await recordUsage(consumed)
        }
      })()
      partialText = undefined
      if (result.toolCalls.length) markProcess()
      if (result.finishReason === 'length' || result.finishReason === 'content_filter') {
        throw result.finishReason === 'length'
          ? new EngineError('output-limit', '模型已达到单次输出长度限制。', 'The model reached its output length limit.')
          : new EngineError('content-filter', '提供方的内容过滤器中止了生成。', 'The provider content filter stopped generation.')
      }
      if (proseRewrite) {
        if (!result.text.trim()) throw new EngineError('empty-response', '模型未返回改写正文。', 'The model returned no rewritten text.')
        for (const part of roundText) part.phase = 'answer'
        history.push({ role: 'assistant', content: result.text })
        break
      }
      if (recapReason || httpBudget.remaining <= 0 && result.toolCalls.length) {
        const answer = !result.toolCalls.length && result.text.trim() ? result.text : undefined
        if (answer) for (const part of roundText) part.phase = 'answer'
        recordRecap(recapReason ?? 'budget', answer)
        break
      }
      if (!result.toolCalls.length) {
        if (!result.text && !result.reasoning) throw new EngineError('empty-response', '模型返回了空响应。', 'The model returned an empty response.')
        for (const part of roundText) part.phase = 'answer'
        if (result.text) history.push({ role: 'assistant', content: result.text })
        break
      }
      const group: ProviderMessage[] = [{
        role: 'assistant', content: result.text || null, tool_calls: result.toolCalls,
        ...(supportsReasoningHistory && result.reasoning ? { reasoning_content: result.reasoning } : {}),
        ...(result.responseReasoning?.length ? { response_reasoning: result.responseReasoning } : {}),
      }]
      await archiveStep('running-tools')
      toolsStarted = performance.now()
      const rulesAlreadySent = new Set(scopedRules)
      async function discoverWriteRules(files: string[]) {
        const inspected = new Set(rulesAlreadySent)
        const guidance: string[] = []
        for (const directory of new Set(files.map((file) => path.dirname(file)))) {
          const rules = await projectRules(session.directory, directory, inspected, signal, connection.apiKey)
          if (rules) guidance.push(rules)
        }
        for (const rule of inspected) scopedRules.add(rule)
        return guidance.join('\n')
      }
      const execute = async (call: typeof result.toolCalls[number], index: number) => {
        signal.throwIfAborted()
        let args: Record<string, unknown> = {}
        let argumentError: unknown
        let writeRules = ''
        try {
          args = argumentsObject(call.function.arguments)
        } catch (error) {
          argumentError = error
        }
        const publicWeb = isWebTool(call.function.name)
        const part: ToolMessagePart = {
          id: `tool-${round}-${index}`, toolCallId: call.id, type: 'tool',
          name: call.function.name || 'tool', status: 'running', input: publicWeb ? undefined : call.function.arguments,
          ...toolActivity(call.function.name, publicWeb && call.function.name === 'web_search' ? {} : args, session.directory, [connection.apiKey ?? '']),
        }
        parts.push(part)
        emit({ type: 'tool-start', category: part.category, part: { ...part } })
        if (!readOnlyTools.some((name) => name === part.name)) await save()
        try {
          if (workspaceDenials >= workspaceDenialLimit) throw new Error('Tool skipped after repeated workspace boundary errors.')
          const plugin = pluginTools.get(part.name)
          const extTool = extTools.get(part.name)
          const delegation = canDelegate && part.name === delegate.function.name
          if (!plugin && !extTool && !delegation && !builtinTools.some(({ function: definition }) => definition.name === part.name)) {
            throw new Error('This tool is not available in the current mode or model.')
          }
          if (argumentError) throw argumentError
          const result = await (plugin
            ? executeMcp(plugin, args)
            : extTool
              ? executeExtensionTool(extTool, args)
              : delegation ? executeDelegation(args)
              : executeTool(part.name, args, {
                  root: session.directory, engineDirectory, sessionId: session.id, turnId: assistant.id, partId: part.id,
                  signal, checkpoints, commandLogs, approvals, permissions, computer,
                  modelSupportsVision: Boolean(model.capabilities.input?.includes('image')),
                  hooks, skills, github, web, renderPdf, webSecrets: [connection.apiKey ?? ''], selectedSkills: input.skills, mode: input.mode,
                  beforeWrite: async (files) => {
                    writeRules = await discoverWriteRules(files)
                    if (writeRules) throw new Error('Review the newly discovered project rules, then retry the edit. No files were written.')
                  },
                  onApproval: (request) => emit({ type: 'approval-request', request }),
                  onOutput: (stream, content) => emit({ type: 'tool-output', category: 'command', partId: part.id, content, stream }),
                  onCommandComplete: (result) => { if (result && part.category === 'command') Object.assign(part, result) },
                  onCheckpoint: () => {
                    if (assistant.checkpoint) return
                    assistant.checkpoint = 'available'
                    emit({ type: 'checkpoint-created' })
                  },
                }))
          part.status = result.error ? 'error' : 'completed'
          part.error = result.error
          part.content = result.output
          if ('diff' in result) part.diff = result.diff
          if ('activity' in result && result.activity) Object.assign(part, result.activity)
        } catch (error) {
          part.status = 'error'
          if (error instanceof EngineError && error.details.code === 'workspace-boundary') workspaceDenials++
          part.error = signal.aborted
            ? (input.language === 'zh-CN' ? '工具执行已停止。' : 'Tool execution stopped.')
            : redactProviderError(error instanceof Error ? error.message : String(error), connection.apiKey)
        }
        if (part.error) part.error = redactProviderError(part.error, connection.apiKey)
        if (part.category === 'command' && !part.outcome) part.outcome = 'not-run'
        emit({ type: 'tool-end', category: part.category, part: { ...part } })
        const scoped = !part.error && typeof args.path === 'string' && ['read_file', 'list_dir', 'search_text', 'typescript_symbols'].includes(part.name)
          ? await projectRules(session.directory, ['read_file', 'typescript_symbols'].includes(part.name) ? path.dirname(args.path) : args.path, scopedRules, signal)
          : ''
        const output = [part.error, part.content, scoped, writeRules].filter(Boolean).join('\n')
        const source = pluginTools.has(part.name) ? 'mcp-result'
          : extTools.has(part.name) || part.name === delegate.function.name ? 'plugin-result'
          : isComputerTool(part.name) ? 'computer-output'
          : part.category === 'command' ? 'command-output'
          : publicWeb || part.name === 'github_api' ? 'web-content' : 'workspace-file'
        return { part, response: {
          role: 'tool' as const, tool_call_id: call.id,
          content: part.name === 'read_skill' ? output
            : `[Tool data from ${source}]\n${publicWeb && !part.error ? output : headTail(sanitizeToolOutput(source, part.name, output, [connection.apiKey ?? '']).content, 9550)}`,
        } }
      }
      let progressed = false
      const progress: string[] = []
      for (let first = 0; first < result.toolCalls.length;) {
        let end = first + 1
        if (readOnlyTools.some((name) => name === result.toolCalls[first].function.name)) {
          while (end < Math.min(first + readConcurrency, result.toolCalls.length) &&
            readOnlyTools.some((name) => name === result.toolCalls[end].function.name)) end++
        }
        const outcomes = await Promise.allSettled(result.toolCalls.slice(first, end).map((call, i) => execute(call, first + i)))
        for (const outcome of outcomes) {
          if (outcome.status === 'rejected') throw outcome.reason
          const { part, response } = outcome.value
          group.push(response)
          progress.push(toolProgress(part))
          const fingerprint = progressFingerprint(part, response.content)
          if (part.status === 'completed' && response.content && !observations.has(fingerprint) &&
              !(part.category === 'edit' && !part.files?.length && part.additions === 0 && part.deletions === 0)) progressed = true
          observations.add(fingerprint)
        }
        first = end
        refreshAssistant()
        await save()
      }
      toolsMs += performance.now() - toolsStarted
      toolsStarted = undefined
      stalledRounds = progressed ? 0 : stalledRounds + 1
      if (progressed && round + 3 >= softLimit) softLimit = Math.min(maxRounds, softLimit + 12)
      history.push(...group)
      toolGroups.push(group)
      groupProgress.push(progress)
      completedSteps = round + 1
      durablePartCount = parts.length
      await archiveStep('waiting-model')
    }
    signal.throwIfAborted()
    completedSteps++
    assistant.status = 'complete'
  } catch (error) {
    if (signal.aborted) {
      setStopped()
    } else {
      if (!recoverable && recapReason && toolGroups.length) {
        for (const part of parts) if (part.type === 'text' && !part.phase) part.phase = 'process'
        recordRecap(recapReason)
      }
      setFailure(error)
    }
  } finally {
    if (toolsStarted !== undefined) toolsMs += performance.now() - toolsStarted
    finishReasoning()
    // Preserve the unfinished answer on stop or failure without promoting tool narration.
    for (const part of parts) {
      if (part.type === 'text' && !part.phase) part.phase = 'answer'
    }
    assistant.metrics = {
      durationMs: Math.max(0, Math.round(performance.now() - turnStarted)),
      usage: usageReports > 0 ? tokens : undefined,
      usageComplete: usageReports > 0 && usageReports === httpBudget.used,
      context,
      history: carried,
      requests: { rounds: modelRequests, http: httpBudget.used, limit: maxRounds, usageReports, modelMs: Math.round(modelMs), toolsMs: Math.round(toolsMs) },
    }
    refreshAssistant()
    if (terminal !== 'turn-finish' && history.at(-1)?.role !== 'assistant' && assistant.content && history.length === 1) {
      history.push({ role: 'assistant', content: assistant.content })
    }
    const turn = {
      messageId: input.messageId, turnId: input.turnId, messages: history,
      completedSteps, handoff: handoffFor(session.messages.find(({ id }) => id === input.messageId), assistant, history),
    }
    const turnIndex = session.turns.findIndex(({ turnId }) => turnId === input.turnId)
    if (turnIndex < 0) session.turns.push(turn)
    else session.turns[turnIndex] = turn
    try {
      if (recoverable && terminalError && !signal.aborted) {
        assistant.canResume = true
        await archiveStep('failed', failedPrefix)
      } else {
        delete assistant.canResume
        delete session.resume
        await save()
      }
    } catch (error) {
      delete assistant.canResume
      if (!terminalError) setFailure(error)
    }
  }

  return terminalError
    ? { type: 'turn-error', message: assistant, error: terminalError } as const
    : { type: terminal as 'turn-finish' | 'turn-aborted', message: assistant } as const
}
