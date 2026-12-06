import { useState } from 'react'
import { ChevronDown, Folder, FolderGit2, FolderPlus } from 'lucide-react'
import { useI18n } from '../i18n/useI18n'
import { useAppStore } from '../store/useAppStore'
import { MenuItem, MenuLabel, MenuSeparator, Popover } from './ui/Popover'
import { MotionButton } from './ui/MotionButton'

function ProjectSelector() {
  const [open, setOpen] = useState(false)
  const { t } = useI18n()
  const projects = useAppStore((state) => state.projects)
  const selectedProjectId = useAppStore((state) => state.selectedProjectId)
  const setSelectedProject = useAppStore((state) => state.setSelectedProject)
  const chooseProjectDirectory = useAppStore((state) => state.chooseProjectDirectory)
  const openProjectCreate = useAppStore((state) => state.openProjectCreate)
  const selectedProject = projects.find((project) => project.id === selectedProjectId)

  return (
    <div className="relative">
      <MotionButton
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('hero.projectAria')}
        title={selectedProject?.path ?? t('hero.chooseProjectDir')}
        className="flex h-[29px] max-w-[265px] items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 text-[13px] text-secondary transition-colors duration-150 hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
      >
        <FolderGit2 size={12.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
        <span className="shrink-0 text-muted-fg">{t('hero.project')}</span>
        <span className="truncate font-medium text-primary">
          {selectedProject?.name ??
            (projects.length === 0 ? t('hero.addProject') : t('hero.loadingProjects'))}
        </span>
        <ChevronDown size={11} strokeWidth={1.8} className="ml-0.5 shrink-0 text-muted-fg" />
      </MotionButton>

      <Popover open={open} onClose={() => setOpen(false)} className="w-[300px]">
        <MenuLabel>{t('hero.localProjects')}</MenuLabel>
        {projects.length === 0 && (
          <div className="px-2 pb-2 pt-1 text-[12.5px] leading-5 text-muted-fg">
            {t('hero.noProjects')}
          </div>
        )}
        {projects.map((project) => (
          <MenuItem
            key={project.id}
            title={project.name}
            description={project.path}
            icon={<FolderGit2 size={13} strokeWidth={1.7} />}
            selected={project.id === selectedProjectId}
            onClick={() => {
              setSelectedProject(project.id)
              setOpen(false)
            }}
          />
        ))}
        <MenuSeparator />
        <MenuItem
          title={t('hero.openFolder')}
          description={t('hero.openFolderProjectDesc')}
          icon={<FolderPlus size={13} strokeWidth={1.7} />}
          onClick={() => {
            setOpen(false)
            void chooseProjectDirectory()
          }}
        />
        <MenuItem
          title={t('hero.newProject')}
          icon={<FolderGit2 size={13} strokeWidth={1.7} />}
          onClick={() => {
            setOpen(false)
            openProjectCreate()
          }}
        />
      </Popover>
    </div>
  )
}

function FolderSelector() {
  const [open, setOpen] = useState(false)
  const { t } = useI18n()
  const projects = useAppStore((state) => state.projects)
  const selectedProjectId = useAppStore((state) => state.selectedProjectId)
  const setSelectedProject = useAppStore((state) => state.setSelectedProject)
  const chooseProjectDirectory = useAppStore((state) => state.chooseProjectDirectory)
  const openProjectCreate = useAppStore((state) => state.openProjectCreate)
  const selectedProject = projects.find((project) => project.id === selectedProjectId)

  return (
    <div className="relative">
      <MotionButton
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('hero.chooseContextAria')}
        title={selectedProject?.path ?? t('hero.chooseContextAria')}
        className="flex h-[29px] items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 text-[13px] text-secondary transition-colors duration-150 hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Folder size={12.5} strokeWidth={1.7} className="text-muted-fg" />
        <span className="font-medium text-primary">
          {selectedProject?.name ?? t('hero.addProject')}
        </span>
        <ChevronDown size={11} strokeWidth={1.8} className="ml-0.5 text-muted-fg" />
      </MotionButton>

      <Popover open={open} onClose={() => setOpen(false)} className="w-[312px]">
        <MenuLabel>{t('hero.sessionDirectory')}</MenuLabel>
        {projects.length === 0 && (
          <div className="px-2 pb-2 pt-1 text-[12.5px] leading-5 text-muted-fg">
            {t('hero.noProjects')}
          </div>
        )}
        {projects.map((project) => (
          <MenuItem
            key={project.id}
            title={project.name}
            description={project.path}
            icon={<Folder size={13} strokeWidth={1.7} />}
            selected={project.id === selectedProjectId}
            onClick={() => {
              setSelectedProject(project.id)
              setOpen(false)
            }}
          />
        ))}
        <div className="border-t border-line px-2 pb-1.5 pt-2">
          <p className="text-[12.5px] leading-4 text-muted-fg">
            {t('hero.sessionWillUse', {
              path: selectedProject?.path ?? t('hero.noDirectory'),
            })}
          </p>
        </div>
        <MenuSeparator />
        <MenuItem
          title={t('hero.openFolder')}
          description={t('hero.openFolderSessionDesc')}
          icon={<FolderPlus size={13} strokeWidth={1.7} />}
          onClick={() => {
            setOpen(false)
            void chooseProjectDirectory()
          }}
        />
        <MenuItem
          title={t('hero.newProject')}
          icon={<FolderGit2 size={13} strokeWidth={1.7} />}
          onClick={() => {
            setOpen(false)
            openProjectCreate()
          }}
        />
      </Popover>
    </div>
  )
}

export function NewChatHero() {
  const { t } = useI18n()
  return (
    <div>
      <div className="mb-8 text-center">
        <h1 className="text-balance text-[30px] font-medium leading-[1.2] tracking-[-0.035em] text-primary sm:text-[34px]">
          {t('hero.title')}
        </h1>
        <p className="mt-2.5 text-[13px] tracking-[0.005em] text-secondary">
          {t('hero.subtitle')}
        </p>
      </div>

      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <ProjectSelector />
        <FolderSelector />
      </div>
    </div>
  )
}