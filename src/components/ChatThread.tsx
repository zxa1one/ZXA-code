import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertCircle,
  Bot,
  Brain,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Globe,
  LoaderCircle,
  PencilLine,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react'
import { cn } from '../lib/cn'
import { floatingSpring } from '../lib/motion'
import { formatClock } from '../lib/format'
import { useI18n } from '../i18n/useI18n'
import { useAppStore } from '../store/useAppStore'
import type {
  ChatMessage,
  ChatMessagePart,
  ChatSession,
  PendingPermission,
  TimeFormat,
} from '../types'
import { MarkdownMessage } from './MarkdownMessage'
import { PixelDino } from './PixelDino'
import { Kbd } from './ui/Controls'

function sessionDayLabel(
  timestamp: number,
  language: 'zh-CN' | 'en',
  todayLabel: string,
) {
  const date = new Date(timestamp)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return todayLabel
  return new Intl.DateTimeFormat(language, {
    month: 'long',
    day: 'numeric',
  }).format(date)
}

function UserMessage({
  message,
  timeFormat,
}: {
  message: ChatMessage
  timeFormat: TimeFormat
}) {
  const { language, t } = useI18n()
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-2 pr-1 text-[12.5px] text-muted-fg">
        <span>{formatClock(message.createdAt, timeFormat, language)}</span>
        <span className="text-ghost">·</span>
        <span>{t('chat.you')}</span>
      </div>
      <div className="composer-inset max-w-[84%] rounded-[14px] rounded-br-[5px] border border-line-strong bg-surface px-4 py-3 text-[14px] leading-[1.75] text-primary">
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
        {message.attachments && message.attachments.length > 0 && (
          <div className="mt-2.5 flex flex-wrap justify-end gap-1.5 border-t border-line pt-2">
            {message.attachments.map((attachment) => (
              <span
                key={attachment}
                className="flex h-6 max-w-[200px] items-center gap-1.5 rounded-[5px] border border-line bg-sidebar px-1.5 text-[12.5px] text-secondary"
              >
                <FileText size={10.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                <span className="truncate">{attachment}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function ReasoningCard({
  part,
}: {
  part: Extract<ChatMessagePart, { type: 'reasoning' }>
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="my-2 overflow-hidden rounded-[var(--radius-control)] border border-line bg-muted">
      <button
        type="button"
        onClick={() => setExpanded((current) => !current)}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-soft"
      >
        <Brain size={12} strokeWidth={1.8} className="shrink-0 text-muted-fg" />
        <span className="text-[12.5px] font-medium text-secondary">
          {part.complete ? t('chat.thinking') : t('chat.thinkingNow')}
        </span>
        {!part.complete && (
          <span className="flex items-center gap-[3px]">
            <span className="typing-dot h-[3px] w-[3px] rounded-full bg-secondary" />
            <span className="typing-dot h-[3px] w-[3px] rounded-full bg-secondary" />
            <span className="typing-dot h-[3px] w-[3px] rounded-full bg-secondary" />
          </span>
        )}
        <motion.span
          animate={{ rotate: expanded ? 180 : 0 }}
          transition={{ duration: 0.15 }}
          className="ml-auto flex text-muted-fg"
        >
          <ChevronDown size={12} strokeWidth={1.8} />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="max-h-[300px] overflow-y-auto border-t border-line px-3 py-2.5 text-[12.5px] leading-[1.8] text-muted-fg whitespace-pre-wrap">
              {part.text || t('chat.thinkingPlaceholder')}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function toolIcon(name: string) {
  const normalized = name.toLowerCase()
  if (normalized.includes('shell') || normalized.includes('bash')) return Terminal
  if (normalized.includes('edit') || normalized.includes('write') || normalized.includes('patch')) {
    return PencilLine
  }
  if (normalized.includes('web') || normalized.includes('fetch') || normalized.includes('search')) {
    return Globe
  }
  if (normalized.includes('task') || normalized.includes('agent')) return Bot
  if (
    normalized.includes('read') ||
    normalized.includes('grep') ||
    normalized.includes('glob') ||
    normalized.includes('list')
  ) {
    return FileText
  }
  return Wrench
}

function formatToolValue(value: unknown) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function ToolCallCard({
  part,
}: {
  part: Extract<ChatMessagePart, { type: 'tool' }>
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const Icon = toolIcon(part.name)
  const hasDetails = Boolean(part.input || part.content || part.error)
  const statusLabel =
    part.status === 'streaming'
      ? t('chat.tool.preparing')
      : part.status === 'running'
        ? t('chat.tool.running')
        : part.status === 'completed'
          ? t('chat.tool.completed')
          : t('chat.tool.failed')

  return (
    <div className="my-2 overflow-hidden rounded-[var(--radius-control)] border border-line-strong bg-surface">
      <button
        type="button"
        onClick={() => hasDetails && setExpanded((current) => !current)}
        className={cn(
          'flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors',
          hasDetails && 'hover:bg-soft',
        )}
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-line-strong bg-elevated text-muted-fg">
          <Icon size={12} strokeWidth={1.8} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[12.5px] text-primary">{part.name}</span>
          <span className="mt-0.5 block text-[12.5px] text-muted-fg">{statusLabel}</span>
        </span>
        {part.status === 'streaming' || part.status === 'running' ? (
          <LoaderCircle size={12} className="shrink-0 animate-spin text-muted-fg" />
        ) : part.status === 'completed' ? (
          <Check size={12} strokeWidth={2} className="shrink-0 text-online" />
        ) : (
          <XCircle size={12} strokeWidth={1.9} className="shrink-0 text-muted-fg" />
        )}
        {hasDetails && (
          <motion.span
            animate={{ rotate: expanded ? 180 : 0 }}
            transition={{ duration: 0.15 }}
            className="flex shrink-0 text-muted-fg"
          >
            <ChevronDown size={12} strokeWidth={1.8} />
          </motion.span>
        )}
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="max-h-[360px] overflow-y-auto border-t border-line bg-sidebar">
              {part.input && (
                <div className="border-b border-line px-3 py-2.5">
                  <div className="mb-1.5 font-mono text-[12.5px] uppercase tracking-[0.12em] text-muted-fg">
                    {t('chat.tool.input')}
                  </div>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-[1.7] text-secondary">
                    {formatToolValue(part.input)}
                  </pre>
                </div>
              )}
              {(part.content || part.error) && (
                <div className="px-3 py-2.5">
                  <div className="mb-1.5 font-mono text-[12.5px] uppercase tracking-[0.12em] text-muted-fg">
                    {part.error ? t('chat.tool.error') : t('chat.tool.output')}
                  </div>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-[1.7] text-secondary">
                    {part.error ?? part.content}
                  </pre>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function AssistantMessage({
  message,
  timeFormat,
}: {
  message: ChatMessage
  timeFormat: TimeFormat
}) {
  const { language, t } = useI18n()
  const showChatDino = useAppStore((state) => state.preferences.showChatDino)
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<number | null>(null)
  const streaming = message.status === 'streaming'
  const hasText = message.parts?.some((part) => part.type === 'text' && part.text)

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      if (resetTimer.current) window.clearTimeout(resetTimer.current)
      resetTimer.current = window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="group/message flex items-start gap-3">
      <div className="mt-[2px] flex h-7 w-7 shrink-0 items-center justify-center">
        {showChatDino ? (
          <PixelDino className="h-[24px] w-auto" />
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-line-strong" />
        )}
      </div>

      <div className="min-w-0 flex-1 pt-[1px]">
        <div className="mb-2 flex h-5 items-center gap-2">
          <span className="text-[13.5px] font-medium tracking-[-0.01em] text-primary">
            Z code
          </span>
          <span className="max-w-[220px] truncate rounded-[4px] border border-line bg-surface px-1.5 py-[1px] font-mono text-[12.5px] text-muted-fg">
            {message.modelName ?? t('chat.localModel')}
          </span>
          {streaming && (
            <span className="flex items-center gap-1.5 text-[12.5px] text-muted-fg">
              <span className="flex items-center gap-[3px]">
                <span className="typing-dot h-[3px] w-[3px] rounded-full bg-secondary" />
                <span className="typing-dot h-[3px] w-[3px] rounded-full bg-secondary" />
                <span className="typing-dot h-[3px] w-[3px] rounded-full bg-secondary" />
              </span>
              {t('chat.generating')}
            </span>
          )}
          <span className="ml-auto pr-0.5 text-[12.5px] tabular-nums text-muted-fg opacity-0 transition-opacity group-hover/message:opacity-100">
            {formatClock(message.createdAt, timeFormat, language)}
          </span>
        </div>

        <div className="min-w-0">
          {message.parts && message.parts.length > 0 ? (
            message.parts.map((part) => {
              if (part.type === 'reasoning') {
                return <ReasoningCard key={part.id} part={part} />
              }
              if (part.type === 'tool') {
                return <ToolCallCard key={part.id} part={part} />
              }
              if (part.type === 'error') {
                return (
                  <div
                    key={part.id}
                    className="my-2 flex items-start gap-2 rounded-[var(--radius-control)] border border-line bg-muted px-3 py-2.5"
                  >
                    <AlertCircle
                      size={12.5}
                      strokeWidth={1.8}
                      className="mt-[2px] shrink-0 text-warning"
                    />
                    <p className="text-[12.5px] leading-5 text-secondary">{part.message}</p>
                  </div>
                )
              }
              return (
                <div key={part.id}>
                  <MarkdownMessage content={part.text} />
                </div>
              )
            })
          ) : streaming ? (
            <div className="flex h-7 items-center gap-1">
              <span className="typing-dot h-[4px] w-[4px] rounded-full bg-secondary" />
              <span className="typing-dot h-[4px] w-[4px] rounded-full bg-secondary" />
              <span className="typing-dot h-[4px] w-[4px] rounded-full bg-secondary" />
            </div>
          ) : null}
        </div>

        {!streaming && hasText && (
          <div className="mt-3 flex h-6 items-center gap-1">
            <button
              type="button"
              onClick={copyMessage}
              title={t('chat.copyReply')}
              className="flex h-6 items-center gap-1.5 rounded-[5px] px-1.5 text-[12.5px] text-muted-fg opacity-60 transition-all hover:bg-hover hover:text-primary group-hover/message:opacity-100"
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              {copied ? t('chat.copied') : t('chat.copy')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function PermissionCard({
  request,
  onReply,
}: {
  request: PendingPermission
  onReply: (decision: 'once' | 'always' | 'reject') => void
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
            {request.message ||
              t('chat.permissionRequest', { action: request.action })}
          </p>
        </div>
        <span className="rounded-[4px] border border-line px-1.5 py-0.5 font-mono text-[12.5px] text-muted-fg">
          {request.action}
        </span>
      </div>

      {request.resources.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {request.resources.slice(0, 5).map((resource) => (
            <span
              key={resource}
              className="max-w-full truncate rounded-[4px] border border-line bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-secondary"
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

      <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-line pt-2.5">
        <span className="mr-auto flex items-center gap-1.5 text-[12.5px] text-muted-fg">
          <Kbd>⌘↵</Kbd> {t('chat.allow')}
          <span className="text-ghost">·</span>
          <Kbd>⌘⌫</Kbd> {t('chat.reject')}
        </span>
        <button
          type="button"
          onClick={() => onReply('reject')}
          className="flex h-7 items-center rounded-[6px] border border-line-strong bg-elevated px-2.5 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
        >
          {t('chat.reject')}
        </button>
        <button
          type="button"
          onClick={() => onReply('always')}
          className="flex h-7 items-center rounded-[6px] border border-line px-2.5 text-[12.5px] text-muted-fg transition-colors hover:bg-hover hover:text-secondary"
        >
          {t('chat.alwaysAllow')}
        </button>
        <button
          type="button"
          onClick={() => onReply('once')}
          className="flex h-7 items-center rounded-[6px] bg-primary px-3 text-[12.5px] font-medium text-canvas transition-opacity hover:opacity-90"
        >
          {t('chat.allow')}
        </button>
      </div>
    </motion.div>
  )
}

export function ChatThread({ session }: { session: ChatSession }) {
  const { language, t } = useI18n()
  const timeFormat = useAppStore((state) => state.preferences.timeFormat)
  const messagesLoading = useAppStore((state) => state.messagesLoading)
  const pendingPermissionsMap = useAppStore((state) => state.pendingPermissions)
  const activeSessionId = useAppStore((state) => state.activeSessionId)
  const replyPermission = useAppStore((state) => state.replyPermission)
  const pendingPermissions = activeSessionId
    ? pendingPermissionsMap[activeSessionId] ?? []
    : []
  const hasStreamingAssistant = session.messages.some(
    (message) => message.role === 'assistant' && message.status === 'streaming',
  )
  const showWorking = session.busy && !hasStreamingAssistant && pendingPermissions.length === 0
  const firstMessage = session.messages[0]

  useEffect(() => {
    if (pendingPermissions.length === 0) return
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.key === 'Enter') {
        event.preventDefault()
        void replyPermission(pendingPermissions[0].id, 'once')
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        void replyPermission(pendingPermissions[0].id, 'reject')
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [pendingPermissions, replyPermission])

  return (
    <div className="mx-auto w-full max-w-[var(--chat-max-width)] px-5 pb-5 pt-8 sm:px-8">
      <div className="mb-7 flex items-center gap-3">
        <span className="shrink-0 text-[12.5px] font-medium uppercase tracking-[0.13em] text-muted-fg">
          {sessionDayLabel(
            firstMessage?.createdAt ?? session.updatedAt,
            language,
            t('chat.today'),
          )}
        </span>
        <div className="h-px flex-1 bg-line" />
        <span className="max-w-[240px] truncate text-[12.5px] text-faint">{session.title}</span>
      </div>

      {messagesLoading && session.messages.length === 0 ? (
        <div className="flex items-center gap-2 py-6 text-[12.5px] text-muted-fg">
          <LoaderCircle size={13} className="animate-spin" />
          {t('chat.loadingSession')}
        </div>
      ) : (
        <div className="space-y-9">
          {session.messages.map((message) => (
            <motion.div
              key={message.id}
              initial={{ opacity: 0, y: 7 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              {message.role === 'user' ? (
                <UserMessage message={message} timeFormat={timeFormat} />
              ) : (
                <AssistantMessage message={message} timeFormat={timeFormat} />
              )}
            </motion.div>
          ))}

          {session.messages.length === 0 && !session.busy && (
            <div className="py-8 text-center text-[12.5px] text-muted-fg">
              {t('chat.noMessages')}
            </div>
          )}

          {showWorking && (
            <div className="flex items-center gap-2.5 rounded-[var(--radius-control)] border border-line bg-muted px-3 py-2.5">
              <LoaderCircle size={13} className="animate-spin text-muted-fg" />
              <span className="text-[12.5px] text-secondary">{t('chat.working')}</span>
            </div>
          )}

          {pendingPermissions.map((request) => (
            <PermissionCard
              key={request.id}
              request={request}
              onReply={(decision) => void replyPermission(request.id, decision)}
            />
          ))}
        </div>
      )}
    </div>
  )
}