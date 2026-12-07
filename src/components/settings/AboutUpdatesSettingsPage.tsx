import { useEffect, useState } from 'react'
import { ExternalLink, Info, ShieldCheck } from 'lucide-react'
import type { SandboxDiagnostics } from '../../../electron/engine/contracts'
import { useI18n } from '../../i18n/useI18n'
import { engineErrorMessage, getDesktopBridge, getEngine } from '../../services/zEngine'
import { useAppStore } from '../../store/useAppStore'
import { PixelDino } from '../PixelDino'
import { MotionButton } from '../ui/MotionButton'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

export function AboutUpdatesSettingsPage() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const engineVersion = useAppStore((state) => state.engineVersion)
  const [appVersion, setAppVersion] = useState('—')
  const [sandbox, setSandbox] = useState<SandboxDiagnostics | null>(null)
  const [checking, setChecking] = useState(false)
  const [updateError, setUpdateError] = useState('')
  const [update, setUpdate] = useState<Awaited<ReturnType<NonNullable<ReturnType<typeof getDesktopBridge>>['checkUpdate']>>>()

  useEffect(() => {
    void getDesktopBridge()?.getAppInfo().then((info) => {
      if (info?.version) setAppVersion(info.version)
    }).catch(() => {})
    if (window.zEngine?.security) {
      void getEngine().security!.sandboxDiagnostics().then(setSandbox).catch(() => {})
    }
  }, [])

  const openUrl = (url: string) => {
    void getDesktopBridge()?.openExternal(url).catch(() => {})
  }

  async function checkUpdate() {
    const desktop = getDesktopBridge()
    if (!desktop || checking) return
    setChecking(true)
    setUpdateError('')
    try {
      setUpdate(await desktop.checkUpdate())
    } catch (error) {
      setUpdateError(engineErrorMessage(error))
    } finally {
      setChecking(false)
    }
  }

  return (
    <div>
      <SettingsPageHeader
        title={zh ? '关于与更新' : 'About & Updates'}
        description={
          zh
            ? '不绑定模型厂商、Local First、高安全性、可扩展的 AI 智能体桌面工作台。'
            : 'Model-agnostic, local-first, security-by-design, extensible AI agent desktop workbench.'
        }
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Info}
          title="ZXA code"
          description="Reliability Update"
        >
          <div className="divide-y divide-line">
            <div className="flex items-center gap-4 px-4 py-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-line bg-elevated">
                <PixelDino className="h-8 w-auto" />
              </div>
              <div>
                <div className="text-[15px] font-semibold text-primary">ZXA code v{appVersion}</div>
                <div className="mt-0.5 text-[13px] text-muted-fg">
                  Z Engine {engineVersion || '—'} · Local-First AI Agent Workbench
                </div>
              </div>
            </div>
            <SettingsRow
              title={zh ? '源码仓库' : 'Source Repository'}
              description="https://github.com/zxa1one/ZXA-code"
            >
              <MotionButton
                type="button"
                onClick={() => openUrl('https://github.com/zxa1one/ZXA-code')}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-3 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
              >
                <ExternalLink size={13} />
                GitHub
              </MotionButton>
            </SettingsRow>
            <SettingsRow
              title={zh ? '发布与更新仓库' : 'Releases & Updates'}
              description="https://github.com/zxa1one/ZXA-code-release"
            >
              <MotionButton
                type="button"
                onClick={() => void checkUpdate()}
                disabled={checking}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-3 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
              >
                <ExternalLink size={13} />
                {checking ? (zh ? '正在检查…' : 'Checking…') : (zh ? '检查更新' : 'Check for Updates')}
              </MotionButton>
            </SettingsRow>
            {(update || updateError) && (
              <div className="space-y-2 px-4 py-3 text-[12.5px] text-secondary" role="status">
                {updateError || (update && (
                  <>
                    <p>{zh ? '最新发布版本' : 'Latest release'} v{update.version}{!update.available && (zh ? ' · 当前版本已是最新或更新' : ' · Current version is up to date')}</p>
                    {update.notes && <p className="max-h-40 overflow-auto whitespace-pre-wrap">{update.notes}</p>}
                    <p>{zh ? '仅查询发布信息。自动安装需配置可信签名。' : 'Release information only. Automatic installation requires configured signing trust.'}</p>
                    <MotionButton type="button" onClick={() => openUrl(update.url)}>
                      {zh ? '打开发布页' : 'Open Release'}
                    </MotionButton>
                  </>
                ))}
              </div>
            )}
          </div>
        </SettingsCard>

        <SettingsCard
          icon={ShieldCheck}
          title={zh ? '运行环境与安全状态' : 'Runtime & Security Status'}
          description={zh ? '实时检测操作系统沙箱隔离能力。' : 'Live operating system sandbox capability check.'}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={zh ? '安全沙箱后端' : 'Sandbox Backend'}
              description={sandbox?.reason || (sandbox?.available ? (zh ? '系统级文件与网络隔离已激活' : 'OS filesystem and network isolation active') : (zh ? '沙箱不可用，危险命令已默认阻断（fail-closed）' : 'Sandbox unavailable; dangerous execution blocked (fail-closed)'))}
            >
              <span className="rounded-full border border-line px-2.5 py-1 font-mono text-[12px] text-primary">
                {sandbox?.backend ?? 'checking'}
              </span>
            </SettingsRow>
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}
