import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  BookOpen,
  Bot,
  ChevronDown,
  Copy,
  Gauge,
  PanelLeftClose,
  PanelLeftOpen,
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
  GitPullRequest,
  MessageSquare,
  Plus,
  Search,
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
import type { ChatSession, Project } from '../types'
import { PixelDinoSettingsButton } from './PixelDino'
import { SettingsSidebarNav } from './settings/SettingsSidebarNav'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { Kbd } from './ui/Controls'
import { MenuItem, MenuLabel, MenuSeparator, Popover } from './ui/Popover'
import { MotionButton } from './ui/MotionButton'

interface SidebarGroup {
  id: string
  label: string
  project?: Project
  sessions: ChatSession[]
}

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
    const knownProjectIds = new Set(projects.map((project) => project.id))
    const orphanSessions = sorted.filter(
      (session) => !knownProjectIds.has(session.projectId),
    )
    const projectGroups: SidebarGroup[] = projects.map((project) => ({
      id: `project-${project.id}`,
      label: project.name,
      project,
      sessions: sorted.filter((session) => session.projectId === project.id),
    }))
    if (orphanSessions.length > 0) {
      projectGroups.push({
        id: 'project-orphans',
        label: t('sidebar.otherSessions'),
        sessions: orphanSessions,
      })
    }
    return projectGroups.sort((a, b) => {
      const aUpdated = Math.max(0, ...a.sessions.map(({ updatedAt }) => updatedAt))
      const bUpdated = Math.max(0, ...b.sessions.map(({ updatedAt }) => updatedAt))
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
  const sidebarWidth = useAppStore((state) => state.sidebarWidth)
  const setSidebarMode = useAppStore((state) => state.setSidebarMode)
  const setSidebarWidth = useAppStore((state) => state.setSidebarWidth)
  const [dragging, setDragging] = useState(false)
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const dragStartRef = useRef<{ x: number; width: number } | null>(null)
  const engineStatus = useAppStore((state) => state.engineStatus)
  const engineVersion = useAppStore((state) => state.engineVersion)
  const retryEngine = useAppStore((state) => state.retryEngine)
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
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; trigger: HTMLElement }>()
  const [rename, setRename] = useState<{ id: string; title: string }>()
  const [actionStatus, setActionStatus] = useState('')
  const selectedMenuSession = sessions.find(({ id }) => id === menu?.id)
  const closeMenu = useCallback(() => {
    menu?.trigger.focus({ preventScroll: true })
    setMenu(undefined)
  }, [menu])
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
  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ChatSession | null>(null)

  useEffect(() => {
    if (!showPullRequests) {
      setPullRequestsOpen(false)
      return
    }
    void refreshPullRequests()
  }, [refreshPullRequests, selectedProjectPath, showPullRequests])

  const visibleSessions = useMemo(
    () =>
      sessions.filter((session) => showSettledChats || isSessionRunning(session)),
    [ sessions, showSettledChats],
  )

  const groups = useMemo(
    () => groupSessions(visibleSessions, projects, sidebarGroupBy, t),
    [projects, sidebarGroupBy, t, visibleSessions],
  )

  const projectForSession = (session: ChatSession) =>
    projects.find((project) => project.id === session.projectId)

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

  const sectionLabel =
    sidebarGroupBy === 'project'
      ? t('sidebar.projects')
      : sidebarGroupBy === 'running'
        ? t('sidebar.running')
        : t('sidebar.sessions')
  const sectionCount =
    sidebarGroupBy === 'project'
      ? projects.length
      : groups.reduce((count, group) => count + group.sessions.length, 0)

  const hasVisibleSession = groups.some((group) => group.sessions.length > 0)

  const effectiveMode = settingsMode ? 'expanded' : sidebarMode
  const isHidden = effectiveMode === 'hidden'
  const isMini = effectiveMode === 'mini'
  const expandedWidth = dragWidth ?? sidebarWidth ?? SIDEBAR_DEFAULT_WIDTH
  const targetWidth = isHidden ? 0 : isMini ? SIDEBAR_MINI_WIDTH : expandedWidth

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveMode !== 'expanded') return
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
            className="no-drag h-[34px] w-[34px]"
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
            {mainSurfaceFeatures.extensions && (
              <MotionButton type="button" onClick={() => openSettings('extensions')} title={language === 'zh-CN' ? '扩展中心' : 'Extensions'} aria-label="Extensions" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <Puzzle size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.mcp && (
              <MotionButton type="button" onClick={() => openSettings('mcp-skills')} title="MCP" aria-label="MCP" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <Plug size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.skills && (
              <MotionButton type="button" onClick={() => openSettings('mcp-skills')} title="Skills" aria-label="Skills" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <Sparkles size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.hooks && (
              <MotionButton type="button" onClick={() => openSettings('mcp-skills')} title="Hooks" aria-label="Hooks" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <Webhook size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.subagents && (
              <MotionButton type="button" onClick={() => openSettings('subagents')} title={language === 'zh-CN' ? '子智能体' : 'Sub-agents'} aria-label="Sub-agents" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <Bot size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.knowledge && (
              <MotionButton type="button" onClick={() => openSettings('knowledge')} title={language === 'zh-CN' ? '知识库' : 'Knowledge Base'} aria-label="Knowledge Base" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <BookOpen size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.github && (
              <MotionButton type="button" onClick={() => openSettings('github')} title="GitHub" aria-label="GitHub" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <GitPullRequest size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.tokenStats && (
              <MotionButton type="button" onClick={() => openSettings('data-engine')} title={language === 'zh-CN' ? 'Token 统计' : 'Token Stats'} aria-label="Token Stats" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <Gauge size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
            {mainSurfaceFeatures.taskMonitor && (
              <MotionButton type="button" onClick={() => openSettings('subagents')} title={language === 'zh-CN' ? '任务监控' : 'Task Monitor'} aria-label="Task Monitor" className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-secondary hover:bg-soft hover:text-primary">
                <Activity size={14.5} strokeWidth={1.75} />
              </MotionButton>
            )}
          </div>
          <MotionButton
            type="button"
            onClick={() => setSidebarMode('expanded')}
            title={language === 'zh-CN' ? '展开侧边栏' : 'Expand sidebar'}
            aria-label={language === 'zh-CN' ? '展开侧边栏' : 'Expand sidebar'}
            className="mt-2 flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-muted-fg transition-colors hover:bg-soft hover:text-primary"
          >
            <PanelLeftOpen size={15} strokeWidth={1.75} />
          </MotionButton>
        </div>
      ) : (
      <div className="flex h-full flex-col" style={{ width: expandedWidth }}>
        {settingsMode ? (
          <SettingsSidebarNav />
        ) : (
          <>
            <div className="flex items-center gap-2 px-2.5 pb-2 pt-3">
              <PixelDinoSettingsButton
                onClick={() => openSettings()}
                tooltip={dinoTooltip}
                ariaLabel={t('sidebar.openSettings')}
                className="no-drag h-[34px] w-[34px]"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold tracking-[-0.018em] text-primary">
                  ZXA code
                </div>
                <MotionButton
                  type="button"
                  onClick={() => void retryEngine()}
                  title={`${t('sidebar.engine')} · ${t('sidebar.engineRetryHint')}`}
                  className="flex h-[18px] items-center gap-1.5 rounded-[5px] text-[12.5px] text-muted-fg transition-colors hover:text-primary"
                >
                  <span
                    className={cn(
                      'h-[5.5px] w-[5.5px] shrink-0 rounded-full',
                      engineStatus === 'online'
                        ? 'bg-online shadow-[0_0_0_2.5px_var(--status-online-soft)]'
                        : engineStatus === 'checking'
                          ? 'animate-soft-pulse bg-placeholder'
                          : 'bg-faint',
                    )}
                  />
                  <span className="truncate">
                    {engineStatus === 'online' && engineVersion
                      ? t('sidebar.zEngineOnline', { version: engineVersion })
                      : engineStatus === 'checking'
                        ? t('sidebar.engineShortChecking')
                        : t('sidebar.engineShortOffline')}
                  </span>
                </MotionButton>
              </div>
              <MotionButton
                type="button"
                onClick={() => setSidebarMode('mini')}
                title={language === 'zh-CN' ? '切换为迷你侧栏' : 'Collapse to mini sidebar'}
                aria-label={language === 'zh-CN' ? '切换为迷你侧栏' : 'Collapse to mini sidebar'}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-muted-fg transition-colors hover:bg-soft hover:text-primary"
              >
                <PanelLeftClose size={13.5} strokeWidth={1.7} />
              </MotionButton>
            </div>

            <div className="space-y-0.5 px-2 pb-1.5 pt-1">
              <MotionButton
                type="button"
                onClick={newChat}
                {...rowMotion}
                className={cn(
                  'group relative flex h-[32px] w-full items-center gap-2 rounded-[var(--radius-control)] px-2 text-[13.5px] transition-colors duration-150',
                  activeSessionId === null
                    ? 'text-primary'
                    : 'text-secondary hover:bg-soft hover:text-primary',
                )}
              >
                {activeSessionId === null && (
                  <motion.span
                    layoutId="sidebar-active-row"
                    transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                    className="absolute inset-0 rounded-[var(--radius-control)] bg-[var(--accent-soft)]"
                  />
                )}
                <SquarePen
                  size={14}
                  strokeWidth={1.7}
                  className={cn(
                    'relative z-10',
                    activeSessionId === null ? 'text-primary' : 'text-secondary',
                  )}
                />
                <span className="relative z-10 truncate">{t('app.newChat')}</span>
                <Kbd className="relative z-10 ml-auto">{'\u2318'}N</Kbd>
              </MotionButton>

              <MotionButton
                type="button"
                onClick={openSearch}
                className="group flex h-[32px] w-full items-center gap-2 rounded-[var(--radius-control)] px-2 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
              >
                <Search size={14} strokeWidth={1.7} />
                <span className="truncate">{t('app.search')}</span>
                <Kbd className="ml-auto">{'\u2318'}K</Kbd>
              </MotionButton>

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
                    'group flex h-[36px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[14px] transition-colors duration-150',
                    pullRequestsOpen
                      ? 'bg-soft text-primary'
                      : 'text-secondary hover:bg-soft hover:text-primary',
                  )}
                >
                  <GitPullRequest size={14.5} strokeWidth={1.7} />
                  <span>{t('sidebar.pullRequests')}</span>
                  <span className="ml-auto rounded-[4px] border border-line-soft px-1.5 py-px font-mono text-[13px] text-muted-fg">
                    {pullRequestsLoading ? '··' : pullRequestsMatchProject ? pullRequests.length : 0}
                  </span>
                </MotionButton>
              )}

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
                      <div className="ml-[25px] space-y-0.5 border-l border-line pl-2.5 pt-1">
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
              {mainSurfaceFeatures.extensions && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('extensions')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <Puzzle size={14} strokeWidth={1.7} />
                  <span>{language === 'zh-CN' ? '扩展中心' : 'Extensions'}</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.mcp && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('mcp-skills')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <Plug size={14} strokeWidth={1.7} />
                  <span>MCP</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.skills && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('mcp-skills')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <Sparkles size={14} strokeWidth={1.7} />
                  <span>Skills</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.hooks && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('mcp-skills')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <Webhook size={14} strokeWidth={1.7} />
                  <span>Hooks</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.subagents && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('subagents')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <Bot size={14} strokeWidth={1.7} />
                  <span>{language === 'zh-CN' ? '子智能体' : 'Sub-agents'}</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.knowledge && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('knowledge')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <BookOpen size={14} strokeWidth={1.7} />
                  <span>{language === 'zh-CN' ? '知识库' : 'Knowledge Base'}</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.github && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('github')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <GitPullRequest size={14} strokeWidth={1.7} />
                  <span>GitHub</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.tokenStats && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('data-engine')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <Gauge size={14} strokeWidth={1.7} />
                  <span>{language === 'zh-CN' ? 'Token 统计' : 'Token Stats'}</span>
                </MotionButton>
              )}
              {mainSurfaceFeatures.taskMonitor && (
                <MotionButton
                  type="button"
                  onClick={() => openSettings('subagents')}
                  className="group flex h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13.5px] text-secondary transition-colors duration-150 hover:bg-soft hover:text-primary"
                >
                  <Activity size={14} strokeWidth={1.7} />
                  <span>{language === 'zh-CN' ? '任务监控' : 'Task Monitor'}</span>
                </MotionButton>
              )}
            </div>

            <div className="mx-3 h-px shrink-0 bg-line" />

            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4 pt-3">
              <div className="flex items-center justify-between px-2 pb-2">
                <span className="text-[13.5px] font-semibold uppercase tracking-[0.13em] text-muted-fg">
                  {sectionLabel}
                </span>
                <div className="flex items-center gap-1">
                  <span className="font-mono text-[13px] text-muted-fg">
                    {sectionCount.toString().padStart(2, '0')}
                  </span>
                  {sidebarGroupBy === 'project' && (
                    <div className="relative">
                      <MotionButton
                        type="button"
                        onClick={() => setProjectsMenuOpen((open) => !open)}
                        aria-label={t('sidebar.projectActions')}
                        title={t('sidebar.projectActions')}
                        className="flex h-5 w-5 items-center justify-center rounded-[5px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
                      >
                        <Plus size={13} strokeWidth={2} />
                      </MotionButton>
                      <Popover
                        open={projectsMenuOpen}
                        onClose={() => setProjectsMenuOpen(false)}
                        align="right"
                        className="w-[244px]"
                      >
                        <MenuLabel>{t('sidebar.projects')}</MenuLabel>
                        <MenuItem
                          title={t('sidebar.addLocalFolder')}
                          description={t('sidebar.addLocalFolderDesc')}
                          icon={<FolderPlus size={13} strokeWidth={1.7} />}
                          onClick={() => {
                            setProjectsMenuOpen(false)
                            void chooseProjectDirectory()
                          }}
                        />
                        <MenuSeparator />
                        <MenuItem
                          title={t('sidebar.newProject')}
                          description={t('sidebar.newProjectDesc')}
                          icon={<FolderGit2 size={13} strokeWidth={1.7} />}
                          onClick={() => {
                            setProjectsMenuOpen(false)
                            openProjectCreate()
                          }}
                        />
                      </Popover>
                    </div>
                  )}
                </div>
              </div>

              {projects.length === 0 && sidebarGroupBy === 'project' && (
                <div className="px-2 py-8 text-center">
                  <div className="text-[14px] text-muted-fg">
                    {t('sidebar.noProjects')}
                  </div>
                  <div className="mt-1 text-[13px] leading-5 text-faint">
                    {t('sidebar.noProjectsHint')}
                  </div>
                  <div className="mt-4 flex flex-col gap-1.5">
                    <MotionButton
                      type="button"
                      onClick={() => void chooseProjectDirectory()}
                      className="flex h-8 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                    >
                      <FolderPlus size={13} strokeWidth={1.8} />
                      {t('sidebar.addFolder')}
                    </MotionButton>
                    <MotionButton
                      type="button"
                      onClick={openProjectCreate}
                      className="flex h-8 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-transparent text-[13px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                    >
                      <FolderGit2 size={13} strokeWidth={1.8} />
                      {t('sidebar.newProject')}
                    </MotionButton>
                  </div>
                </div>
              )}

              {groups.length === 0 && sidebarGroupBy !== 'project' && (
                <div className="px-2 py-7 text-center">
                  <div className="text-[14px] text-muted-fg">
                    {t('sidebar.noSessions')}
                  </div>
                  <div className="mt-1 text-[13.5px] text-muted-fg">
                    {t('sidebar.adjustView')}
                  </div>
                </div>
              )}

              <div className="space-y-3">
                {groups.map((group) => {
                  const collapsed = collapsedGroups[group.id] ?? false
                  return (
                    <div key={group.id}>
                      {group.label && (
                        <div className="group/group flex items-center">
                          <MotionButton
                            type="button"
                            onClick={() => toggleGroup(group.id)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[6px] px-1.5 py-1.5 text-left text-[14px] font-medium text-secondary transition-colors hover:text-primary"
                            title={group.project?.path ?? group.label}
                          >
                            <motion.span
                              animate={{ rotate: collapsed ? -90 : 0 }}
                              transition={{ duration: 0.15 }}
                              className="flex text-muted-fg"
                            >
                              <ChevronDown size={12} strokeWidth={1.8} />
                            </motion.span>
                            <span className="truncate">{group.label}</span>
                            <span className="font-mono text-[13px] font-normal text-muted-fg">
                              {group.sessions.length}
                            </span>
                          </MotionButton>
                          {group.project && (
                            <>
                              <MotionButton
                                type="button"
                                onClick={() => startChatInProject(group.project!.id)}
                                aria-label={t('sidebar.newChatInProject', {
                                  project: group.project.name,
                                })}
                                title={t('sidebar.newChatInProject', {
                                  project: group.project.name,
                                })}
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-muted-fg opacity-0 transition-all hover:bg-hover hover:text-primary group-hover/group:opacity-100 focus-visible:opacity-100"
                              >
                                <Plus size={12.5} strokeWidth={1.8} />
                              </MotionButton>
                              <MotionButton
                                type="button"
                                onClick={() => confirmRemoveProject(group.project!)}
                                aria-label={t('sidebar.removeProject', {
                                  project: group.project.name,
                                })}
                                title={t('sidebar.removeProject', {
                                  project: group.project.name,
                                })}
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-muted-fg opacity-0 transition-all hover:bg-hover hover:text-primary group-hover/group:opacity-100 focus-visible:opacity-100"
                              >
                                <X size={12} strokeWidth={1.8} />
                              </MotionButton>
                            </>
                          )}
                        </div>
                      )}

                      <AnimatePresence initial={false}>
                        {!collapsed && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                            className="overflow-hidden"
                          >
                            <div className="space-y-px pb-0.5 pt-0.5">
                              {group.sessions.map((session) => {
                                const active = session.id === activeSessionId
                                const running = isSessionRunning(session)
                                const project = projectForSession(session)

                                return (
                                  <motion.div
                                    key={session.id}
                                    layout
                                    transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                                    className="group/session relative"
                                  >
                                      <MotionButton
                                        type="button"
                                        onClick={() => openSession(session.id)}
                                        title={session.title}
                                        aria-haspopup="menu"
                                        aria-expanded={menu?.id === session.id}
                                        onContextMenu={(event) => {
                                          event.preventDefault()
                                          setMenu({ id: session.id, x: event.clientX, y: event.clientY, trigger: event.currentTarget })
                                        }}
                                        onKeyDown={(event) => {
                                          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
                                          event.preventDefault()
                                          const rect = event.currentTarget.getBoundingClientRect()
                                          setMenu({ id: session.id, x: rect.left, y: rect.bottom, trigger: event.currentTarget })
                                        }}
                                        {...rowMotion}
                                        className={cn(
                                          'relative flex w-full flex-col rounded-[var(--radius-control)] py-[6px] pl-2 pr-2 text-left text-[13.5px] transition-colors duration-150',
                                          active
                                            ? 'text-primary'
                                            : 'text-secondary hover:bg-soft hover:text-primary',
                                        )}
                                      >
                                      {active && (
                                        <motion.span
                                          layoutId="sidebar-active-row"
                                          transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                                          className="absolute inset-0 rounded-[var(--radius-control)] bg-[var(--accent-soft)]"
                                        />
                                      )}
                                      <span className="relative z-10 flex w-full items-center gap-2">
                                        <MessageSquare
                                          size={12}
                                          strokeWidth={1.65}
                                          className={cn(
                                            'shrink-0',
                                            active ? 'text-primary' : 'text-muted-fg',
                                          )}
                                        />
                                        <span className="truncate">{session.title}</span>
                                        {session.pinned && <Pin size={12} className="ml-auto shrink-0 text-muted-fg" aria-label={t('sidebar.pinned')} />}
                                        {running && (
                                          <span className="ml-auto h-[5px] w-[5px] shrink-0 animate-soft-pulse rounded-full bg-accent" />
                                        )}
                                      </span>

                                      {sidebarRows === 'two-lines' && (
                                        <motion.span
                                          initial={{ opacity: 0 }}
                                          animate={{ opacity: 1 }}
                                          className="relative z-10 mt-1 truncate pl-[20px] text-[13.5px] text-muted-fg"
                                        >
                                          {project?.name ?? t('app.unnamedProject')}
                                          <span className="mx-1 text-ghost">·</span>
                                          {formatRelative(session.updatedAt, language)}
                                        </motion.span>
                                      )}
                                    </MotionButton>
                                  </motion.div>
                                )
                              })}

                              {group.sessions.length === 0 && (
                                <div className="px-[26px] py-1.5 text-[14px] text-muted-fg">
                                  {t('sidebar.noConversations')}
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )
                })}
              </div>

              {groups.length > 0 && !hasVisibleSession && (
                <div className="px-2 pt-4 text-center text-[13.5px] text-muted-fg">
                  {showSettledChats
                    ? t('sidebar.noRunning')
                    : t('sidebar.settledHidden')}
                </div>
              )}
            </div>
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
      {actionStatus && <p role="status" className="absolute bottom-12 left-3 rounded-md border border-line bg-elevated px-2 py-1 text-[12px] text-secondary">{actionStatus}</p>}
      <ContextMenu anchor={selectedMenuSession && menu ? menu : undefined} onClose={closeMenu} label={t('sidebar.conversationActions')}
        actions={selectedMenuSession ? [
          { label: t('sidebar.rename'), icon: Pencil, disabled: selectedMenuSession.busy, run: () => setRename(selectedMenuSession) },
          { label: t(selectedMenuSession.pinned ? 'sidebar.unpin' : 'sidebar.pin'), icon: selectedMenuSession.pinned ? PinOff : Pin,
            disabled: selectedMenuSession.busy, run: () => void updateSession(selectedMenuSession.id, { pinned: !selectedMenuSession.pinned }) },
          { label: t('sidebar.share'), icon: Share2, run: () => void copyOrShare(selectedMenuSession.id, 'share') },
          { label: t('sidebar.copyConversation'), icon: Copy, run: () => void copyOrShare(selectedMenuSession.id, 'copy') },
          { label: t('sidebar.deleteMenu'), icon: Trash2, danger: true, run: () => setDeleteTarget(selectedMenuSession) },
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
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('sidebar.deleteConversationTitle')}
        description={t('sidebar.deleteConversationDescription', {
          title: deleteTarget?.title ?? '',
        })}
        confirmLabel={t('sidebar.deleteConversationConfirm')}
        danger
        onConfirm={() => {
          const target = deleteTarget
          setDeleteTarget(null)
          if (target) void deleteSession(target.id)
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </motion.aside>
  )
}
