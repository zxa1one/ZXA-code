import { Hand, ListChecks, PencilLine, ShieldCheck, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { MessageKey } from '../../i18n/translations'
import { useI18n } from '../../i18n/useI18n'
import { useAppStore } from '../../store/useAppStore'
import type { PermissionModeId } from '../../types'
import { Switch } from '../ui/Controls'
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
  const { t } = useI18n()
  const preferences = useAppStore((state) => state.preferences)
  const updatePreferences = useAppStore((state) => state.updatePreferences)
  const setDefaultPermissionMode = useAppStore((state) => state.setDefaultPermissionMode)
  const permissionMode = preferences.defaultPermissionMode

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
      </div>
    </div>
  )
}