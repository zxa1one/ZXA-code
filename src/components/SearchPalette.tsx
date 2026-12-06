import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { MessageSquare, Search, SquarePen } from 'lucide-react'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import { formatRelative } from '../lib/format'
import { modKey } from '../lib/platform'
import {
  floatingAnimate,
  floatingExit,
  floatingInitial,
  floatingSpring,
} from '../lib/motion'
import { useAppStore } from '../store/useAppStore'
import type { ChatSession } from '../types'
import { Kbd } from './ui/Controls'
import { MotionButton } from './ui/MotionButton'

type SearchResult =
  | { type: 'new-chat' }
  | { type: 'session'; session: ChatSession; projectName: string }

export function SearchPalette() {
  const { language, t } = useI18n()
  const open = useAppStore((state) => state.searchOpen)
  const sessions = useAppStore((state) => state.sessions)
  const projects = useAppStore((state) => state.projects)
  const closeSearch = useAppStore((state) => state.closeSearch)
  const openSession = useAppStore((state) => state.openSession)
  const newChat = useAppStore((state) => state.newChat)

  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const results = useMemo<SearchResult[]>(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(language)
    const sortedSessions = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

    const sessionResults = sortedSessions
      .map((session) => ({
        session,
        projectName:
          projects.find((project) => project.id === session.projectId)?.name ??
          t('app.unnamedProject'),
      }))
      .filter(({ session, projectName }) => {
        if (!normalizedQuery) return true
        return (
          session.title.toLocaleLowerCase(language).includes(normalizedQuery) ||
          projectName.toLocaleLowerCase(language).includes(normalizedQuery)
        )
      })
      .map<SearchResult>(({ session, projectName }) => ({
        type: 'session',
        session,
        projectName,
      }))

    if (!normalizedQuery) {
      return [{ type: 'new-chat' }, ...sessionResults]
    }
    return sessionResults
  }, [language, projects, query, sessions, t])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  const selectResult = (result: SearchResult | undefined) => {
    if (!result) return
    if (result.type === 'new-chat') {
      newChat()
    } else {
      openSession(result.session.id)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, results.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      selectResult(results[activeIndex])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeSearch()
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[90] overflow-hidden"
        >
          <div
            className="absolute inset-0 bg-scrim backdrop-blur-[2px]"
            onClick={closeSearch}
            aria-hidden="true"
          />
          <div
            className="relative flex h-full items-start justify-center px-5 pt-[12vh]"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) closeSearch()
            }}
          >
            <motion.div
              initial={floatingInitial}
              animate={floatingAnimate}
              exit={floatingExit}
              transition={floatingSpring}
              role="dialog"
              aria-modal="true"
              aria-label={t('search.aria')}
              className="w-full max-w-[580px] origin-top overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-elevated"
            >
              <div className="flex h-[52px] items-center gap-2.5 border-b border-line px-3.5">
                <Search size={15} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={t('search.placeholder')}
                  aria-label={t('search.ariaFull')}
                  className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-primary outline-none placeholder:text-placeholder"
                />
                <Kbd>ESC</Kbd>
              </div>

              <div className="max-h-[min(52vh,410px)] overflow-y-auto p-1.5">
                {!query.trim() && (
                  <div className="px-2 pb-1 pt-1.5 text-[12.5px] font-semibold uppercase tracking-[0.13em] text-muted-fg">
                    {t('search.recent')}
                  </div>
                )}

                {results.map((result, index) => {
                  const active = index === activeIndex
                  if (result.type === 'new-chat') {
                    return (
                      <MotionButton
                        key="new-chat"
                        type="button"
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => selectResult(result)}
                        whileHover={{ scale: 1.005 }}
                        whileTap={{ scale: 0.985 }}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 py-2.5 text-left transition-colors',
                          active ? 'bg-[var(--accent-soft)]' : 'hover:bg-soft',
                        )}
                      >
                        <span className="flex h-6 w-6 items-center justify-center rounded-[6px] border border-line-strong bg-surface text-secondary">
                          <SquarePen size={12.5} strokeWidth={1.7} />
                        </span>
                        <span className="flex-1 text-[13px] text-primary">{t('app.newChat')}</span>
                        <Kbd>{`${modKey} N`}</Kbd>
                      </MotionButton>
                    )
                  }

                  return (
                    <MotionButton
                      key={result.session.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => selectResult(result)}
                      whileHover={{ scale: 1.005 }}
                      whileTap={{ scale: 0.985 }}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 py-2.5 text-left transition-colors',
                        active ? 'bg-[var(--accent-soft)]' : 'hover:bg-soft',
                      )}
                    >
                      <span className="flex h-6 w-6 items-center justify-center rounded-[6px] border border-line-strong bg-surface text-muted-fg">
                        <MessageSquare size={12.5} strokeWidth={1.7} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-primary">
                          {result.session.title}
                        </span>
                        <span className="mt-0.5 block text-[12.5px] text-muted-fg">
                          {result.projectName}
                        </span>
                      </span>
                      <span className="shrink-0 text-[12.5px] text-muted-fg">
                        {formatRelative(result.session.updatedAt, language)}
                      </span>
                      {active && (
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border border-line bg-sidebar font-mono text-[12.5px] text-secondary">
                          ↵
                        </span>
                      )}
                    </MotionButton>
                  )
                })}

                {results.length === 0 && (
                  <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-line-strong bg-surface text-muted-fg">
                      <Search size={15} strokeWidth={1.7} />
                    </div>
                    <p className="mt-3 text-[13px] text-secondary">
                      {t('search.noResults')}
                    </p>
                    <p className="mt-1 text-[12.5px] text-muted-fg">
                      {t('search.tryDifferent')}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex h-[35px] items-center gap-3 border-t border-line px-3 text-[12.5px] text-muted-fg">
                <span className="flex items-center gap-1">
                  <span className="font-mono">↑↓</span> {t('search.select')}
                </span>
                <span className="flex items-center gap-1">
                  <span className="font-mono">↵</span> {t('search.open')}
                </span>
                <span className="ml-auto flex items-center gap-1">
                  <span className="font-mono">esc</span> {t('search.close')}
                </span>
              </div>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}