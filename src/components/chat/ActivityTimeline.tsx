import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Brain, ChevronDown, FileDiff, Search, Terminal, Wrench } from 'lucide-react'
import type { ChatMessagePart, ToolActivity, ToolMessagePart } from '../../../electron/engine/contracts'
import { useI18n } from '../../i18n/useI18n'
import type { MessageKey } from '../../i18n/translations'
import { cn } from '../../lib/cn'
import { fileName } from '../../lib/composer'
import { floatingSpring } from '../../lib/motion'
import { getEngine } from '../../services/zEngine'
import { useAppStore } from '../../store/useAppStore'
import { MotionButton } from '../ui/MotionButton'

type Explore = ToolMessagePart & Extract<ToolActivity, { category: 'explore' }>
type Command = ToolMessagePart & Extract<ToolActivity, { category: 'command' }>
type Edit = ToolMessagePart & Extract<ToolActivity, { category: 'edit' }>
type Reasoning = Extract<ChatMessagePart, { type: 'reasoning' }>
type Exploration = { id: string; type: 'explore-group'; steps: Array<Explore | Reasoning> }
type Translator = ReturnType<typeof useI18n>['t']

export function elapsedText(ms: number, language: string, t: Translator) {
  const seconds = ms / 1000
  if (seconds >= 60) {
    const rounded = Math.floor(seconds)
    return t('chat.elapsedMinutes', { minutes: Math.floor(rounded / 60), seconds: rounded % 60 })
  }
  return t('chat.elapsedSeconds', {
    value: new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(seconds),
  })
}

const timelineRow = 'flex min-h-7 w-full min-w-0 items-center gap-2 rounded-[var(--radius-control)] px-1.5 py-1 text-left text-[12.5px] leading-5 text-muted-fg'
const logSurface = 'max-h-64 overflow-auto rounded-[var(--radius-control)] border border-line bg-[var(--chat-log-surface)]'
const logText = 'min-w-max px-2.5 py-2 font-mono text-[12px] leading-[1.55] text-secondary'

function Expand({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  const reduced = useAppStore((state) => state.preferences.motionPreference === 'reduced')
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={reduced ? { duration: 0 } : floatingSpring}
          className={cn('overflow-hidden', className)}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Disclosure({
  open, onToggle, children, tone,
}: {
  open: boolean
  onToggle: () => void
  children: ReactNode
  tone?: 'active'
}) {
  return (
    <MotionButton type="button" whileHover={{}} whileTap={{ scale: 0.995 }}
      aria-expanded={open} onClick={onToggle}
      className={cn(timelineRow, 'hover:bg-soft hover:text-primary', tone === 'active' && 'text-secondary')}>
      {children}
      <ChevronDown size={12} aria-hidden="true" className={cn('ml-auto shrink-0 opacity-70 transition-transform', open && 'rotate-180')} />
    </MotionButton>
  )
}

export function DiffPreview({ diff }: { diff: string }) {
  const { t } = useI18n()
  const lines = diff.replace(/^={6,}\n/, '').replace(/\n$/, '').split('\n')
  const hunk = lines.findIndex((line) => line.startsWith('@@ '))
  const row = (index: number) => {
    const line = lines[index]
    const changed = hunk >= 0 && index > hunk && line
    const addition = Boolean(changed && line.startsWith('+'))
    const deletion = Boolean(changed && line.startsWith('-'))
    return (
      <span key={index} className={cn(
        'block min-w-max px-2.5',
        addition ? 'bg-[var(--chat-added-bg)] text-[var(--chat-added)]'
          : deletion ? 'bg-[var(--chat-removed-bg)] text-[var(--chat-removed)]' : 'text-muted-fg',
      )}>
        {line || ' '}
      </span>
    )
  }
  return (
    <pre tabIndex={0} aria-label={t('chat.diff')} className="max-h-[320px] overflow-auto whitespace-pre py-1.5 font-mono text-[12px] leading-[1.6]">
      {lines.length <= 600 ? lines.map((_, index) => row(index)) : (
        <>
          {lines.slice(0, 300).map((_, index) => row(index))}
          <span className="block px-2.5 text-muted-fg">{t('chat.diffOmitted')}</span>
          {lines.slice(-300).map((_, index) => row(lines.length - 300 + index))}
        </>
      )}
    </pre>
  )
}

export function ReasoningStep({ part }: { part: Reasoning }) {
  const [expanded, setExpanded] = useState(false)
  const { t, language } = useI18n()
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = contentRef.current
    if (element && !part.complete) element.scrollTop = element.scrollHeight
  }, [part.complete, part.text])

  return (
    <div>
      {part.complete ? (
        <Disclosure open={expanded} onToggle={() => setExpanded((open) => !open)}>
          <Brain size={13} className="shrink-0" aria-hidden="true" />
          <span>{part.reasoningDurationMs === undefined
            ? t('chat.thinking')
            : t('chat.reasoningDone', { duration: elapsedText(part.reasoningDurationMs, language, t) })}</span>
        </Disclosure>
      ) : (
        <div className={timelineRow}>
          <Brain size={13} className="shrink-0 animate-soft-pulse" aria-hidden="true" />
          <span>{t('chat.thinkingNow')}</span>
        </div>
      )}
      <Expand open={!part.complete || expanded}>
        <div ref={contentRef}
          className="ml-3.5 mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap border-l border-line-strong py-0.5 pl-3 text-[13px] italic leading-relaxed text-muted-fg [overflow-wrap:anywhere]">
          {part.text}
        </div>
      </Expand>
    </div>
  )
}

export function normalizeTimelineTool(part: ToolMessagePart, directory: string): ToolMessagePart {
  if (part.category) return part
  let input: Record<string, unknown> = {}
  try {
    input = typeof part.input === 'string' ? JSON.parse(part.input) ?? {} : part.input ?? {}
  } catch {
    // Older turns may contain malformed tool arguments.
  }
  const targetPath = typeof input.path === 'string' ? input.path : '.'
  switch (part.name) {
    case 'read_file': return { ...part, category: 'explore', kind: 'read', targetPath }
    case 'list_dir': return { ...part, category: 'explore', kind: 'list', targetPath }
    case 'search_text': return { ...part, category: 'explore', kind: 'search', targetPath, query: typeof input.query === 'string' ? input.query : undefined }
    case 'write_file':
    case 'edit_file': return { ...part, category: 'edit', filePath: targetPath }
    case 'run_command': return { ...part, category: 'command', command: typeof input.command === 'string' ? input.command : '', cwd: directory }
    default: return part
  }
}

export function timelineParts(parts: ChatMessagePart[], directory: string) {
  const steps: Array<ChatMessagePart | Exploration> = []
  for (const part of parts) {
    const step = part.type === 'tool' ? normalizeTimelineTool(part, directory) : part
    if (step.type === 'tool' && step.category === 'explore') {
      let preceding = steps.length - 1
      const thoughts: Reasoning[] = []
      while (preceding >= 0) {
        const candidate = steps[preceding]
        if (candidate.type !== 'reasoning' || !candidate.complete) break
        thoughts.unshift(candidate)
        preceding--
      }
      const group = steps[preceding]
      if (group?.type === 'explore-group') {
        // Keep short reasoning between consecutive read-only rounds in the
        // group. Standalone reasoning remains visible until it completes.
        steps.length = preceding + 1
        group.steps.push(...thoughts, step)
      } else {
        steps.push({ id: step.id, type: 'explore-group', steps: [step] })
      }
    } else {
      steps.push(step)
    }
  }
  return steps
}

function explorationLabel(tool: Explore, t: Translator, short = false) {
  const name = short ? fileName(tool.targetPath) : tool.targetPath
  if (tool.kind === 'search') return t('chat.exploreSearch', { name: tool.query || name })
  return t(tool.kind === 'read' ? 'chat.exploreRead' : 'chat.exploreList', { name })
}

const runningTool = (part: ToolMessagePart) => part.status === 'running' || part.status === 'streaming'

export function ExploreStep({ steps, active }: { steps: Exploration['steps']; active: boolean }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const tools = steps.filter((step): step is Explore => step.type === 'tool')
  const running = tools.findLast(runningTool)
  const latest = running ?? tools.at(-1)!
  const done = tools.filter((part) => part.status === 'completed')
  const paths = new Set(done.filter((tool) => tool.kind === 'read').map((tool) => tool.targetPath))
  const directories = new Set(done.filter((tool) => tool.kind === 'list').map((tool) => tool.targetPath))
  const searches = done.filter((tool) => tool.kind === 'search').length
  const failures = tools.filter((tool) => tool.status === 'error').length
  const stats = [
    paths.size && t(paths.size === 1 ? 'chat.exploreFile' : 'chat.exploreFiles', { count: paths.size }),
    searches && t(searches === 1 ? 'chat.exploreSearchOne' : 'chat.exploreSearches', { count: searches }),
    directories.size && t(directories.size === 1 ? 'chat.exploreFolder' : 'chat.exploreFolders', { count: directories.size }),
    failures && t('chat.exploreFailed', { count: failures }),
  ].filter(Boolean)
  const live = Boolean(running) || active
  return (
    <div>
      <Disclosure open={open} tone={live ? 'active' : undefined} onToggle={() => setOpen(!open)}>
        <Search size={13} className={cn('shrink-0', live && 'animate-soft-pulse')} aria-hidden="true" />
        <span className="shrink-0">{live ? t('chat.exploreActive') : t('chat.exploreDone')}</span>
        <span className="truncate">
          {live ? ' · ' + explorationLabel(latest, t, true) : (stats.length ? ' ' + stats.join(' · ') : '')}
        </span>
      </Disclosure>
      <Expand open={open}>
        <ul className="ml-3.5 max-h-44 space-y-0.5 overflow-auto border-l border-line-strong py-0.5 pl-3 text-[12px] leading-5 text-muted-fg">
          {steps.map((step) => step.type === 'reasoning' ? (
            <li key={step.id}><ReasoningStep part={step} /></li>
          ) : (
            <li key={step.id}>
              <span className="font-mono text-secondary [overflow-wrap:anywhere]">{explorationLabel(step, t)}</span>
              {step.kind === 'search' && step.targetPath !== '.' && (
                <span className="ml-2 font-mono [overflow-wrap:anywhere]">{step.targetPath}</span>
              )}
              {step.error && <span className="block text-warning">{step.error}</span>}
            </li>
          ))}
        </ul>
      </Expand>
    </div>
  )
}

function EditStep({ part }: { part: Edit }) {
  const [open, setOpen] = useState(false)
  const { t } = useI18n()
  return (
    <div>
      <Disclosure open={open} onToggle={() => setOpen(!open)} tone={runningTool(part) ? 'active' : undefined}>
        <FileDiff size={13} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate font-mono text-secondary" title={part.filePath}>{part.filePath}</span>
        {part.additions !== undefined && (
          <span className="flex shrink-0 gap-1.5 font-mono text-[12px] tabular-nums" aria-label={t('chat.diff')}>
            <span className="text-[var(--chat-added)]">+{part.additions}</span>
            <span className="text-[var(--chat-removed)]">-{part.deletions ?? 0}</span>
          </span>
        )}
        {part.error && <span className="shrink-0 text-warning">{t('chat.tool.failed')}</span>}
      </Disclosure>
      <Expand open={open}>
        <div className="ml-5 mt-1">
          {part.diff ? <div className={logSurface}><DiffPreview diff={part.diff} /></div> : (
            <div className="pb-1 text-[12px] text-muted-fg [overflow-wrap:anywhere]">
              {part.error ?? part.content ?? t('chat.tool.running')}
            </div>
          )}
        </div>
      </Expand>
    </div>
  )
}

function printableOutput(text: string) {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function CommandStep({ part, sessionId, turnId }: { part: Command; sessionId: string; turnId: string }) {
  const [open, setOpen] = useState(false)
  const { t, language } = useI18n()
  const [log, setLog] = useState<{ text: string; truncated: boolean }>()
  const [logError, setLogError] = useState(false)
  const running = runningTool(part)
  const didFail = part.status === 'error'
  const showTail = !open && (running || didFail)
  const baseOutput = part.content === '(no output)' ? '' : part.content ?? ''
  const current = printableOutput(open ? log?.text ?? baseOutput : baseOutput)
  const output = showTail ? current.trimEnd().split('\n').slice(-7).join('\n') : current
  const outcome = part.outcome ? t(`chat.outcome.${part.outcome}` as MessageKey) : (
    running ? t('chat.tool.running') : t(didFail ? 'chat.tool.failed' : 'chat.tool.completed')
  )

  useEffect(() => {
    if (!open || !part.logAvailable) return
    let alive = true
    void getEngine().workspace.commandLog(sessionId, turnId, part.id).then((value) => {
      if (alive) setLog(value)
    }, () => { if (alive) setLogError(true) })
    return () => { alive = false }
  }, [open, part.id, part.logAvailable, sessionId, turnId])

  return (
    <div>
      <Disclosure open={open} tone={running ? 'active' : undefined} onToggle={() => setOpen(!open)}>
        <Terminal size={13} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate font-mono text-[12px] text-secondary" title={part.command || part.name}>
          <span className="text-muted-fg">$ </span>{part.command || part.name}
        </span>
        <span role="status" title={outcome} aria-label={outcome} className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          running ? 'animate-soft-pulse bg-primary' : didFail ? 'bg-[var(--chat-removed)]' : 'bg-[var(--chat-added)]',
        )} />
        {part.durationMs !== undefined && (
          <span className="shrink-0 text-[11.5px] tabular-nums">{elapsedText(part.durationMs, language, t)}</span>
        )}
        {didFail && <span className="shrink-0 text-[11.5px] text-warning">{outcome}</span>}
      </Disclosure>
      <Expand open={open || Boolean(showTail && (output || part.error))}>
        <div className="ml-5 mt-1 space-y-1">
          {open && (
            <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 pb-0.5 text-[11.5px] text-muted-fg">
              <span>{outcome}</span>
              {typeof part.exitCode === 'number' && <span>{t('chat.commandExit', { code: part.exitCode })}</span>}
              {part.cwd && <span className="min-w-0 truncate font-mono" title={part.cwd}>{t('chat.commandCwd', { path: part.cwd })}</span>}
            </div>
          )}
          {(open || output) && <div className={logSurface}>
            <pre tabIndex={open ? 0 : undefined} aria-label={t('chat.commandLog')} className={logText}>
              {output || t('chat.commandNoOutput')}
            </pre>
          </div>}
          {part.error && <p className="pb-0.5 text-[12px] leading-5 text-warning">{part.error}</p>}
          {open && part.logAvailable && (log?.truncated || logError) && (
            <MotionButton type="button" onClick={() => {
              void getEngine().workspace.openCommandLog(sessionId, turnId, part.id).catch(() => setLogError(true))
            }} className="rounded-md px-1.5 py-0.5 text-[12px] text-secondary hover:bg-hover">
              {t('chat.openCommandLog')}
            </MotionButton>
          )}
          {open && logError && <p role="status" className="text-[12px] text-warning">{t('chat.commandLogFailed')}</p>}
        </div>
      </Expand>
    </div>
  )
}

export function ToolStep({ part, sessionId, turnId }: { part: ToolMessagePart; sessionId: string; turnId: string }) {
  if (part.category === 'edit') return <EditStep part={part} />
  if (part.category === 'command') return <CommandStep part={part} sessionId={sessionId} turnId={turnId} />
  return <OtherStep part={part} />
}

function OtherStep({ part }: { part: ToolMessagePart }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <Disclosure open={open} onToggle={() => setOpen(!open)}>
        <Wrench size={13} className="shrink-0" aria-hidden="true" />
        <span className="truncate font-mono">{part.name}</span>
      </Disclosure>
      <Expand open={open}>
        <pre className={cn('ml-5 whitespace-pre-wrap', logSurface, logText)}>{part.error || part.content}</pre>
      </Expand>
    </div>
  )
}
