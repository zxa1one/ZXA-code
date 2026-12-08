import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  ChevronDown,
  Cpu,
  Eraser,
  EyeOff,
  Search,
  Star,
  Trash2,
  Undo2,
} from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { thinkingLabel } from '../../lib/thinkingOptions'
import { cn } from '../../lib/cn'
import { rowMotion } from '../../lib/motion'
import { localConfigApi } from '../../services/zEngine'
import { modelSupportsThinking, resolveThinkingForModel, useAppStore } from '../../store/useAppStore'
import type { ModelOption } from '../../types'
import { ProviderIcon } from '../icons/ProviderIcons'
import type { ProviderIconId } from '../icons/ProviderIcons'
import { Switch } from '../ui/Controls'
import { ThinkingSlider } from '../ui/ThinkingSlider'
import {
  SettingsCard,
  SettingsPageHeader,
  SettingsRow,
} from './SettingsUI'
import { MotionButton } from '../ui/MotionButton'

function compactNumber(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`
  return String(value)
}

function providerIconForGroup(name: string, models: ModelOption[]): ProviderIconId {
  const value = name.toLowerCase()
  if (value.includes('alibaba') || value.includes('aliyun') || value.includes('qwen')) {
    return 'aliyun'
  }
  if (value.includes('deepseek')) return 'deepseek'
  if (value.includes('zhipu') || value.includes('glm')) return 'zhipu'
  if (value.includes('kimi') || value.includes('moonshot')) return 'kimi'
  if (value.includes('minimax')) return 'minimax'
  if (value.includes('openai')) return 'openai'
  if (value.includes('anthropic') || value.includes('claude')) return 'anthropic'
  if (value.includes('google') || value.includes('gemini')) return 'google'
  if (value.includes('custom')) return 'custom'
  return models[0]?.category ?? 'custom'
}

export function ModelsSettingsPage() {
  const { language, t } = useI18n()
  const models = useAppStore((state) => state.models)
  const preferences = useAppStore((state) => state.preferences)
  const selectedModelId = useAppStore((state) => state.selectedModelId)
  const favoriteModelIds = useAppStore((state) => state.favoriteModelIds)
  const setDefaultModel = useAppStore((state) => state.setDefaultModel)
  const setGlobalDefaultThinking = useAppStore((state) => state.setGlobalDefaultThinking)
  const setModelThinkingOverride = useAppStore((state) => state.setModelThinkingOverride)
  const toggleFavoriteModel = useAppStore((state) => state.toggleFavoriteModel)
  const hideModel = useAppStore((state) => state.hideModel)
  const restoreModel = useAppStore((state) => state.restoreModel)
  const restoreAllHiddenModels = useAppStore((state) => state.restoreAllHiddenModels)
  const refreshModels = useAppStore((state) => state.refreshModels)
  const [query, setQuery] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const hiddenModelIds = preferences.hiddenModelIds
  const hiddenModels = models.filter((model) => hiddenModelIds.includes(model.id))
  const visibleModels = models.filter(
    (model) => !hiddenModelIds.includes(model.id),
  )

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

  const defaultModel =
    visibleModels.find((model) => model.id === preferences.defaultModelId) ??
    visibleModels.find((model) => model.id === selectedModelId) ??
    visibleModels[0]

  const reasoningModel = modelSupportsThinking(defaultModel) ? defaultModel : visibleModels.find(modelSupportsThinking)

  const filteredModels = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase(language)
    return visibleModels.filter((model) => {
      if (favoritesOnly && !favoriteModelIds.includes(model.id)) return false
      if (!normalized) return true
      return `${model.name} ${model.provider} ${describeModel(model)}`
        .toLocaleLowerCase(language)
        .includes(normalized)
    })
  }, [describeModel, favoriteModelIds, favoritesOnly, language, query, visibleModels])

  const groups = useMemo(() => {
    const map = new Map<string, ModelOption[]>()
    for (const model of filteredModels) {
      const list = map.get(model.provider) ?? []
      list.push(model)
      map.set(model.provider, list)
    }
    return [...map.entries()]
      .map(([name, groupModels]) => ({
        name,
        icon: providerIconForGroup(name, groupModels),
        models: groupModels.sort((a, b) => a.name.localeCompare(b.name, language)),
      }))
      .sort((a, b) => {
        if (defaultModel?.provider === a.name) return -1
        if (defaultModel?.provider === b.name) return 1
        return a.name.localeCompare(b.name, language)
      })
  }, [defaultModel?.provider, filteredModels, language])

  const defaultGroupName = defaultModel?.provider ?? groups[0]?.name
  const isFiltering = query.trim().length > 0 || favoritesOnly
  const isExpanded = (name: string) =>
    isFiltering || (expandedGroups[name] ?? name === defaultGroupName)
  const allExpanded = groups.length > 0 && groups.every((group) => isExpanded(group.name))

  const toggleExpanded = (name: string) => {
    setExpandedGroups((current) => ({
      ...current,
      [name]: !(current[name] ?? name === defaultGroupName),
    }))
  }

  const toggleAll = () => {
    const next = !allExpanded
    setExpandedGroups(
      Object.fromEntries(groups.map((group) => [group.name, next])),
    )
  }

  const removeModel = async (model: ModelOption) => {
    setNotice(null)
    const isCustomProvider = !['alibaba-cn', 'deepseek'].includes(model.providerID)
    if (isCustomProvider) {
      try {
        const snapshot = await localConfigApi.read()
        const providers = snapshot.data.providers as
          | Record<string, { models?: Record<string, unknown> }>
          | undefined
        const provider = providers?.[model.providerID]
        if (!provider?.models || typeof provider.models !== 'object') {
          hideModel(model.id)
          return
        }
        const nextModels = { ...provider.models }
        delete nextModels[model.modelID]
        await localConfigApi.update({
          providers: {
            [model.providerID]: {
              ...provider,
              models: nextModels,
            },
          },
        })
        await refreshModels()
        const state = useAppStore.getState()
        if (state.preferences.defaultModelId === model.id) {
          const next = state.models.find(
            (item) =>
              item.id !== model.id && !state.preferences.hiddenModelIds.includes(item.id),
          )
          if (next) {
            state.setDefaultModel(next.id, next.defaultThinkingId)
          } else {
            state.updatePreferences({ defaultModelId: '', defaultThinkingId: '' })
          }
        }
        return
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error))
        return
      }
    }
    hideModel(model.id)
  }

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.models.title')}
        description={t('settings.models.description')}
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Cpu}
          title={t('settings.models.defaultsTitle')}
          description={t('settings.models.defaultsDescription')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.models.defaultModel')}
              description={defaultModel?.provider}
            >
              <span className="max-w-[280px] truncate text-[13px] font-medium text-primary">
                {defaultModel?.name ?? t('settings.models.empty')}
              </span>
            </SettingsRow>
            <SettingsRow
              title={t('settings.models.defaultThinking')}
              description={
                language === 'zh-CN'
                  ? '未单独设置思考强度的模型共用此档位；不支持所选档位时使用模型自身的默认值。'
                  : 'Models without an override use this level, or their own default if the level is unavailable.'
              }
            >
              {reasoningModel ? (
                <ThinkingSlider
                  options={reasoningModel.thinkingOptions}
                  value={resolveThinkingForModel(reasoningModel, {
                    defaultThinkingId: preferences.defaultThinkingId,
                    modelThinkingOverrides: {},
                  })}
                  onChange={(thinkingId) => setGlobalDefaultThinking(thinkingId)}
                  label={t('settings.models.defaultThinking')}
                />
              ) : (
                <ThinkingSlider
                  options={[]}
                  value=""
                  onChange={() => {}}
                  disabled
                  disabledReason={
                    language === 'zh-CN'
                      ? '当前模型不支持思考强度调节'
                      : 'Current model does not support thinking levels'
                  }
                />
              )}
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          title={t('settings.models.listTitle')}
          description={t('settings.models.listDescription')}
        >
          <div className="border-b border-line p-3">
            <div className="flex items-center gap-2">
              <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 focus-within:border-line-focus">
                <Search size={14} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('settings.models.searchPlaceholder')}
                  aria-label={t('settings.models.searchPlaceholder')}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-placeholder"
                />
              </div>
              {!isFiltering && (
                <MotionButton
                  type="button"
                  onClick={toggleAll}
                  className="flex h-9 shrink-0 items-center rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                >
                  {allExpanded
                    ? t('settings.models.allCollapse')
                    : t('settings.models.allExpand')}
                </MotionButton>
              )}
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-[12.5px] text-secondary">
                <Star size={13} strokeWidth={1.8} className="text-muted-fg" />
                {t('settings.models.favoritesOnly')}
              </span>
              <Switch
                checked={favoritesOnly}
                onChange={setFavoritesOnly}
                label={t('settings.models.favoritesOnly')}
              />
            </div>
          </div>

          {groups.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-muted-fg">
              {visibleModels.length === 0
                ? t('settings.models.empty')
                : t('modelPicker.noMatches')}
            </div>
          ) : (
            <div>
              {groups.map((group) => {
                const expanded = isExpanded(group.name)
                return (
                  <div key={group.name} className="border-b border-line last:border-b-0">
                    <div className="flex items-center gap-1 px-2 py-1 transition-colors hover:bg-hover">
                      <MotionButton
                        type="button"
                        onClick={() => toggleExpanded(group.name)}
                        disabled={isFiltering}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[6px] px-2 py-2 text-left disabled:cursor-default"
                      >
                        <ProviderIcon
                          provider={group.icon}
                          size={17}
                          className="shrink-0 text-muted-fg"
                        />
                        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-primary">
                          {group.name}
                        </span>
                        <span className="shrink-0 rounded-[4px] border border-line px-1.5 py-0.5 font-mono text-[11.5px] text-muted-fg">
                          {t('settings.models.groupCount', { count: group.models.length })}
                        </span>
                        <motion.span
                          animate={{ rotate: expanded ? 0 : -90 }}
                          transition={{ duration: 0.16 }}
                          className="flex shrink-0 text-muted-fg"
                        >
                          <ChevronDown size={14} strokeWidth={1.8} />
                        </motion.span>
                      </MotionButton>
                      <MotionButton
                        type="button"
                        onClick={() => {
                          for (const model of group.models) {
                            if (!favoriteModelIds.includes(model.id)) {
                              hideModel(model.id)
                            }
                          }
                        }}
                        disabled={group.models.every((model) =>
                          favoriteModelIds.includes(model.id),
                        )}
                        title={t('settings.models.clearUnfavorited')}
                        aria-label={t('settings.models.clearUnfavoritedGroup', {
                          provider: group.name,
                        })}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-muted-fg transition-colors hover:bg-hover hover:text-primary disabled:pointer-events-none disabled:opacity-30"
                      >
                        <Eraser size={13} strokeWidth={1.8} />
                      </MotionButton>
                    </div>

                    <AnimatePresence initial={false}>
                      {expanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                          className="overflow-hidden"
                        >
                          <div className="divide-y divide-line border-t border-line">
                            {group.models.map((model) => {
                              const isDefault = defaultModel?.id === model.id
                              const favorite = favoriteModelIds.includes(model.id)
                              const isCustom = model.providerID === 'custom-openai'
                              const thinkingOverrides = model.thinkingOptions
                              const thinkingOverride = preferences.modelThinkingOverrides?.[model.id]
                              return (
                                <div
                                  key={model.id}
                                  className="group relative flex min-h-[52px] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover"
                                >
                                  {isDefault && (
                                    <motion.span
                                      layoutId="models-default-active"
                                      transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                                      className="absolute bottom-2.5 left-0 top-2.5 w-[2px] rounded-full bg-accent"
                                    />
                                  )}
                                  <ProviderIcon
                                    provider={model.category}
                                    size={16}
                                    className="shrink-0 text-muted-fg"
                                  />
                                  <MotionButton
                                    type="button"
                                    onClick={() =>
                                      setDefaultModel(model.id, model.defaultThinkingId)
                                    }
                                    {...rowMotion}
                                    className="min-w-0 flex-1 text-left"
                                  >
                                    <div className="truncate text-[14px] font-medium text-primary">
                                      {model.name}
                                    </div>
                                    <div className="mt-0.5 truncate text-[12.5px] text-muted-fg">
                                      {describeModel(model)}
                                    </div>
                                  </MotionButton>
                                  {modelSupportsThinking(model) && (
                                    <select
                                      aria-label={language === 'zh-CN' ? `${model.name} 专属默认思考强度` : `${model.name} thinking override`}
                                      value={thinkingOverrides.find(({ id }) => id === thinkingOverride)?.id ?? ''}
                                      onChange={(event) =>
                                        setModelThinkingOverride(model.id, event.target.value || null)
                                      }
                                      className="h-7 rounded-[6px] border border-line bg-elevated px-1.5 text-[12px] text-secondary outline-none hover:border-line-strong focus:border-line-focus"
                                    >
                                      <option value="">
                                        {language === 'zh-CN' ? '跟随全局/最高' : 'Follow global / max'}
                                      </option>
                                      {thinkingOverrides.map((opt) => (
                                        <option key={opt.id} value={opt.id}>
                                          {thinkingLabel(opt, language)}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                  <MotionButton
                                    type="button"
                                    onClick={() => toggleFavoriteModel(model.id)}
                                    aria-label={
                                      favorite
                                        ? t('modelPicker.unfavorite')
                                        : t('modelPicker.favorite')
                                    }
                                    className={cn(
                                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-fg transition-colors hover:bg-hover hover:text-primary',
                                      favorite ? 'opacity-100' : 'opacity-50 group-hover:opacity-100',
                                    )}
                                  >
                                    <ProviderIcon
                                      provider="favorites"
                                      size={14}
                                      filled={favorite}
                                    />
                                  </MotionButton>
                                  <MotionButton
                                    type="button"
                                    onClick={() => void removeModel(model)}
                                    aria-label={
                                      isCustom
                                        ? t('settings.models.delete')
                                        : t('settings.models.hide')
                                    }
                                    title={
                                      isCustom
                                        ? t('settings.models.delete')
                                        : t('settings.models.hide')
                                    }
                                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-fg opacity-0 transition-all hover:bg-hover hover:text-primary group-hover:opacity-100"
                                  >
                                    {isCustom ? <Trash2 size={13} /> : <EyeOff size={13} />}
                                  </MotionButton>
                                  {isDefault ? (
                                    <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                                      <Check size={15} strokeWidth={2.2} className="text-primary" />
                                    </span>
                                  ) : (
                                    <span className="shrink-0 text-[12px] text-muted-fg opacity-0 transition-opacity group-hover:opacity-100">
                                      {t('settings.models.setDefault')}
                                    </span>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )
              })}
            </div>
          )}
        </SettingsCard>

        {hiddenModels.length > 0 && (
          <SettingsCard
            title={t('settings.models.hiddenCount', { count: hiddenModels.length })}
            description={t('settings.models.hiddenDescription')}
            action={
              <MotionButton
                type="button"
                onClick={() => restoreAllHiddenModels()}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary"
              >
                <Undo2 size={12.5} />
                {t('settings.models.restoreAll')}
              </MotionButton>
            }
          >
            <MotionButton
              type="button"
              onClick={() => setHiddenOpen((current) => !current)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-[12.5px] text-muted-fg transition-colors hover:bg-hover"
            >
              <span>{t('settings.models.hiddenTitle')}</span>
              <ChevronDown
                size={14}
                className={cn('transition-transform', hiddenOpen && 'rotate-180')}
              />
            </MotionButton>
            {hiddenOpen && (
              <div className="divide-y divide-line border-t border-line">
                {hiddenModels.map((model) => (
                  <div
                    key={model.id}
                    className="flex min-h-[48px] items-center gap-3 px-4 py-2"
                  >
                    <ProviderIcon
                      provider={model.category}
                      size={15}
                      className="shrink-0 text-muted-fg"
                    />
                    <span className="min-w-0 flex-1 truncate text-[13.5px] text-secondary">
                      {model.name}
                    </span>
                    <MotionButton
                      type="button"
                      onClick={() => restoreModel(model.id)}
                      className="flex h-7 items-center gap-1 rounded-[6px] border border-line px-2 text-[12px] text-secondary hover:bg-hover hover:text-primary"
                    >
                      <Undo2 size={11.5} />
                      {t('settings.models.restore')}
                    </MotionButton>
                  </div>
                ))}
              </div>
            )}
          </SettingsCard>
        )}

        {notice && (
          <div className="rounded-[var(--radius-card)] border border-warning-border bg-warning-surface px-3.5 py-2.5 text-[12.5px] text-warning">
            {notice}
          </div>
        )}
      </div>
    </div>
  )
}