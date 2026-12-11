import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  BookOpen,
  Bot,
  ChevronDown,
  Clock3,
  Copy,
  Folder,
  Gauge,
  FolderInput,
  MoreHorizontal,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plug,
  Puzzle,
  Share2,
  Sparkles,
  Trash2,
  FolderGit2,
  FolderPlus,
  GitBranch,
  GitPullRequest,
  Search,
  Settings,
  SquarePen,
  Webhook,
  X,
} from 'lucide-react'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import { formatRelative } from '../lib/format'
import { rowMotion } from '../lib/motion'
import { getEngine, engineErrorMessage } from '../services/zEngine'
import { modKey } from '../lib/platform'
import { ContextMenu } from './ui/ContextMenu'
import { githubIssueKey } from '../services/github'
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MINI_WIDTH,
  useAppStore,
} from '../store/useAppStore'
import type { ChatSession, Project, SettingsPageId } from '../types'
import { PixelDinoSettingsButton } from './PixelDino'
import { SettingsSidebarNav } from './settings/SettingsSidebarNav'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { Kbd } from './ui/Controls'
import { MenuItem, Popover } from './ui/Popover'
import { MotionButton } from './ui/MotionButton'
import { SidebarDetails } from './SidebarDetails'

interface SidebarGroup {
  id: string
  label: string
  project?: Project
  sessions: ChatSession[]
}

const sectionHeading = 'px-2 text-[11.5px] font-semibold uppercase tracking-wide text-muted-fg'
const sidebarRow = 'flex min-h-7 w-full min-w-0 rounded-md px-2 text-left text-[13.5px] leading-5 hover:bg-hover hover:text-primary'
const detailsId = 'sidebar-row-details'
type SidebarTarget = { kind: 'session' | 'project'; id: string }
type MenuTarget = SidebarTarget | { kind: 'projects' }

function sidebarProjectId(session: ChatSession) {
  return session.sidebarProjectId ?? session.projectId
}

const sidebarShortcuts = [
  { key: 'extensions', page: 'extensions', icon: Puzzle, zh: '扩展中心', en: 'Extensions' },
  { key: 'mcp', page: 'mcp-skills', icon: Plug, zh: 'MCP', en: 'MCP' },
  { key: 'skills', page: 'mcp-skills', icon: Sparkles, zh: 'Skills', en: 'Skills' },
  { key: 'hooks', page: 'mcp-skills', icon: Webhook, zh: 'Hooks', en: 'Hooks' },
  { key: 'subagents', page: 'subagents', icon: Bot, zh: '子智能体', en: 'Sub-agents' },
  { key: 'knowledge', page: 'knowledge', icon: BookOpen, zh: '知识库', en: 'Knowledge Base' },
  { key: 'github', page: 'github', icon: GitPullRequest, zh: 'GitHub', en: 'GitHub' },
  { key: 'tokenStats', page: 'data-engine', icon: Gauge, zh: 'Token 统计', en: 'Token Stats' },
  { key: 'taskMonitor', page: 'subagents', icon: Activity, zh: '任务监控', en: 'Task Monitor' },
] as const satisfies ReadonlyArray<{
  key: keyof ReturnType<typeof useAppStore.getState>['preferences']['mainSurfaceFeatures']
  page: SettingsPageId
  icon: typeof Puzzle
  zh: string
  en: string
}>

function isSessionRunning(session: ChatSession) {
  return session.busy
}

function groupSessions(
  sessions: ChatSession[],
  projects: Project[],
  groupBy: ReturnType<typeof useAppStore.getState>['sidebarGroupBy'],
  t: ReturnType<typeof useI18n>['t'],
): SidebarGroup[] {
  const sorted = [...sessions].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt)
  const running = sorted.filter(isSessionRunning)
  const settled = sorted.filter((session) => !isSessionRunning(session))

  if (groupBy === 'project') {
    const projectGroups: SidebarGroup[] = projects.map((project) => ({
      id: `project-${project.id}`,
      label: project.name,
      project,
      sessions: sorted.filter((session) => sidebarProjectId(session) === project.id),
    }))
    return projectGroups.sort((a, b) => {
      const aUpdated = a.sessions[0]?.updatedAt ?? 0
      const bUpdated = b.sessions[0]?.updatedAt ?? 0
      if (aUpdated !== bUpdated) return bUpdated - aUpdated
      return a.label.localeCompare(b.label, 'zh-CN')
    })
  }

  if (groupBy === 'status') {
    return [
      { id: 'status-running', label: t('sidebar.running'), sessions: running },
      { id: 'status-settled', label: t('sidebar.settled'), sessions: settled },
    ].filter((group) => group.sessions.length > 0)
  }

  if (groupBy === 'date') {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const startOfToday = today.getTime()
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000
    const buckets = [
      {
        id: 'date-today',
        label: t('sidebar.today'),
        sessions: sorted.filter((session) => session.updatedAt >= startOfToday),
      },
      {
        id: 'date-yesterday',
        label: t('sidebar.yesterday'),
        sessions: sorted.filter(
          (session) =>
            session.updatedAt >= startOfYesterday && session.updatedAt < startOfToday,
        ),
      },
      {
        id: 'date-earlier',
        label: t('sidebar.earlier'),
        sessions: sorted.filter((session) => session.updatedAt < startOfYesterday),
      },
    ]
    return buckets.filter((group) => group.sessions.length > 0)
  }

  if (groupBy === 'running') {
    return running.length > 0
      ? [{ id: 'running', label: t('sidebar.running'), sessions: running }]
      : []
  }

  return [{ id: 'all-sessions', label: '', sessions: sorted }]
}

export function Sidebar() {
  const { language, t } = useI18n()
  const sidebarOpen = useAppStore((state) => state.sidebarOpen)
  const sidebarMode = useAppStore((state) => state.sidebarMode)
  const outputMode = useAppStore((state) => state.preferences.outputMode)
  const updatePreferences = useAppStore((state) => state.updatePreferences)
  const isChatMode = outputMode === 'chat'
  const sidebarWidth = useAppStore((state) => state.sidebarWidth)
  const setSidebarWidth = useAppStore((state) => state.setSidebarWidth)
  const [dragging, setDragging] = useState(false)
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const dragStartRef = useRef<{ x: number; width: number } | null>(null)
  const settingsMode = useAppStore((state) => state.settingsMode)
  const activeSessionId = useAppStore((state) => state.activeSessionId)
  const projects = useAppStore((state) => state.projects)
  const sessions = useAppStore((state) => state.sessions)
  const sidebarGroupBy = useAppStore((state) => state.sidebarGroupBy)
  const sidebarRows = useAppStore((state) => state.sidebarRows)
  const showPullRequests = useAppStore((state) => state.showPullRequests)
  const mainSurfaceFeatures = useAppStore((state) => state.preferences.mainSurfaceFeatures)
  const showSettledChats = useAppStore((state) => state.showSettledChats)
  const selectedProjectPath = useAppStore((state) =>
    state.projects.find(({ id }) => id === state.selectedProjectId)?.path ?? null)
  const pullRequests = useAppStore((state) => state.pullRequests)
  const pullRequestsMatchProject = useAppStore((state) => state.pullRequestsProject === selectedProjectPath)
  const fetchingPullRequests = useAppStore((state) => state.pullRequestsLoading)
  const pullRequestsLoading = Boolean(selectedProjectPath && (fetchingPullRequests || !pullRequestsMatchProject))
  const pullRequestsError = useAppStore((state) => state.pullRequestsError)
  const refreshPullRequests = useAppStore((state) => state.refreshPullRequests)
  const openPullRequest = useAppStore((state) => state.openPullRequest)
  const pullRequestIssue = !selectedProjectPath ? 'project-required' : pullRequestsMatchProject ? pullRequestsError : null
  const newChat = useAppStore((state) => state.newChat)
  const newWorktreeChat = useAppStore((state) => state.newWorktreeChat)
  const creatingChat = useAppStore((state) => Boolean(state.creationKey))
  const openSession = useAppStore((state) => state.openSession)
  const openSearch = useAppStore((state) => state.openSearch)
  const openSettings = useAppStore((state) => state.openSettings)
  const setSelectedProject = useAppStore((state) => state.setSelectedProject)
  const chooseProjectDirectory = useAppStore((state) => state.chooseProjectDirectory)
  const openProjectCreate = useAppStore((state) => state.openProjectCreate)
  const removeProject = useAppStore((state) => state.removeProject)
  const deleteSession = useAppStore((state) => state.deleteSession)

  const updateSession = useAppStore((state) => state.updateSession)
  const reportError = useAppStore((state) => state.reportError)
  const [menu, setMenu] = useState<{ target: MenuTarget; x: number; y: number; trigger: HTMLElement }>()
  const [details, setDetails] = useState<{ target: SidebarTarget; trigger: HTMLElement }>()
  const detailsTimer = useRef<number | undefined>(undefined)
  const [rename, setRename] = useState<{ id: string; title: string }>()
  const [actionStatus, setActionStatus] = useState('')
  const menuTarget = menu?.target
  const selectedMenuSession = menuTarget?.kind === 'session' ? sessions.find(({ id }) => id === menuTarget.id) : undefined
  const selectedMenuProject = menuTarget?.kind === 'project' ? projects.find(({ id }) => id === menuTarget.id) : undefined
  const hideDetails = useCallback(() => {
    window.clearTimeout(detailsTimer.current)
    setDetails(undefined)
  }, [])
  const closeMenu = useCallback(() => {
    menu?.trigger.focus({ preventScroll: true })
    setMenu(undefined)
  }, [menu])
  const menuVisible = Boolean(menu && (selectedMenuSession || selectedMenuProject || menuTarget?.kind === 'projects'))
  useEffect(() => {
    const hideOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') hideDetails() }
    window.addEventListener('keydown', hideOnEscape)
    window.addEventListener('resize', hideDetails)
    window.addEventListener('blur', hideDetails)
    return () => {
      window.clearTimeout(detailsTimer.current)
      window.removeEventListener('keydown', hideOnEscape)
      window.removeEventListener('resize', hideDetails)
      window.removeEventListener('blur', hideDetails)
    }
  }, [hideDetails])
  const confirmRename = async () => {
    if (rename?.title.trim() && await updateSession(rename.id, { title: rename.title })) setRename(undefined)
  }
  const copyOrShare = async (id: string, operation: 'copy' | 'share') => {
    setActionStatus('')
    try {
      const session = getEngine().session
      if (operation === 'share') {
        if (await session.export(id, language)) setActionStatus(t('sidebar.exported'))
      } else {
        await navigator.clipboard.writeText(await session.transcript(id, language))
        setActionStatus(t('sidebar.copied'))
      }
    } catch (error) {
      reportError(engineErrorMessage(error))
    }
  }
  useEffect(() => {
    if (!actionStatus) return
    const id = window.setTimeout(() => setActionStatus(''), 2300)
    return () => window.clearTimeout(id)
  }, [actionStatus])

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [pullRequestsOpen, setPullRequestsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [move, setMove] = useState<{ sessionId: string; projectId: string }>()
  const [moving, setMoving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ChatSession | null>(null)
  const [deleteState, setDeleteState] = useState<'idle' | 'pending' | 'failed'>('idle')

  const cancelMove = useCallback(() => {
    if (!moving) setMove(undefined)
  }, [moving])
  const cancelDelete = useCallback(() => {
    if (deleteState !== 'pending') setDeleteTarget(null)
  }, [deleteState])
  const confirmMove = async () => {
    if (!move || moving || !projects.some(({ id }) => id === move.projectId)) return
    setMoving(true)
    const updated = await updateSession(move.sessionId, { sidebarProjectId: move.projectId })
    if (updated) {
      setCollapsedGroups((current) => ({ ...current, [`project-${move.projectId}`]: false }))
      setMove(undefined)
    }
    setMoving(false)
  }
  const confirmDelete = async () => {
    if (!deleteTarget || deleteState === 'pending') return
    setDeleteState('pending')
    if (await deleteSession(deleteTarget.id)) {
      setDeleteTarget(null)
      setDeleteState('idle')
      setActionStatus(t('sidebar.deleted'))
    } else {
      setDeleteState('failed')
    }
  }

  useEffect(() => {
    if (!showPullRequests) {
      setPullRequestsOpen(false)
      return
    }
    void refreshPullRequests()
  }, [refreshPullRequests, selectedProjectPath, showPullRequests])

  const byProject = sidebarGroupBy === 'project'
  const { groups, pinnedSessions, recentSessions } = useMemo(() => {
    const visible = sessions.filter((session) => showSettledChats || isSessionRunning(session))
    if (!byProject) {
      return { groups: groupSessions(visible, projects, sidebarGroupBy, t), pinnedSessions: [], recentSessions: [] }
    }
    const sorted = visible.sort((a, b) => b.updatedAt - a.updatedAt)
    const unpinned = sorted.filter((session) => !session.pinned)
    const projectIds = new Set(projects.map(({ id }) => id))
    return {
      groups: groupSessions(unpinned, projects, sidebarGroupBy, t),
      pinnedSessions: sorted.filter((session) => session.pinned),
      recentSessions: unpinned.filter((session) => !projectIds.has(sidebarProjectId(session))),
    }
  }, [byProject, projects, sessions, showSettledChats, sidebarGroupBy, t])

  const moveSession = sessions.find(({ id }) => id === move?.sessionId)
  const moveProjects = projects.filter(({ id }) => id !== (moveSession && sidebarProjectId(moveSession)))

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((current) => ({ ...current, [groupId]: !current[groupId] }))
  }

  const startChatInProject = (projectId: string) => {
    newChat()
    setSelectedProject(projectId)
  }

  const confirmRemoveProject = (project: Project) => {
    if (!window.confirm(t('sidebar.removeProjectConfirm', { project: project.name }))) {
      return
    }
    removeProject(project.id)
  }

  const hasVisibleSession = pinnedSessions.length > 0 || recentSessions.length > 0 ||
    groups.some((group) => group.sessions.length > 0)

  const effectiveMode = settingsMode ? 'expanded' : sidebarMode
  const isHidden = effectiveMode === 'hidden'
  const isMini = effectiveMode === 'mini'
  const expandedWidth = dragWidth ?? sidebarWidth ?? SIDEBAR_DEFAULT_WIDTH
  const targetWidth = isHidden ? 0 : isMini ? SIDEBAR_MINI_WIDTH : expandedWidth
  useEffect(() => { hideDetails() }, [effectiveMode, settingsMode, hideDetails])

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveMode !== 'expanded') return
    hideDetails()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStartRef.current = { x: event.clientX, width: expandedWidth }
    setDragging(true)
  }

  const moveResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    const next = clampSidebarWidth(dragStartRef.current.width + (event.clientX - dragStartRef.current.x))
    setDragWidth(next)
  }

  const endResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    const finalWidth = clampSidebarWidth(dragStartRef.current.width + (event.clientX - dragStartRef.current.x))
    dragStartRef.current = null
    setDragging(false)
    setDragWidth(null)
    setSidebarWidth(finalWidth)
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
  }

  const dinoTooltip = language === 'zh-CN' ? `设置 / Settings (${modKey},)` : `Settings / 设置 (${modKey},)`
  const shortcuts = sidebarShortcuts.filter(({ key }) => mainSurfaceFeatures[key])

  const openKeyboardMenu = (target: MenuTarget, trigger: HTMLElement) => {
    hideDetails()
    const rect = trigger.getBoundingClientRect()
    setMenu({ target, x: rect.left, y: rect.bottom + 4, trigger })
  }

  const menuEvents = (target: MenuTarget) => ({
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault()
      hideDetails()
      setMenu({ target, x: event.clientX, y: event.clientY, trigger: event.currentTarget })
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault()
      openKeyboardMenu(target, event.currentTarget)
    },
  })

  const detailEvents = (target: SidebarTarget) => ({
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType !== 'mouse' || menu) return
      hideDetails()
      const trigger = event.currentTarget
      detailsTimer.current = window.setTimeout(() => {
        if (trigger.isConnected) setDetails({ target, trigger })
      }, 500)
    },
    onPointerLeave: hideDetails,
    'aria-describedby': details?.target.kind === target.kind && details.target.id === target.id ? detailsId : undefined,
  })

  const detailTarget = details?.target
  const detailSession = detailTarget?.kind === 'session' ? sessions.find(({ id }) => id === detailTarget.id) : undefined
  const detailProject = detailTarget?.kind === 'project' ? projects.find(({ id }) => id === detailTarget.id) : undefined
  const sessionProject = detailSession && projects.find(({ id }) => id === sidebarProjectId(detailSession))

  const renderDetails = () => {
    if (!details || menu || (!detailProject && !detailSession)) return null
    const Icon = detailProject ? Folder : MessageSquare
    const count = detailProject ? sessions.filter((session) => sidebarProjectId(session) === detailProject.id).length : 0
    const projectConversationCount = t(count === 1 ? 'sidebar.projectConversation' : 'sidebar.projectConversations', { count })
    return (
      <SidebarDetails id={detailsId} trigger={details.trigger}>
        <div className="flex items-start gap-2 font-semibold text-primary">
          <Icon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{detailProject?.name ?? detailSession?.title}</span>
          {detailSession?.pinned && <Pin size={13} className="ml-auto shrink-0 text-muted-fg" aria-label={t('sidebar.pinned')} />}
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-secondary">
          {detailProject ? <><MessageSquare size={14} aria-hidden="true" />{projectConversationCount}</>
            : detailSession && <><Clock3 size={14} aria-hidden="true" />{formatRelative(detailSession.updatedAt, language)}</>}
        </div>
        <div className="mt-2 flex items-start gap-2 border-t border-line pt-2 text-muted-fg">
          <Folder size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            {sessionProject && <div className="break-words text-secondary">{sessionProject.name}</div>}
            <div className="[overflow-wrap:anywhere]">{detailProject?.path ?? detailSession?.directory}</div>
          </div>
        </div>
        {detailSession?.worktree && (
          <div className="mt-1.5 flex items-start gap-2 text-muted-fg">
            <GitBranch size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-all">{detailSession.worktree.branch}</span>
          </div>
        )}
      </SidebarDetails>
    )
  }

  const renderSession = (session: ChatSession) => {
    const active = session.id === activeSessionId
    const project = projects.find(({ id }) => id === sidebarProjectId(session))
    const target = { kind: 'session', id: session.id } as const

    return (
      <button
        key={session.id}
        type="button"
        data-sidebar-session={session.id}
        aria-label={session.title}
        aria-current={active || undefined}
        aria-haspopup="menu"
        {...menuEvents(target)}
        {...detailEvents(target)}
        onClick={() => { hideDetails(); openSession(session.id) }}
        className={cn(sidebarRow, 'flex-col justify-center',
          active ? 'bg-[var(--sidebar-selection)] font-medium text-primary' : 'text-secondary')}
      >
        <span className="flex w-full items-center gap-2">
          {session.pinned && <Pin size={13} className="shrink-0 text-muted-fg" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">{session.title}</span>
          {isSessionRunning(session) && (
            <span aria-label={t('sidebar.running')} className="h-1.5 w-1.5 shrink-0 animate-soft-pulse rounded-full bg-accent" />
          )}
        </span>
        {sidebarRows === 'two-lines' && (
          <span className="w-full truncate text-[11.5px] font-normal leading-4 text-muted-fg">
            {project && <>{project.name}<span className="mx-1 text-ghost">·</span></>}
            {formatRelative(session.updatedAt, language)}
          </span>
        )}
      </button>
    )
  }

  return (
    <motion.aside
      initial={false}
      animate={{ width: targetWidth, opacity: isHidden ? 0 : 1 }}
      transition={dragging ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      aria-hidden={isHidden && !sidebarOpen}
      data-sidebar-mode={effectiveMode}
      className={cn(
        'relative flex h-full shrink-0 flex-col overflow-hidden border-r border-line bg-sidebar select-none',
        isHidden && 'pointer-events-none border-r-0',
      )}
    >
      {isMini ? (
        <div className="flex h-full w-[48px] flex-col items-center py-2.5">
          <PixelDinoSettingsButton
            onClick={() => openSettings()}
            tooltip={dinoTooltip}
            ariaLabel={t('sidebar.openSettings')}
            className="no-drag size-10"
          />
          <div className="my-2 h-px w-6 bg-line" />
          <div className="flex flex-1 flex-col items-center gap-1.5 overflow-y-auto">
            <MotionButton
              type="button"
              onClick={newChat}
              title={`${t('app.newChat')} (${modKey}N)`}
              aria-label={t('app.newChat')}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] transition-colors',
                activeSessionId === null
                  ? 'bg-[var(--accent-soft)] text-primary'
                  : 'text-secondary hover:bg-soft hover:text-primary',
              )}
            >
              <SquarePen size={15} strokeWidth={1.75} />
            </MotionButton>
            <MotionButton
              type="button"
              onClick={openSearch}
              title={`${t('app.search')} (${modKey}K)`}
              aria-label={t('app.search')}
              className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary transition-colors hover:bg-soft hover:text-primary"
            >
              <Search size={15} strokeWidth={1.75} />
            </MotionButton>
            {shortcuts.map(({ key, page, icon: Icon, zh, en }) => {
              const label = language === 'zh-CN' ? zh : en
              return (
                <MotionButton key={key} type="button" onClick={() => openSettings(page)} title={label} aria-label={label}
                  className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                  <Icon size={14.5} strokeWidth={1.75} />
                </MotionButton>
              )
            })}
          </div>
        </div>
      ) : (
      <div className="flex h-full flex-col" style={{ width: expandedWidth }}>
        {settingsMode ? (
          <SettingsSidebarNav />
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-2.5 px-4 pb-3 pt-4">
              <PixelDinoSettingsButton
                onClick={() => openSettings()}
                tooltip={dinoTooltip}
                ariaLabel={t('sidebar.openSettings')}
                className="no-drag size-10"
              />
              <MotionButton type="button" aria-pressed={isChatMode} title={t('sidebar.switchOutputMode')}
                onClick={() => updatePreferences({ outputMode: isChatMode ? 'code' : 'chat' })}
                className="no-drag -ml-1 flex h-8 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[16px] font-bold text-primary hover:bg-hover">
                <span className="truncate">{isChatMode ? 'ZXA chat' : 'ZXA code'}</span>
                <ChevronDown size={12} aria-hidden="true" className="shrink-0 text-muted-fg" />
              </MotionButton>
            </div>

            <div className="flex shrink-0 gap-1 px-2.5 pb-2 pt-0.5">
              <MotionButton
                type="button"
                onClick={newChat}
                title={`${t('app.newChat')} (${modKey}N)`}
                {...rowMotion}
                className={cn(sidebarRow, 'flex-1 items-center gap-2 font-medium text-primary', activeSessionId === null && 'bg-[var(--sidebar-selection)]')}
              >
                <SquarePen size={14} strokeWidth={1.8} className="shrink-0" />
                <span className="truncate">{t('app.newChat')}</span>
                <Kbd muted className="ml-auto shrink-0 text-[11px]">{modKey}N</Kbd>
              </MotionButton>

              <MotionButton
                type="button"
                onClick={openSearch}
                aria-label={t('app.search')}
                title={`${t('app.search')} (${modKey}K)`}
                className="grid size-7 shrink-0 place-items-center rounded-md text-secondary hover:bg-hover hover:text-primary"
              >
                <Search size={15} strokeWidth={1.75} />
              </MotionButton>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4 pt-2" onScroll={hideDetails}>
              {pinnedSessions.length > 0 && (
                <section aria-labelledby="sidebar-pinned-heading" className="mb-3 space-y-1">
                  <h2 id="sidebar-pinned-heading" className={sectionHeading}>{t('sidebar.pinned')}</h2>
                  <div>{pinnedSessions.map(renderSession)}</div>
                </section>
              )}

              <section aria-labelledby="sidebar-projects-heading">
                <h2 id="sidebar-projects-heading" className={cn(sectionHeading, 'mb-0.5 flex min-h-6 items-center')}
                  tabIndex={byProject ? 0 : undefined} {...(byProject && menuEvents({ kind: 'projects' }))}>
                  {t(byProject ? 'sidebar.projects' : sidebarGroupBy === 'running' ? 'sidebar.running' : 'sidebar.sessions')}
                </h2>
                {byProject && projects.length === 0 && (
                  <p className="px-2 py-2 text-[12.5px] text-muted-fg">{t('sidebar.noProjects')}</p>
                )}
                <div className="space-y-1">
                  {groups.map((group) => {
                    const collapsed = collapsedGroups[group.id] ?? false
                    const project = group.project
                    return (
                      <div key={group.id}>
                        {group.label && (
                          <button
                            type="button"
                            data-sidebar-project={project?.id}
                            aria-expanded={!collapsed}
                            aria-haspopup={project ? 'menu' : undefined}
                            className={cn(sidebarRow, 'items-center gap-2 font-medium text-primary')}
                            {...(project && menuEvents({ kind: 'project', id: project.id }))}
                            {...(project && detailEvents({ kind: 'project', id: project.id }))}
                            onClick={() => { hideDetails(); toggleGroup(group.id) }}
                          >
                            <ChevronDown aria-hidden="true" size={11} strokeWidth={1.8}
                              className={cn('shrink-0 text-muted-fg transition-transform', collapsed && '-rotate-90')} />
                            {project && <FolderGit2 size={14} strokeWidth={1.7} className="shrink-0 text-muted-fg" aria-hidden="true" />}
                            <span className="min-w-0 flex-1 truncate">{group.label}</span>
                          </button>
                        )}

                        <AnimatePresence initial={false}>
                          {!collapsed && group.sessions.length > 0 && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: 'auto', opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                              className="overflow-hidden"
                            >
                              <div className={cn(project && 'ml-[15px] pl-2')}>
                                {group.sessions.map(renderSession)}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    )
                  })}
                </div>
              </section>

              {recentSessions.length > 0 && (
                <section aria-labelledby="sidebar-recent-heading" className="mt-3 space-y-1">
                  <h2 id="sidebar-recent-heading" className={sectionHeading}>{t('sidebar.recent')}</h2>
                  <div>{recentSessions.map(renderSession)}</div>
                </section>
              )}

              {!hasVisibleSession && (!byProject || !showSettledChats) && (
                <p className="px-2 py-2 text-[12.5px] text-muted-fg">
                  {t(!showSettledChats ? 'sidebar.settledHidden' : sidebarGroupBy === 'running' ? 'sidebar.noRunning' : 'sidebar.noSessions')}
                </p>
              )}
            </div>

            <footer className="relative shrink-0">
              {showPullRequests && (
                <AnimatePresence initial={false}>
                  {pullRequestsOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="max-h-[min(200px,25vh)] space-y-0.5 overflow-y-auto border-t border-line px-2 py-1">
                        {pullRequestsLoading ? (
                          <div className="px-2 py-2 text-[13.5px] text-muted-fg">
                            {t('sidebar.pullRequestsLoading')}
                          </div>
                        ) : pullRequestIssue === 'not-connected' ? (
                          <MotionButton type="button" onClick={() => openSettings('github')}
                            className="w-full rounded-[6px] px-2 py-2 text-left text-[13.5px] text-muted-fg transition-colors hover:bg-soft hover:text-secondary">
                            {t('sidebar.pullRequestsUnavailable')}
                          </MotionButton>
                        ) : pullRequestIssue || pullRequests.length === 0 ? (
                          <div role="status" className="px-2 py-2 text-[13.5px] text-muted-fg">
                            {pullRequestIssue ? t(githubIssueKey(pullRequestIssue)) : t('sidebar.pullRequestsEmpty')}
                          </div>
                        ) : (
                          pullRequests.map((pullRequest) => (
                            <MotionButton
                              key={pullRequest.number}
                              type="button"
                              onClick={() => void openPullRequest(pullRequest.url)}
                              className="group w-full rounded-[6px] px-2 py-1.5 text-left transition-colors hover:bg-soft"
                              title={`#${pullRequest.number} · ${pullRequest.branch}`}
                            >
                              <div className="flex items-center gap-1.5 text-[14px] text-secondary group-hover:text-primary">
                                <span className="font-mono text-[13.5px] text-muted-fg">
                                  #{pullRequest.number}
                                </span>
                                <span className="truncate">{pullRequest.title}</span>
                              </div>
                              <div className="mt-0.5 truncate text-[13.5px] text-muted-fg">
                                {pullRequest.branch}
                              </div>
                            </MotionButton>
                          ))
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              )}
              <div className="flex items-center justify-between gap-0.5 border-t border-line px-2.5 py-1.5">
                <MotionButton
                  type="button"
                  onClick={() => openSettings()}
                  aria-label={t('sidebar.openSettings')}
                  title={dinoTooltip}
                  className="flex h-8 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
                >
                  <Settings size={14} strokeWidth={1.75} className="shrink-0" />
                  <span className="truncate">{t('common.settings')}</span>
                </MotionButton>
                {shortcuts.length > 0 && (
                  <div className="relative ml-auto">
                    <MotionButton
                      type="button"
                      aria-label={t('sidebar.shortcuts')}
                      title={t('sidebar.shortcuts')}
                      aria-expanded={shortcutsOpen}
                      onClick={() => setShortcutsOpen((open) => !open)}
                      className="grid size-6 place-items-center rounded-md text-muted-fg hover:bg-hover hover:text-primary"
                    >
                      <MoreHorizontal size={15} />
                    </MotionButton>
                    <Popover open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} side="top" align="right" className="w-44">
                      {shortcuts.map(({ key, page, icon: Icon, zh, en }) => (
                        <MenuItem key={key} title={language === 'zh-CN' ? zh : en} icon={<Icon size={14} />}
                          onClick={() => { setShortcutsOpen(false); openSettings(page) }} />
                      ))}
                    </Popover>
                  </div>
                )}
                {showPullRequests && (
                  <MotionButton
                    type="button"
                    onClick={() => {
                      if (!pullRequestsOpen && !pullRequestsLoading) void refreshPullRequests()
                      setPullRequestsOpen(!pullRequestsOpen)
                    }}
                    aria-label={t('sidebar.pullRequests')}
                    aria-expanded={pullRequestsOpen}
                    className={cn(
                      'ml-auto flex h-8 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[12px] hover:bg-hover hover:text-primary',
                      pullRequestsOpen ? 'bg-soft text-primary' : 'text-muted-fg',
                    )}
                  >
                    <GitPullRequest size={14} strokeWidth={1.75} className="shrink-0" />
                    <span className="truncate">{t('sidebar.pullRequests')}</span>
                  </MotionButton>
                )}
              </div>
              {actionStatus && <p role="status" className="absolute bottom-full left-3 z-20 mb-1 rounded-md border border-line bg-elevated px-2 py-1 text-[12px] text-secondary">{actionStatus}</p>}
            </footer>
          </>
        )}
      </div>
      )}
      {effectiveMode === 'expanded' && !settingsMode && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={language === 'zh-CN' ? '拖动调整侧边栏宽度' : 'Resize sidebar'}
          onPointerDown={startResize}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
          className={cn(
            'absolute bottom-0 right-0 top-0 z-20 w-[5px] cursor-col-resize transition-colors',
            dragging ? 'bg-[var(--accent-primary)]/60' : 'hover:bg-[var(--accent-primary)]/35',
          )}
        />
      )}
      {renderDetails()}
      <ContextMenu anchor={menuVisible ? menu : undefined} onClose={closeMenu}
        label={t(menuTarget?.kind === 'session' ? 'sidebar.conversationActions' : 'sidebar.projectActions')}
        actions={selectedMenuSession ? [
          { label: t('sidebar.moveToProject'), icon: FolderInput,
            disabled: selectedMenuSession.busy || !projects.some(({ id }) => id !== sidebarProjectId(selectedMenuSession)),
            run: () => {
              const project = projects.find(({ id }) => id !== sidebarProjectId(selectedMenuSession))
              if (project) setMove({ sessionId: selectedMenuSession.id, projectId: project.id })
            } },
          { label: t(selectedMenuSession.pinned ? 'sidebar.unpin' : 'sidebar.pin'), icon: selectedMenuSession.pinned ? PinOff : Pin,
            disabled: selectedMenuSession.busy, run: () => void updateSession(selectedMenuSession.id, { pinned: !selectedMenuSession.pinned }) },
          { label: t('sidebar.rename'), icon: Pencil, disabled: selectedMenuSession.busy, run: () => setRename(selectedMenuSession) },
          { label: t('sidebar.share'), icon: Share2, run: () => void copyOrShare(selectedMenuSession.id, 'share') },
          { label: t('sidebar.copyConversation'), icon: Copy, run: () => void copyOrShare(selectedMenuSession.id, 'copy') },
          { label: t('sidebar.deleteMenu'), icon: Trash2, danger: true, run: () => {
            setDeleteState('idle')
            setDeleteTarget(selectedMenuSession)
          } },
        ] : selectedMenuProject ? [
          { label: t('app.newChat'), icon: SquarePen, run: () => startChatInProject(selectedMenuProject.id) },
          { label: t('sidebar.newWorktreeChat'), icon: GitBranch, disabled: creatingChat,
            run: () => void newWorktreeChat(selectedMenuProject, t('sidebar.newWorktreeChat')) },
          { label: t('sidebar.projectSettings'), icon: Settings, run: () => openSettings('projects') },
          { label: t('sidebar.removeProject', { project: selectedMenuProject.name }), icon: X, danger: true,
            run: () => confirmRemoveProject(selectedMenuProject) },
        ] : menuTarget?.kind === 'projects' ? [
          { label: t('sidebar.addLocalFolder'), icon: FolderPlus, run: () => void chooseProjectDirectory() },
          { label: t('sidebar.newProject'), icon: FolderGit2, run: openProjectCreate },
          { label: t('sidebar.projectSettings'), icon: Settings, run: () => openSettings('projects') },
        ] : []} />
      <ConfirmDialog open={Boolean(rename)} title={t('sidebar.rename')} description={t('sidebar.renameHelp')}
        confirmLabel={t('common.save')} confirmDisabled={!rename?.title.trim()}
        onCancel={() => setRename(undefined)}
        onConfirm={() => void confirmRename()}>
        {rename && <form onSubmit={(event) => {
          event.preventDefault()
          void confirmRename()
        }}>
          <input data-initial-focus aria-label={t('sidebar.rename')} maxLength={120} value={rename.title}
            onFocus={(event) => event.currentTarget.select()} onChange={(event) => setRename({ ...rename, title: event.target.value })}
            className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-[14px] text-primary" />
        </form>}
      </ConfirmDialog>
      <ConfirmDialog open={Boolean(move)} title={t('sidebar.moveToProject')} description={t('sidebar.moveToProjectHelp')}
        confirmLabel={t('sidebar.moveToProjectConfirm')}
        confirmDisabled={moving || !moveSession || !moveProjects.some(({ id }) => id === move?.projectId)}
        onCancel={cancelMove}
        onConfirm={() => void confirmMove()}>
        {move && (
          <select data-initial-focus aria-label={t('sidebar.projects')} value={move.projectId} disabled={moving}
            onChange={(event) => setMove({ ...move, projectId: event.target.value })}
            className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-[14px] text-primary">
            {moveProjects.map(({ id, name, path }) => <option key={id} value={id} title={path}>{name}</option>)}
          </select>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('sidebar.deleteConversationTitle')}
        description={t('sidebar.deleteConversationDescription', {
          title: deleteTarget?.title ?? '',
        })}
        confirmLabel={t(deleteState === 'pending' ? 'sidebar.deleting' : 'sidebar.deleteConversationConfirm')}
        confirmDisabled={deleteState === 'pending'}
        danger
        onConfirm={() => void confirmDelete()}
        onCancel={cancelDelete}
      >
        {deleteState === 'failed' && <p role="alert" className="text-[12.5px] text-[var(--danger)]">{t('sidebar.deleteFailed')}</p>}
      </ConfirmDialog>
    </motion.aside>
  )
}
