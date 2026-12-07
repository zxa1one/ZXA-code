import { useCallback, useEffect, useState } from 'react'
import { FolderPlus, Puzzle, RefreshCw, Shield, Trash2 } from 'lucide-react'
import type { InstalledExtension } from '../../../electron/engine/contracts'
import { useI18n } from '../../i18n/useI18n'
import { engineErrorMessage, getDesktopBridge, getEngine } from '../../services/zEngine'
import { Switch } from '../ui/Controls'
import { MotionButton } from '../ui/MotionButton'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

export function ExtensionsSettingsPage() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const [items, setItems] = useState<InstalledExtension[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!window.zEngine?.extensions) {
      setLoading(false)
      return
    }
    try {
      setItems(await getEngine().extensions!.list())
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    if (!window.zEngine) return
    return getEngine().onEvent((event) => {
      if (event.type === 'ecosystem-change' && event.area === 'extensions') {
        void refresh()
      }
    })
  }, [refresh])

  const installFromFolder = async () => {
    if (busy || !window.zEngine?.extensions) return
    setBusy(true)
    setNotice(null)
    try {
      const selected = await getDesktopBridge()?.selectDirectory({
        title: zh ? '选择包含 zxa-extension.json 的扩展目录' : 'Select extension directory containing zxa-extension.json',
      })
      if (!selected) return
      const installed = await getEngine().extensions!.install(selected)
      setNotice(zh ? `已安装扩展：${installed.manifest.name} v${installed.manifest.version}` : `Installed ${installed.manifest.name} v${installed.manifest.version}`)
      await refresh()
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const toggleEnabled = async (id: string, enabled: boolean) => {
    if (busy || !window.zEngine?.extensions) return
    setBusy(true)
    setNotice(null)
    try {
      await getEngine().extensions!.setEnabled(id, enabled)
      await refresh()
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const uninstall = async (ext: InstalledExtension) => {
    if (busy || !window.zEngine?.extensions) return
    if (!window.confirm(zh ? `确定卸载扩展「${ext.manifest.name}」吗？` : `Uninstall extension "${ext.manifest.name}"?`)) return
    setBusy(true)
    setNotice(null)
    try {
      await getEngine().extensions!.uninstall(ext.id)
      setNotice(zh ? `已卸载扩展：${ext.manifest.name}` : `Uninstalled ${ext.manifest.name}`)
      await refresh()
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <SettingsPageHeader
        title={zh ? '扩展管理' : 'Extensions'}
        description={
          zh
            ? '所有第三方扩展均运行在隔离沙箱 Worker 中，禁止直接访问 Electron 主进程、Node 全局能力、模型密钥或未授权文件。'
            : 'All extensions run inside an isolated sandboxed worker with zero direct access to Electron main process, Node globals, model keys, or unauthorized files.'
        }
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Puzzle}
          title={zh ? '已安装扩展' : 'Installed Extensions'}
          description={zh ? '未启用的扩展不占用后台资源，启用后按需延迟加载。' : 'Disabled extensions consume zero background resources; enabled ones load lazily on demand.'}
          action={
            <div className="flex items-center gap-2">
              <MotionButton
                type="button"
                disabled={busy}
                onClick={() => void refresh()}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-2.5 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
              >
                <RefreshCw size={13} strokeWidth={1.8} />
                {zh ? '刷新' : 'Refresh'}
              </MotionButton>
              <MotionButton
                type="button"
                disabled={busy}
                onClick={() => void installFromFolder()}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[12.5px] font-medium text-primary hover:bg-hover"
              >
                <FolderPlus size={13} strokeWidth={1.8} />
                {zh ? '安装本地扩展' : 'Install Local Extension'}
              </MotionButton>
            </div>
          }
        >
          <div className="divide-y divide-line">
            {loading ? (
              <div className="px-4 py-6 text-[13px] text-muted-fg">{zh ? '加载中…' : 'Loading…'}</div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <div className="text-[14px] text-secondary">{zh ? '尚未安装扩展' : 'No extensions installed'}</div>
                <p className="mt-1 text-[12.5px] text-muted-fg">
                  {zh
                    ? '你可以点击右上角「安装本地扩展」，选择仓库中的 examples/workspace-stats-plugin 目录体验官方示例插件。'
                    : 'Click "Install Local Extension" and select examples/workspace-stats-plugin to try the official sandboxed sample extension.'}
                </p>
              </div>
            ) : (
              items.map((ext) => (
                <SettingsRow
                  key={ext.id}
                  title={`${ext.manifest.name} · v${ext.manifest.version}`}
                  description={
                    ext.lastError
                      ? `${zh ? '加载异常：' : 'Error: '}${ext.lastError}`
                      : `${ext.manifest.description ?? ext.id} · ${zh ? '作者' : 'By'} ${ext.manifest.author} · ${zh ? '权限' : 'Permissions'}: ${ext.manifest.permissions.join(', ') || 'none'}`
                  }
                >
                  <div className="flex items-center gap-2.5">
                    <Switch
                      checked={ext.enabled}
                      disabled={busy || Boolean(ext.lastError)}
                      onChange={(checked) => void toggleEnabled(ext.id, checked)}
                      label={ext.manifest.name}
                    />
                    <MotionButton
                      type="button"
                      disabled={busy}
                      onClick={() => void uninstall(ext)}
                      aria-label={zh ? `卸载 ${ext.manifest.name}` : `Uninstall ${ext.manifest.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] border border-line text-muted-fg hover:border-red-500/40 hover:text-red-400"
                    >
                      <Trash2 size={13.5} strokeWidth={1.8} />
                    </MotionButton>
                  </div>
                </SettingsRow>
              ))
            )}
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Shield}
          title={zh ? '安全边界与 SDK 规范' : 'Security Boundary & SDK'}
          description={zh ? '第三方开发者可通过 sdk/zxa-extension-sdk 开发扩展，无需修改 ZXA code 内核。' : 'Third-party developers can build extensions with sdk/zxa-extension-sdk without modifying ZXA code core.'}
        >
          <div className="px-4 py-3 text-[12.5px] leading-6 text-secondary">
            {zh
              ? '扩展清单（zxa-extension.json）必须显式声明所需权限与兼容的 Z Engine 版本（>=3.0）。所有扩展工具调用均经过统一权限中心审批与输出脱敏。'
              : 'Every extension manifest (zxa-extension.json) must declare permissions and a compatible Z Engine version (>=3.0). All extension tool invocations are gated by the Permission Engine and sanitized.'}
          </div>
        </SettingsCard>

        {notice && (
          <p role="status" className="rounded-[var(--radius-control)] border border-line bg-elevated px-3.5 py-2.5 text-[13px] text-secondary">
            {notice}
          </p>
        )}
      </div>
    </div>
  )
}
