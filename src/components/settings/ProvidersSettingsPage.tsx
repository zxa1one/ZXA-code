import { useEffect, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Plug,
  Plus,
  Save,
  ShieldCheck,
  Waves,
  Wifi,
  X,
  XCircle,
} from 'lucide-react'
import { aliyunBaseUrlPresets } from '../../data/uiConfig'
import type { MessageKey } from '../../i18n/translations'
import { useI18n } from '../../i18n/useI18n'
import {
  ALIYUN_INTEGRATION_ID,
  ALIYUN_PROVIDER_ID,
  EngineApiError,
  localConfigApi,
  opencodeApi,
  probeAliyunModel,
} from '../../services/opencode'
import { cn } from '../../lib/cn'
import { useAppStore } from '../../store/useAppStore'
import type { AliyunProviderConfig } from '../../types'
import { Popover } from '../ui/Popover'
import { SettingsCard, SettingsPageHeader } from './SettingsUI'

type ActionState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'testing' }
  | { kind: 'success'; message: string }
  | { kind: 'error'; message: string }

function getEffectiveBaseUrl(draft: AliyunProviderConfig) {
  if (draft.baseUrlMode === 'custom') return draft.customBaseUrl.trim()
  return aliyunBaseUrlPresets[draft.baseUrlMode]
}

function isValidBaseUrl(value: string) {
  return /^https?:\/\/[^\s]+$/i.test(value)
}

function modelDisplayName(modelId: string) {
  return modelId
    .split(/[-_/]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function EndpointProviderCard({
  providerID,
  integrationID,
  titleKey,
  descriptionKey,
  defaultBaseUrl,
  defaultModels,
  packageName,
  icon: Icon,
}: {
  providerID: string
  integrationID: string
  titleKey: MessageKey
  descriptionKey: MessageKey
  defaultBaseUrl: string
  defaultModels: string
  packageName?: string
  icon: LucideIcon
}) {
  const { t } = useI18n()
  const selectedProject = useAppStore((state) =>
    state.projects.find((project) => project.id === state.selectedProjectId),
  )
  const refreshModels = useAppStore((state) => state.refreshModels)
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl)
  const [models, setModels] = useState(defaultModels)
  const [state, setState] = useState<ActionState>({ kind: 'idle' })

  const save = async () => {
    if (!/^https?:\/\//i.test(baseUrl.trim())) {
      setState({ kind: 'error', message: t('settings.providers.invalidBaseUrl') })
      return
    }
    setState({ kind: 'saving' })
    try {
      if (apiKey.trim()) {
        await opencodeApi.connectIntegrationKey(
          integrationID,
          apiKey.trim(),
          t(titleKey),
        )
      }
      const modelIds = [...new Set(models.split(/[\n,]+/).map((id) => id.trim()).filter(Boolean))]
      const providerPatch = {
        name: t(titleKey),
        ...(packageName ? { package: packageName, integrationID } : {}),
        settings: { baseURL: baseUrl.trim().replace(/\/+$/, '') },
        ...(modelIds.length
          ? {
              models: Object.fromEntries(
                modelIds.map((modelId) => [
                  modelId,
                  { name: modelDisplayName(modelId), modelID: modelId },
                ]),
              ),
            }
          : {}),
      }
      await localConfigApi.update({ providers: { [providerID]: providerPatch } })
      await opencodeApi.reloadConfig()
      if (selectedProject) await refreshModels(selectedProject.path)
      setApiKey('')
      setState({ kind: 'success', message: t('settings.providers.providerSaved') })
    } catch (error) {
      setState({
        kind: 'error',
        message:
          error instanceof EngineApiError || error instanceof Error
            ? error.message
            : t('settings.providers.saveError'),
      })
    }
  }

  const test = async () => {
    if (!window.zcode?.providers?.test) {
      setState({ kind: 'error', message: t('settings.mcp.unavailable') })
      return
    }
    setState({ kind: 'testing' })
    try {
      const result = await window.zcode.providers.test({
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
      })
      setState({
        kind: result.ok ? 'success' : 'error',
        message: result.ok
          ? t('settings.providers.endpointOk', { status: result.status })
          : t('settings.providers.endpointFailed', { status: result.status }),
      })
    } catch (error) {
      setState({
        kind: 'error',
        message: error instanceof Error ? error.message : t('settings.providers.testError'),
      })
    }
  }

  return (
    <SettingsCard icon={Icon} title={t(titleKey)} description={t(descriptionKey)}>
      <div className="space-y-4 p-4">
        <div>
          <label className="mb-1.5 block text-[13px] font-medium text-secondary">
            API Key
          </label>
          <div className="flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 focus-within:border-line-focus">
            <KeyRound size={14} className="shrink-0 text-muted-fg" />
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="sk-..."
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-primary outline-none placeholder:font-sans placeholder:text-placeholder"
            />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-[13px] font-medium text-secondary">
            {t('settings.providers.baseUrlLabel')}
          </label>
          <input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            spellCheck={false}
            className="h-10 w-full rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 font-mono text-[12.5px] text-primary outline-none placeholder:text-placeholder focus:border-line-focus"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[13px] font-medium text-secondary">
            {t('settings.providers.modelsLabel')}
          </label>
          <input
            value={models}
            onChange={(event) => setModels(event.target.value)}
            placeholder={t('settings.providers.modelsPlaceholder')}
            spellCheck={false}
            className="h-10 w-full rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 font-mono text-[12.5px] text-primary outline-none placeholder:font-sans placeholder:text-placeholder focus:border-line-focus"
          />
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line pt-3.5">
          <span
            className={cn(
              'min-w-0 truncate text-[12.5px]',
              state.kind === 'success' ? 'text-online' : 'text-muted-fg',
            )}
          >
            {state.kind === 'saving'
              ? t('settings.providers.syncing')
              : state.kind === 'testing'
                ? t('settings.providers.testing')
                : state.kind === 'success' || state.kind === 'error'
                  ? state.message
                  : t('settings.providers.endpointIdle')}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void test()}
              disabled={state.kind === 'saving' || state.kind === 'testing'}
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
            >
              <Wifi size={12.5} strokeWidth={1.8} />
              {t('settings.providers.testProvider')}
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={state.kind === 'saving' || state.kind === 'testing'}
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] bg-primary px-3 text-[12.5px] font-medium text-canvas disabled:opacity-50"
            >
              {state.kind === 'saving' ? (
                <LoaderCircle size={12.5} className="animate-spin" />
              ) : (
                <Save size={12.5} strokeWidth={1.9} />
              )}
              {t('settings.providers.saveProvider')}
            </button>
          </div>
        </div>
      </div>
    </SettingsCard>
  )
}

export function ProvidersSettingsPage() {
  const { t } = useI18n()
  const engineStatus = useAppStore((state) => state.engineStatus)
  const models = useAppStore((state) => state.models)
  const projects = useAppStore((state) => state.projects)
  const selectedProjectId = useAppStore((state) => state.selectedProjectId)
  const savedConfig = useAppStore((state) => state.providerConfig)
  const saveProviderConfig = useAppStore((state) => state.saveProviderConfig)
  const refreshModels = useAppStore((state) => state.refreshModels)

  const selectedProject =
    projects.find((project) => project.id === selectedProjectId) ?? projects[0]

  const [draft, setDraft] = useState<AliyunProviderConfig>({
    ...savedConfig,
    apiKey: '',
  })
  const [showApiKey, setShowApiKey] = useState(false)
  const [baseUrlOpen, setBaseUrlOpen] = useState(false)
  const [newModelId, setNewModelId] = useState('')
  const [action, setAction] = useState<ActionState>({ kind: 'idle' })
  const [savedPulse, setSavedPulse] = useState(false)
  const [integrationState, setIntegrationState] = useState<
    'loading' | 'configured' | 'unconfigured' | 'unknown'
  >('loading')
  const savedTimer = useRef<number | null>(null)
  const hydrated = useRef(false)

  const baseUrlOptions: Array<{
    value: AliyunProviderConfig['baseUrlMode']
    label: string
    description: string
  }> = [
    {
      value: 'cn',
      label: t('settings.providers.baseUrl.cn'),
      description: aliyunBaseUrlPresets.cn,
    },
    {
      value: 'intl',
      label: t('settings.providers.baseUrl.intl'),
      description: aliyunBaseUrlPresets.intl,
    },
    {
      value: 'custom',
      label: t('settings.providers.baseUrl.custom'),
      description: t('settings.providers.baseUrl.customDescription'),
    },
  ]

  useEffect(() => {
    return () => {
      if (savedTimer.current) window.clearTimeout(savedTimer.current)
    }
  }, [])

  useEffect(() => {
    if (engineStatus !== 'online' || !selectedProject) return
    let cancelled = false
    void (async () => {
      try {
        const [providers, integrations] = await Promise.all([
          opencodeApi.listProviders(selectedProject.path),
          opencodeApi.listIntegrations(),
        ])
        if (cancelled) return
        const provider = providers.find((item) => item.id === ALIYUN_PROVIDER_ID)
        const providerBaseUrl = provider?.settings?.baseURL
        const integration = integrations.find((item) => item.id === ALIYUN_INTEGRATION_ID)
        setIntegrationState(
          integration && integration.connections.length > 0 ? 'configured' : 'unconfigured',
        )

        if (!hydrated.current) {
          const baseUrlMode =
            providerBaseUrl === aliyunBaseUrlPresets.intl
              ? 'intl'
              : providerBaseUrl && providerBaseUrl !== aliyunBaseUrlPresets.cn
                ? 'custom'
                : 'cn'
          setDraft((current) => ({
            ...current,
            baseUrlMode,
            customBaseUrl:
              baseUrlMode === 'custom'
                ? providerBaseUrl ?? current.customBaseUrl
                : current.customBaseUrl,
          }))
          hydrated.current = true
        }
      } catch {
        if (!cancelled) setIntegrationState('unknown')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [engineStatus, selectedProject])

  const effectiveBaseUrl = getEffectiveBaseUrl(draft)
  const selectedBaseUrl =
    baseUrlOptions.find((option) => option.value === draft.baseUrlMode) ?? baseUrlOptions[0]
  const isBusy = action.kind === 'saving' || action.kind === 'testing'
  const isOnline = engineStatus === 'online'
  const availableAliyunModels = models.filter((model) => model.category === 'aliyun').length

  const updateDraft = (patch: Partial<AliyunProviderConfig>) => {
    setDraft((current) => ({ ...current, ...patch }))
    if (action.kind === 'success' || action.kind === 'error') {
      setAction({ kind: 'idle' })
    }
  }

  const addModel = () => {
    const normalized = newModelId.trim()
    if (!normalized || draft.modelIds.includes(normalized)) {
      setNewModelId('')
      return
    }
    updateDraft({ modelIds: [...draft.modelIds, normalized] })
    setNewModelId('')
  }

  const removeModel = (modelId: string) => {
    updateDraft({ modelIds: draft.modelIds.filter((item) => item !== modelId) })
  }

  const applyConfig = async () => {
    if (!selectedProject) throw new EngineApiError(t('settings.providers.needProject'))
    if (draft.baseUrlMode === 'custom' && !isValidBaseUrl(effectiveBaseUrl)) {
      throw new EngineApiError(t('settings.providers.invalidBaseUrl'))
    }

    if (draft.apiKey.trim()) {
      await opencodeApi.connectIntegrationKey(
        ALIYUN_INTEGRATION_ID,
        draft.apiKey.trim(),
        'Alibaba Coding Plan',
      )
    }

    const synced = await opencodeApi.syncAliyunConfig({
      baseUrl: effectiveBaseUrl,
      models: draft.modelIds,
      label: t('settings.providers.cardTitle'),
    })
    await opencodeApi.reloadConfig()
    await new Promise((resolve) => window.setTimeout(resolve, 250))

    saveProviderConfig({
      ...draft,
      apiKey: '',
      customBaseUrl: draft.customBaseUrl.trim(),
      modelIds: draft.modelIds.map((modelId) => modelId.trim()).filter(Boolean),
    })
    const hasCredential = Boolean(draft.apiKey.trim()) || integrationState === 'configured'
    setDraft((current) => ({ ...current, apiKey: '' }))
    if (hasCredential) setIntegrationState('configured')
    await refreshModels(selectedProject.path)
    return synced
  }

  const save = async () => {
    if (!isOnline || isBusy) return
    setAction({ kind: 'saving' })
    try {
      await applyConfig()
      setAction({ kind: 'success', message: t('settings.providers.saved') })
      setSavedPulse(true)
      if (savedTimer.current) window.clearTimeout(savedTimer.current)
      savedTimer.current = window.setTimeout(() => setSavedPulse(false), 1800)
    } catch (error) {
      setAction({
        kind: 'error',
        message:
          error instanceof EngineApiError
            ? error.message
            : t('settings.providers.saveError'),
      })
    }
  }

  const testConnection = async () => {
    if (!isOnline || isBusy) return
    if (!draft.apiKey.trim() && integrationState !== 'configured') {
      setAction({ kind: 'error', message: t('settings.providers.needKey') })
      return
    }
    if (!selectedProject) {
      setAction({ kind: 'error', message: t('settings.providers.needProject') })
      return
    }

    setAction({ kind: 'testing' })
    try {
      await applyConfig()
      const result = await probeAliyunModel(selectedProject.path)
      setAction({
        kind: 'success',
        message: t('settings.providers.testSuccess', { model: result.modelName }),
      })
    } catch (error) {
      setAction({
        kind: 'error',
        message:
          error instanceof EngineApiError
            ? error.message
            : t('settings.providers.testError'),
      })
    }
  }

  const statusLabel = !isOnline
    ? t('settings.providers.status.offline')
    : integrationState === 'configured'
      ? savedPulse
        ? t('settings.providers.status.synced')
        : t('settings.providers.status.configured')
      : integrationState === 'loading'
        ? t('settings.providers.status.loading')
        : integrationState === 'unknown'
          ? t('settings.providers.status.unknown')
          : t('settings.providers.status.unconfigured')

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.providers.title')}
        description={t('settings.providers.description')}
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Cloud}
          title={t('settings.providers.cardTitle')}
          description={t('settings.providers.cardDescription')}
          action={
            <span className="flex shrink-0 items-center gap-1.5 rounded-[4px] border border-line px-2 py-1 text-[12.5px] text-muted-fg">
              <span
                className={cn(
                  'h-[5px] w-[5px] rounded-full',
                  isOnline && integrationState === 'configured'
                    ? 'bg-online'
                    : isOnline && integrationState === 'loading'
                      ? 'animate-soft-pulse bg-placeholder'
                      : 'bg-faint',
                )}
              />
              {statusLabel}
            </span>
          }
        >
          <div className="p-4">
            <div className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="aliyun-api-key"
                    className="text-[12.5px] font-medium text-secondary"
                  >
                    API Key
                  </label>
                  <span className="flex items-center gap-1 text-[12.5px] text-muted-fg">
                    <ShieldCheck size={10} strokeWidth={1.8} />
                    {t('settings.providers.credentialLabel')}
                  </span>
                </div>
                <div className="flex h-[34px] items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 transition-colors focus-within:border-line-focus">
                  <KeyRound size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                  <input
                    id="aliyun-api-key"
                    type={showApiKey ? 'text' : 'password'}
                    value={draft.apiKey}
                    onChange={(event) => updateDraft({ apiKey: event.target.value })}
                    placeholder={
                      integrationState === 'configured'
                        ? t('settings.providers.apiKeyPlaceholderConfigured')
                        : 'sk-...'
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-primary outline-none placeholder:text-placeholder"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((current) => !current)}
                    aria-label={
                      showApiKey
                        ? t('settings.providers.hideApiKey')
                        : t('settings.providers.showApiKey')
                    }
                    className="flex h-5 w-5 items-center justify-center rounded-[4px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
                  >
                    {showApiKey ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                </div>
                <p className="mt-1.5 flex items-center gap-1 text-[12.5px] text-muted-fg">
                  <ShieldCheck size={9.5} />
                  {t('settings.providers.apiKeyNote')}
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-secondary">
                  Base URL
                </label>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setBaseUrlOpen((value) => !value)}
                    aria-label={t('settings.providers.baseUrlAria')}
                    aria-haspopup="listbox"
                    aria-expanded={baseUrlOpen}
                    className="flex h-[34px] w-full items-center justify-between gap-3 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-left transition-colors hover:border-line-focus hover:bg-hover"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px] text-primary">
                        {selectedBaseUrl.label}
                      </span>
                      <span className="block truncate font-mono text-[12.5px] text-muted-fg">
                        {effectiveBaseUrl || t('settings.providers.baseUrl.customWaiting')}
                      </span>
                    </span>
                    <ChevronDown
                      size={11}
                      strokeWidth={1.8}
                      className="shrink-0 text-muted-fg"
                    />
                  </button>

                  <Popover
                    open={baseUrlOpen}
                    onClose={() => setBaseUrlOpen(false)}
                    side="bottom"
                    align="left"
                    padded={false}
                    className="w-[min(420px,calc(100vw-32px))]"
                  >
                    <div className="p-1">
                      {baseUrlOptions.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => {
                            updateDraft({ baseUrlMode: option.value })
                            setBaseUrlOpen(false)
                          }}
                          className="flex w-full items-start gap-2 rounded-[var(--radius-control)] px-2 py-2 text-left transition-colors hover:bg-hover"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13px] text-primary">
                              {option.label}
                            </span>
                            <span className="mt-0.5 block truncate font-mono text-[12.5px] text-muted-fg">
                              {option.description}
                            </span>
                          </span>
                          {option.value === draft.baseUrlMode && (
                            <Check size={12} strokeWidth={2} className="mt-0.5 shrink-0 text-primary" />
                          )}
                        </button>
                      ))}
                    </div>
                  </Popover>
                </div>

                {draft.baseUrlMode === 'custom' && (
                  <input
                    value={draft.customBaseUrl}
                    onChange={(event) => updateDraft({ customBaseUrl: event.target.value })}
                    placeholder="https://your-endpoint.example.com/v1"
                    spellCheck={false}
                    className="mt-2 h-[34px] w-full rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 font-mono text-[12.5px] text-primary outline-none transition-colors placeholder:text-placeholder focus:border-line-focus"
                  />
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[12.5px] font-medium text-secondary">
                    {t('settings.providers.customModels')}
                  </label>
                  <span className="font-mono text-[12.5px] text-muted-fg">
                    {t('settings.providers.modelCount', {
                      count: draft.modelIds.length,
                      available: availableAliyunModels,
                    })}
                  </span>
                </div>
                <div className="flex gap-2">
                  <div className="flex h-[34px] min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 transition-colors focus-within:border-line-focus">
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
                  <button
                    type="button"
                    onClick={addModel}
                    disabled={!newModelId.trim()}
                    className="flex h-[34px] shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:pointer-events-none disabled:opacity-40"
                  >
                    <Plus size={11} strokeWidth={1.9} />
                    {t('settings.providers.add')}
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {draft.modelIds.map((modelId) => (
                    <span
                      key={modelId}
                      className="flex h-[26px] items-center gap-1.5 rounded-[5px] border border-line bg-elevated pl-2 pr-1 font-mono text-[12.5px] text-secondary"
                    >
                      {modelId}
                      <button
                        type="button"
                        onClick={() => removeModel(modelId)}
                        aria-label={t('settings.providers.removeModel', { id: modelId })}
                        className="flex h-4 w-4 items-center justify-center rounded-[3px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
                      >
                        <X size={9.5} />
                      </button>
                    </span>
                  ))}
                  {draft.modelIds.length === 0 && (
                    <span className="py-1 text-[12.5px] text-muted-fg">
                      {t('settings.providers.noModels')}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-[12.5px] leading-4 text-muted-fg">
                  {t('settings.providers.modelsHint', {
                    available: availableAliyunModels,
                  })}
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3.5">
              <div className="min-w-0">
                {action.kind !== 'idle' && (
                  <div
                    className={cn(
                      'flex items-center gap-1.5 text-[12.5px]',
                      action.kind === 'success' ? 'text-online' : 'text-secondary',
                    )}
                  >
                    {action.kind === 'saving' || action.kind === 'testing' ? (
                      <LoaderCircle size={11} className="animate-spin" />
                    ) : action.kind === 'success' ? (
                      <CheckCircle2 size={11} strokeWidth={1.9} />
                    ) : action.kind === 'error' ? (
                      <XCircle size={11} strokeWidth={1.9} />
                    ) : null}
                    {action.kind === 'saving'
                      ? t('settings.providers.syncing')
                      : action.kind === 'testing'
                        ? t('settings.providers.testing')
                        : action.kind === 'success' || action.kind === 'error'
                          ? action.message
                          : null}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void testConnection()}
                  disabled={!isOnline || isBusy}
                  className="flex h-[30px] items-center gap-1.5 rounded-[6px] border border-line-strong bg-elevated px-2.5 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
                >
                  {action.kind === 'testing' ? (
                    <LoaderCircle size={11.5} className="animate-spin" />
                  ) : (
                    <Wifi size={11.5} strokeWidth={1.8} />
                  )}
                  {t('settings.providers.test')}
                </button>
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={!isOnline || isBusy}
                  className="flex h-[30px] items-center gap-1.5 rounded-[6px] bg-primary px-2.5 text-[12.5px] font-medium text-canvas transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
                >
                  {action.kind === 'saving' ? (
                    <LoaderCircle size={11.5} className="animate-spin" />
                  ) : savedPulse ? (
                    <Check size={11.5} strokeWidth={2.2} />
                  ) : (
                    <Save size={11.5} strokeWidth={1.9} />
                  )}
                  {savedPulse
                    ? t('settings.providers.savedButton')
                    : t('settings.providers.save')}
                </button>
              </div>
            </div>

            <p className="mt-3 rounded-[6px] border border-line bg-muted px-2.5 py-2 text-[12.5px] leading-4 text-muted-fg">
              {t('settings.providers.footerNote')}
            </p>
          </div>
        </SettingsCard>

        <EndpointProviderCard
          providerID="deepseek"
          integrationID="deepseek"
          titleKey="settings.providers.deepseekTitle"
          descriptionKey="settings.providers.deepseekDescription"
          defaultBaseUrl="https://api.deepseek.com"
          defaultModels="deepseek-chat, deepseek-reasoner"
          icon={Waves}
        />

        <EndpointProviderCard
          providerID="custom-openai"
          integrationID="openai"
          titleKey="settings.providers.customTitle"
          descriptionKey="settings.providers.customDescription"
          defaultBaseUrl=""
          defaultModels=""
          packageName="@opencode/ai/providers/openai-compatible"
          icon={Plug}
        />

        <div className="rounded-[var(--radius-card)] border border-line bg-muted px-3.5 py-3">
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-secondary">
            <ShieldCheck size={12.5} strokeWidth={1.8} className="text-muted-fg" />
            {t('settings.providers.credentialsTitle')}
          </div>
          <p className="mt-1.5 text-[12.5px] leading-4 text-muted-fg">
            {t('settings.providers.credentialsDescription')}
          </p>
        </div>
      </div>
    </div>
  )
}