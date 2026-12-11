import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Info, LoaderCircle, Search, X } from 'lucide-react'
import type { MessageKey } from '../../i18n/translations'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { floatingSpring, rowMotion } from '../../lib/motion'
import { modelSupportsThinking, thinkingLabel } from '../../lib/thinkingOptions'
import { useAppStore } from '../../store/useAppStore'
import type { ModelOption, ModelProviderId } from '../../types'
import { ProviderIcon } from '../icons/ProviderIcons'
import { Popover } from '../ui/Popover'
import { MotionButton } from '../ui/MotionButton'

type ProviderView = 'favorites' | ModelProviderId
type PickerView = 'thinking' | 'models'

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

export function ModelPicker() {
  const { language, t } = useI18n()
  const [view, setView] = useState<PickerView | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const modelRowRef = useRef<HTMLButtonElement>(null)
  const [activeProvider, setActiveProvider] = useState<ProviderView>('aliyun')
  const [query, setQuery] = useState('')
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const providerBarRef = useRef<HTMLDivElement>(null)
  const showingModels = view === 'models'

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
  const favoriteModelIds = useAppStore((state) => state.favoriteModelIds)
  const setSelectedModel = useAppStore((state) => state.setSelectedModel)
  const setSelectedThinkingLevel = useAppStore(
    (state) => state.setSelectedThinkingLevel,
  )
  const toggleFavoriteModel = useAppStore((state) => state.toggleFavoriteModel)

  const selectedModel = models.find((model) => model.id === selectedModelId)
  const thinkingOptions = selectedModel && modelSupportsThinking(selectedModel) ? selectedModel.thinkingOptions : []
  const thinkingIndex = Math.max(0, thinkingOptions.findIndex(({ id }) => id === selectedThinkingLevel))
  const levelLabel = thinkingLabel(thinkingOptions[thinkingIndex], language)
  const modelLabel = selectedModel?.name ?? t('modelPicker.chooseModel')

  const close = useCallback(() => {
    setView(null)
    triggerRef.current?.focus({ preventScroll: true })
  }, [])

  const showModels = () => {
    setActiveProvider(selectedModel?.category ?? 'aliyun')
    setQuery('')
    setHoveredModelId(null)
    setView('models')
  }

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
    if (!view) return
    const frame = window.requestAnimationFrame(() => {
      const target = showingModels ? inputRef.current : modelRowRef.current
      target?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [view, showingModels])

  useEffect(() => {
    if (!showingModels) return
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
  }, [activeProvider, showingModels])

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

  return (
    <div className="relative min-w-0">
      <MotionButton
        ref={triggerRef}
        type="button"
        onClick={() => view ? close() : setView('thinking')}
        className="model-thinking-trigger flex h-7 w-full max-w-64 items-center gap-1.5 rounded-full border px-2.5 text-[13px]"
        aria-label={[t('modelPicker.modelAndThinking'), modelLabel, levelLabel].filter(Boolean).join(' · ')}
        aria-haspopup="dialog"
        aria-expanded={view !== null}
      >
        {modelsLoading && <LoaderCircle size={13} className="shrink-0 animate-spin opacity-70" />}
        <span className="min-w-0 truncate">{modelLabel}</span>
        {levelLabel && <span className="model-thinking-accent shrink-0 font-bold">{levelLabel}</span>}
        <ChevronDown size={11} aria-hidden="true" className="shrink-0 opacity-60" />
      </MotionButton>

      <Popover
        open={view !== null}
        onClose={close}
        side="top"
        align="right"
        originClassName="origin-bottom-right"
        padded={false}
        dismissOnOutsidePointerDown
        keepAbove
        className={cn('model-thinking-panel max-w-[calc(100vw-16px)] overflow-hidden',
          showingModels ? 'h-[min(340px,calc(100dvh-150px))] w-[364px]' : 'h-[100px] w-[256px]')}
      >
        <div key={showingModels ? 'models' : 'thinking'} role="dialog" aria-label={t('modelPicker.modelAndThinking')}
          data-picker-view={showingModels ? 'models' : 'thinking'} className="model-picker-view flex h-full flex-col">
          {!showingModels ? (
            <div className="flex h-full flex-col items-center justify-center px-3 pb-2 pt-1.5">
              {levelLabel && <div className="model-thinking-accent text-[16px] font-bold leading-5">{levelLabel}</div>}
              <MotionButton ref={modelRowRef} type="button" onClick={showModels}
                aria-label={t('modelPicker.chooseModel')} title={modelLabel}
                className="model-thinking-row flex max-w-full items-center gap-1 rounded-md px-2 text-[13px] leading-5">
                <span className="min-w-0 truncate">{modelLabel}</span>
                <ChevronRight size={13} aria-hidden="true" className="shrink-0 opacity-60" />
              </MotionButton>
              {thinkingOptions.length > 1 ? (
                <div className="model-thinking-slider mt-2 w-full"
                  style={{ '--thinking-progress': thinkingIndex / (thinkingOptions.length - 1) } as CSSProperties}>
                  <div className="model-thinking-track" aria-hidden="true">
                    <div className="model-thinking-ticks">
                      {thinkingOptions.map(({ id }) => <span key={id} />)}
                    </div>
                  </div>
                  <span className="model-thinking-thumb" aria-hidden="true" />
                  <input type="range" min={0} max={thinkingOptions.length - 1} step={1} value={thinkingIndex}
                    aria-label={t('modelPicker.chooseThinking')} aria-valuetext={levelLabel}
                    onChange={(event) => setSelectedThinkingLevel(thinkingOptions[event.currentTarget.valueAsNumber].id)} />
                </div>
              ) : selectedModel && (
                <span className="text-center text-[12px] opacity-70">{t('modelPicker.noThinking')}</span>
              )}
            </div>
          ) : (
            <>
              <div className="flex h-[44px] shrink-0 items-center gap-2 border-b border-line px-3">
                <MotionButton type="button" onClick={() => setView('thinking')} aria-label={t('modelPicker.modelAndThinking')}
                  className="model-thinking-row grid size-7 shrink-0 place-items-center rounded-md">
                  <ChevronLeft size={16} aria-hidden="true" />
                </MotionButton>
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

              <div className="flex min-h-0 flex-1">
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
                    <span className="shrink-0 text-[13px] tabular-nums text-muted-fg">
                      {filteredModels.length}
                    </span>
                  </div>

                  <div
                    className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
                    onMouseLeave={() => setHoveredModelId(null)}
                  >
                    {filteredModels.map((model) => {
                      const active = model.id === selectedModelId
                      const hovered = hoveredModelId === model.id
                      const favorite = favoriteModelIds.includes(model.id)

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
                            onClick={() => {
                              if (!active) setSelectedModel(model.id)
                              setView('thinking')
                            }}
                            {...rowMotion}
                            className="min-w-0 flex-1 truncate text-left text-[14px] font-medium text-primary"
                          >
                            {model.name}
                          </MotionButton>

                          <div className="flex shrink-0 items-center gap-1.5">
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

              <div className="flex h-[40px] shrink-0 items-center gap-2 border-t border-line bg-surface px-4 text-[13px] text-secondary">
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
            </>
          )}
        </div>
      </Popover>
    </div>
  )
}
