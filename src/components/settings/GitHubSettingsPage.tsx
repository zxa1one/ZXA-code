import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  GitPullRequest,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { useAppStore } from '../../store/useAppStore'
import { cn } from '../../lib/cn'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

export function GitHubSettingsPage() {
  const { t } = useI18n()
  const githubStatus = useAppStore((state) => state.githubStatus)
  const githubLoading = useAppStore((state) => state.githubLoading)
  const refreshGitHubStatus = useAppStore((state) => state.refreshGitHubStatus)
  const connectGitHub = useAppStore((state) => state.connectGitHub)
  const disconnectGitHub = useAppStore((state) => state.disconnectGitHub)
  const openGitHubRepo = useAppStore((state) => state.openGitHubRepo)
  const selectedProject = useAppStore((state) =>
    state.projects.find((project) => project.id === state.selectedProjectId),
  )
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void refreshGitHubStatus()
  }, [refreshGitHubStatus])

  const connect = async () => {
    if (!token.trim() || githubLoading) return
    setError(null)
    try {
      await connectGitHub(token.trim())
      setToken('')
    } catch (connectError) {
      setError(
        connectError instanceof Error
          ? connectError.message
          : t('settings.github.invalid'),
      )
    }
  }

  const statusLabel = githubStatus?.connected
    ? t('settings.github.connected')
    : t('settings.github.disconnected')

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.github.title')}
        description={t('settings.github.description')}
      />

      <div className="space-y-4">
        <SettingsCard
          icon={GitPullRequest}
          title={t('settings.github.statusTitle')}
          description={t('settings.github.statusDescription')}
          action={
            <span
              className={cn(
                'flex items-center gap-1.5 rounded-[5px] border border-line px-2 py-1 text-[13px]',
                githubStatus?.connected ? 'text-secondary' : 'text-muted-fg',
              )}
            >
              <span
                className={cn(
                  'h-[6px] w-[6px] rounded-full',
                  githubStatus?.connected ? 'bg-online' : 'bg-faint',
                )}
              />
              {statusLabel}
            </span>
          }
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.github.account')}
              description={
                githubStatus?.source === 'gh'
                  ? t('settings.github.sourceGh')
                  : githubStatus?.source === 'pat'
                    ? t('settings.github.sourcePat')
                    : undefined
              }
            >
              {githubStatus?.connected ? (
                <span className="flex items-center gap-2 text-[14px] text-primary">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full border border-line-strong bg-elevated text-[13.5px] font-semibold uppercase text-secondary">
                    {(githubStatus.login ?? 'G').slice(0, 1)}
                  </span>
                  {githubStatus.login ?? t('settings.github.connected')}
                </span>
              ) : (
                <span className="text-[14px] text-muted-fg">
                  {t('settings.github.disconnected')}
                </span>
              )}
            </SettingsRow>
            <SettingsRow title={t('settings.github.pullRequestsNote')}>
              <button
                type="button"
                onClick={() => void openGitHubRepo(selectedProject?.path)}
                disabled={!selectedProject}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
              >
                <GitPullRequest size={13} />
                {t('settings.github.openRepo')}
              </button>
            </SettingsRow>
            <SettingsRow title={t('settings.github.statusTitle')}>
              <button
                type="button"
                onClick={() => void refreshGitHubStatus()}
                disabled={githubLoading}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50"
              >
                <RefreshCw
                  size={13}
                  className={githubLoading ? 'animate-spin' : ''}
                />
                {githubLoading ? t('settings.github.refreshing') : t('settings.github.refresh')}
              </button>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Terminal}
          title={t('settings.github.ghTitle')}
          description={t('settings.github.ghDescription')}
        >
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.github.ghTitle')}>
              <span className="flex items-center gap-1.5 text-[13px] text-secondary">
                <CheckCircle2
                  size={13}
                  className={githubStatus?.ghInstalled ? 'text-online' : 'text-muted-fg'}
                />
                {githubStatus?.ghInstalled
                  ? t('settings.github.ghInstalled')
                  : t('settings.github.ghMissing')}
              </span>
            </SettingsRow>
            <SettingsRow title={t('settings.github.sourceGh')}>
              <span className="text-[13px] text-secondary">
                {githubStatus?.ghAuthenticated
                  ? t('settings.github.ghAuthenticated')
                  : t('settings.github.ghNotAuthenticated')}
              </span>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={KeyRound}
          title={t('settings.github.patTitle')}
          description={t('settings.github.patDescription')}
        >
          <div className="p-4">
            <div className="flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 transition-colors focus-within:border-line-focus">
              <ShieldCheck size={14} className="shrink-0 text-muted-fg" />
              <input
                type="password"
                value={token}
                onChange={(event) => {
                  setToken(event.target.value)
                  setError(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void connect()
                }}
                placeholder={t('settings.github.patPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-primary outline-none placeholder:font-sans placeholder:text-placeholder"
              />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className={cn('text-[13px]', error ? 'text-warning' : 'text-muted-fg')}>
                {error ??
                  (githubStatus?.connected && githubStatus.source === 'pat'
                    ? t('settings.github.connectedAs', {
                        login: githubStatus.login ?? '',
                      })
                    : t('settings.github.pullRequestsNote'))}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {githubStatus?.patPresent && (
                  <button
                    type="button"
                    onClick={() => void disconnectGitHub()}
                    className="flex h-8 items-center rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-secondary hover:bg-hover hover:text-primary"
                  >
                    {t('settings.github.disconnect')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void connect()}
                  disabled={!token.trim() || githubLoading}
                  className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] bg-primary px-3 text-[13px] font-medium text-canvas disabled:opacity-50"
                >
                  {githubLoading ? t('settings.github.connecting') : t('settings.github.connect')}
                </button>
              </div>
            </div>
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}