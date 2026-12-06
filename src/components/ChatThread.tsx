import { memo, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertCircle, Check, Copy, Info, LoaderCircle, Pencil, ShieldCheck, Undo2 } from 'lucide-react'
import type { FileLocation } from '../../electron/engine/contracts'
import { assemblePromptText } from '../../electron/engine/composer'
import { cn } from '../lib/cn'
import { floatingSpring } from '../lib/motion'
import { formatClock } from '../lib/format'
import { useI18n } from '../i18n/useI18n'
import { useAppStore } from '../store/useAppStore'
import type { ChatMessage, ChatSession, PendingPermission, TimeFormat } from '../types'
import { InlineText, MarkdownMessage } from './MarkdownMessage'
import { DiffPreview, elapsedText, ExploreStep, ReasoningStep, timelineParts, ToolStep } from './chat/ActivityTimeline'
import { PromptPills } from './chat/PromptPills'
import { PixelDino } from './PixelDino'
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

function CopyButton({ value, label }: { value: string; label: string }) {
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
      className="group/prompt relative rounded-[var(--radius-card)] border border-line-strong bg-[var(--chat-user-surface)] px-3.5 py-2.5 text-primary"
    >
      <div className="absolute right-2 top-1.5 z-10 flex gap-0.5 rounded-md bg-[var(--chat-user-surface)] opacity-0 transition-opacity group-focus-within/prompt:opacity-100 group-hover/prompt:opacity-100">
        {copy && <CopyButton value={copy} label={t('chat.copyPrompt')} />}
        <MotionButton type="button" title={t('chat.editPrompt')} aria-label={t('chat.editPrompt')}
          onClick={() => void edit(sessionId, message.id)} disabled={editing} className={quietButton}>
          <Pencil size={13} />
        </MotionButton>
      </div>
      <PromptPills pastes={message.pastes} references={message.references} attachments={message.attachments} skills={message.skills} className="pr-14" />
      {message.content.trim() && (
        <p className={cn('whitespace-pre-wrap text-[14px] leading-6 [overflow-wrap:anywhere]', hasContext ? 'mt-1.5' : 'pr-14')}>
          <InlineText text={message.content} onOpenLocation={(location) => void openSourceFile(sessionId, location)} />
        </p>
      )}
    </article>
  )
})

const AssistantMessage = memo(function AssistantMessage({
  message, timeFormat, sessionId, directory, busy, latest,
}: {
  message: ChatMessage
  timeFormat: TimeFormat
  sessionId: string
  directory: string
  busy: boolean
  latest: boolean
}) {
  const { language, t } = useI18n()
  const showChatDino = useAppStore((state) => state.preferences.showChatDino)
  const retry = useAppStore((state) => state.retryLastGeneration)
  const revert = useAppStore((state) => state.revertTurn)
  const openSourceFile = useAppStore((state) => state.openSourceFile)
  const [confirmRevert, setConfirmRevert] = useState(false)
  const [reverting, setReverting] = useState(false)
  const streaming = message.status === 'streaming'
  const parts = timelineParts(message.parts ?? [], directory)
  const openLocation = (location: FileLocation) => void openSourceFile(sessionId, location)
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
      <header className="mb-1.5 flex min-w-0 items-center gap-1.5 px-0.5 text-[12px] text-muted-fg">
        {showChatDino && <PixelDino className="h-[16px] w-auto shrink-0" />}
        <span className="max-w-[200px] truncate font-medium" title={message.modelName}>{message.modelName ?? 'Z code'}</span>
        <time dateTime={new Date(message.createdAt).toISOString()} className="ml-auto tabular-nums opacity-0 transition-opacity group-hover/reply:opacity-100">
          {formatClock(message.createdAt, timeFormat, language)}
        </time>
      </header>

      {parts.length ? (
        <div className="space-y-0.5">
          {parts.map((part, index) => {
            switch (part.type) {
              case 'reasoning':
                return <ReasoningStep key={part.id} part={part} />
              case 'explore-group':
                return <ExploreStep key={part.id} steps={part.steps} active={streaming && index === parts.length - 1} />
              case 'tool':
                return <ToolStep key={part.id} part={part} sessionId={sessionId} turnId={message.id} />
              case 'error':
                return (
                  <div key={part.id} className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning-border bg-warning-surface px-2.5 py-1.5">
                    <AlertCircle size={13} className="mt-0.5 shrink-0 text-warning" />
                    <p className="min-w-0 flex-1 text-[12.5px] leading-5 text-secondary">{part.message}</p>
                    {latest && !busy && (
                      <MotionButton type="button" onClick={() => void retry()} className={quietButton}>{t('chat.retry')}</MotionButton>
                    )}
                  </div>
                )
              case 'notice':
                return (
                  <div key={part.id} className="flex items-center gap-1.5 px-1.5 py-0.5 text-[12.5px] text-muted-fg">
                    <Info size={12} className="shrink-0" />{part.message}
                  </div>
                )
              case 'text':
                return <div key={part.id} className="py-1"><MarkdownMessage content={part.text} onOpenLocation={openLocation} /></div>
            }
          })}
        </div>
      ) : streaming ? (
        <div className="flex h-6 items-center gap-1.5 px-1.5 text-[12.5px] text-muted-fg">
          <span className="h-1.5 w-1.5 animate-soft-pulse rounded-full bg-secondary" />
          {t('chat.generating')}
        </div>
      ) : message.content ? (
        <MarkdownMessage content={message.content} onOpenLocation={openLocation} />
      ) : null}

      {!streaming && (metrics || message.content || message.checkpoint) && (
        <footer className="mt-1.5 flex flex-wrap items-center gap-1 px-0.5 text-[11.5px] leading-5 text-muted-fg">
          {metrics && <span className="mr-1 tabular-nums">
            {elapsedText(metrics.durationMs, language, t)}
            <span className="px-1 text-ghost">·</span>
            {metrics.usage
              ? t(metrics.usageComplete ? 'chat.turnTokens' : 'chat.turnTokensPartial', {
                  count: new Intl.NumberFormat(language).format(metrics.usage.totalTokens),
                })
              : t('chat.turnTokensUnknown')}
          </span>}
          {message.content && <CopyButton value={message.content} label={t('chat.copyReply')} />}
          {message.checkpoint === 'available' && (
            <MotionButton type="button" disabled={busy || reverting} onClick={() => setConfirmRevert(true)} className={quietButton}>
              <Undo2 size={12} />
              {t('chat.revertTurn')}
            </MotionButton>
          )}
          {message.checkpoint === 'reverted' && (
            <span role="status" className="flex items-center gap-1 text-[var(--chat-added)]"><Check size={12} /> {t('chat.reverted')}</span>
          )}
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
  onReply: (decision: 'once' | 'reject') => void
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

      <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-line pt-2.5">
        <span className="mr-auto flex items-center gap-1.5 text-[12.5px] text-muted-fg">
          <Kbd>⌘↵</Kbd> {t('chat.allow')}
          <span className="text-ghost">·</span>
          <Kbd>⌘⌫</Kbd> {t('chat.reject')}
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
    <div className="mx-auto w-full max-w-[var(--chat-max-width)] px-5 pb-4 pt-5 sm:px-8">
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
            <motion.div key={message.id}
              initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={floatingSpring}>
              {message.role === 'user' ? (
                <UserMessage message={message} sessionId={session.id} />
              ) : (
                <AssistantMessage message={message} timeFormat={timeFormat} sessionId={session.id}
                  directory={session.directory} busy={session.busy} latest={index === session.messages.length - 1} />
              )}
            </motion.div>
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
