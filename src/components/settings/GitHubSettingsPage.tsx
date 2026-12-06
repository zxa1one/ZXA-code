import { useEffect, useState } from 'react'
import { CheckCircle2, GitPullRequest, KeyRound, RefreshCw, ShieldCheck, Terminal } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { githubIssue, githubIssueKey } from '../../services/github'
import { getDesktopBridge } from '../../services/zEngine'
import { useAppStore } from '../../store/useAppStore'
import type { GitHubIssue, GitHubRepository } from '../../types'
import { MotionButton } from '../ui/MotionButton'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

const control = 'flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-50'

function AccountAvatar({ url, login }: { url: string | null; login: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line-strong bg-elevated text-[13px] font-semibold uppercase text-secondary">
      {url && !failed
        ? <img src={url} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setFailed(true)} />
        : login.slice(0, 1)}
    </span>
  )
}

export function GitHubSettingsPage() {
  const { t } = useI18n()
  const status = useAppStore((state) => state.githubStatus)
  const statusError = useAppStore((state) => state.githubStatusError)
  const checking = useAppStore((state) => state.githubLoading)
  const refreshStatus = useAppStore((state) => state.refreshGitHubStatus)
  const connectGitHub = useAppStore((state) => state.connectGitHub)
  const disconnectGitHub = useAppStore((state) => state.disconnectGitHub)
  const directory = useAppStore((state) =>
    state.projects.find(({ id }) => id === state.selectedProjectId)?.path,
  )
  const [token, setToken] = useState('')
  const [pending, setPending] = useState<'connect' | 'disconnect' | null>(null)
  const [tokenError, setTokenError] = useState<GitHubIssue | null>(null)
  const [repository, setRepository] = useState<{ directory: string; value?: GitHubRepository; error?: GitHubIssue }>()
  const [repoRevision, setRepoRevision] = useState(0)
  const activeRepository = repository?.directory === directory ? repository : undefined
  const repoDescription = !directory ? t(githubIssueKey('project-required')) :
    activeRepository?.error ? t(githubIssueKey(activeRepository.error)) :
      activeRepository?.value ? `${activeRepository.value.owner}/${activeRepository.value.repo}` : t('settings.github.checkingRepo')
  const authIssue = tokenError ?? status?.patError
  const statusLabel = status?.connected ? t('settings.github.connected')
    : checking ? t('settings.github.refreshing') : t('settings.github.disconnected')

  useEffect(() => { void refreshStatus() }, [refreshStatus])

  useEffect(() => {
    if (!directory) return
    let active = true
    const bridge = getDesktopBridge()?.github
    if (!bridge) {
      setRepository({ directory, error: 'unavailable' })
      return
    }
    void bridge.repository(directory).then(
      (value) => { if (active) setRepository({ directory, value }) },
      (error) => { if (active) setRepository({ directory, error: githubIssue(error) }) },
    )
    return () => { active = false }
  }, [directory, repoRevision])

  async function updateToken(operation: 'connect' | 'disconnect') {
    if (pending || (operation === 'connect' && !token.trim())) return
    setPending(operation)
    setTokenError(null)
    try {
      if (operation === 'connect') await connectGitHub(token)
      else await disconnectGitHub()
      setToken('')
    } catch (error) {
      setTokenError(githubIssue(error))
    } finally {
      setPending(null)
    }
  }

  async function openRepository() {
    if (!directory || !activeRepository?.value) return
    try {
      const bridge = getDesktopBridge()?.github
      if (!bridge) throw new Error('[github:unavailable]')
      await bridge.openRepository(directory)
    } catch (error) {
      const issue = githubIssue(error)
      setRepository((current) => current?.directory === directory ? { ...current, error: issue } : current)
    }
  }

  return (
    <div>
      <SettingsPageHeader title={t('settings.github.title')} description={t('settings.github.description')} />
      <div className="space-y-4">
        <SettingsCard icon={GitPullRequest} title={t('settings.github.statusTitle')} description={t('settings.github.statusDescription')}
          action={
            <span role="status" className={cn(
              'flex items-center gap-1.5 rounded-[5px] border border-line px-2 py-1 text-[13px]',
              status?.connected ? 'text-secondary' : 'text-muted-fg',
            )}>
              <span className={cn('h-[6px] w-[6px] rounded-full', status?.connected ? 'bg-online' : 'bg-faint')} />
              {statusLabel}
            </span>
          }>
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.github.account')}
              description={status?.source ? t(status.source === 'gh' ? 'settings.github.sourceGh' : 'settings.github.sourcePat') : undefined}>
              {status?.login ? (
                <div className="flex max-w-[300px] items-center gap-2 text-[14px] text-primary">
                  <AccountAvatar key={status.avatarUrl ?? status.login} url={status.avatarUrl} login={status.login} />
                  <span className="min-w-0">
                    <span className="block truncate">{status.name ?? status.login}</span>
                    {status.name && <span className="block truncate text-[12px] text-muted-fg">@{status.login}</span>}
                  </span>
                </div>
              ) : <span className="text-[14px] text-muted-fg">{statusLabel}</span>}
            </SettingsRow>
            <SettingsRow title={t('settings.github.repository')} description={repoDescription}>
              <MotionButton type="button" className={control} disabled={!activeRepository?.value}
                onClick={() => void openRepository()}>
                <GitPullRequest size={13} />
                {t('settings.github.openRepo')}
              </MotionButton>
            </SettingsRow>
            <SettingsRow title={t('settings.github.statusTitle')} description={statusError ? t(githubIssueKey(statusError)) : undefined}>
              <MotionButton type="button" className={control} disabled={checking || Boolean(pending)}
                onClick={() => { void refreshStatus(); setRepoRevision((value) => value + 1) }}>
                <RefreshCw size={13} className={checking ? 'animate-spin motion-reduce:animate-none' : ''} />
                {checking ? t('settings.github.refreshing') : t('settings.github.refresh')}
              </MotionButton>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard icon={Terminal} title={t('settings.github.ghTitle')} description={t('settings.github.ghDescription')}>
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.github.ghTitle')}>
              <span className="flex items-center gap-1.5 text-[13px] text-secondary">
                <CheckCircle2 size={13} className={status?.ghInstalled ? 'text-online' : 'text-muted-fg'} />
                {t(status?.ghInstalled ? 'settings.github.ghInstalled' :
                  status?.ghError ? 'settings.github.ghCheckFailed' :
                  checking ? 'settings.github.refreshing' : 'settings.github.ghMissing')}
              </span>
            </SettingsRow>
            <SettingsRow title={t('settings.github.sourceGh')} description={status?.ghError ? t(githubIssueKey(status.ghError)) : undefined}>
              <span className="text-[13px] text-secondary">
                {t(status?.ghAuthenticated ? 'settings.github.ghAuthenticated'
                  : checking ? 'settings.github.refreshing' : 'settings.github.ghNotAuthenticated')}
              </span>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard icon={KeyRound} title={t('settings.github.patTitle')} description={t('settings.github.patDescription')}>
          <div className="p-4">
            <div className="flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 transition-colors focus-within:border-line-focus">
              <ShieldCheck size={14} className="shrink-0 text-muted-fg" />
              <input type="password" value={token} aria-label={t('settings.github.patTitle')} readOnly={Boolean(pending)}
                onChange={(event) => { setToken(event.target.value); setTokenError(null) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) void updateToken('connect')
                }}
                placeholder={t('settings.github.patPlaceholder')} autoComplete="off" spellCheck={false}
                className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-primary outline-none placeholder:font-sans placeholder:text-placeholder" />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <span role={authIssue ? 'alert' : 'status'} className={cn('text-[13px]', authIssue ? 'text-warning' : 'text-muted-fg')}>
                {authIssue ? t(githubIssueKey(authIssue)) : status?.source === 'pat'
                  ? t('settings.github.connectedAs', { login: status.login ?? '' }) : t('settings.github.pullRequestsNote')}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {status?.patPresent && (
                  <MotionButton type="button" className={control} onClick={() => void updateToken('disconnect')} disabled={Boolean(pending)}>
                    {pending === 'disconnect' ? t('settings.github.disconnecting') : t('settings.github.disconnect')}
                  </MotionButton>
                )}
                <MotionButton type="button" onClick={() => void updateToken('connect')} disabled={!token.trim() || Boolean(pending)}
                  className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] bg-primary px-3 text-[13px] font-medium text-canvas disabled:opacity-50">
                  {pending === 'connect' ? t('settings.github.connecting') : t('settings.github.connect')}
                </MotionButton>
              </div>
            </div>
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}
