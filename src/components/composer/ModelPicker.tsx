import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, Info, LoaderCircle, Search, X } from 'lucide-react'
import type { MessageKey } from '../../i18n/translations'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { floatingSpring, rowMotion } from '../../lib/motion'
import { resolveThinkingForModel, thinkingLabel } from '../../lib/thinkingOptions'
import { useAppStore } from '../../store/useAppStore'
import type { ModelOption, ModelProviderId, ThinkingOption } from '../../types'
import { ProviderIcon } from '../icons/ProviderIcons'
import { Popover } from '../ui/Popover'
import { MotionButton } from '../ui/MotionButton'

type ProviderView = 'favorites' | ModelProviderId

const providerCopy: Record<
  ModelProviderId,
  { nameKey: MessageKey; descriptionKey: MessageKey }
> = {
  aliyun: {
    nameKey: 'modelPicker.provider.aliyun.name',
    descriptionKey: 'modelPicker.provider.aliyun.description',
  },
  deepseek: {
    nameKey: 'modelPicker.provider.deepseek.name',
    descriptionKey: 'modelPicker.provider.deepseek.description',
  },
  zhipu: {
    nameKey: 'modelPicker.provider.zhipu.name',
    descriptionKey: 'modelPicker.provider.zhipu.description',
  },
  kimi: {
    nameKey: 'modelPicker.provider.kimi.name',
    descriptionKey: 'modelPicker.provider.kimi.description',
  },
  minimax: {
    nameKey: 'modelPicker.provider.minimax.name',
    descriptionKey: 'modelPicker.provider.minimax.description',
  },
  openai: {
    nameKey: 'modelPicker.provider.openai.name',
    descriptionKey: 'modelPicker.provider.openai.description',
  },
  anthropic: {
    nameKey: 'modelPicker.provider.anthropic.name',
    descriptionKey: 'modelPicker.provider.anthropic.description',
  },
  google: {
    nameKey: 'modelPicker.provider.google.name',
    descriptionKey: 'modelPicker.provider.google.description',
  },
  custom: {
    nameKey: 'modelPicker.provider.custom.name',
    descriptionKey: 'modelPicker.provider.custom.description',
  },
}

const providerOrder: ModelProviderId[] = [
  'deepseek',
  'aliyun',
  'zhipu',
  'kimi',
  'minimax',
  'openai',
  'anthropic',
  'google',
  'custom',
]

function compactNumber(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`
  return String(value)
}

function ThinkingLevelControl({
  model,
  options,
  selectedId,
  onSelect,
  openAbove,
}: {
  model: ModelOption
  options: ThinkingOption[]
  selectedId: string
  onSelect: (level: string) => void
  openAbove: boolean
}) {
  const { language, t } = useI18n()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [coordinates, setCoordinates] = useState<{
    left: number
    top?: number
    bottom?: number
  } | null>(null)
  const selected = options.find((option) => option.id === selectedId) ?? options[0]

  useLayoutEffect(() => {
    if (!open) {
      setCoordinates(null)
      return
    }
    const compute = () => {
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const width = 156
      const left = Math.max(
        8,
        Math.min(rect.right - width, window.innerWidth - width - 8),
      )
      if (openAbove) {
        setCoordinates({
          left,
          bottom: window.innerHeight - rect.top + 6,
        })
      } else {
        setCoordinates({
          left,
          top: rect.bottom + 6,
        })
      }
    }
    compute()
    window.addEventListener('resize', compute)
    document.addEventListener('scroll', compute, true)
    return () => {
      window.removeEventListener('resize', compute)
      document.removeEventListener('scroll', compute, true)
    }
  }, [open, openAbove])

  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [open])

  if (options.length === 0) {
    return <span className="text-[13.5px] text-muted-fg">—</span>
  }

  return (
    <>
      <MotionButton
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={t('modelPicker.chooseThinkingFor', { model: model.name })}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('modelPicker.chooseThinking')}
        className={cn(
          'flex h-7 items-center gap-1 rounded-[var(--radius-control)] border px-2 text-[13.5px] font-medium transition-colors',
          open
            ? 'border-line-focus bg-elevated text-primary'
            : 'border-line-strong bg-elevated text-secondary hover:bg-hover hover:text-primary',
        )}
      >
        {thinkingLabel(selected, language) || t('modelPicker.default')}
        <ChevronDown size={10} strokeWidth={1.9} className="text-muted-fg" />
      </MotionButton>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <>
                <div
                  className="fixed inset-0 z-[92]"
                  aria-hidden="true"
                  onMouseDown={() => setOpen(false)}
                />
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={floatingSpring}
                  style={{
                    left: coordinates?.left ?? 0,
                    top: coordinates?.top,
                    bottom: coordinates?.bottom,
                    visibility: coordinates ? 'visible' : 'hidden',
                  }}
                  role="menu"
                  className={cn(
                    'fixed z-[93] w-[156px] rounded-[var(--radius-card)] border border-line-strong bg-elevated p-1.5 shadow-[var(--shadow-popover)]',
                    openAbove ? 'origin-bottom-right' : 'origin-top-right',
                  )}
                >
                  {options.map((level) => (
                    <MotionButton
                      key={level.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={level.id === selectedId}
                      onClick={() => {
                        onSelect(level.id)
                        setOpen(false)
                      }}
                      className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                    >
                      <span className="flex-1 text-left">{thinkingLabel(level, language)}</span>
                      {level.id === model.defaultThinkingId && (
                        <span className="rounded-[4px] border border-line px-1.5 py-px text-[12.5px] text-muted-fg">
                          {t('modelPicker.default')}
                        </span>
                      )}
                      {level.id === selectedId && (
                        <Check size={12} strokeWidth={2.2} className="text-primary" />
                      )}
                    </MotionButton>
                  ))}
                </motion.div>
              </>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  )
}

export function ModelPicker() {
  const { language, t } = useI18n()
  const [open, setOpen] = useState(false)
  const [activeProvider, setActiveProvider] = useState<ProviderView>('aliyun')
  const [query, setQuery] = useState('')
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const providerBarRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)

  const allModels = useAppStore((state) => state.models)
  const hiddenModelIds = useAppStore((state) => state.preferences.hiddenModelIds)
  const disabledProviderIds = useAppStore(
    (state) => state.preferences.disabledProviderIds,
  )
  const models = useMemo(
    () =>
      allModels.filter(
        (model) =>
          !hiddenModelIds.includes(model.id) &&
          !disabledProviderIds.includes(model.providerID),
      ),
    [allModels, disabledProviderIds, hiddenModelIds],
  )
  const modelsLoading = useAppStore((state) => state.modelsLoading)
  const selectedModelId = useAppStore((state) => state.selectedModelId)
  const selectedThinkingLevel = useAppStore((state) => state.selectedThinkingLevel)
  const preferences = useAppStore((state) => state.preferences)
  const favoriteModelIds = useAppStore((state) => state.favoriteModelIds)
  const setSelectedModel = useAppStore((state) => state.setSelectedModel)
  const setSelectedThinkingLevel = useAppStore(
    (state) => state.setSelectedThinkingLevel,
  )
  const toggleFavoriteModel = useAppStore((state) => state.toggleFavoriteModel)

  const selectedModel = models.find((model) => model.id === selectedModelId)

  const describeModel = (model: ModelOption) => {
    const items: string[] = []
    if (model.contextLimit) {
      items.push(t('modelPicker.context', { value: compactNumber(model.contextLimit) }))
    }
    if (model.supportsTools) items.push(t('modelPicker.tools'))
    if (model.supportsImages) items.push(t('modelPicker.images'))
    if (model.category === 'custom') items.push(model.providerID)
    return items.join(' · ') || t('modelPicker.localModel')
  }

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setActiveProvider(selectedModel?.category ?? 'aliyun')
      setQuery('')
      setHoveredModelId(null)
      const frame = window.requestAnimationFrame(() => inputRef.current?.focus())
      wasOpenRef.current = true
      return () => window.cancelAnimationFrame(frame)
    }
    if (!open) wasOpenRef.current = false
  }, [open, selectedModel?.category])

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => {
      const container = providerBarRef.current
      const button = container?.querySelector<HTMLElement>(
        `[data-provider="${activeProvider}"]`,
      )
      if (!container || !button) return
      const top = button.offsetTop
      const bottom = top + button.offsetHeight
      if (top < container.scrollTop) {
        container.scrollTop = Math.max(0, top - 4)
      } else if (bottom > container.scrollTop + container.clientHeight) {
        container.scrollTop = bottom - container.clientHeight + 4
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeProvider, open])

  const providerModels = useMemo(() => {
    if (activeProvider === 'favorites') {
      return models.filter((model) => favoriteModelIds.includes(model.id))
    }
    return models.filter((model) => model.category === activeProvider)
  }, [activeProvider, favoriteModelIds, models])

  const filteredModels = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(language)
    if (!normalizedQuery) return providerModels
    return providerModels.filter((model) =>
      `${model.name} ${describeModel(model)} ${model.provider}`
        .toLocaleLowerCase(language)
        .includes(normalizedQuery),
    )
  }, [language, providerModels, query, t])

  const activeProviderMeta =
    activeProvider === 'favorites'
      ? {
          name: t('modelPicker.favorites'),
          description: t('modelPicker.favoritesDesc'),
        }
      : {
          name: t(providerCopy[activeProvider].nameKey),
          description: t(providerCopy[activeProvider].descriptionKey),
        }

  const hoveredModel = models.find((model) => model.id === hoveredModelId)
  const footerModel = hoveredModel ?? selectedModel ?? filteredModels[0]

  const switchProvider = (provider: ProviderView) => {
    setActiveProvider(provider)
    setQuery('')
    setHoveredModelId(null)
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }

  const setThinkingForModel = (model: ModelOption, level: string) => {
    if (model.id !== selectedModelId) setSelectedModel(model.id)
    setSelectedThinkingLevel(level)
  }

  return (
    <div className="relative">
      <MotionButton
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-secondary transition-colors hover:bg-hover hover:text-primary"
        aria-label={t('modelPicker.chooseModel')}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('modelPicker.chooseModel')}
      >
        {modelsLoading ? (
          <LoaderCircle size={14} className="animate-spin text-muted-fg" />
        ) : (
          <ProviderIcon
            provider={selectedModel?.category ?? 'custom'}
            size={16}
            className="text-muted-fg"
          />
        )}
        <span className="max-w-[170px] truncate text-[14px] font-medium">
          {selectedModel?.name ?? t('modelPicker.chooseModel')}
        </span>
        <ChevronDown size={11} strokeWidth={1.9} className="text-muted-fg" />
      </MotionButton>

      <Popover
        open={open}
        onClose={() => setOpen(false)}
        side="top"
        originClassName="origin-bottom-left"
        padded={false}
        className="w-[480px]"
      >
        <div className="flex h-[50px] items-center gap-2.5 border-b border-line px-4">
          <Search size={15} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setHoveredModelId(null)
            }}
            placeholder={t('modelPicker.searchModels')}
            aria-label={t('modelPicker.searchModels')}
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-primary outline-none placeholder:text-placeholder"
          />
          {query && (
            <MotionButton
              type="button"
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
              aria-label={t('modelPicker.clearSearch')}
              className="flex h-6 w-6 items-center justify-center rounded-[5px] text-muted-fg hover:bg-hover hover:text-primary"
            >
              <X size={12} />
            </MotionButton>
          )}
        </div>

        <div className="flex h-[322px]">
          <div
            ref={providerBarRef}
            className="flex w-[58px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-line px-2 py-2"
          >
            <MotionButton
              type="button"
              data-provider="favorites"
              onClick={() => switchProvider('favorites')}
              aria-label={t('modelPicker.favorites')}
              aria-pressed={activeProvider === 'favorites'}
              title={t('modelPicker.favorites')}
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-secondary transition-colors hover:text-primary"
            >
              {activeProvider === 'favorites' && (
                <motion.span
                  layoutId="provider-pill"
                  transition={floatingSpring}
                  className="absolute inset-0 rounded-[var(--radius-control)] border border-line-strong bg-hover"
                />
              )}
              <span className={cn('relative z-10', activeProvider === 'favorites' && 'text-primary')}>
                <ProviderIcon provider="favorites" size={18} filled={activeProvider === 'favorites'} />
              </span>
            </MotionButton>

            {providerOrder.map((id) => {
              const active = activeProvider === id
              const label = t(providerCopy[id].nameKey)
              return (
                <MotionButton
                  key={id}
                  type="button"
                  data-provider={id}
                  onClick={() => switchProvider(id)}
                  aria-label={label}
                  aria-pressed={active}
                  title={label}
                  className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-secondary transition-colors hover:text-primary"
                >
                  {active && (
                    <motion.span
                      layoutId="provider-pill"
                      transition={floatingSpring}
                      className="absolute inset-0 rounded-[var(--radius-control)] border border-line-strong bg-hover"
                    />
                  )}
                  <span className={cn('relative z-10', active && 'text-primary')}>
                    <ProviderIcon provider={id} size={18} />
                  </span>
                </MotionButton>
              )
            })}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between px-3 pb-1.5 pt-3">
              <span className="truncate text-[13.5px] font-medium tracking-[0.02em] text-muted-fg">
                {activeProviderMeta?.name}
              </span>
              <span className="shrink-0 font-mono text-[13px] text-muted-fg">
                {filteredModels.length.toString().padStart(2, '0')}
              </span>
            </div>

            <div
              className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
              onMouseLeave={() => setHoveredModelId(null)}
            >
              {filteredModels.map((model, index) => {
                const active = model.id === selectedModelId
                const hovered = hoveredModelId === model.id
                const favorite = favoriteModelIds.includes(model.id)
                const openAbove = index >= filteredModels.length - 2
                const levelId = active ? selectedThinkingLevel : resolveThinkingForModel(model, preferences)
                const level =
                  model.thinkingOptions.find((option) => option.id === levelId) ??
                  model.thinkingOptions[0]

                return (
                  <div
                    key={model.id}
                    onMouseEnter={() => setHoveredModelId(model.id)}
                    className={cn(
                      'group relative flex h-[40px] items-center gap-2 rounded-[var(--radius-control)] px-2 transition-colors',
                      active ? 'bg-[var(--accent-soft)]' : hovered ? 'bg-soft' : 'hover:bg-soft',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="model-picker-active"
                        transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                        className="absolute bottom-1.5 left-0 top-1.5 w-[2px] rounded-full bg-accent"
                      />
                    )}
                    <ProviderIcon
                      provider={model.category}
                      size={16}
                      className={cn(
                        'shrink-0',
                        active ? 'text-primary' : 'text-muted-fg',
                      )}
                    />

                    <MotionButton
                      type="button"
                      onClick={() => setSelectedModel(model.id)}
                      {...rowMotion}
                      className="min-w-0 flex-1 truncate text-left text-[14px] font-medium text-primary"
                    >
                      {model.name}
                    </MotionButton>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {active || hovered ? (
                        <ThinkingLevelControl
                          key={`${model.id}-${activeProvider}-${query}`}
                          model={model}
                          options={model.thinkingOptions}
                          selectedId={level?.id ?? ''}
                          onSelect={(next) => setThinkingForModel(model, next)}
                          openAbove={openAbove}
                        />
                      ) : (
                        <span className="text-[13.5px] text-muted-fg">
                          {thinkingLabel(level, language) || '—'}
                        </span>
                      )}

                      <MotionButton
                        type="button"
                        onClick={() => toggleFavoriteModel(model.id)}
                        aria-label={favorite ? t('modelPicker.unfavorite') : t('modelPicker.favorite')}
                        title={favorite ? t('modelPicker.unfavorite') : t('modelPicker.favorite')}
                        className={cn(
                          'flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-muted-fg transition-all hover:bg-hover hover:text-primary',
                          active || hovered ? 'opacity-100' : 'pointer-events-none opacity-0',
                        )}
                      >
                        <ProviderIcon provider="favorites" size={13} filled={favorite} />
                      </MotionButton>

                      <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                        <AnimatePresence initial={false}>
                          {active && (
                            <motion.span
                              initial={{ opacity: 0, scale: 0.5 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.5 }}
                              transition={floatingSpring}
                              className="text-primary"
                            >
                              <Check size={13} strokeWidth={2.2} />
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </span>
                    </div>
                  </div>
                )
              })}

              {filteredModels.length === 0 && (
                <div className="flex min-h-[220px] flex-col items-center justify-center px-5 text-center">
                  {modelsLoading ? (
                    <LoaderCircle size={18} className="animate-spin text-muted-fg" />
                  ) : (
                    <Search size={16} strokeWidth={1.7} className="text-muted-fg" />
                  )}
                  <span className="mt-2 text-[14px] text-secondary">
                    {modelsLoading
                      ? t('modelPicker.loading')
                      : models.length === 0
                        ? t('modelPicker.noModels')
                        : t('modelPicker.noMatches')}
                  </span>
                  <span className="mt-1 text-[13.5px] text-muted-fg">
                    {models.length === 0
                      ? t('modelPicker.checkProvider')
                      : t('modelPicker.tryOther')}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex min-h-[46px] items-center gap-2 border-t border-line bg-surface px-4 py-2 text-[13px] text-secondary">
          <Info size={13} strokeWidth={1.8} className="shrink-0 text-muted-fg" />
          <p className="min-w-0 truncate">
            {footerModel ? (
              <>
                <span className="font-medium text-primary">{footerModel.name}</span>
                <span className="text-muted-fg"> · </span>
                {describeModel(footerModel)}
              </>
            ) : (
              t('modelPicker.selectToStart')
            )}
          </p>
        </div>
      </Popover>
    </div>
  )
}