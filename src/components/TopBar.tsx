import {
  ArrowLeft,
  ArrowRight,
  Eye,
  FolderGit2,
  PanelLeft,
  PanelRight,
  SlidersHorizontal,
  SquarePen,
} from 'lucide-react'
import { getSettingsPageLabel } from '../data/settingsNavigation'
import { useI18n } from '../i18n/useI18n'
import { modKey } from '../lib/platform'
import { useAppStore } from '../store/useAppStore'
import { extractGeneratedFiles, usePreviewStore } from './PreviewPanel'
import { IconButton } from './ui/Controls'
import { MotionButton } from './ui/MotionButton'

export function TopBar() {
  const sidebarMode = useAppStore((state) => state.sidebarMode)
  const rightPanelOpen = useAppStore((state) => state.rightPanelOpen)
  const settingsMode = useAppStore((state) => state.settingsMode)
  const settingsPage = useAppStore((state) => state.settingsPage)
  const language = useAppStore((state) => state.preferences.language)
  const settingsPageLabel = getSettingsPageLabel(settingsPage, language)
  const historyIndex = useAppStore((state) => state.historyIndex)
  const historyLength = useAppStore((state) => state.sessionHistory.length)
  const { t } = useI18n()
  const activeSessionTitle = useAppStore((state) => {
    if (!state.activeSessionId) return t('common.newChat')
    return (
      state.sessions.find((session) => session.id === state.activeSessionId)?.title ??
      t('common.newChat')
    )
  })
  const projectName = useAppStore(
    (state) =>
      state.projects.find((project) => project.id === state.selectedProjectId)?.name ??
      'ZXA code',
  )

  const cycleSidebarMode = useAppStore((state) => state.cycleSidebarMode)
  const toggleRightPanel = useAppStore((state) => state.toggleRightPanel)
  const previewOpen = usePreviewStore((state) => state.open)
  const togglePreview = usePreviewStore((state) => state.toggle)
  const generatedCount = useAppStore((state) => {
    if (!state.activeSessionId) return 0
    const session = state.sessions.find((item) => item.id === state.activeSessionId)
    return extractGeneratedFiles(session?.messages).length
  })
  const newChat = useAppStore((state) => state.newChat)
  const goBack = useAppStore((state) => state.goBack)
  const goForward = useAppStore((state) => state.goForward)

  return (
    <header className="window-titlebar relative z-30 flex h-[52px] shrink-0 items-center border-b border-line bg-canvas px-[18px]">
      <div className="flex items-center gap-0.5">
        <IconButton
          label={
            sidebarMode === 'expanded'
              ? (language === 'zh-CN' ? '切换为迷你侧栏' : 'Switch to mini sidebar')
              : sidebarMode === 'mini'
                ? (language === 'zh-CN' ? '隐藏侧栏' : 'Hide sidebar')
                : t('topbar.expandSidebar')
          }
          active={sidebarMode !== 'hidden'}
          icon={<PanelLeft size={16} strokeWidth={1.7} />}
          onClick={cycleSidebarMode}
        />
        <IconButton
          label={t('topbar.back')}
          icon={<ArrowLeft size={16} strokeWidth={1.7} />}
          onClick={goBack}
          disabled={historyIndex <= 0}
        />
        <IconButton
          label={t('topbar.forward')}
          icon={<ArrowRight size={16} strokeWidth={1.7} />}
          onClick={goForward}
          disabled={historyIndex >= historyLength - 1}
        />
      </div>

      <div className="mx-2.5 h-[18px] w-px bg-line" />

      <MotionButton
        type="button"
        onClick={newChat}
        title={t('topbar.newChatTitle', { mod: modKey })}
        className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[14px] font-medium text-secondary transition-colors duration-150 hover:bg-hover hover:text-primary"
      >
        <SquarePen size={15} strokeWidth={1.8} />
        <span className="hidden sm:inline">{t('topbar.new')}</span>
      </MotionButton>

      <div className="ml-auto flex min-w-0 items-center gap-3 pl-5">
        <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
          {settingsMode ? (
            <SlidersHorizontal size={13.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
          ) : (
            <FolderGit2 size={13.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
          )}
          <span className="max-w-[160px] truncate text-secondary">
            {settingsMode ? t('common.settings') : projectName}
          </span>
          <span className="px-0.5 text-muted-fg">/</span>
          <span className="max-w-[220px] truncate font-medium text-primary">
            {settingsMode ? settingsPageLabel : activeSessionTitle}
          </span>
        </div>
        {!settingsMode && (
          <>
            <div className="h-[18px] w-px bg-line" />
            <MotionButton
              type="button"
              onClick={togglePreview}
              title={language === 'zh-CN' ? '预览生成的文件' : 'Preview generated files'}
              className={`flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-[12.5px] font-medium transition-colors ${
                previewOpen
                  ? 'bg-hover text-primary'
                  : 'text-secondary hover:bg-hover hover:text-primary'
              }`}
            >
              <Eye size={14.5} strokeWidth={1.8} />
              <span>{language === 'zh-CN' ? '预览' : 'Preview'}</span>
              {generatedCount > 0 && (
                <span className="rounded-full bg-accent-primary/20 px-1.5 py-px font-mono text-[10.5px] text-accent-primary">
                  {generatedCount}
                </span>
              )}
            </MotionButton>
            <IconButton
              label={
                rightPanelOpen
                  ? t('topbar.closeRightPanel')
                  : t('topbar.openRightPanel')
              }
              active={rightPanelOpen}
              icon={<PanelRight size={16} strokeWidth={1.7} />}
              onClick={() => {
                if (!rightPanelOpen && previewOpen) usePreviewStore.getState().close()
                toggleRightPanel()
              }}
            />
          </>
        )}
      </div>
    </header>
  )
}