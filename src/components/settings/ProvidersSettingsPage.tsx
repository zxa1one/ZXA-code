import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import type { ProviderProtocol } from '../../../electron/engine/contracts'
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Plug,
  Plus,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
  Waves,
  Wifi,
  X,
  XCircle,
} from 'lucide-react'
import { aliyunBaseUrlPresets } from '../../data/uiConfig'
import type { MessageKey } from '../../i18n/translations'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { cardMotion } from '../../lib/motion'
import { ALIYUN_PROVIDER_ID, engineErrorMessage, getEngine, localConfigApi } from '../../services/zEngine'
import { useAppStore } from '../../store/useAppStore'
import { Switch } from '../ui/Controls'
import { SettingsPageHeader } from './SettingsUI'
import { MotionButton } from '../ui/MotionButton'
import { ConfirmDialog } from '../ui/ConfirmDialog'

type ActionState =
  | { kind: 'idle' }
  | { kind: 'working'; message: string }
  | { kind: 'success'; message: string }
  | { kind: 'error'; message: string }

type PresetId = 'bailian' | 'coding' | 'intl' | 'custom' | 'deepseek'

interface ProviderConfigRecord {
  name?: string
  hasApiKey?: boolean
  settings?: { baseURL?: string; protocol?: ProviderProtocol }
  models?: Record<string, { modelID?: string; name?: string }>
}

interface ProviderEditorDraft {
  providerID: string
  name: string
  config?: ProviderConfigRecord
  preset: PresetId
  baseUrl: string
  modelIds: string[]
  isNew: boolean
}

const codingPlanBaseUrl = 'https://coding.dashscope.aliyuncs.com/v1'

const presetDefinitions: Array<{
  id: PresetId
  labelKey: MessageKey
  baseUrl: string
}> = [
  {
    id: 'bailian',
    labelKey: 'settings.providers.preset.bailian',
    baseUrl: aliyunBaseUrlPresets.cn,
  },
  {
    id: 'coding',
    labelKey: 'settings.providers.preset.coding',
    baseUrl: codingPlanBaseUrl,
  },
  {
    id: 'intl',
    labelKey: 'settings.providers.preset.intl',
    baseUrl: aliyunBaseUrlPresets.intl,
  },
  {
    id: 'custom',
    labelKey: 'settings.providers.preset.custom',
    baseUrl: '',
  },
]

function presetForBaseUrl(baseUrl: string): PresetId {
  const normalized = baseUrl.trim().replace(/\/+$/, '')
  if (!normalized) return 'custom'
  if (normalized === aliyunBaseUrlPresets.cn) return 'bailian'
  if (normalized === codingPlanBaseUrl) return 'coding'
  if (normalized === aliyunBaseUrlPresets.intl) return 'intl'
  return 'custom'
}

function modelIdsFromConfig(config: ProviderConfigRecord | undefined) {
  if (!config?.models || typeof config.models !== 'object') return []
  const ids = new Set<string>()
  for (const [key, value] of Object.entries(config.models)) {
    if (key.trim()) ids.add(key.trim())
    if (value && typeof value === 'object' && typeof value.modelID === 'string') {
      ids.add(value.modelID.trim())
    }
  }
  return [...ids].filter(Boolean)
}

function providerDisplayName(id: string, config: ProviderConfigRecord | undefined) {
  if (config?.name?.trim()) return config.name.trim()
  if (id === ALIYUN_PROVIDER_ID) return 'OpenAI Compatible'
  if (id === 'deepseek') return 'DeepSeek'
  return id
}

function ProviderStatusDot({
  configured,
  online,
  enabled,
}: {
  configured: boolean
  online: boolean
  enabled: boolean
}) {
  return (
    <span
      className={cn(
        'h-[6px] w-[6px] shrink-0 rounded-full',
        !enabled
          ? 'bg-faint'
          : online && configured
            ? 'bg-online shadow-[0_0_0_3px_var(--status-online-soft)]'
            : configured
              ? 'bg-warning'
              : 'bg-placeholder',
      )}
    />
  )
}

function ProviderCard({
  icon: Icon,
  title,
  description,
  configured,
  online,
  enabled,
  modelCount,
  onToggle,
  onConfigure,
  onDelete,
}: {
  icon: LucideIcon
  title: string
  description: string
  configured: boolean
  online: boolean
  enabled: boolean
  modelCount: number
  onToggle: () => void
  onConfigure: () => void
  onDelete: () => void
}) {
  const { t } = useI18n()
  const reducedMotion = useAppStore(
    (state) => state.preferences.motionPreference === 'reduced',
  )
  return (
    <motion.div
      role="button"
      tabIndex={0}
      onClick={onConfigure}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onConfigure()
        }
      }}
      whileHover={reducedMotion ? undefined : cardMotion.whileHover}
      whileTap={reducedMotion ? undefined : cardMotion.whileTap}
      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
      className={cn(
        'group flex min-h-[150px] cursor-pointer flex-col rounded-[var(--radius-card)] border border-line-strong bg-surface p-4 text-left transition-colors hover:border-line-focus',
        !enabled && 'opacity-75',
      )}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-line-strong bg-elevated text-secondary">
          <Icon size={16} strokeWidth={1.7} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[14px] font-semibold text-primary">{title}</h3>
            <ProviderStatusDot configured={configured} online={online} enabled={enabled} />
          </div>
          <p className="mt-1 line-clamp-2 text-[12.5px] leading-5 text-muted-fg">{description}</p>
        </div>
        <div
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <Switch
            checked={enabled}
            onChange={onToggle}
            label={t(
              enabled
                ? 'settings.providers.pauseProvider'
                : 'settings.providers.enableProvider',
              { name: title },
            )}
          />
        </div>
      </div>

      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        <span className="font-mono text-[12px] text-muted-fg">
          {t('settings.providers.modelsEnabled', { count: modelCount })}
        </span>
        <div className="flex items-center gap-1.5">
          <MotionButton type="button" aria-label={t('settings.providers.remove', { name: title })}
            title={t('settings.providers.remove', { name: title })}
            onClick={(event) => { event.stopPropagation(); onDelete() }}
            onKeyDown={(event) => event.stopPropagation()}
            className="grid h-7 w-8 place-items-center rounded-[var(--radius-control)] border border-line text-muted-fg hover:bg-hover hover:text-[var(--danger)]">
            <Trash2 size={13} />
          </MotionButton>
          <span className="flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-2.5 text-[12px] text-secondary transition-colors group-hover:bg-hover group-hover:text-primary">
            <Settings2 size={12} strokeWidth={1.8} />
            {t('settings.providers.configure')}
          </span>
        </div>
      </div>
    </motion.div>
  )
}

function AddProviderCard({ onClick }: { onClick: () => void }) {
  const { t } = useI18n()
  const reducedMotion = useAppStore(
    (state) => state.preferences.motionPreference === 'reduced',
  )
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={reducedMotion ? undefined : cardMotion.whileHover}
      whileTap={reducedMotion ? undefined : cardMotion.whileTap}
      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
      className="flex min-h-[150px] flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-dashed border-line-muted bg-transparent p-4 text-muted-fg transition-colors hover:border-line-focus hover:bg-surface hover:text-primary"
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-line-muted">
        <Plus size={16} strokeWidth={1.8} />
      </span>
      <span className="text-[13px] font-medium">{t('settings.providers.addCustomTitle')}</span>
      <span className="text-[12px] text-faint">{t('settings.providers.addCustomDescription')}</span>
    </motion.button>
  )
}

function ProviderEditorModal({
  draft,
  onClose,
  onSaved,
}: {
  draft: ProviderEditorDraft | null
  onClose: () => void
  onSaved: () => void
}) {
  const { language, t } = useI18n()
  const models = useAppStore((state) => state.models)
  const refreshModels = useAppStore((state) => state.refreshModels)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [protocol, setProtocol] = useState<ProviderProtocol>('auto')
  const [apiKey, setApiKey] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [modelIds, setModelIds] = useState<string[]>([])
  const [newModelId, setNewModelId] = useState('')
  const [preset, setPreset] = useState<PresetId>('custom')
  const [action, setAction] = useState<ActionState>({ kind: 'idle' })

  useEffect(() => {
    if (!draft) return
    setName(draft.name)
    setBaseUrl(draft.baseUrl)
    setProtocol(draft.config?.settings?.protocol ?? 'auto')
    setApiKey('')
    setShowApiKey(false)
    setModelIds(draft.modelIds)
    setNewModelId('')
    setPreset(draft.preset)
    setAction({ kind: 'idle' })
  }, [draft])

  useEffect(() => {
    if (!draft) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [draft, onClose])

  const availableModels = useMemo(() => {
    if (!draft) return 0
    return models.filter((model) => model.providerID === draft.providerID).length
  }, [draft, models])

  const addModel = () => {
    const id = newModelId.trim()
    if (!id) return
    setModelIds((current) => (current.includes(id) ? current : [...current, id]))
    setNewModelId('')
  }

  const applyPreset = (next: PresetId) => {
    setPreset(next)
    const definition = presetDefinitions.find((item) => item.id === next)
    if (!definition) return
    if (definition.baseUrl) setBaseUrl(definition.baseUrl)
    if (openAiCompatible) {
      setName(
        next === 'custom'
          ? t('settings.providers.preset.custom')
          : t(definition.labelKey),
      )
    }
  }

  const endpointRequest = async (mode: 'test' | 'fetch') => {
    if (!baseUrl.trim() || !/^https?:\/\//i.test(baseUrl.trim())) {
      setAction({ kind: 'error', message: t('settings.providers.invalidBaseUrl') })
      return
    }
    if (!window.zEngine) {
      setAction({ kind: 'error', message: t('settings.mcp.unavailable') })
      return
    }
    setAction({
      kind: 'working',
      message:
        mode === 'fetch'
          ? t('settings.providers.fetchingModels')
          : t('settings.providers.testing'),
    })
    try {
      const result = await getEngine().providers.probe({
        mode: mode === 'fetch' ? 'models' : 'test',
        providerId: draft?.providerID,
        model: modelIds[0] ?? (newModelId.trim() || undefined),
        language,
        baseUrl: baseUrl.trim(),
        protocol,
        apiKey: apiKey.trim() || undefined,
      })
      if (mode === 'fetch') {
        if (!result.ok) {
          setAction({
            kind: 'error',
            message: result.message || t('settings.providers.endpointFailed', { status: result.status }),
          })
          return
        }
        if (result.models.length === 0) {
          setAction({ kind: 'error', message: t('settings.providers.fetchUnsupported') })
          return
        }
        setModelIds((current) => [...new Set([...current, ...result.models])])
        setAction({
          kind: 'success',
          message: t('settings.providers.fetchSuccess', { count: result.models.length }),
        })
        return
      }
      setAction({
        kind: result.ok ? 'success' : 'error',
        message: result.ok
          ? result.models.length > 0
            ? t('settings.providers.testSuccessMany', { count: result.models.length })
            : modelIds[0] || newModelId.trim()
              ? t('settings.providers.testSuccess', { model: modelIds[0] ?? newModelId.trim() })
              : t('settings.providers.endpointOk', { status: result.status })
          : result.message || t('settings.providers.endpointFailed', { status: result.status }),
      })
    } catch (error) {
      setAction({
        kind: 'error',
        message:
          engineErrorMessage(error),
      })
    }
  }

  const save = async () => {
    if (!draft) return
    if (!name.trim()) {
      setAction({ kind: 'error', message: t('settings.providers.nameRequired') })
      return
    }
    if (!/^https?:\/\//i.test(baseUrl.trim())) {
      setAction({ kind: 'error', message: t('settings.providers.invalidBaseUrl') })
      return
    }
    setAction({ kind: 'working', message: t('settings.providers.syncing') })
    try {
      const normalizedModels = [...new Set([...modelIds, newModelId].map((id) => id.trim()).filter(Boolean))]
      const providerPatch = {
        name: name.trim(),
        settings: { baseURL: baseUrl.trim().replace(/\/+$/, ''), protocol },
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        models: Object.fromEntries(normalizedModels.map((modelID) => [
          modelID, { ...draft.config?.models?.[modelID], modelID, name: draft.config?.models?.[modelID]?.name ?? modelID },
        ])),
      }
      await localConfigApi.update({ providers: { [draft.providerID]: providerPatch } })
      await refreshModels().catch(() => undefined)
      setApiKey('')
      setAction({ kind: 'success', message: t('settings.providers.saved') })
      onSaved()
      window.setTimeout(onClose, 260)
    } catch (error) {
      setAction({
        kind: 'error',
        message: engineErrorMessage(error),
      })
    }
  }

  const openAiCompatible = draft ? draft.providerID !== 'deepseek' : false
  const isWorking = action.kind === 'working'

  return typeof document === 'undefined'
    ? null
    : createPortal(
        <AnimatePresence>
          {draft && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="fixed inset-0 z-[94] flex items-center justify-center bg-scrim px-4 py-6 backdrop-blur-[2px]"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose()
              }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="provider-editor-title"
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.99 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className="flex max-h-[min(760px,calc(100vh-48px))] w-full max-w-[610px] flex-col overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-elevated shadow-[var(--shadow-popover)]"
              >
                <div className="flex items-start gap-3 border-b border-line px-4 py-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-line-strong bg-surface text-secondary">
                    <Plug size={15} strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2
                      id="provider-editor-title"
                      className="truncate text-[15px] font-semibold text-primary"
                    >
                      {draft.isNew
                        ? t('settings.providers.addCustomTitle')
                        : `${t('settings.providers.configure')} · ${draft.name}`}
                    </h2>
                    <p className="mt-1 text-[12.5px] leading-5 text-muted-fg">
                      {openAiCompatible
                        ? t('settings.providers.editorCompatDescription')
                        : t('settings.providers.deepseekDescription')}
                    </p>
                  </div>
                  <MotionButton
                    type="button"
                    onClick={onClose}
                    aria-label={t('app.close')}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
                  >
                    <X size={14} />
                  </MotionButton>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                  {openAiCompatible && (
                    <div className="mb-4">
                      <span className="mb-1.5 block text-[12.5px] font-medium text-secondary">
                        {t('settings.providers.quickPresets')}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {presetDefinitions.map((definition) => (
                          <MotionButton
                            key={definition.id}
                            type="button"
                            onClick={() => applyPreset(definition.id)}
                            className={cn(
                              'flex h-7 items-center rounded-full border px-2.5 text-[12px] transition-colors',
                              preset === definition.id
                                ? 'border-line-focus bg-[var(--accent-soft)] text-primary'
                                : 'border-line bg-surface text-secondary hover:bg-hover hover:text-primary',
                            )}
                          >
                            {t(definition.labelKey)}
                          </MotionButton>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3.5">
                    <label className="block">
                      <span className="mb-1.5 block text-[12.5px] font-medium text-secondary">
                        {t('settings.providers.providerName')}
                      </span>
                      <input
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        spellCheck={false}
                        className="h-9 w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 text-[13px] text-primary outline-none transition-colors focus:border-line-focus"
                      />
                    </label>

                    <label className="block">
                      <span className="mb-1.5 flex items-center justify-between text-[12.5px] font-medium text-secondary">
                        {t('settings.providers.baseUrlLabel')}
                        <span className="flex items-center gap-1 text-[11.5px] font-normal text-muted-fg">
                          <ShieldCheck size={10} strokeWidth={1.8} />
                          {t('settings.providers.credentialLabel')}
                        </span>
                      </span>
                      <input
                        value={baseUrl}
                        onChange={(event) => {
                          setBaseUrl(event.target.value)
                          setPreset(presetForBaseUrl(event.target.value))
                        }}
                        placeholder="https://api.example.com/v1"
                        spellCheck={false}
                        className="h-9 w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 font-mono text-[12.5px] text-primary outline-none transition-colors placeholder:text-placeholder focus:border-line-focus"
                      />
                    </label>

                    <label className="block">
                      <span className="mb-1.5 block text-[12.5px] font-medium text-secondary">
                        {t('settings.providers.protocol')}
                      </span>
                      <select value={protocol} onChange={(event) => setProtocol(event.target.value as ProviderProtocol)}
                        className="h-9 w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 text-[13px] text-primary">
                        <option value="auto">{t('settings.providers.protocolAuto')}</option>
                        <option value="responses">Responses API</option>
                        <option value="chat-completions">Chat Completions</option>
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1.5 block text-[12.5px] font-medium text-secondary">
                        API Key
                      </span>
                      <div className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 focus-within:border-line-focus">
                        <KeyRound size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                        <input
                          type={showApiKey ? 'text' : 'password'}
                          value={apiKey}
                          onChange={(event) => setApiKey(event.target.value)}
                          placeholder={draft.config?.hasApiKey && baseUrl.trim().replace(/\/+$/, '') === draft.baseUrl.replace(/\/+$/, '')
                            ? t('settings.providers.apiKeyPlaceholderConfigured')
                            : 'sk-...'}
                          autoComplete="off"
                          spellCheck={false}
                          className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-primary outline-none placeholder:font-sans placeholder:text-placeholder"
                        />
                        <MotionButton
                          type="button"
                          onClick={() => setShowApiKey((current) => !current)}
                          aria-label={t(
                            showApiKey
                              ? 'settings.providers.hideApiKey'
                              : 'settings.providers.showApiKey',
                          )}
                          className="flex h-5 w-5 items-center justify-center rounded-[4px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
                        >
                          {showApiKey ? <EyeOff size={12} /> : <Eye size={12} />}
                        </MotionButton>
                      </div>
                      <p className="mt-1.5 flex items-center gap-1 text-[11.5px] text-muted-fg">
                        <ShieldCheck size={9.5} />
                        {t('settings.providers.apiKeyNote')}
                      </p>
                    </label>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-3">
                        <span className="text-[12.5px] font-medium text-secondary">
                          {t('settings.providers.modelsLabel')}
                        </span>
                        <MotionButton
                          type="button"
                          onClick={() => void endpointRequest('fetch')}
                          disabled={isWorking}
                          className="flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-surface px-2 text-[11.5px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
                        >
                          {action.kind === 'working' && action.message === t('settings.providers.fetchingModels') ? (
                            <LoaderCircle size={11} className="animate-spin" />
                          ) : (
                            <Cloud size={11} strokeWidth={1.8} />
                          )}
                          {t('settings.providers.fetchModels')}
                        </MotionButton>
                      </div>
                      <div className="flex gap-2">
                        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 focus-within:border-line-focus">
                          <Cpu size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                          <input
                            value={newModelId}
                            onChange={(event) => setNewModelId(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                addModel()
                              }
                            }}
                            placeholder={t('settings.providers.modelPlaceholder')}
                            spellCheck={false}
                            className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] text-primary outline-none placeholder:text-placeholder"
                          />
                        </div>
                        <MotionButton
                          type="button"
                          onClick={addModel}
                          disabled={!newModelId.trim()}
                          className="flex h-9 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:pointer-events-none disabled:opacity-40"
                        >
                          <Plus size={11} strokeWidth={1.9} />
                          {t('settings.providers.add')}
                        </MotionButton>
                      </div>

                      <div className="mt-2 max-h-[156px] overflow-y-auto rounded-[var(--radius-control)] border border-line bg-muted p-1.5">
                        <div className="flex flex-wrap gap-1.5">
                          {modelIds.map((modelId) => (
                            <span
                              key={modelId}
                              className="flex h-[26px] items-center gap-1.5 rounded-[5px] border border-line bg-surface pl-2 pr-1 font-mono text-[11.5px] text-secondary"
                            >
                              <span className="max-w-[300px] truncate">{modelId}</span>
                              <MotionButton
                                type="button"
                                onClick={() =>
                                  setModelIds((current) =>
                                    current.filter((id) => id !== modelId),
                                  )
                                }
                                aria-label={t('settings.providers.removeModel', { id: modelId })}
                                className="flex h-4 w-4 items-center justify-center rounded-[3px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
                              >
                                <X size={9.5} />
                              </MotionButton>
                            </span>
                          ))}
                          {modelIds.length === 0 && (
                            <span className="px-1 py-1 text-[11.5px] text-muted-fg">
                              {t('settings.providers.noModels')}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="mt-1.5 text-[11.5px] leading-4 text-muted-fg">
                        {t('settings.providers.dynamicModelsHint')}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-line bg-muted px-4 py-3">
                  <div className="min-w-0 flex-1">
                    {action.kind !== 'idle' && (
                      <span
                        className={cn(
                          'flex items-center gap-1.5 truncate text-[12px]',
                          action.kind === 'success'
                            ? 'text-online'
                            : action.kind === 'error'
                              ? 'text-warning'
                              : 'text-muted-fg',
                        )}
                      >
                        {action.kind === 'working' ? (
                          <LoaderCircle size={11} className="shrink-0 animate-spin" />
                        ) : action.kind === 'success' ? (
                          <CheckCircle2 size={11} strokeWidth={1.9} className="shrink-0" />
                        ) : action.kind === 'error' ? (
                          <XCircle size={11} strokeWidth={1.9} className="shrink-0" />
                        ) : null}
                        <span className="truncate">{action.message}</span>
                      </span>
                    )}
                    {action.kind === 'idle' && (
                      <span className="text-[11.5px] text-muted-fg">
                        {t('settings.providers.loadedModelCount', { count: availableModels })}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <MotionButton
                      type="button"
                      onClick={() => void endpointRequest('test')}
                      disabled={isWorking}
                      className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
                    >
                      <Wifi size={12} strokeWidth={1.8} />
                      {t('settings.providers.test')}
                    </MotionButton>
                    <MotionButton
                      type="button"
                      onClick={() => void save()}
                      disabled={isWorking}
                      className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] bg-accent-primary px-3 text-[12px] font-medium text-[var(--text-on-accent)] transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {action.kind === 'working' ? (
                        <LoaderCircle size={12} className="animate-spin" />
                      ) : (
                        <Save size={12} strokeWidth={1.9} />
                      )}
                      {t('settings.providers.save')}
                    </MotionButton>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )
}

export function ProvidersSettingsPage() {
  const { t } = useI18n()
  const engineStatus = useAppStore((state) => state.engineStatus)
  const models = useAppStore((state) => state.models)
  const preferences = useAppStore((state) => state.preferences)
  const toggleProviderEnabled = useAppStore((state) => state.toggleProviderEnabled)
  const refreshModels = useAppStore((state) => state.refreshModels)
  const [providers, setProviders] = useState<Record<string, ProviderConfigRecord>>({})
  const [draft, setDraft] = useState<ProviderEditorDraft | null>(null)
  const [configLoading, setConfigLoading] = useState(true)
  const [removedPresets, setRemovedPresets] = useState<string[]>([])
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string }>()
  const [removing, setRemoving] = useState(false)
  const [failure, setFailure] = useState('')

  const applySnapshot = ({ data }: Awaited<ReturnType<typeof localConfigApi.read>>) => {
    setProviders((data.providers ?? {}) as Record<string, ProviderConfigRecord>)
    const presetIds = (data.preferences as { removedProviderPresets?: unknown } | undefined)?.removedProviderPresets
    setRemovedPresets(Array.isArray(presetIds) ? presetIds.filter((id) => id === ALIYUN_PROVIDER_ID || id === 'deepseek') : [])
  }

  const reloadConfig = async () => {
    try {
      applySnapshot(await localConfigApi.read())
    } catch {
      setProviders({})
    } finally {
      setConfigLoading(false)
    }
  }

  useEffect(() => {
    void reloadConfig()
    void refreshModels().catch(() => undefined)
  }, [engineStatus])

  const removeProvider = async (target: { id: string; name: string }) => {
    if (removing) return
    setFailure('')
    setRemoving(true)
    const { id } = target
    const presets = id === ALIYUN_PROVIDER_ID || id === 'deepseek' ? [...new Set([...removedPresets, id])] : removedPresets
    try {
      const previous = useAppStore.getState().preferences
      const defaultWasRemoved = previous.defaultModelId.startsWith(`${id}/`)
      applySnapshot(await localConfigApi.update({
        providers: { [id]: null },
        preferences: { removedProviderPresets: presets, ...(defaultWasRemoved ? { defaultModelId: '', defaultThinkingId: '' } : {}) },
      }))
      useAppStore.getState().updatePreferences({
        disabledProviderIds: previous.disabledProviderIds.filter((providerId) => providerId !== id),
        hiddenModelIds: previous.hiddenModelIds.filter((modelId) => !modelId.startsWith(`${id}/`)),
        ...(defaultWasRemoved ? { defaultModelId: '', defaultThinkingId: '' } : {}),
      })
      setRemoveTarget(undefined)
      await refreshModels()
    } catch (error) {
      setRemoveTarget(undefined)
      setFailure(engineErrorMessage(error))
    } finally {
      setRemoving(false)
    }
  }

  const restorePreset = async (id: string) => {
    setFailure('')
    try {
      applySnapshot(await localConfigApi.update({ preferences: {
        removedProviderPresets: removedPresets.filter((item) => item !== id),
      } }))
    } catch (error) {
      setFailure(engineErrorMessage(error))
    }
  }

  const online = engineStatus === 'online'
  const enabled = (providerID: string) =>
    !preferences.disabledProviderIds.includes(providerID)
  const countFor = (providerID: string) =>
    models.filter((model) => model.providerID === providerID).length

  const aliyunConfig = providers[ALIYUN_PROVIDER_ID]
  const aliyunBaseUrl = aliyunConfig?.settings?.baseURL || aliyunBaseUrlPresets.cn
  const aliyunModels = countFor(ALIYUN_PROVIDER_ID)
  const aliyunConfigured = Boolean(aliyunConfig?.settings?.baseURL || aliyunModels > 0)

  const deepseekConfig = providers.deepseek
  const deepseekBaseUrl = deepseekConfig?.settings?.baseURL || 'https://api.deepseek.com'
  const customProviders = Object.entries(providers).filter(
    ([id]) => id !== ALIYUN_PROVIDER_ID && id !== 'deepseek',
  )

  const openEditor = (next: ProviderEditorDraft) => setDraft(next)
  const openAliyun = () => {
    const preset = presetForBaseUrl(aliyunBaseUrl)
    openEditor({
      providerID: ALIYUN_PROVIDER_ID,
      name:
        aliyunConfig?.name ||
        (preset === 'custom'
          ? t('settings.providers.preset.custom')
          : t(
              presetDefinitions.find((item) => item.id === preset)?.labelKey ??
                'settings.providers.preset.bailian',
            )),
      config: aliyunConfig,
      preset,
      baseUrl: aliyunBaseUrl,
      modelIds: modelIdsFromConfig(aliyunConfig),
      isNew: false,
    })
  }
  const openDeepSeek = () => {
    openEditor({
      providerID: 'deepseek',
      name: deepseekConfig?.name || 'DeepSeek',
      config: deepseekConfig,
      preset: 'deepseek',
      baseUrl: deepseekBaseUrl,
      modelIds: modelIdsFromConfig(deepseekConfig),
      isNew: !deepseekConfig,
    })
  }
  const nextCustomID = () => {
    let index = 1
    let id = 'custom-openai'
    while (providers[id]) {
      index += 1
      id = `custom-openai-${index}`
    }
    return id
  }
  const openNewCustom = () => {
    const providerID = nextCustomID()
    openEditor({
      providerID,
      name: t('settings.providers.preset.custom'),
      preset: 'custom',
      baseUrl: '',
      modelIds: [],
      isNew: true,
    })
  }
  const openCustom = (providerID: string, config: ProviderConfigRecord) => {
    const configuredBaseUrl = config.settings?.baseURL ?? ''
    openEditor({
      providerID,
      name: providerDisplayName(providerID, config),
      config,
      preset: presetForBaseUrl(configuredBaseUrl),
      baseUrl: configuredBaseUrl,
      modelIds: modelIdsFromConfig(config),
      isNew: false,
    })
  }

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.providers.title')}
        description={t('settings.providers.description')}
      />

      <div className="mb-4 flex items-center gap-2 text-[12.5px] text-muted-fg">
        <ProviderStatusDot configured={aliyunConfigured} online={online} enabled />
        <span>
          {configLoading
            ? t('settings.providers.status.loading')
            : online
              ? t('settings.providers.status.engineOnline')
              : t('settings.providers.status.offline')}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!removedPresets.includes(ALIYUN_PROVIDER_ID) && <ProviderCard
          icon={Cloud}
          title={t('settings.providers.openaiCompatTitle')}
          description={
            aliyunBaseUrl
              ? `${t('settings.providers.openaiCompatDescription')} · ${aliyunBaseUrl}`
              : t('settings.providers.openaiCompatDescription')
          }
          configured={aliyunConfigured}
          online={online}
          enabled={enabled(ALIYUN_PROVIDER_ID)}
          modelCount={aliyunModels}
          onToggle={() => toggleProviderEnabled(ALIYUN_PROVIDER_ID)}
          onConfigure={openAliyun}
          onDelete={() => setRemoveTarget({ id: ALIYUN_PROVIDER_ID, name: t('settings.providers.openaiCompatTitle') })}
        />}

        {!removedPresets.includes('deepseek') && <ProviderCard
          icon={Waves}
          title="DeepSeek"
          description={t('settings.providers.deepseekDescription')}
          configured={Boolean(deepseekConfig?.settings?.baseURL || countFor('deepseek') > 0)}
          online={online}
          enabled={enabled('deepseek')}
          modelCount={countFor('deepseek')}
          onToggle={() => toggleProviderEnabled('deepseek')}
          onConfigure={openDeepSeek}
          onDelete={() => setRemoveTarget({ id: 'deepseek', name: 'DeepSeek' })}
        />}

        {customProviders.map(([providerID, config]) => (
          <ProviderCard
            key={providerID}
            icon={Plug}
            title={providerDisplayName(providerID, config)}
            description={config.settings?.baseURL || t('settings.providers.customDescription')}
            configured={Boolean(config.settings?.baseURL || countFor(providerID) > 0)}
            online={online}
            enabled={enabled(providerID)}
            modelCount={countFor(providerID)}
            onToggle={() => toggleProviderEnabled(providerID)}
            onConfigure={() => openCustom(providerID, config)}
            onDelete={() => setRemoveTarget({ id: providerID, name: providerDisplayName(providerID, config) })}
          />
        ))}

        <AddProviderCard onClick={openNewCustom} />
      </div>

      <div className="mt-4 rounded-[var(--radius-card)] border border-line bg-muted px-3.5 py-3">
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-secondary">
          <ShieldCheck size={12.5} strokeWidth={1.8} className="text-muted-fg" />
          {t('settings.providers.credentialsTitle')}
        </div>
        <p className="mt-1.5 text-[12.5px] leading-4 text-muted-fg">
          {t('settings.providers.credentialsDescription')}
        </p>
      </div>

      {removedPresets.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
        {removedPresets.map((id) => <MotionButton type="button" key={id} onClick={() => void restorePreset(id)}
          className="rounded-md px-2 py-1 text-[12px] text-secondary hover:bg-hover">
          {t('settings.providers.restorePreset', { name: id === 'deepseek' ? 'DeepSeek' : t('settings.providers.openaiCompatTitle') })}
        </MotionButton>)}
      </div>}
      {failure && <p role="alert" className="mt-2 text-sm text-warning">{failure}</p>}
      <ConfirmDialog open={Boolean(removeTarget)} danger
        title={t('settings.providers.remove', { name: removeTarget?.name ?? '' })}
        description={t('settings.providers.removeHelp')} confirmLabel={t('settings.providers.confirmRemove')}
        onCancel={() => { if (!removing) setRemoveTarget(undefined) }}
        onConfirm={() => { if (removeTarget) void removeProvider(removeTarget) }} />

      <ProviderEditorModal
        draft={draft}
        onClose={() => setDraft(null)}
        onSaved={() => void reloadConfig()}
      />
    </div>
  )
}
