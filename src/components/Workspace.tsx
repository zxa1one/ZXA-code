import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Upload } from 'lucide-react'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import type { ChatSession } from '../types'
import { useAppStore } from '../store/useAppStore'
import { ChatThread } from './ChatThread'
import { ContextRemaining } from './chat/ContextRemaining'
import { SelectionQuotePopover } from './chat/SelectionQuotePopover'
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
  const { language, t } = useI18n()
  const [draggingFiles, setDraggingFiles] = useState(false)
  const dragDepth = useRef(0)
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
    <main
      className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
      onDragEnter={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        dragDepth.current += 1
        setDraggingFiles(true)
      }}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDraggingFiles(false)
      }}
      onDrop={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        dragDepth.current = 0
        setDraggingFiles(false)
        const files = Array.from(event.dataTransfer.files ?? [])
        if (files.length) {
          window.dispatchEvent(new CustomEvent('zcode:composer-files', { detail: { files } }))
        }
      }}
    >
      <div className="workspace-ambient pointer-events-none absolute inset-0" aria-hidden="true" />
      <SelectionQuotePopover />
      <AnimatePresence>
        {draggingFiles && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-[16px] border-2 border-dashed border-accent-primary/70 bg-canvas/85 backdrop-blur-[2px]"
          >
            <div className="flex flex-col items-center gap-2 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-elevated text-accent-primary">
                <Upload size={20} />
              </span>
              <p className="text-[14.5px] font-medium text-primary">
                {language === 'zh-CN' ? '松开鼠标，将文件或图片添加到对话框分析' : 'Drop files or images here to analyze'}
              </p>
              <p className="text-[12.5px] text-muted-fg">
                {language === 'zh-CN' ? '支持图片、代码、文本与 PDF（最多 4 个，单个 ≤ 10MB）' : 'Supports images, code, text, and PDFs (up to 4 files, 10MB each)'}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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
