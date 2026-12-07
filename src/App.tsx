import { lazy, Suspense, useEffect, useState } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { EngineNotice } from './components/EngineNotice'
import { ProjectCreateDialog } from './components/ProjectCreateDialog'
import { PreviewPanel } from './components/PreviewPanel'
import { RightPanel } from './components/RightPanel'
import { SearchPalette } from './components/SearchPalette'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { Workspace } from './components/Workspace'

const SettingsView = lazy(() => import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView })))
import { userBubbleTints } from './data/uiConfig'
import { getDesktopBridge } from './services/zEngine'
import { useAppStore } from './store/useAppStore'
import type { ChatWidth, FontScale, RadiusStyle } from './types'

const fontScaleMap: Record<FontScale, number> = {
  compact: 0.95,
  standard: 1,
  comfortable: 1.08,
  large: 1.15,
}

const radiusMap: Record<RadiusStyle, number> = {
  sharp: 6,
  standard: 12,
  rounded: 18,
}

const chatWidthMap: Record<ChatWidth, string> = {
  compact: '720px',
  standard: '820px',
  wide: '1000px',
}

function hexToRgba(hex: string, alpha: number) {
  const value = hex.replace('#', '')
  if (!/^[0-9a-f]{6}$/i.test(value)) return `rgba(107, 108, 235, ${alpha})`
  const red = Number.parseInt(value.slice(0, 2), 16)
  const green = Number.parseInt(value.slice(2, 4), 16)
  const blue = Number.parseInt(value.slice(4, 6), 16)
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

function contrastInk(hex: string) {
  const value = hex.replace('#', '')
  if (!/^[0-9a-f]{6}$/i.test(value)) return '#ffffff'
  const channels = [0, 2, 4].map((offset) =>
    Number.parseInt(value.slice(offset, offset + 2), 16) / 255,
  )
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  )
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  return luminance > 0.58 ? '#111113' : '#ffffff'
}

export default function App() {
  const settingsMode = useAppStore((state) => state.settingsMode)
  const initializeEngine = useAppStore((state) => state.initializeEngine)
  const newChat = useAppStore((state) => state.newChat)
  const openSearch = useAppStore((state) => state.openSearch)
  const closeSearch = useAppStore((state) => state.closeSearch)
  const openSettings = useAppStore((state) => state.openSettings)
  const preferences = useAppStore((state) => state.preferences)
  const addProjectDirectory = useAppStore((state) => state.addProjectDirectory)
  const toggleSidebar = useAppStore((state) => state.toggleSidebar)
  const toggleRightPanel = useAppStore((state) => state.toggleRightPanel)
  const [systemDark, setSystemDark] = useState(() =>
    typeof window === 'undefined'
      ? true
      : window.matchMedia('(prefers-color-scheme: dark)').matches,
  )

  useEffect(() => {
    initializeEngine()
  }, [initializeEngine])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const resolvedTheme =
    preferences.themeMode === 'system'
      ? systemDark
        ? 'dark'
        : 'light'
      : preferences.themeMode

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = resolvedTheme
    root.dataset.motion = preferences.motionPreference
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', resolvedTheme === 'light' ? '#FFFFFF' : '#111112')

    const accent = /^#[0-9a-f]{6}$/i.test(preferences.accentColor)
      ? preferences.accentColor
      : '#6B6CEB'
    root.style.setProperty('--accent', accent)
    root.style.setProperty('--accent-primary', accent)
    root.style.setProperty('--accent-soft', hexToRgba(accent, 0.14))
    root.style.setProperty('--selection-background', hexToRgba(accent, 0.28))
    root.style.setProperty('--focus-ring', hexToRgba(accent, 0.78))
    root.style.setProperty('--border-color-focus', hexToRgba(accent, 0.55))
    root.style.setProperty('--text-on-accent', contrastInk(accent))

    const opacity = Math.min(1, Math.max(0.65, preferences.backgroundOpacity / 100))
    root.style.setProperty('--bg-opacity', String(opacity))
    root.style.setProperty('--sidebar-opacity', String(opacity))

    const radius = radiusMap[preferences.radiusStyle] ?? 12
    root.style.setProperty('--radius-card', `${radius}px`)
    root.style.setProperty('--radius-control', `${radius}px`)
    root.style.setProperty('--radius-panel', `${radius}px`)
    root.style.setProperty('--radius-composer', `${radius + 6}px`)
    root.style.setProperty(
      '--chat-max-width',
      chatWidthMap[preferences.chatWidth] ?? '820px',
    )

    const zoomFactor = fontScaleMap[preferences.fontScale] ?? 1
    const bridge = getDesktopBridge()
    if (bridge?.appearance) {
      void bridge.appearance
        .apply({
          themeSource: preferences.themeMode,
          vibrancy: preferences.vibrancy,
          zoomFactor,
        })
        .catch(() => undefined)
    } else {
      document.documentElement.style.zoom = String(zoomFactor)
    }
  }, [
    preferences.accentColor,
    preferences.backgroundOpacity,
    preferences.chatWidth,
    preferences.fontScale,
    preferences.motionPreference,
    preferences.radiusStyle,
    preferences.themeMode,
    preferences.vibrancy,
    resolvedTheme,
  ])

  useEffect(() => {
    const tint = preferences.userBubbleColor === 'custom'
      ? preferences.userBubbleCustomColor
      : userBubbleTints[preferences.userBubbleColor]
    document.documentElement.style.setProperty('--chat-user-tint', tint)

    const codeBlockTint =
      preferences.codeBlockColorMode === 'bubble'
        ? tint
        : preferences.codeBlockColorMode === 'custom' && /^#[0-9a-f]{6}$/i.test(preferences.codeBlockCustomColor)
          ? preferences.codeBlockCustomColor
          : 'var(--accent-primary)'
    document.documentElement.style.setProperty('--codeblock-tint', codeBlockTint)
  }, [
    preferences.userBubbleColor,
    preferences.userBubbleCustomColor,
    preferences.codeBlockColorMode,
    preferences.codeBlockCustomColor,
  ])

  useEffect(() => {
    document.documentElement.lang = preferences.language
    document.documentElement.dataset.language = preferences.language
  }, [preferences.language])

  useEffect(() => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    void bridge
      .setShowInMenuBar(preferences.showInMenuBar)
      .catch(() => undefined)
  }, [preferences.showInMenuBar])

  useEffect(() => {
    const bridge = getDesktopBridge()
    if (!bridge) return

    return bridge.onMenuAction(({ action, payload }) => {
      switch (action) {
        case 'new-chat':
          newChat()
          break
        case 'search':
          openSearch()
          break
        case 'settings':
          openSettings('general')
          break
        case 'toggle-sidebar':
          toggleSidebar()
          break
        case 'toggle-right-panel':
          toggleRightPanel()
          break
        case 'open-folder':
          if (typeof payload === 'string' && payload) addProjectDirectory(payload)
          break
        case 'open-session':
          if (typeof payload === 'string') {
            const state = useAppStore.getState()
            state.closeSettings()
            void state.openSession(payload)
          }
          break
        default:
          break
      }
    })
  }, [
    addProjectDirectory,
    newChat,
    openSettings,
    openSearch,
    toggleRightPanel,
    toggleSidebar,
  ])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const modifier = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()

      if (modifier && key === 'n') {
        event.preventDefault()
        newChat()
        return
      }

      if (modifier && key === 'k') {
        event.preventDefault()
        openSearch()
        return
      }

      if (modifier && event.key === ',') {
        event.preventDefault()
        openSettings('general')
        return
      }

      if (event.key === 'Escape') {
        closeSearch()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [closeSearch, newChat, openSearch, openSettings])

  return (
    <MotionConfig
      reducedMotion={preferences.motionPreference === 'reduced' ? 'always' : 'never'}
    >
      <div className="flex h-screen w-full flex-col overflow-hidden text-primary">
        <TopBar />
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Sidebar />
          <AnimatePresence mode="wait" initial={false}>
            {settingsMode ? (
              <motion.div
                key="settings-shell"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="flex min-w-0 flex-1"
              >
                <Suspense fallback={<main className="flex min-w-0 flex-1 items-center justify-center bg-canvas text-[13px] text-muted-fg">Loading…</main>}>
                  <SettingsView />
                </Suspense>
              </motion.div>
            ) : (
              <motion.div
                key="workspace-shell"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="flex min-w-0 flex-1"
              >
                <Workspace />
                <PreviewPanel />
                <RightPanel />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <SearchPalette />
        <EngineNotice />
        <ProjectCreateDialog />
      </div>
    </MotionConfig>
  )
}
