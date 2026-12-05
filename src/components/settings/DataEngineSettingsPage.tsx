import { useState } from 'react'
import { Database, FileJson2, RefreshCw, RotateCw, Server } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { opencodeApi } from '../../services/opencode'
import { useAppStore } from '../../store/useAppStore'
import { cn } from '../../lib/cn'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

export function DataEngineSettingsPage() {
  const { t } = useI18n()
  const engineStatus = useAppStore((state) => state.engineStatus)
  const engineVersion = useAppStore((state) => state.engineVersion)
  const engineBaseUrl = useAppStore((state) => state.engineBaseUrl)
  const refreshEngineData = useAppStore((state) => state.refreshEngineData)
  const retryEngine = useAppStore((state) => state.retryEngine)
  const clearCachedSessions = useAppStore((state) => state.clearCachedSessions)
  const [busy, setBusy] = useState<'restart' | 'clear' | 'reload' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const restart = async () => {
    if (busy) return
    setBusy('restart')
    setNotice(null)
    try {
      if (window.zcode?.engine?.restart) {
        await window.zcode.engine.restart()
      }
      await retryEngine()
      await refreshEngineData()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const clearCache = async () => {
    if (busy) return
    const confirmed = window.confirm(t('settings.dataEngine.confirmClear'))
    if (!confirmed) return
    setBusy('clear')
    try {
      await window.zcode?.clearCache?.()
      clearCachedSessions()
      setNotice(t('settings.dataEngine.cleared'))
    } finally {
      setBusy(null)
    }
  }

  const openConfig = async () => {
    try {
      await window.zcode?.config?.openFile?.()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }

  const reloadConfig = async () => {
    if (busy) return
    setBusy('reload')
    setNotice(null)
    try {
      await opencodeApi.reloadConfig()
      await refreshEngineData()
      setNotice(t('settings.dataEngine.reloaded'))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.dataEngine.title')}
        description={t('settings.dataEngine.description')}
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Server}
          title={t('settings.dataEngine.engineTitle')}
          description={t('settings.dataEngine.engineDescription')}
          action={
            <span
              className={cn(
                'flex items-center gap-1.5 rounded-[5px] border border-line px-2 py-1 text-[13px]',
                engineStatus === 'online' ? 'text-secondary' : 'text-muted-fg',
              )}
            >
              <span
                className={cn(
                  'h-[6px] w-[6px] rounded-full',
                  engineStatus === 'online'
                    ? 'bg-online'
                    : engineStatus === 'checking'
                      ? 'animate-soft-pulse bg-placeholder'
                      : 'bg-faint',
                )}
              />
              {engineStatus === 'online'
                ? t('settings.engineOnline')
                : engineStatus === 'checking'
                  ? t('settings.engineChecking')
                  : t('settings.engineOffline')}
            </span>
          }
        >
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.dataEngine.address')}>
              <span className="font-mono text-[13px] text-secondary">
                {engineBaseUrl ?? '127.0.0.1:4096'}
              </span>
            </SettingsRow>
            <SettingsRow title={t('settings.dataEngine.version')}>
              <span className="font-mono text-[13px] text-secondary">
                {engineVersion ?? t('settings.dataEngine.unknown')}
              </span>
            </SettingsRow>
            <SettingsRow title={t('settings.dataEngine.restart')}>
              <button
                type="button"
                onClick={() => void restart()}
                disabled={Boolean(busy)}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
              >
                <RotateCw size={13} className={busy === 'restart' ? 'animate-spin' : ''} />
                {busy === 'restart'
                  ? t('settings.dataEngine.restarting')
                  : t('settings.dataEngine.restart')}
              </button>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={FileJson2}
          title={t('settings.dataEngine.configTitle')}
          description={t('settings.dataEngine.configDescription')}
        >
          <div className="flex flex-wrap gap-2 p-4">
            <button
              type="button"
              onClick={() => void openConfig()}
              className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[14px] text-secondary transition-colors hover:bg-hover hover:text-primary"
            >
              <FileJson2 size={14} strokeWidth={1.8} />
              {t('settings.dataEngine.openConfig')}
            </button>
            <button
              type="button"
              onClick={() => void reloadConfig()}
              disabled={Boolean(busy)}
              className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[14px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
            >
              <RefreshCw
                size={14}
                strokeWidth={1.8}
                className={busy === 'reload' ? 'animate-spin' : ''}
              />
              {busy === 'reload'
                ? t('settings.dataEngine.reloading')
                : t('settings.dataEngine.reloadConfig')}
            </button>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Database}
          title={t('settings.dataEngine.cacheTitle')}
          description={t('settings.dataEngine.cacheDescription')}
        >
          <div className="p-4">
            <button
              type="button"
              onClick={() => void clearCache()}
              disabled={Boolean(busy)}
              className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[14px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
            >
              <Database size={14} strokeWidth={1.8} />
              {t('settings.dataEngine.clearCache')}
            </button>
          </div>
        </SettingsCard>

        {notice && (
          <div className="rounded-[var(--radius-control)] border border-line bg-muted px-3.5 py-2.5 text-[13px] text-secondary">
            {notice}
          </div>
        )}
      </div>
    </div>
  )
}