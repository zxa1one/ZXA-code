import { useEffect, useState } from 'react'
import {
  Code2,
  Footprints,
  LayoutGrid,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Sparkles,
  Sun,
  Type,
} from 'lucide-react'
import { defaultUserBubbleCustomColor } from '../../data/uiConfig'
import { useI18n } from '../../i18n/useI18n'
import { cardMotion } from '../../lib/motion'
import { isMacPlatform } from '../../lib/platform'
import { defaultMainSurfaceFeatures, useAppStore } from '../../store/useAppStore'
import type {
  ChatWidth,
  CodeBlockColorMode,
  FontScale,
  MainSurfaceFeatures,
  MotionPreference,
  RadiusStyle,
  ThemeMode,
  UserBubbleColor,
} from '../../types'
import { CodeBlock } from '../CodeBlock'
import { Switch } from '../ui/Controls'
import {
  SettingsCard,
  SettingsPageHeader,
  SettingsRow,
  SettingsSegment,
} from './SettingsUI'
import { MotionButton } from '../ui/MotionButton'

const accentPresets = [
  { value: '#6B6CEB', key: 'settings.appearance.accentIndigo' as const },
  { value: '#0A84FF', key: 'settings.appearance.accentBlue' as const },
  { value: '#10B981', key: 'settings.appearance.accentGreen' as const },
  { value: '#F59E0B', key: 'settings.appearance.accentAmber' as const },
  { value: '#F43F5E', key: 'settings.appearance.accentCoral' as const },
  { value: '#8B5CF6', key: 'settings.appearance.accentViolet' as const },
  { value: '#71717A', key: 'settings.appearance.accentTitanium' as const },
  { value: '#111113', key: 'settings.appearance.accentMono' as const },
]

const codeBlockPresets = [
  { value: '#3B82F6', zh: '冰川蓝', en: 'Glacier Blue' },
  { value: '#7C3AED', zh: '星云紫', en: 'Nebula Purple' },
  { value: '#10B981', zh: '翡翠绿', en: 'Emerald Green' },
  { value: '#F43F5E', zh: '珊瑚红', en: 'Coral Red' },
  { value: '#F59E0B', zh: '琥珀金', en: 'Amber Gold' },
  { value: '#64748B', zh: '经典灰', en: 'Classic Slate' },
]

const SAMPLE_BASH_PREVIEW = `# Deploy and verify workspace build
export NODE_ENV="production"
npm run typecheck && npm test -- --reporter=spec ./tests`

const SAMPLE_TEXT_PREVIEW = `[INFO]  Z Engine 3.0 initialized (sandbox=seatbelt)
[PASS]  68 tests passed, 0 failed
[WARN]  Cache miss on cold start; rebuilt index in 18ms`

const appearanceDefaults = {
  themeMode: 'dark' as ThemeMode,
  accentColor: '#6B6CEB',
  userBubbleColor: 'accent' as UserBubbleColor,
  userBubbleCustomColor: defaultUserBubbleCustomColor,
  codeBlockColorMode: 'theme' as CodeBlockColorMode,
  codeBlockCustomColor: '#3B82F6',
  backgroundOpacity: 100,
  vibrancy: false,
  fontScale: 'standard' as FontScale,
  radiusStyle: 'standard' as RadiusStyle,
  chatWidth: 'standard' as ChatWidth,
  motionPreference: 'full' as MotionPreference,
  showChatDino: true,
}

export function AppearanceSettingsPage() {
  const { language, t } = useI18n()
  const zh = language === 'zh-CN'
  const preferences = useAppStore((state) => state.preferences)
  const updatePreferences = useAppStore((state) => state.updatePreferences)
  const [hexDraft, setHexDraft] = useState(preferences.accentColor)
  const [resetPulse, setResetPulse] = useState(false)
  const [layoutResetPulse, setLayoutResetPulse] = useState(false)

  const toggleMainSurfaceFeature = (key: keyof MainSurfaceFeatures, value: boolean) => {
    updatePreferences({
      mainSurfaceFeatures: {
        ...preferences.mainSurfaceFeatures,
        [key]: value,
      },
    })
  }

  const resetMainSurfaceLayout = () => {
    updatePreferences({ mainSurfaceFeatures: { ...defaultMainSurfaceFeatures } })
    setLayoutResetPulse(true)
    window.setTimeout(() => setLayoutResetPulse(false), 1600)
  }

  const surfaceFeatureItems: Array<{ key: keyof MainSurfaceFeatures; title: string; description: string }> = [
    { key: 'extensions', title: zh ? '扩展中心' : 'Extensions', description: zh ? '在主界面侧边栏显示扩展管理快捷入口' : 'Show Extensions shortcut in the main sidebar' },
    { key: 'mcp', title: 'MCP', description: zh ? '在主界面侧边栏显示 MCP 服务快捷入口' : 'Show MCP servers shortcut in the main sidebar' },
    { key: 'skills', title: 'Skills', description: zh ? '在主界面侧边栏显示 Skills 快捷入口' : 'Show Skills shortcut in the main sidebar' },
    { key: 'hooks', title: 'Hooks', description: zh ? '在主界面侧边栏显示 Hooks 快捷入口' : 'Show Hooks shortcut in the main sidebar' },
    { key: 'subagents', title: zh ? '子智能体' : 'Sub-agents', description: zh ? '在主界面侧边栏显示子智能体快捷入口' : 'Show Sub-agents shortcut in the main sidebar' },
    { key: 'knowledge', title: zh ? '知识库' : 'Knowledge Base', description: zh ? '在主界面侧边栏显示本地知识库快捷入口' : 'Show Local Knowledge Base shortcut in the main sidebar' },
    { key: 'github', title: 'GitHub', description: zh ? '在主界面侧边栏显示 GitHub 设置快捷入口' : 'Show GitHub shortcut in the main sidebar' },
    { key: 'tokenStats', title: zh ? 'Token 统计' : 'Token Stats', description: zh ? '在主界面侧边栏显示用量统计快捷入口' : 'Show Token usage shortcut in the main sidebar' },
    { key: 'taskMonitor', title: zh ? '任务监控' : 'Task Monitor', description: zh ? '在主界面侧边栏显示子任务监控快捷入口' : 'Show Task monitor shortcut in the main sidebar' },
  ]

  useEffect(() => {
    setHexDraft(preferences.accentColor)
  }, [preferences.accentColor])

  const themeOptions: Array<{ value: ThemeMode; label: string }> = [
    { value: 'system', label: t('settings.appearance.themeModeSystem') },
    { value: 'light', label: t('settings.appearance.themeModeLight') },
    { value: 'dark', label: t('settings.appearance.themeModeDark') },
  ]

  const scaleOptions: Array<{ value: FontScale; label: string }> = [
    { value: 'compact', label: t('settings.appearance.scaleCompact') },
    { value: 'standard', label: t('settings.appearance.scaleStandard') },
    { value: 'comfortable', label: t('settings.appearance.scaleComfortable') },
    { value: 'large', label: t('settings.appearance.scaleLarge') },
  ]

  const radiusOptions: Array<{ value: RadiusStyle; label: string }> = [
    { value: 'sharp', label: t('settings.appearance.radiusSharp') },
    { value: 'standard', label: t('settings.appearance.radiusStandard') },
    { value: 'rounded', label: t('settings.appearance.radiusRounded') },
  ]

  const chatWidthOptions: Array<{ value: ChatWidth; label: string }> = [
    { value: 'compact', label: t('settings.appearance.chatWidthCompact') },
    { value: 'standard', label: t('settings.appearance.chatWidthStandard') },
    { value: 'wide', label: t('settings.appearance.chatWidthWide') },
  ]

  const motionOptions: Array<{ value: MotionPreference; label: string }> = [
    { value: 'full', label: t('settings.appearance.motionFull') },
    { value: 'reduced', label: t('settings.appearance.motionReduced') },
  ]

  const setAccent = (value: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(value)) return
    setHexDraft(value.toUpperCase())
    updatePreferences({ accentColor: value.toUpperCase() })
  }

  const resetAppearance = () => {
    updatePreferences(appearanceDefaults)
    setResetPulse(true)
    window.setTimeout(() => setResetPulse(false), 1600)
  }

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.appearance.title')}
        description={t('settings.appearance.description')}
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Monitor}
          title={t('settings.appearance.themeTitle')}
          description={t('settings.appearance.themeDescription')}
        >
          <div className="p-4">
            <SettingsSegment
              options={themeOptions}
              value={preferences.themeMode}
              onChange={(themeMode) => updatePreferences({ themeMode })}
              layoutId="settings-theme-mode"
              className="w-full"
            />
            <div className="mt-4 grid grid-cols-3 gap-2.5">
              {[
                { mode: 'system', icon: Monitor, label: t('settings.appearance.themeModeSystem') },
                { mode: 'light', icon: Sun, label: t('settings.appearance.themeModeLight') },
                { mode: 'dark', icon: Moon, label: t('settings.appearance.themeModeDark') },
              ].map(({ mode, icon: Icon, label }) => {
                const active = preferences.themeMode === mode
                return (
                  <MotionButton
                    key={mode}
                    type="button"
                    data-theme-preview={mode}
                    onClick={() => updatePreferences({ themeMode: mode as ThemeMode })}
                    {...cardMotion}
                    className={
                      active
                        ? 'rounded-[var(--radius-card)] border border-line-focus bg-elevated p-3 text-left shadow-[var(--shadow-card)]'
                        : 'rounded-[var(--radius-card)] border border-line bg-surface p-3 text-left transition-colors hover:bg-hover'
                    }
                  >
                    <div className="flex items-center gap-2 text-[13px] font-medium text-primary">
                      <Icon size={14} strokeWidth={1.8} />
                      {label}
                    </div>
                    <div
                      className={
                        mode === 'light'
                          ? 'mt-3 h-10 rounded-[6px] border border-[var(--preview-light-line)] bg-[var(--preview-light-surface)]'
                          : mode === 'dark'
                            ? 'mt-3 h-10 rounded-[6px] border border-[var(--preview-dark-line)] bg-[var(--preview-dark-surface)]'
                            : 'theme-preview-system mt-3 h-10 rounded-[6px] border border-line-strong'
                      }
                    />
                  </MotionButton>
                )
              })}
            </div>
            <p className="mt-4 text-[12.5px] text-muted-fg">
              {t('settings.appearance.previewTitle') ?? 'Preview'}
            </p>
            <div className="mt-2 rounded-[var(--radius-card)] border border-line bg-surface px-4 py-3.5">
              <div className="text-[14px] font-medium text-primary">
                {t('settings.appearance.previewPrimary')}
              </div>
              <div className="mt-1 text-[13px] text-secondary">
                {t('settings.appearance.previewSecondary')}
              </div>
              <div className="mt-1 text-[12.5px] text-muted-fg">
                {t('settings.appearance.previewMuted')}
              </div>
            </div>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Palette}
          title={t('settings.appearance.accentTitle')}
          description={t('settings.appearance.accentDescription')}
        >
          <div className="p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              {accentPresets.map((preset) => {
                const active =
                  preferences.accentColor.toUpperCase() === preset.value.toUpperCase()
                return (
                  <MotionButton
                    key={preset.value}
                    type="button"
                    title={t(preset.key)}
                    aria-label={t(preset.key)}
                    onClick={() => setAccent(preset.value)}
                    className={
                      active
                        ? 'relative flex h-8 w-8 items-center justify-center rounded-full border-2 border-line-focus p-[3px]'
                        : 'relative flex h-8 w-8 items-center justify-center rounded-full border border-line p-[3px] transition-colors hover:border-line-focus'
                    }
                  >
                    <span
                      className="h-full w-full rounded-full"
                      style={{ backgroundColor: preset.value }}
                    />
                  </MotionButton>
                )
              })}
            </div>
            <div className="mt-4 flex items-center gap-2.5">
              <label className="text-[12.5px] font-medium text-secondary">
                {t('settings.appearance.customColor')}
              </label>
              <input
                type="color"
                value={
                  /^#[0-9a-f]{6}$/i.test(preferences.accentColor)
                    ? preferences.accentColor
                    : '#6B6CEB'
                }
                onChange={(event) => setAccent(event.target.value)}
                aria-label={t('settings.appearance.customColor')}
                className="h-8 w-10 cursor-pointer rounded-[6px] border border-line bg-transparent p-0.5"
              />
              <input
                value={hexDraft}
                onChange={(event) => {
                  const value = event.target.value
                  setHexDraft(value)
                  if (/^#[0-9a-f]{6}$/i.test(value)) setAccent(value)
                }}
                onBlur={() => {
                  if (!/^#[0-9a-f]{6}$/i.test(hexDraft)) {
                    setHexDraft(preferences.accentColor)
                  }
                }}
                aria-label={t('settings.appearance.hexColor')}
                spellCheck={false}
                className="h-8 w-[108px] rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 font-mono text-[12.5px] text-primary outline-none focus:border-line-focus"
              />
            </div>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={MessageSquare}
          title={t('settings.appearance.bubbleTitle')}
          description={t('settings.appearance.bubbleDescription')}
        >
          <div className="flex flex-wrap items-center gap-3 p-4">
            <SettingsSegment<UserBubbleColor>
              options={[
                { value: 'accent', label: t('settings.appearance.bubbleAccent') },
                { value: 'green', label: t('settings.appearance.bubbleGreen') },
                { value: 'blue', label: t('settings.appearance.bubbleBlue') },
                { value: 'gray', label: t('settings.appearance.bubbleGray') },
                { value: 'custom', label: t('settings.appearance.bubbleCustom') },
              ]}
              value={preferences.userBubbleColor}
              onChange={(userBubbleColor) => updatePreferences({ userBubbleColor })}
              layoutId="settings-user-bubble-color"
              className="w-fit max-w-full flex-wrap"
            />
            <input
              type="color"
              value={preferences.userBubbleCustomColor}
              onChange={(event) => updatePreferences({
                userBubbleColor: 'custom',
                userBubbleCustomColor: event.target.value.toUpperCase(),
              })}
              title={t('settings.appearance.bubblePicker')}
              aria-label={t('settings.appearance.bubblePicker')}
              className="h-8 w-10 cursor-pointer rounded-[6px] border border-line bg-transparent p-0.5"
            />
            <span className="chat-user-bubble ml-auto w-fit rounded-2xl px-4 py-2 text-[13px] text-primary">
              {t('settings.appearance.bubblePreview')}
            </span>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Code2}
          title={zh ? '代码块外观' : 'Code Block Appearance'}
          description={
            zh
              ? '为 Bash、Text 与编程语言代码块配置低饱和度主题色，仅影响背景、标题栏与边框，不影响语法高亮色彩。'
              : 'Customize low-saturation tint for Bash, Text, and code blocks. Affects container surface and borders without overriding syntax colors.'
          }
        >
          <div className="space-y-4 p-4">
            <SettingsSegment<CodeBlockColorMode>
              options={[
                { value: 'theme', label: zh ? '跟随应用主题' : 'Follow Theme' },
                { value: 'bubble', label: zh ? '跟随对话气泡' : 'Follow Bubble' },
                { value: 'custom', label: zh ? '独立自定义' : 'Custom' },
              ]}
              value={preferences.codeBlockColorMode}
              onChange={(codeBlockColorMode) => updatePreferences({ codeBlockColorMode })}
              layoutId="settings-codeblock-color-mode"
              className="w-fit max-w-full flex-wrap"
            />

            {preferences.codeBlockColorMode === 'custom' && (
              <div className="flex flex-wrap items-center gap-2.5">
                {codeBlockPresets.map((preset) => {
                  const active = preferences.codeBlockCustomColor.toUpperCase() === preset.value.toUpperCase()
                  return (
                    <MotionButton
                      key={preset.value}
                      type="button"
                      onClick={() => updatePreferences({ codeBlockCustomColor: preset.value })}
                      className={
                        active
                          ? 'flex h-8 items-center gap-2 rounded-full border border-line-focus bg-elevated pl-2 pr-3 text-[12.5px] font-medium text-primary'
                          : 'flex h-8 items-center gap-2 rounded-full border border-line bg-surface pl-2 pr-3 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                      }
                    >
                      <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: preset.value }} />
                      <span>{zh ? preset.zh : preset.en}</span>
                    </MotionButton>
                  )
                })}
                <input
                  type="color"
                  value={/^#[0-9a-f]{6}$/i.test(preferences.codeBlockCustomColor) ? preferences.codeBlockCustomColor : '#3B82F6'}
                  onChange={(event) => updatePreferences({ codeBlockCustomColor: event.target.value.toUpperCase() })}
                  aria-label={zh ? '自定义代码块颜色' : 'Custom code block color'}
                  className="h-8 w-10 cursor-pointer rounded-[6px] border border-line bg-transparent p-0.5"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
              <CodeBlock language="bash" code={SAMPLE_BASH_PREVIEW} />
              <CodeBlock language="text" code={SAMPLE_TEXT_PREVIEW} />
            </div>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Sparkles}
          title={t('settings.appearance.backgroundTitle')}
          description={t('settings.appearance.backgroundDescription')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.appearance.opacity')}
              description={`${preferences.backgroundOpacity}%`}
            >
              <input
                type="range"
                min={65}
                max={100}
                step={1}
                value={preferences.backgroundOpacity}
                onChange={(event) =>
                  updatePreferences({ backgroundOpacity: Number(event.target.value) })
                }
                aria-label={t('settings.appearance.opacity')}
                className="h-2 w-[220px] cursor-pointer"
                style={{ accentColor: 'var(--accent-primary)' }}
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.appearance.vibrancy')}
              description={
                isMacPlatform
                  ? t('settings.appearance.vibrancyDescription')
                  : t('settings.appearance.vibrancyUnsupported')
              }
            >
              <Switch
                checked={preferences.vibrancy && isMacPlatform}
                disabled={!isMacPlatform}
                onChange={(vibrancy) => updatePreferences({ vibrancy })}
                label={t('settings.appearance.vibrancy')}
              />
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Type}
          title={t('settings.appearance.scaleTitle')}
          description={t('settings.appearance.scaleDescription')}
        >
          <div className="divide-y divide-line">
            <SettingsRow title={t('settings.appearance.scaleTitle')}>
              <SettingsSegment
                options={scaleOptions}
                value={preferences.fontScale}
                onChange={(fontScale) => updatePreferences({ fontScale })}
                layoutId="settings-font-scale"
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.appearance.radiusTitle')}
              description={t('settings.appearance.radiusDescription')}
            >
              <SettingsSegment
                options={radiusOptions}
                value={preferences.radiusStyle}
                onChange={(radiusStyle) => updatePreferences({ radiusStyle })}
                layoutId="settings-radius-style"
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.appearance.chatWidthTitle')}
              description={t('settings.appearance.chatWidthDescription')}
            >
              <SettingsSegment
                options={chatWidthOptions}
                value={preferences.chatWidth}
                onChange={(chatWidth) => updatePreferences({ chatWidth })}
                layoutId="settings-chat-width"
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.appearance.motionTitle')}
              description={t('settings.appearance.motionDescription')}
            >
              <SettingsSegment
                options={motionOptions}
                value={preferences.motionPreference}
                onChange={(motionPreference) =>
                  updatePreferences({ motionPreference })
                }
                layoutId="settings-motion-preference"
              />
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={LayoutGrid}
          title={zh ? '主界面功能管理' : 'Main Interface Features'}
          description={
            zh
              ? '控制高级功能是否在主界面显示快捷入口。默认全部关闭以保持极简；隐藏快捷入口不会禁用对应功能，审批与安全警告始终保持可见。'
              : 'Choose which advanced features appear as shortcuts on the main interface. All are off by default for a minimal workspace. Hiding a shortcut never disables the feature, and security approvals are always visible.'
          }
        >
          <div className="divide-y divide-line">
            {surfaceFeatureItems.map((item) => (
              <SettingsRow key={item.key} title={item.title} description={item.description}>
                <Switch
                  checked={Boolean(preferences.mainSurfaceFeatures[item.key])}
                  onChange={(checked) => toggleMainSurfaceFeature(item.key, checked)}
                  label={item.title}
                />
              </SettingsRow>
            ))}
            <SettingsRow
              title={zh ? '恢复默认布局' : 'Restore Default Layout'}
              description={zh ? '隐藏所有高级功能主界面快捷入口，回到默认极简主界面。' : 'Hide all advanced feature shortcuts and return to the default minimal workspace.'}
            >
              <MotionButton
                type="button"
                onClick={resetMainSurfaceLayout}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
              >
                <RotateCcw size={13} strokeWidth={1.8} />
                {layoutResetPulse
                  ? (zh ? '已恢复默认' : 'Restored')
                  : (zh ? '恢复默认布局' : 'Restore Default')}
              </MotionButton>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard icon={Footprints} title={t('settings.appearance.showChatDino')}>
          <div className="divide-y divide-line">
            <SettingsRow
              title={t('settings.appearance.showChatDino')}
              description={t('settings.appearance.showChatDinoDescription')}
            >
              <Switch
                checked={preferences.showChatDino}
                onChange={(showChatDino) => updatePreferences({ showChatDino })}
                label={t('settings.appearance.showChatDino')}
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.appearance.reset')}
              description={t('settings.appearance.resetDescription')}
            >
              <MotionButton
                type="button"
                onClick={resetAppearance}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
              >
                <RotateCcw size={13} strokeWidth={1.8} />
                {resetPulse
                  ? t('settings.appearance.resetDone')
                  : t('settings.appearance.reset')}
              </MotionButton>
            </SettingsRow>
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}