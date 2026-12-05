import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import { useAppStore } from '../store/useAppStore'
import { ChatThread } from './ChatThread'
import { Composer } from './Composer'
import { NewChatHero } from './NewChatHero'

export function Workspace() {
  const { t } = useI18n()
  const activeSessionId = useAppStore((state) => state.activeSessionId)
  const activeSession = useAppStore((state) =>
    state.activeSessionId
      ? state.sessions.find((session) => session.id === state.activeSessionId) ?? null
      : null,
  )
  const messagesLoading = useAppStore((state) => state.messagesLoading)
  const scrollRef = useRef<HTMLDivElement>(null)
  const isNewChat = activeSessionId === null

  const activityLength =
    activeSession?.messages.reduce((total, message) => {
      const partsLength = (message.parts ?? []).reduce((partTotal, part) => {
        if (part.type === 'text' || part.type === 'reasoning') {
          return partTotal + part.text.length
        }
        if (part.type === 'tool') {
          const inputLength = typeof part.input === 'string' ? part.input.length : 0
          return partTotal + inputLength + (part.content?.length ?? 0) + (part.error?.length ?? 0)
        }
        return partTotal + part.message.length
      }, 0)
      return total + message.content.length + partsLength
    }, 0) ?? 0

  useEffect(() => {
    const container = scrollRef.current
    if (!container || !activeSession) return
    container.scrollTop = container.scrollHeight
  }, [activeSession, activityLength, messagesLoading])

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      <div className="workspace-ambient pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {activeSession && (
          <motion.div
            ref={scrollRef}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            <ChatThread session={activeSession} />
          </motion.div>
        )}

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

            <div className="flex h-[19px] items-center justify-center pt-2 text-center text-[12.5px] tracking-[0.01em] text-muted-fg">
              <span>
                <span className="font-mono text-[12.5px]">↵</span> {t('workspace.send')}
              </span>
              <span className="mx-2 text-ghost">·</span>
              <span>
                <span className="font-mono text-[12.5px]">⇧↵</span> {t('workspace.newline')}
              </span>
              <span className="mx-2 text-ghost">·</span>
              <span>
                <span className="font-mono text-[12.5px]">@</span> {t('workspace.referenceFile')}
              </span>
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}