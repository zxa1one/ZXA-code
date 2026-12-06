import { useEffect, useLayoutEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import type { ChatSession } from '../types'
import { useAppStore } from '../store/useAppStore'
import { ChatThread } from './ChatThread'
import { ContextRemaining } from './chat/ContextRemaining'
import { Composer } from './Composer'
import { NewChatHero } from './NewChatHero'

function ScrollingThread({ session }: { session: ChatSession }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const followBottom = useRef(true)
  const activityToggle = useRef<HTMLButtonElement | null>(null)
  const latestMessageId = session.messages.at(-1)?.id

  useLayoutEffect(() => { activityToggle.current = null }, [latestMessageId])

  useLayoutEffect(() => {
    const container = scrollRef.current
    const content = contentRef.current
    if (!container || !content) return
    followBottom.current = true
    const follow = () => {
      if (followBottom.current && activityToggle.current?.getAttribute('aria-expanded') !== 'true') {
        container.scrollTop = container.scrollHeight
      }
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(content)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  return (
    <motion.div
      ref={scrollRef}
      initial={{ opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="min-h-0 flex-1 overflow-y-auto"
      onClickCapture={(event) => {
        if (!(event.target instanceof Element)) return
        const toggle = event.target.closest<HTMLButtonElement>('button[data-turn-activity]')
        if (toggle) activityToggle.current = toggle
      }}
      onScroll={(event) => {
        const container = event.currentTarget
        followBottom.current = container.scrollHeight - container.scrollTop - container.clientHeight < 72
      }}
    >
      <div ref={contentRef}><ChatThread session={session} /></div>
    </motion.div>
  )
}

export function Workspace() {
  const { t } = useI18n()
  const activeSessionId = useAppStore((state) => state.activeSessionId)
  const activeSession = useAppStore((state) =>
    state.activeSessionId
      ? state.sessions.find((session) => session.id === state.activeSessionId) ?? null
      : null,
  )
  const editingQueue = useAppStore((state) => Boolean(state.activeSessionId && state.draftEdits[state.activeSessionId]?.queueId))
  const isNewChat = activeSessionId === null

  useEffect(() => {
    const copyAnswer = (event: ClipboardEvent) => {
      const selection = window.getSelection()
      if (!event.clipboardData || !selection?.rangeCount || selection.isCollapsed) return
      const ancestor = selection.getRangeAt(0).commonAncestorContainer
      const element = ancestor instanceof Element ? ancestor : ancestor.parentElement
      if (!element?.closest('[data-answer-copy]')) return
      event.clipboardData.setData('text/plain', selection.toString())
      event.preventDefault()
    }
    document.addEventListener('copy', copyAnswer, true)
    return () => document.removeEventListener('copy', copyAnswer, true)
  }, [])

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      <div className="workspace-ambient pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <AnimatePresence initial={false} mode="wait">
          {activeSession && (
            <ScrollingThread key={activeSession.id} session={activeSession} />
          )}
        </AnimatePresence>

        <div
          className={cn(
            'relative z-20 flex w-full flex-col items-center px-5 sm:px-8',
            isNewChat ? 'flex-1 justify-center py-10' : 'shrink-0 pb-3 pt-2',
          )}
        >
          {!isNewChat && (
            <div
              className="pointer-events-none absolute inset-x-0 -top-10 h-10 bg-gradient-to-t from-canvas to-transparent"
              aria-hidden="true"
            />
          )}

          <div className="w-full max-w-[var(--chat-max-width)]">
            <AnimatePresence initial={false} mode="popLayout">
              {isNewChat && (
                <motion.div
                  key="new-chat-hero"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -5 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <NewChatHero />
                </motion.div>
              )}
            </AnimatePresence>

            <motion.div
              layoutId="main-composer"
              layout="position"
              transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            >
              <Composer />
            </motion.div>

            <div className="flex min-h-[19px] flex-wrap items-center justify-center gap-y-0.5 pt-2 text-center text-[12.5px] tracking-[0.01em] text-muted-fg">
              <span>
                <span className="font-mono text-[12px]">Enter</span> {t(editingQueue ? 'composer.saveQueued' : activeSession?.busy ? 'composer.queueSend' : 'workspace.send')}
              </span>
              <span className="mx-2 text-ghost">·</span>
              <span>
                <span className="font-mono text-[12px]">Shift + Enter</span> {t('workspace.newline')}
              </span>
              <span className="mx-2 text-ghost">·</span>
              <span>
                <span className="font-mono text-[12.5px]">@</span> {t('workspace.referenceFile')}
              </span>
              <ContextRemaining messages={activeSession?.messages} />
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
