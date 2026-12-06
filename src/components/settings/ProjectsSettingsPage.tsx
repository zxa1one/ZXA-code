import { FolderGit2, FolderPlus, X } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { useAppStore } from '../../store/useAppStore'
import { cn } from '../../lib/cn'
import { SettingsCard, SettingsPageHeader } from './SettingsUI'
import { MotionButton } from '../ui/MotionButton'

export function ProjectsSettingsPage() {
  const { t } = useI18n()
  const projects = useAppStore((state) => state.projects)
  const selectedProjectId = useAppStore((state) => state.selectedProjectId)
  const setSelectedProject = useAppStore((state) => state.setSelectedProject)
  const chooseProjectDirectory = useAppStore((state) => state.chooseProjectDirectory)
  const openProjectCreate = useAppStore((state) => state.openProjectCreate)
  const removeProject = useAppStore((state) => state.removeProject)

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.projects.title')}
        description={t('settings.projects.description')}
      />

      <SettingsCard
        icon={FolderGit2}
        title={t('settings.projects.title')}
        description={t('settings.projects.hint')}
        action={
          <div className="flex items-center gap-2">
            <MotionButton
              type="button"
              onClick={openProjectCreate}
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-transparent px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary"
            >
              <FolderGit2 size={13} strokeWidth={1.8} />
              {t('sidebar.newProject')}
            </MotionButton>
            <MotionButton
              type="button"
              onClick={() => void chooseProjectDirectory()}
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary"
            >
              <FolderPlus size={13} strokeWidth={1.8} />
              {t('settings.projects.add')}
            </MotionButton>
          </div>
        }
      >
        {projects.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <div className="text-[14px] text-muted-fg">{t('settings.projects.empty')}</div>
            <p className="mx-auto mt-1 max-w-[380px] text-[13px] leading-5 text-faint">
              {t('settings.projects.emptyHint')}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <MotionButton
                type="button"
                onClick={() => void chooseProjectDirectory()}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary"
              >
                <FolderPlus size={13} strokeWidth={1.8} />
                {t('sidebar.addFolder')}
              </MotionButton>
              <MotionButton
                type="button"
                onClick={openProjectCreate}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-transparent px-2.5 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary"
              >
                <FolderGit2 size={13} strokeWidth={1.8} />
                {t('sidebar.newProject')}
              </MotionButton>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {projects.map((project) => {
              const active = project.id === selectedProjectId
              return (
                <div
                  key={project.id}
                  className={cn(
                    'group flex min-h-[56px] items-center gap-3 px-4 py-3 transition-colors',
                    active ? 'bg-[var(--accent-soft)]' : 'hover:bg-soft',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border bg-elevated',
                      active ? 'border-line-focus text-primary' : 'border-line-strong text-muted-fg',
                    )}
                  >
                    <FolderGit2 size={15} strokeWidth={1.7} />
                  </span>
                  <MotionButton
                    type="button"
                    onClick={() => setSelectedProject(project.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-[14px] font-medium text-primary">
                      {project.name}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[13.5px] text-muted-fg">
                      {project.path}
                    </div>
                  </MotionButton>
                  {active && (
                    <span className="shrink-0 rounded-[5px] border border-line-strong bg-elevated px-2 py-1 text-[13px] text-secondary">
                      {t('settings.projects.current')}
                    </span>
                  )}
                  <MotionButton
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          t('sidebar.removeProjectConfirm', { project: project.name }),
                        )
                      ) {
                        removeProject(project.id)
                      }
                    }}
                    aria-label={t('settings.projects.remove', { name: project.name })}
                    title={t('settings.projects.remove', { name: project.name })}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-fg opacity-0 transition-all hover:bg-hover hover:text-primary group-hover:opacity-100"
                  >
                    <X size={13} />
                  </MotionButton>
                </div>
              )
            })}
          </div>
        )}
      </SettingsCard>
    </div>
  )
}