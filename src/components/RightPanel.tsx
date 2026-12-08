import { AnimatePresence, motion } from 'framer-motion'
import {
  Brain,
  FileCode2,
  FileText,
  FolderGit2,
  GitBranch,
  Hand,
  HardDrive,
  ListChecks,
  PencilLine,
  X,
  Zap,
} from 'lucide-react'
import type { MessageKey } from '../i18n/translations'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import { thinkingLabel } from '../lib/thinkingOptions'
import { useAppStore } from '../store/useAppStore'
import type { PermissionModeId } from '../types'
import { IconButton, SectionLabel } from './ui/Controls'

const permissionNameKeys: Record<PermissionModeId, MessageKey> = {
  ask: 'permission.ask.name',
  auto: 'permission.auto.name',
  plan: 'permission.plan.name',
  full: 'permission.full.name',
}

export function RightPanel() {
  const { language, t } = useI18n()
  const rightPanelOpen = useAppStore((state) => state.rightPanelOpen)
  const activeSessionTitle = useAppStore((state) =>
    state.activeSessionId
      ? state.sessions.find((session) => session.id === state.activeSessionId)?.title
      : null,
  )
  const project = useAppStore((state) =>
    state.projects.find((item) => item.id === state.selectedProjectId),
  )
  const model = useAppStore((state) =>
    state.models.find((item) => item.id === state.selectedModelId),
  )
  const permission = useAppStore((state) =>
    state.permissionModes.find((item) => item.id === state.permissionMode),
  )
  const engineStatus = useAppStore((state) => state.engineStatus)
  const engineVersion = useAppStore((state) => state.engineVersion)
  const selectedThinkingLevel = useAppStore((state) => state.selectedThinkingLevel)
  const selectedThinkingLabel = thinkingLabel(model?.thinkingOptions.find(({ id }) => id === selectedThinkingLevel), language)
  const toggleRightPanel = useAppStore((state) => state.toggleRightPanel)
  const contextFiles = [
    { name: 'src/App.tsx', meta: t('rightPanel.context.app'), type: 'code' as const },
    {
      name: 'src/styles/tokens.css',
      meta: t('rightPanel.context.tokens'),
      type: 'style' as const,
    },
    { name: 'SPEC.md', meta: t('rightPanel.context.spec'), type: 'doc' as const },
  ]

  const PermissionIcon =
    permission?.id === 'ask'
      ? Hand
      : permission?.id === 'auto'
        ? PencilLine
        : permission?.id === 'plan'
          ? ListChecks
          : Zap

  return (
    <AnimatePresence initial={false}>
      {rightPanelOpen && (
        <motion.aside
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 288, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="relative h-full shrink-0 overflow-hidden border-l border-line bg-sidebar"
          aria-label={t('rightPanel.title')}
        >
          <div className="flex h-full w-[288px] flex-col">
            <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-line px-3.5">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-medium text-primary">
                  {t('rightPanel.title')}
                </span>
              </div>
              <IconButton
                label={t('rightPanel.close')}
                icon={<X size={14} strokeWidth={1.8} />}
                size="sm"
                onClick={toggleRightPanel}
              />
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4">
              <section>
                <SectionLabel>{t('rightPanel.currentSession')}</SectionLabel>
                <div className="mt-2 rounded-[var(--radius-control)] border border-line-strong bg-surface p-3">
                  <p className="truncate text-[13.5px] font-medium text-primary">
                    {activeSessionTitle ?? 'New chat'}
                  </p>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-muted-fg">
                    <span className="h-[5px] w-[5px] rounded-full bg-online shadow-[0_0_0_2.5px_var(--status-online-soft)]" />
                    {t('rightPanel.localSessionSaved')}
                  </div>
                </div>
              </section>

              <section className="mt-5">
                <SectionLabel>{t('rightPanel.runtime')}</SectionLabel>
                <div className="mt-2 divide-y divide-line overflow-hidden rounded-[var(--radius-control)] border border-line-strong bg-surface">
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <FolderGit2 size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                    <span className="text-[13px] text-secondary">{t('rightPanel.project')}</span>
                    <span className="ml-auto max-w-[150px] truncate text-[13px] text-primary">
                      {project?.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <GitBranch size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                    <span className="text-[13px] text-secondary">{t('rightPanel.branch')}</span>
                    <span className="ml-auto truncate font-mono text-[12.5px] text-primary">
                      {project?.branch || '—'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <HardDrive size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                    <span className="text-[13px] text-secondary">{t('rightPanel.directory')}</span>
                    <span className="ml-auto max-w-[156px] truncate font-mono text-[12.5px] text-primary">
                      {project?.path}
                    </span>
                  </div>
                </div>
              </section>

              <section className="mt-5">
                <SectionLabel>{t('rightPanel.modelPermissions')}</SectionLabel>
                <div className="mt-2 divide-y divide-line overflow-hidden rounded-[var(--radius-control)] border border-line-strong bg-surface">
                  <div className="px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] text-secondary">{t('rightPanel.model')}</span>
                      <span className="ml-auto max-w-[170px] truncate text-[13px] text-primary">
                        {model?.name}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[12.5px] text-muted-fg">
                      {model?.provider} · {t('rightPanel.viaLocalProxy')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <Brain size={12.5} strokeWidth={1.7} className="text-muted-fg" />
                    <span className="text-[13px] text-secondary">{t('rightPanel.thinkingLevel')}</span>
                    <span className="ml-auto text-[13px] text-primary">
                      {selectedThinkingLabel || t('modelPicker.default')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <PermissionIcon
                      size={12.5}
                      strokeWidth={1.8}
                      className={permission?.id === 'full' ? 'text-warning' : 'text-muted-fg'}
                    />
                    <span className="text-[13px] text-secondary">{t('rightPanel.permission')}</span>
                    <span className="ml-auto max-w-[150px] truncate text-[13px] text-primary">
                      {permission ? t(permissionNameKeys[permission.id]) : '—'}
                    </span>
                  </div>
                </div>
              </section>

              <section className="mt-5">
                <div className="flex items-center justify-between">
                  <SectionLabel>{t('rightPanel.context')}</SectionLabel>
                  <span className="font-mono text-[12.5px] text-muted-fg">
                    {contextFiles.length.toString().padStart(2, '0')}
                  </span>
                </div>
                <div className="mt-2 space-y-1">
                  {contextFiles.map((file) => (
                    <div
                      key={file.name}
                      className="group flex items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 transition-colors hover:bg-hover"
                    >
                      {file.type === 'code' ? (
                        <FileCode2 size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                      ) : (
                        <FileText size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-mono text-[12.5px] text-secondary group-hover:text-primary">
                          {file.name}
                        </span>
                        <span className="block text-[12.5px] text-muted-fg">{file.meta}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="mt-6 rounded-[var(--radius-control)] border border-line bg-muted p-3">
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'h-[6px] w-[6px] rounded-full',
                      engineStatus === 'online'
                        ? 'bg-online shadow-[0_0_0_3px_var(--status-online-soft)]'
                        : engineStatus === 'checking'
                          ? 'animate-soft-pulse bg-placeholder'
                          : 'bg-faint',
                    )}
                  />
                  <span className="text-[12.5px] font-medium text-primary">
                    {engineStatus === 'online'
                      ? t('rightPanel.engineOnline')
                      : engineStatus === 'checking'
                        ? t('rightPanel.engineChecking')
                        : t('rightPanel.engineOffline')}
                  </span>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-4 text-muted-fg">
                  127.0.0.1:4096
                  {engineVersion
                    ? ` · ${t('rightPanel.engineVersion', { version: engineVersion })}`
                    : ''} · API{' '}
                  {t('rightPanel.connectionNote')}
                </p>
              </div>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}