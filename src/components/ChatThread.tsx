import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertCircle, Check, Copy, Info, LoaderCircle, Pencil, ShieldCheck, Undo2 } from 'lucide-react'
import type { FileLocation } from '../../electron/engine/contracts'
import { assemblePromptText } from '../../electron/engine/composer'
import { partitionReply } from '../../electron/engine/reply'
import { cn } from '../lib/cn'
import { floatingSpring } from '../lib/motion'
import { formatClock } from '../lib/format'
import { backspaceKey, enterKey, modKey } from '../lib/platform'
import { useI18n } from '../i18n/useI18n'
import { useAppStore } from '../store/useAppStore'
import { getEngine, engineErrorMessage } from '../services/zEngine'
import type { ChatMessage, ChatSession, PendingPermission, TimeFormat } from '../types'
import { answerPlainText, InlineText, MarkdownMessage } from './MarkdownMessage'
import { DiffPreview, TurnActivity } from './chat/ActivityTimeline'
import { PromptPills } from './chat/PromptPills'
import { Kbd } from './ui/Controls'
import { MotionButton } from './ui/MotionButton'
import { ConfirmDialog } from './ui/ConfirmDialog'

const noPermissions: PendingPermission[] = []
const quietButton = 'flex h-6 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-[12px] text-muted-fg hover:bg-hover hover:text-primary disabled:opacity-45'

function sessionDayLabel(timestamp: number, language: string, todayLabel: string) {
  const date = new Date(timestamp)
  if (date.toDateString() === new Date().toDateString()) return todayLabel
  return new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric' }).format(date)
}

function CopyButton({ value, label, text }: { value: string; label: string; text?: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <MotionButton type="button" title={copied ? t('chat.copied') : label} aria-label={copied ? t('chat.copied') : label} className={quietButton}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          window.clearTimeout(timer.current)
          setCopied(true)
          timer.current = window.setTimeout(() => setCopied(false), 1400)
        }, () => setCopied(false))
      }}>
      {copied ? <Check size={13} /> : <Copy size={13} />}
      {text && (copied ? t('chat.copied') : text)}
    </MotionButton>
  )
}

const UserMessage = memo(function UserMessage({ message, sessionId }: { message: ChatMessage; sessionId: string }) {
  const { t } = useI18n()
  const editing = useAppStore((state) => Boolean(state.draftEdits[sessionId]))
  const edit = useAppStore((state) => state.editUserMessage)
  const openSourceFile = useAppStore((state) => state.openSourceFile)
  const hasContext = Boolean(message.pastes?.length || message.references?.length || message.attachments?.length || message.skills?.length)
  const copy = [
    assemblePromptText(message.content, message.pastes),
    ...(message.references ?? []).map((file) => `@${file}`),
    ...(message.skills ?? []).map(({ name }) => `/${name}`),
  ].filter(Boolean).join('\n')

  return (
    <article
      aria-label={t('chat.you')}
      className="chat-user-bubble group/prompt relative ml-auto w-fit min-w-0 max-w-[78%] rounded-2xl px-4 py-2.5 text-primary"
    >
      <PromptPills pastes={message.pastes} references={message.references} attachments={message.attachments} skills={message.skills} />
      {message.content.trim() && (
        <p className={cn('whitespace-pre-wrap text-[14px] leading-6 [overflow-wrap:anywhere]', hasContext && 'mt-1.5')}>
          <InlineText text={message.content} onOpenLocation={(location) => void openSourceFile(sessionId, location)} />
        </p>
      )}
      <div className="pointer-events-none absolute right-0 top-full z-10 flex w-max items-center gap-1 opacity-0 transition-opacity group-focus-within/prompt:pointer-events-auto group-focus-within/prompt:opacity-100 group-hover/prompt:pointer-events-auto group-hover/prompt:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
        {copy && <CopyButton value={copy} label={t('chat.copyPrompt')} text={t('chat.copy')} />}
        <MotionButton type="button" title={t('chat.editPrompt')} aria-label={t('chat.editPrompt')}
          onClick={() => void edit(sessionId, message.id)} disabled={editing} className={quietButton}>
          <Pencil size={13} />
          {t('chat.editPrompt')}
        </MotionButton>
      </div>
    </article>
  )
})

const AssistantMessage = memo(function AssistantMessage({
  message, timeFormat, sessionId, directory, busy, latest, awaitingApproval,
}: {
  message: ChatMessage
  timeFormat: TimeFormat
  sessionId: string
  directory: string
  busy: boolean
  latest: boolean
  awaitingApproval: boolean
}) {
  const { language, t } = useI18n()
  const retry = useAppStore((state) => state.retryLastGeneration)
  const resume = useAppStore((state) => state.resumeTurn)
  const retryStatus = useAppStore((state) => {
    const status = state.retryStatuses[sessionId]
    return status?.turnId === message.id ? status.retry : undefined
  })
  const revert = useAppStore((state) => state.revertTurn)
  const openSourceFile = useAppStore((state) => state.openSourceFile)
  const [confirmRevert, setConfirmRevert] = useState(false)
  const [reverting, setReverting] = useState(false)
  const streaming = message.status === 'streaming'
  const parts = message.parts ?? []
  const { process: rawProcess, answer, notices } = partitionReply(parts, streaming)
  const lastToolIndex = parts.findLastIndex((part) => part.type === 'tool')
  const hasRunningTool = parts.some((part) => part.type === 'tool' && part.status === 'running')
  const liveAnswerParts = streaming && !answer && !hasRunningTool
    ? parts.slice(lastToolIndex + 1).filter((part): part is Extract<typeof part, { type: 'text' }> => (
      part.type === 'text' && !part.phase && Boolean(part.text.trim())
    ))
    : []
  const liveIds = liveAnswerParts.length ? new Set(liveAnswerParts.map(({ id }) => id)) : undefined
  const process = liveIds ? rawProcess.filter((part) => !liveIds.has(part.id)) : rawProcess
  const liveAnswer = liveAnswerParts.map(({ text }) => text).join('\n\n')
  const response = answer || liveAnswer || (!streaming && !parts.some((part) => part.type === 'text') ? message.content : '')
  const openLocation = useCallback((location: FileLocation) => void openSourceFile(sessionId, location), [openSourceFile, sessionId])
  const saveReplyFile = useCallback(async (href: string) => {
    try {
      await getEngine().workspace.saveReplyFile(sessionId, href, language)
    } catch (error) {
      useAppStore.getState().reportError(engineErrorMessage(error))
    }
  }, [language, sessionId])
  const metrics = message.metrics

  const restore = async () => {
    setConfirmRevert(false)
    setReverting(true)
    try {
      await revert(sessionId, message.id)
    } finally {
      setReverting(false)
    }
  }

  return (
    <article className="group/reply min-w-0">
      <TurnActivity parts={process} streaming={streaming} startedAt={message.createdAt} durationMs={metrics?.durationMs}
        awaitingApproval={awaitingApproval} directory={directory} sessionId={sessionId} turnId={message.id} onOpenLocation={openLocation} />

      {response && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }} className="py-1">
          <MarkdownMessage content={response} onOpenLocation={openLocation} onSaveReplyFile={saveReplyFile} assistantProse interactiveCharts streaming={streaming} />
        </motion.div>
      )}

      {streaming && retryStatus && (
        <p role="status" className="mt-1 flex items-center gap-1.5 px-1.5 text-[12.5px] text-muted-fg">
          <LoaderCircle size={12} className="shrink-0 motion-safe:animate-spin" />
          {t('chat.reconnecting', { reason: retryStatus.reason, seconds: (retryStatus.delayMs / 1000).toFixed(1), attempt: retryStatus.attempt, max: retryStatus.maxRetries })}
        </p>
      )}
      {notices.map((part) => part.type === 'error' ? (
        <div key={part.id} className="mt-1 flex items-start gap-2 rounded-[var(--radius-control)] border border-warning-border bg-warning-surface px-2.5 py-1.5">
          <AlertCircle size={13} className="mt-0.5 shrink-0 text-warning" />
          <p className="min-w-0 flex-1 text-[12.5px] leading-5 text-secondary">{part.message}</p>
          {latest && !busy && (
            <MotionButton type="button" onClick={() => void (message.canResume ? resume(sessionId, message.id) : retry())} className={quietButton}>
              {t(message.canResume ? 'chat.resumeCheckpoint' : 'chat.retry')}
            </MotionButton>
          )}
        </div>
      ) : (
        <div key={part.id} className="mt-1 flex items-center gap-1.5 px-1.5 py-0.5 text-[12.5px] text-muted-fg">
          <Info size={12} className="shrink-0" />{part.message}
        </div>
      ))}

      {!streaming && (metrics || response || message.modelName || message.checkpoint) && (
        <footer className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-0.5 text-[11px] leading-5 text-muted-fg">
          {message.modelName && <span className="max-w-[200px] truncate" title={message.modelName}>{message.modelName}</span>}
          {metrics && <span className="tabular-nums">
            {message.modelName && <span aria-hidden="true" className="mr-1.5 text-ghost">·</span>}
            {metrics.usage
              ? t(metrics.usageComplete ? 'chat.turnTokens' : 'chat.turnTokensPartial', {
                  count: new Intl.NumberFormat(language).format(metrics.usage.totalTokens),
                })
              : t('chat.turnTokensUnknown')}
          </span>}
          {metrics?.requests && <span className="tabular-nums"
            title={t('chat.turnRequestTiming', { model: metrics.requests.modelMs, tools: metrics.requests.toolsMs,
              rounds: metrics.requests.rounds, reports: metrics.requests.usageReports })}>
            <span aria-hidden="true"> · </span>
            {t('chat.turnRequests', { count: metrics.requests.http, limit: metrics.requests.limit })}
          </span>}
          {response && <CopyButton value={answerPlainText(response)} label={t('chat.copyReply')} />}
          {message.checkpoint === 'available' && (
            <MotionButton type="button" disabled={busy || reverting} onClick={() => setConfirmRevert(true)} className={quietButton}>
              <Undo2 size={12} />
              {t('chat.revertTurn')}
            </MotionButton>
          )}
          {message.checkpoint === 'reverted' && (
            <span role="status" className="flex items-center gap-1 text-[var(--chat-added)]"><Check size={12} /> {t('chat.reverted')}</span>
          )}
          <time dateTime={new Date(message.createdAt).toISOString()}
            className="ml-auto tabular-nums opacity-0 transition-opacity group-focus-within/reply:opacity-100 group-hover/reply:opacity-100">
            {formatClock(message.createdAt, timeFormat, language)}
          </time>
        </footer>
      )}
      <ConfirmDialog
        open={confirmRevert}
        title={t('chat.revertTurn')}
        description={t('chat.confirmRevert')}
        confirmLabel={t('chat.revertConfirm')}
        onConfirm={() => void restore()}
        onCancel={() => setConfirmRevert(false)}
      />
    </article>
  )
})

function PermissionCard({
  request,
  onReply,
}: {
  request: PendingPermission
  onReply: (decision: 'once' | 'allow-session' | 'allow-project' | 'allow-directory' | 'reject') => void
}) {
  const { t } = useI18n()
  return (
    <motion.div
      initial={{ opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={floatingSpring}
      className="rounded-[var(--radius-card)] border border-line-strong bg-surface p-3.5"
    >
      <div className="flex items-start gap-2.5">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-warning-border bg-warning-surface text-warning">
          <ShieldCheck size={13} strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-primary">
            {t('chat.permissionRequired')}
          </div>
          <p className="mt-0.5 text-[12.5px] leading-4 text-secondary">
            {request.plugin ? t('chat.mcpPermissionRequest', request.plugin)
              : request.message || t('chat.permissionRequest', { action: request.action })}
          </p>
        </div>
        {!request.plugin && (
          <span className="rounded-[4px] border border-line px-1.5 py-0.5 font-mono text-[12.5px] text-muted-fg">{request.action}</span>
        )}
      </div>

      {request.plugin && (
        <pre tabIndex={0} aria-label={t('chat.mcpArguments')}
          className="mt-2.5 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-muted p-2.5 font-mono text-[12px] leading-5 text-secondary">
          {request.plugin.arguments}
        </pre>
      )}
      {request.resources.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {request.resources.slice(0, 5).map((resource) => (
            <span
              key={resource}
              className="max-w-full whitespace-pre-wrap break-all rounded-[4px] border border-line bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-secondary"
            >
              {resource}
            </span>
          ))}
          {request.resources.length > 5 && (
            <span className="text-[12.5px] text-muted-fg">
              +{request.resources.length - 5}
            </span>
          )}
        </div>
      )}

      {request.diff && <div className="mt-2 overflow-hidden rounded-[5px] border border-line"><DiffPreview diff={request.diff} /></div>}

      {request.canRemember && (
        <details className="mt-2 text-[12.5px] text-secondary">
          <summary className="cursor-pointer">{t('chat.rememberPermission')}</summary>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <MotionButton type="button" className={quietButton} onClick={() => onReply('allow-session')}>{t('chat.allowSession')}</MotionButton>
            <MotionButton type="button" className={quietButton} onClick={() => onReply('allow-project')}>{t('chat.allowProject')}</MotionButton>
            {request.grantDirectory && (
              <MotionButton type="button" className={`${quietButton} h-auto shrink whitespace-normal break-all text-left`} onClick={() => onReply('allow-directory')}>
                {t('chat.allowDirectory', { directory: request.grantDirectory })}
              </MotionButton>
            )}
          </div>
        </details>
      )}

      <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-line pt-2.5">
        <span className="mr-auto flex items-center gap-1.5 text-[12.5px] text-muted-fg">
          <Kbd>{`${modKey}${enterKey}`}</Kbd> {t('chat.allow')}
          <span className="text-ghost">·</span>
          <Kbd>{`${modKey}${backspaceKey}`}</Kbd> {t('chat.reject')}
        </span>
        <MotionButton
          type="button"
          onClick={() => onReply('reject')}
          className="flex h-7 items-center rounded-[6px] border border-line-strong bg-elevated px-2.5 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
        >
          {t('chat.reject')}
        </MotionButton>
        <MotionButton
          type="button"
          onClick={() => onReply('once')}
          className="flex h-7 items-center rounded-[6px] bg-primary px-3 text-[12.5px] font-medium text-canvas transition-opacity hover:opacity-90"
        >
          {t('chat.allow')}
        </MotionButton>
      </div>
    </motion.div>
  )
}

const MessageRow = memo(function MessageRow({
  message, sessionId, directory, timeFormat, busy, latest, awaitingApproval, historical,
}: {
  message: ChatMessage
  sessionId: string
  directory: string
  timeFormat: TimeFormat
  busy: boolean
  latest: boolean
  awaitingApproval: boolean
  historical: boolean
}) {
  return (
    <motion.div
      initial={historical ? false : { opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={floatingSpring}
      className={message.role === 'user' ? 'pb-2' : undefined}
      style={historical && message.role === 'assistant'
        ? { contentVisibility: 'auto', containIntrinsicBlockSize: 'auto 160px' }
        : undefined}
    >
      {message.role === 'user' ? <UserMessage message={message} sessionId={sessionId} />
        : <AssistantMessage message={message} timeFormat={timeFormat} sessionId={sessionId} directory={directory}
            busy={busy} latest={latest} awaitingApproval={awaitingApproval} />}
    </motion.div>
  )
})

export function ChatThread({ session }: { session: ChatSession }) {
  const { language, t } = useI18n()
  const timeFormat = useAppStore((state) => state.preferences.timeFormat)
  const messagesLoading = useAppStore((state) => state.messagesLoading)
  const pendingPermissions = useAppStore((state) => state.pendingPermissions[session.id] ?? noPermissions)
  const replyPermission = useAppStore((state) => state.replyPermission)
  const showWorking = session.busy && !session.messages.some(({ status }) => status === 'streaming') && !pendingPermissions.length
  const first = session.messages[0]

  useEffect(() => {
    if (!pendingPermissions.length) return
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey)) return
      if (event.key === 'Enter') {
        event.preventDefault()
        void replyPermission(pendingPermissions[0].id, 'once')
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        void replyPermission(pendingPermissions[0].id, 'reject')
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [pendingPermissions, replyPermission])

  return (
    <div data-chat-thread="" className="mx-auto w-full max-w-[var(--chat-max-width)] px-5 pb-4 pt-5 sm:px-8">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="shrink-0 text-[11.5px] text-muted-fg">
          {sessionDayLabel(first?.createdAt ?? session.updatedAt, language, t('chat.today'))}
        </span>
        <div className="h-px flex-1 bg-line" />
        <span className="max-w-[240px] truncate text-[11.5px] text-muted-fg">{session.title}</span>
      </div>

      {messagesLoading && !session.messages.length ? (
        <div className="flex items-center gap-2 py-5 text-[12.5px] text-muted-fg">
          <LoaderCircle size={13} className="animate-spin" /> {t('chat.loadingSession')}
        </div>
      ) : (
        <div className="space-y-4">
          {session.messages.map((message, index) => (
            <MessageRow key={message.id} message={message} sessionId={session.id} directory={session.directory}
              timeFormat={timeFormat} busy={session.busy} latest={index === session.messages.length - 1}
              awaitingApproval={index === session.messages.length - 1 && pendingPermissions.length > 0}
              historical={index + 30 < session.messages.length} />
          ))}

          {!session.messages.length && !session.busy && (
            <div className="py-6 text-center text-[12.5px] text-muted-fg">{t('chat.noMessages')}</div>
          )}

          {showWorking && (
            <div className="flex items-center gap-2 px-1.5 py-1 text-[12.5px] text-muted-fg">
              <LoaderCircle size={13} className="animate-spin" /> {t('chat.working')}
            </div>
          )}

          {pendingPermissions.map((request) => (
            <PermissionCard key={request.id} request={request}
              onReply={(decision) => void replyPermission(request.id, decision)} />
          ))}
        </div>
      )}
    </div>
  )
}
