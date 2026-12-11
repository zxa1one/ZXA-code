import { useEffect, useState } from 'react'
import { Database, FileJson2, FolderOpen, Globe, Server } from 'lucide-react'
import { requestBudget } from '../../../electron/engine/core/request-budget'
import { useI18n } from '../../i18n/useI18n'
import { engineErrorMessage, getEngine } from '../../services/zEngine'
import type { TokenSummary } from '../../services/zEngine'
import { useAppStore } from '../../store/useAppStore'
import { cn } from '../../lib/cn'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'
import { MotionButton } from '../ui/MotionButton'

const buttonClass = 'flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[14px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50'

export function DataEngineSettingsPage() {
  const { language, t } = useI18n()
  const engineStatus = useAppStore((state) => state.engineStatus)
  const engineVersion = useAppStore((state) => state.engineVersion)
  const engineError = useAppStore((state) => state.engineError)
  const retryEngine = useAppStore((state) => state.retryEngine)
  const refreshEngineData = useAppStore((state) => state.refreshEngineData)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [usagePath, setUsagePath] = useState('~/.zcode/token-usage.jsonl')
  const [summary, setSummary] = useState<TokenSummary>()
  const [savedLimit, setSavedLimit] = useState<number>()
  const [limitDraft, setLimitDraft] = useState('')
  const [webKeyConfigured, setWebKeyConfigured] = useState<boolean>()
  const [webKeyDraft, setWebKeyDraft] = useState('')
  const [sandbox, setSandbox] = useState<'seatbelt' | 'bubblewrap' | 'windows-appcontainer' | 'unavailable'>()

  useEffect(() => {
    if (!window.zEngine || engineStatus !== 'online') return
    let active = true
    let updated = false
    const engine = getEngine()
    const unsubscribe = engine.onEvent((event) => {
      if (event.type !== 'token-usage') return
      updated = true
      setSummary(event.summary)
    })
    void engine.data.info().then((info) => {
      if (!active) return
      setUsagePath(info.usagePath)
      setSandbox(info.sandbox)
      setSavedLimit(info.maxRounds)
      setLimitDraft(String(info.maxRounds))
      if (!updated) setSummary(info.summary)
    }).catch((error) => {
      if (active) setNotice(engineErrorMessage(error))
    })
    void engine.config.read().then(({ data }) => {
      if (active) setWebKeyConfigured(Boolean((data.webSearch as { hasApiKey?: boolean } | undefined)?.hasApiKey))
    }).catch((error) => { if (active) setNotice(engineErrorMessage(error)) })
    return () => { active = false; unsubscribe() }
  }, [engineStatus])

  const execute = async (operation: () => Promise<unknown>, success?: string) => {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      await operation()
      if (success) setNotice(success)
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const desktop = Boolean(window.zEngine)
  const numbers = new Intl.NumberFormat(language)
  const limit = Number(limitDraft)
  const validLimit = Number.isInteger(limit) && limit >= requestBudget.min && limit <= requestBudget.max

  return (
    <div>
      <SettingsPageHeader title={t('settings.dataEngine.title')} description={t('settings.dataEngine.description')} />

      <div className="space-y-4">
        <SettingsCard
          icon={Server}
          title={t('settings.dataEngine.engineTitle')}
          description={t('settings.dataEngine.engineDescription')}
          action={
            <span role="status" data-engine-state={engineStatus}
              className="flex shrink-0 items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[13px] text-secondary">
              <span aria-hidden="true" className={cn('size-1.5 rounded-full',
                engineStatus === 'online' ? 'bg-online' : engineStatus === 'checking' ? 'animate-soft-pulse bg-placeholder' : 'bg-faint')} />
              {t(engineStatus === 'online' ? 'settings.dataEngine.online'
                : engineStatus === 'checking' ? 'settings.dataEngine.checking' : 'settings.dataEngine.offline')}
            </span>
          }
        >
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.dataEngine.version')}>
              <span className="flex flex-wrap items-center gap-3">
                <span data-engine-version className="font-mono text-[13px] text-secondary">
                  {engineVersion ? `Z Engine v${engineVersion}` : '—'}
                </span>
                <MotionButton type="button" className={buttonClass}
                  disabled={busy || !desktop || engineStatus === 'checking'}
                  onClick={() => void execute(retryEngine)}>
                  {t('settings.dataEngine.checkConnection')}
                </MotionButton>
              </span>
            </SettingsRow>
            {engineError && <p role="alert" className="px-4 py-2.5 text-[13px] text-secondary">{engineError}</p>}
            <SettingsRow title={t('settings.dataEngine.sandbox')} description={t('settings.dataEngine.sandboxHelp')}>
              <span className="text-[13px] text-secondary">
                {sandbox === 'seatbelt' ? 'macOS Seatbelt' : sandbox === 'bubblewrap' ? 'Bubblewrap'
                  : sandbox === 'unavailable' ? t('settings.dataEngine.sandboxUnavailable') : '—'}
              </span>
            </SettingsRow>
            <SettingsRow title={t('settings.dataEngine.requestLimit')} description={t('settings.dataEngine.requestLimitHelp', requestBudget)}>
              <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
                event.preventDefault()
                if (!validLimit || savedLimit === limit) return
                void execute(async () => {
                  await getEngine().config.update({ preferences: { maxRounds: limit } })
                  setSavedLimit(limit)
                  setLimitDraft(String(limit))
                }, t('settings.dataEngine.requestLimitSaved'))
              }}>
                <input type="number" min={requestBudget.min} max={requestBudget.max} step={1} required
                  aria-label={t('settings.dataEngine.requestLimit')} value={limitDraft}
                  onChange={(event) => setLimitDraft(event.target.value)} disabled={busy || savedLimit === undefined}
                  className="h-9 w-24 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[14px] tabular-nums text-primary" />
                <MotionButton type="submit" disabled={busy || savedLimit === undefined || !validLimit || savedLimit === limit} className={buttonClass}>
                  {t('common.save')}
                </MotionButton>
              </form>
            </SettingsRow>
            <SettingsRow title={t('settings.dataEngine.todayTokens')}>
              <span className="font-mono tabular-nums text-[13px] text-secondary">
                {summary ? numbers.format(summary.today.totalTokens) : '—'}
              </span>
            </SettingsRow>
            <SettingsRow title={t('settings.dataEngine.usageLog')}>
              <span className="max-w-[360px] break-all text-right font-mono text-[12px] text-secondary">{usagePath}</span>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard icon={Globe} title={t('settings.dataEngine.webTitle')} description={t('settings.dataEngine.webDescription')}>
          <SettingsRow title={t('settings.dataEngine.webKey')}
            description={webKeyConfigured === undefined ? undefined : t(webKeyConfigured ? 'settings.dataEngine.webKeySet' : 'settings.dataEngine.webKeyUnset')}>
            <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
              event.preventDefault()
              if (!webKeyDraft.trim()) return
              void execute(async () => {
                await getEngine().config.update({ webSearch: { apiKey: webKeyDraft.trim() } })
                setWebKeyDraft('')
                setWebKeyConfigured(true)
              })
            }}>
              <input type="password" aria-label={t('settings.dataEngine.webKey')} autoComplete="new-password" spellCheck={false}
                value={webKeyDraft} minLength={6} maxLength={512} onChange={(event) => setWebKeyDraft(event.target.value)}
                disabled={busy || webKeyConfigured === undefined}
                className="h-9 w-44 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[14px] text-primary" />
              <MotionButton type="submit" disabled={busy || webKeyConfigured === undefined || webKeyDraft.trim().length < 6} className={buttonClass}>
                {t('common.save')}
              </MotionButton>
              {webKeyConfigured && <MotionButton type="button" disabled={busy} className={buttonClass} onClick={() => void execute(async () => {
                await getEngine().config.update({ webSearch: null })
                setWebKeyDraft('')
                setWebKeyConfigured(false)
              })}>{t('settings.dataEngine.webKeyRemove')}</MotionButton>}
            </form>
          </SettingsRow>
        </SettingsCard>

        <SettingsCard icon={FileJson2} title={t('settings.dataEngine.configTitle')} description={t('settings.dataEngine.configDescription')}>
          <div className="flex flex-wrap gap-2 p-4">
            <MotionButton type="button" disabled={busy || !desktop} className={buttonClass}
              onClick={() => void execute(() => getEngine().data.openFolder())}>
              <FolderOpen size={14} strokeWidth={1.8} />
              {t('settings.dataEngine.openFolder')}
            </MotionButton>
            <MotionButton type="button" disabled={busy || !desktop} className={buttonClass}
              onClick={() => void execute(() => getEngine().config.openFile())}>
              <FileJson2 size={14} strokeWidth={1.8} />
              {t('settings.dataEngine.openConfig')}
            </MotionButton>
          </div>
        </SettingsCard>

        <SettingsCard icon={Database} title={t('settings.dataEngine.cacheTitle')} description={t('settings.dataEngine.cacheDescription')}>
          <div className="p-4">
            <MotionButton
              type="button"
              onClick={() => {
                if (!window.confirm(t('settings.dataEngine.confirmClear'))) return
                void execute(async () => {
                  await window.zcode?.clearCache()
                  await refreshEngineData()
                }, t('settings.dataEngine.cleared'))
              }}
              disabled={busy || !desktop}
              className={buttonClass}
            >
              <Database size={14} strokeWidth={1.8} />
              {t('settings.dataEngine.clearCache')}
            </MotionButton>
          </div>
        </SettingsCard>

        {notice && <div role="status" className="rounded-[var(--radius-control)] border border-line bg-muted px-3.5 py-2.5 text-[13px] text-secondary">{notice}</div>}
      </div>
    </div>
  )
}
