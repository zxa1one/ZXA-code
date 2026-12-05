import { Command, Keyboard } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { Kbd } from '../ui/Controls'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

function Shortcut({ children }: { children: string[] }) {
  return (
    <div className="flex items-center gap-1.5">
      {children.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </div>
  )
}

export function KeyboardSettingsPage() {
  const { t } = useI18n()

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.keyboard.title')}
        description={t('settings.keyboard.description')}
      />

      <div className="space-y-4">
        <SettingsCard icon={Command} title={t('settings.keyboard.general')}>
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.keyboard.newChat')}>
              <Shortcut>{['⌘', 'N']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.search')}>
              <Shortcut>{['⌘', 'K']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.settings')}>
              <Shortcut>{['⌘', ',']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.toggleSidebar')}>
              <Shortcut>{['⌘', 'B']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.toggleRightPanel')}>
              <Shortcut>{['⌘', '⇧', 'B']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.close')}>
              <Shortcut>{['Esc']}</Shortcut>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard icon={Keyboard} title={t('settings.keyboard.composer')}>
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.keyboard.send')}>
              <Shortcut>{['↵']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.newline')}>
              <Shortcut>{['⇧', '↵']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.mention')}>
              <Shortcut>{['@']}</Shortcut>
            </SettingsRow>
            
          </div>
        </SettingsCard>

        <SettingsCard title={t('settings.keyboard.permissions')}>
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.keyboard.permissionQuick')}>
              <Shortcut>{['1', '–', '4']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.allowPermission')}>
              <Shortcut>{['⌘', '↵']}</Shortcut>
            </SettingsRow>
            <SettingsRow title={t('settings.keyboard.rejectPermission')}>
              <Shortcut>{['⌘', '⌫']}</Shortcut>
            </SettingsRow>
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}