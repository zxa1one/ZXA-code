import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Search } from 'lucide-react'
import { localizeSettingsNavGroups } from '../../data/settingsNavigation'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { rowMotion } from '../../lib/motion'
import { useAppStore } from '../../store/useAppStore'
import { MotionButton } from '../ui/MotionButton'

export function SettingsSidebarNav() {
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const settingsPage = useAppStore((state) => state.settingsPage)
  const setSettingsPage = useAppStore((state) => state.setSettingsPage)
  const closeSettings = useAppStore((state) => state.closeSettings)
  const { language, t } = useI18n()

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      if (event.key === '/' && !isTyping && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        searchRef.current?.focus()
      }
      if (event.key === 'Escape' && document.activeElement === searchRef.current) {
        setQuery('')
        searchRef.current?.blur()
      }
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])

  const groups = useMemo(() => localizeSettingsNavGroups(language), [language])

  const filteredGroups = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(language)
    if (!normalizedQuery) return groups
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          `${item.label} ${item.description}`
            .toLocaleLowerCase(language)
            .includes(normalizedQuery),
        ),
      }))
      .filter((group) => group.items.length > 0)
  }, [groups, language, query])

  const noResults = filteredGroups.length === 0

  return (
    <motion.div
      initial={{ x: -12, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="flex h-full w-full flex-col"
    >
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <MotionButton
          type="button"
          onClick={closeSettings}
          className="flex h-7 items-center gap-1.5 rounded-[6px] px-1.5 text-[13.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
        >
          <ArrowLeft size={12.5} strokeWidth={1.8} />
          {t('common.back')}
        </MotionButton>
        <span className="font-mono text-[12.5px] uppercase tracking-[0.12em] text-muted-fg">
          {t('common.settings')}
        </span>
      </div>

      <div className="px-2.5">
        <div className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 transition-colors focus-within:border-line-focus">
          <Search size={14} strokeWidth={1.8} className="shrink-0 text-muted-fg" />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('settings.searchPlaceholder')}
            aria-label={t('settings.searchAria')}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-primary outline-none placeholder:text-placeholder"
          />
          {query && (
            <MotionButton
              type="button"
              onClick={() => setQuery('')}
              className="font-mono text-[12.5px] text-muted-fg hover:text-secondary"
              aria-label={t('settings.clearSearch')}
            >
              esc
            </MotionButton>
          )}
        </div>
      </div>

      <nav className="mt-3 min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {filteredGroups.map((group) => (
          <div key={group.label} className="mb-3">
            <div className="px-2 pb-1.5 pt-2 text-[12.5px] font-semibold uppercase tracking-[0.13em] text-muted-fg">
              {group.label}
            </div>
            <div className="space-y-px">
              {group.items.map((item) => {
                const Icon = item.icon
                const active = item.id === settingsPage
                return (
                  <MotionButton
                    key={item.id}
                    type="button"
                    onClick={() => setSettingsPage(item.id)}
                    title={item.description}
                    {...rowMotion}
                    className={cn(
                      'relative flex h-9 w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-left text-[14px] transition-colors',
                      active
                        ? 'text-primary'
                        : 'text-secondary hover:bg-soft hover:text-primary',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="settings-nav-active"
                        transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                        className="absolute inset-0 rounded-[var(--radius-control)] bg-[var(--accent-soft)]"
                      />
                    )}
                    <Icon
                      size={14}
                      strokeWidth={1.7}
                      className={cn(
                        'relative z-10 shrink-0',
                        active ? 'text-primary' : 'text-muted-fg',
                      )}
                    />
                    <span className="relative z-10 truncate">{item.label}</span>
                  </MotionButton>
                )
              })}
            </div>
          </div>
        ))}

        {noResults && (
          <div className="px-2 py-8 text-center text-[12.5px] leading-5 text-muted-fg">
            {t('settings.noResults')}
          </div>
        )}
      </nav>

    </motion.div>
  )
}