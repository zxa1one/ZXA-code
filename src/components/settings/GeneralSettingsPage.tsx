import { Bell, Clock3, Code2, Languages, MessageSquare, PanelLeft } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { isMacPlatform } from '../../lib/platform'
import { useAppStore } from '../../store/useAppStore'
import type {
  EditorId,
  GroupByMode,
  Language,
  ReplyStyle,
  SidebarRows,
  StartupBehavior,
} from '../../types'
import { Switch } from '../ui/Controls'
import {
  SettingsCard,
  SettingsPageHeader,
  SettingsRow,
  SettingsSegment,
  SettingsSelect,
} from './SettingsUI'

export function GeneralSettingsPage() {
  const preferences = useAppStore((state) => state.preferences)
  const updatePreferences = useAppStore((state) => state.updatePreferences)
  const sidebarGroupBy = useAppStore((state) => state.sidebarGroupBy)
  const sidebarRows = useAppStore((state) => state.sidebarRows)
  const showPullRequests = useAppStore((state) => state.showPullRequests)
  const setSidebarGroupBy = useAppStore((state) => state.setSidebarGroupBy)
  const setSidebarRows = useAppStore((state) => state.setSidebarRows)
  const setShowPullRequests = useAppStore((state) => state.setShowPullRequests)
  const { t } = useI18n()

  const languageOptions: Array<{ value: Language; label: string }> = [
    { value: 'zh-CN', label: t('settings.language.zh') },
    { value: 'en', label: t('settings.language.en') },
  ]

  const editorOptions: Array<{ value: EditorId; label: string; description: string }> = [
    { value: 'vscode', label: 'Visual Studio Code', description: t('settings.editor.vscode') },
    { value: 'cursor', label: 'Cursor', description: t('settings.editor.cursor') },
    { value: 'zed', label: 'Zed', description: t('settings.editor.zed') },
    ...(isMacPlatform
      ? [{ value: 'xcode' as EditorId, label: 'Xcode', description: t('settings.editor.xcode') }]
      : []),
    {
      value: 'system',
      label: t('settings.editor.system'),
      description: t('settings.editor.systemDescription'),
    },
  ]

  const groupByOptions: Array<{ value: GroupByMode; label: string }> = [
    { value: 'status', label: t('settings.sidebar.group.status') },
    { value: 'project', label: t('settings.sidebar.group.project') },
    { value: 'date', label: t('settings.sidebar.group.date') },
    { value: 'none', label: t('settings.sidebar.group.none') },
    { value: 'running', label: t('settings.sidebar.group.running') },
  ]

  const rowOptions: Array<{ value: SidebarRows; label: string }> = [
    { value: 'one-line', label: t('settings.sidebar.rows.oneLine') },
    { value: 'two-lines', label: t('settings.sidebar.rows.twoLines') },
  ]

  const startupOptions: Array<{ value: StartupBehavior; label: string }> = [
    { value: 'restore', label: t('settings.startup.restore') },
    { value: 'new', label: t('settings.startup.new') },
  ]

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.general.title')}
        description={t('settings.general.description')}
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Languages}
          title={t('settings.language.title')}
          description={t('settings.language.description')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.language.rowTitle')}
              description={t('settings.language.rowDescription')}
            >
              <SettingsSegment
                options={languageOptions}
                value={preferences.language}
                onChange={(language) => updatePreferences({ language })}
                layoutId="settings-language-pill"
              />
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard icon={MessageSquare} title={t('settings.reply.title')} description={t('settings.reply.description')}>
          <div className="p-4">
            <SettingsSegment<ReplyStyle>
              options={[
                { value: 'concise', label: t('settings.reply.concise') },
                { value: 'detailed', label: t('settings.reply.detailed') },
              ]}
              value={preferences.replyStyle}
              onChange={(replyStyle) => updatePreferences({ replyStyle })}
              layoutId="settings-reply-style"
              className="w-fit"
            />
          </div>
        </SettingsCard>

        {window.zcode && (
          <SettingsCard icon={Bell} title={t('settings.notifications.title')} description={t('settings.notifications.description')}>
            <SettingsRow title={t('settings.notifications.completion')}>
              <Switch label={t('settings.notifications.completion')} checked={preferences.completionNotifications}
                onChange={(completionNotifications) => updatePreferences({ completionNotifications })} />
            </SettingsRow>
          </SettingsCard>
        )}

        <SettingsCard
          icon={Code2}
          title={t('settings.editor.title')}
          description={t('settings.editor.description')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.editor.rowTitle')}
              description={t('settings.editor.rowDescription')}
            >
              <SettingsSelect
                options={editorOptions}
                value={preferences.defaultEditor}
                onChange={(defaultEditor) => updatePreferences({ defaultEditor })}
                ariaLabel={t('settings.editor.aria')}
                widthClassName="w-[190px]"
                menuWidthClassName="w-[280px]"
              />
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={PanelLeft}
          title={t('settings.sidebar.title')}
          description={t('settings.sidebar.description')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.sidebar.groupBy')}
              description={t('settings.sidebar.groupByDescription')}
            >
              <SettingsSegment
                options={groupByOptions}
                value={sidebarGroupBy}
                onChange={setSidebarGroupBy}
                layoutId="settings-groupby-pill"
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.sidebar.rows')}
              description={t('settings.sidebar.rowsDescription')}
            >
              <SettingsSegment
                options={rowOptions}
                value={sidebarRows}
                onChange={setSidebarRows}
                layoutId="settings-rows-pill"
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.sidebar.showPullRequests')}
              description={t('settings.sidebar.showPullRequestsDescription')}
            >
              <Switch
                checked={showPullRequests}
                onChange={setShowPullRequests}
                label={t('settings.sidebar.showPullRequests')}
              />
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Clock3}
          title={t('settings.startup.title')}
          description={t('settings.startup.description')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.startup.behavior')}
              description={t('settings.startup.behaviorDescription')}
            >
              <SettingsSegment
                options={startupOptions}
                value={preferences.startupBehavior}
                onChange={(startupBehavior) => updatePreferences({ startupBehavior })}
                layoutId="settings-startup-pill"
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.startup.menuBar')}
              description={t('settings.startup.menuBarDescription')}
            >
              <Switch
                checked={preferences.showInMenuBar}
                onChange={(showInMenuBar) => updatePreferences({ showInMenuBar })}
                label={t('settings.startup.menuBar')}
              />
            </SettingsRow>
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}
