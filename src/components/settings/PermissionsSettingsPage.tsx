import { useCallback, useEffect, useState } from 'react'
import { Hand, KeyRound, ListChecks, PencilLine, RefreshCw, ShieldAlert, ShieldCheck, Trash2, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { PermissionAuditEntry, PermissionGrant, SandboxDiagnostics } from '../../../electron/engine/contracts'
import type { MessageKey } from '../../i18n/translations'
import { useI18n } from '../../i18n/useI18n'
import { getEngine } from '../../services/zEngine'
import { useAppStore } from '../../store/useAppStore'
import type { PermissionModeId } from '../../types'
import { Switch } from '../ui/Controls'
import { MotionButton } from '../ui/MotionButton'
import {
  SettingsCard,
  SettingsPageHeader,
  SettingsRow,
  SettingsSegment,
} from './SettingsUI'

const modeIcons: Record<PermissionModeId, LucideIcon> = {
  ask: Hand,
  auto: PencilLine,
  plan: ListChecks,
  full: Zap,
}

const modeKeys: Record<PermissionModeId, { name: MessageKey; description: MessageKey }> = {
  ask: { name: 'permission.ask.name', description: 'permission.ask.description' },
  auto: { name: 'permission.auto.name', description: 'permission.auto.description' },
  plan: { name: 'permission.plan.name', description: 'permission.plan.description' },
  full: { name: 'permission.full.name', description: 'permission.full.description' },
}

export function PermissionsSettingsPage() {
  const { language, t } = useI18n()
  const zh = language === 'zh-CN'
  const preferences = useAppStore((state) => state.preferences)
  const updatePreferences = useAppStore((state) => state.updatePreferences)
  const setDefaultPermissionMode = useAppStore((state) => state.setDefaultPermissionMode)
  const permissionMode = preferences.defaultPermissionMode
  const [sandbox, setSandbox] = useState<SandboxDiagnostics | null>(null)
  const [grants, setGrants] = useState<PermissionGrant[]>([])
  const [audit, setAudit] = useState<PermissionAuditEntry[]>([])

  const refreshSecurity = useCallback(async () => {
    if (!window.zEngine?.security) return
    const [diag, list, logs] = await Promise.all([
      getEngine().security!.sandboxDiagnostics(),
      getEngine().security!.listGrants(),
      getEngine().security!.auditLog(20),
    ])
    setSandbox(diag)
    setGrants(list)
    setAudit(logs)
  }, [])

  useEffect(() => {
    void refreshSecurity().catch(() => {})
  }, [refreshSecurity])

  const revokeGrant = async (grantId: string) => {
    if (!window.zEngine?.security) return
    await getEngine().security!.revokeGrant(grantId)
    await refreshSecurity()
  }

  const selected = modeKeys[permissionMode]
  const SelectedIcon = modeIcons[permissionMode]

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.permissions.title')}
        description={t('settings.permissions.description')}
      />

      <div className="space-y-4">
        <SettingsCard
          icon={ShieldCheck}
          title={t('settings.permissions.modeTitle')}
          description={t('settings.permissions.modeDescription')}
        >
          <div className="p-4">
            <div className="mb-3 flex items-center gap-3 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3.5 py-3">
              <span
                className={
                  permissionMode === 'full'
                    ? 'flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] border border-warning-border bg-warning-surface text-warning'
                    : 'flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] border border-line-strong bg-surface text-secondary'
                }
              >
                <SelectedIcon size={15} strokeWidth={1.8} />
              </span>
              <div className="min-w-0">
                <div className="text-[14px] font-medium text-primary">
                  {t(selected.name)}
                </div>
                <div className="mt-0.5 text-[13px] text-muted-fg">
                  {t(selected.description)}
                </div>
              </div>
            </div>
            <SettingsSegment
              options={(Object.keys(modeKeys) as PermissionModeId[]).map((id) => ({
                value: id,
                label: t(modeKeys[id].name),
              }))}
              value={preferences.defaultPermissionMode}
              onChange={setDefaultPermissionMode}
              layoutId="settings-permission-pill"
              className="w-full"
            />
          </div>
        </SettingsCard>

        <SettingsCard
          title={t('settings.permissions.confirmTitle')}
          description={t('settings.permissions.confirmDescription')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.confirmations.fileChanges')}
              description={t('settings.confirmations.fileChangesDescription')}
            >
              <Switch
                checked={preferences.confirmFileChanges}
                onChange={(confirmFileChanges) => updatePreferences({ confirmFileChanges })}
                label={t('settings.confirmations.fileChangesAria')}
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.confirmations.commands')}
              description={t('settings.confirmations.commandsDescription')}
            >
              <Switch
                checked={preferences.confirmCommands}
                onChange={(confirmCommands) => updatePreferences({ confirmCommands })}
                label={t('settings.confirmations.commandsAria')}
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.confirmations.destructive')}
              description={t('settings.confirmations.destructiveDescription')}
            >
              <Switch
                checked={preferences.confirmDestructiveActions}
                onChange={(confirmDestructiveActions) =>
                  updatePreferences({ confirmDestructiveActions })
                }
                label={t('settings.confirmations.destructiveAria')}
              />
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={ShieldAlert}
          title={zh ? '安全沙箱与隔离状态' : 'Sandbox Isolation Status'}
          description={sandbox?.reason || (sandbox?.available ? (zh ? '系统级命令沙箱正在保护文件系统与网络边界。' : 'OS command sandbox is enforcing filesystem and network boundaries.') : (zh ? '当前平台未检测到可用沙箱，危险命令执行将默认拒绝。' : 'No verified OS sandbox available; dangerous command execution is denied by default.'))}
          action={
            <MotionButton
              type="button"
              onClick={() => void refreshSecurity()}
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-2.5 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
            >
              <RefreshCw size={13} />
              {zh ? '刷新' : 'Refresh'}
            </MotionButton>
          }
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={zh ? '当前沙箱后端' : 'Active Sandbox Backend'}
              description={sandbox ? `${sandbox.platform} · ${sandbox.available ? (zh ? '已启用' : 'Available') : (zh ? '不可用（fail-closed）' : 'Unavailable (fail-closed)')}` : '…'}
            >
              <span className="rounded-full border border-line px-2.5 py-1 font-mono text-[12px] text-primary">
                {sandbox?.backend ?? 'checking'}
              </span>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={KeyRound}
          title={zh ? '已授予的持久/会话权限' : 'Active Permission Grants'}
          description={zh ? '由统一权限中心在真实执行层强制校验，可随时撤销。' : 'Enforced in the execution layer by Permission Engine. Revoke any grant at any time.'}
        >
          <div className="divide-y divide-line">
            {grants.length === 0 ? (
              <div className="px-4 py-5 text-[13px] text-muted-fg">
                {zh ? '暂无会话或项目级持久化授权' : 'No session or project grants active'}
              </div>
            ) : (
              grants.map((grant) => (
                <SettingsRow
                  key={grant.id}
                  title={`${grant.action} · [${grant.scope}]`}
                  description={`${grant.resourcePattern}${grant.projectRoot ? ` · ${grant.projectRoot}` : ''}`}
                >
                  <MotionButton
                    type="button"
                    onClick={() => void revokeGrant(grant.id)}
                    className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line px-2.5 text-[12.5px] text-red-400 hover:bg-hover"
                  >
                    <Trash2 size={13} />
                    {zh ? '撤销' : 'Revoke'}
                  </MotionButton>
                </SettingsRow>
              ))
            )}
          </div>
        </SettingsCard>

        {audit.length > 0 && (
          <SettingsCard
            icon={ShieldCheck}
            title={zh ? '近期权限审计记录' : 'Recent Permission Audit Log'}
            description={zh ? '记录最近 20 条真实执行层权限判定。' : 'Last 20 execution-layer permission evaluations.'}
          >
            <div className="divide-y divide-line">
              {audit.slice(0, 8).map((entry) => (
                <div key={entry.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12.5px]">
                  <div className="min-w-0">
                    <span className="font-mono text-primary">{entry.action}</span>
                    <span className="mx-1.5 text-muted-fg">·</span>
                    <span className="truncate text-secondary">{entry.resource}</span>
                  </div>
                  <span className="shrink-0 rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted-fg">
                    {entry.decision}
                  </span>
                </div>
              ))}
            </div>
          </SettingsCard>
        )}
      </div>
    </div>
  )
}