import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUpToLine, ListOrdered, Pencil, Play, X } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { draftPreview, emptyQueue } from '../../lib/composer'
import { cn } from '../../lib/cn'
import { floatingSpring } from '../../lib/motion'
import { useAppStore } from '../../store/useAppStore'
import { MotionButton } from '../ui/MotionButton'

const iconButton = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-fg hover:bg-hover hover:text-primary disabled:opacity-30'

export function MessageQueue({ sessionId, busy }: { sessionId: string; busy: boolean }) {
  const { t } = useI18n()
  const queue = useAppStore((state) => state.queues[sessionId] ?? emptyQueue)
  const paused = useAppStore((state) => Boolean(state.pausedQueues[sessionId]))
  const editing = useAppStore((state) => state.draftEdits[sessionId])
  const prioritize = useAppStore((state) => state.prioritizeQueuedMessage)
  const edit = useAppStore((state) => state.editQueuedMessage)
  const cancel = useAppStore((state) => state.cancelQueuedMessage)
  const resume = useAppStore((state) => state.resumeQueue)

  return (
    <AnimatePresence initial={false}>
      {queue.length > 0 && (
        <motion.section
          aria-label={t('composer.queue')} initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={floatingSpring}
          className="mb-1.5 overflow-hidden rounded-[var(--radius-control)] border border-line-strong bg-[var(--chat-user-surface)]"
        >
          <div className="flex h-7 items-center gap-1.5 px-2.5 text-[11.5px] text-muted-fg">
            <ListOrdered size={13} aria-hidden="true" />
            <span>{t(paused ? 'composer.queuePaused' : 'composer.queue')}</span>
            {queue.length > 1 && <span className="opacity-80 tabular-nums">{queue.length}</span>}
            {paused && (
              <MotionButton type="button" onClick={() => resume(sessionId)} disabled={busy || editing?.queueId === queue[0].id}
                className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 text-secondary hover:bg-hover disabled:opacity-40">
                <Play size={11} /> {t('composer.queueResume')}
              </MotionButton>
            )}
          </div>
          <ol className="max-h-28 overflow-y-auto border-t border-line">
            {queue.map((entry, index) => (
              <li key={entry.id} className={cn('flex h-7 items-center gap-0.5 px-2.5', index > 0 && 'border-t border-line')}>
                <span className="min-w-0 flex-1 truncate pr-1 text-[12px] text-secondary" title={entry.error || draftPreview(entry.draft)}>
                  {draftPreview(entry.draft)}
                </span>
                {entry.error && <span className="shrink-0 text-[11.5px] text-warning" title={entry.error}>{t('composer.queueRetry')}</span>}
                {index > 0 && (
                  <MotionButton type="button" title={t('composer.queueNext')} aria-label={t('composer.queueNext')}
                    onClick={() => prioritize(sessionId, entry.id)} className={iconButton}>
                    <ArrowUpToLine size={12} />
                  </MotionButton>
                )}
                <MotionButton type="button" title={t('composer.queueEdit')} aria-label={t('composer.queueEdit')}
                  onClick={() => edit(sessionId, entry.id)} disabled={Boolean(editing)} className={iconButton}>
                  <Pencil size={12} />
                </MotionButton>
                <MotionButton type="button" title={t('composer.queueCancel')} aria-label={t('composer.queueCancel')}
                  onClick={() => cancel(sessionId, entry.id)} className={iconButton}>
                  <X size={13} />
                </MotionButton>
              </li>
            ))}
          </ol>
        </motion.section>
      )}
    </AnimatePresence>
  )
}
