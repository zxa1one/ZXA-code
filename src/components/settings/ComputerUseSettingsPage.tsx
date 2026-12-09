import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  FolderPlus,
  Monitor,
  OctagonX,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react'
import type {
  ComputerAuditEntry,
  ComputerCapability,
  ComputerRunState,
  ComputerSystemPermissions,
  ComputerUseConfig,
  PermissionAction,
  PermissionGrant,
  SystemPermissionStatus,
} from '../../../electron/engine/contracts'
import { useI18n } from '../../i18n/useI18n'
import { getEngine } from '../../services/zEngine'

function statusBadge(status: SystemPermissionStatus, zh: boolean) {
  if (status === 'granted') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-400">
        <CheckCircle2 className="h-3 w-3" />
        {zh ? '已授权' : 'Granted'}
      </span>
    )
  }
  if (status === 'denied') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-400">
        <ShieldAlert className="h-3 w-3" />
        {zh ? '未授权' : 'Denied'}
      </span>
    )
  }
  if (status === 'unsupported') {
    return (
      <span className="rounded-full bg-soft px-2 py-0.5 text-[11px] text-muted-fg">
        {zh ? '当前系统不支持' : 'Unsupported'}
      </span>
    )
  }
  return (
    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-400">
      {zh ? '待系统确认' : 'Not determined'}
    </span>
  )
}

export function ComputerUseSettingsPage() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'

  const [config, setConfig] = useState<ComputerUseConfig | null>(null)
  const [runState, setRunState] = useState<ComputerRunState>({ active: false, emergencyStopped: false })
  const [sysPerms, setSysPerms] = useState<ComputerSystemPermissions | null>(null)
  const [grants, setGrants] = useState<PermissionGrant[]>([])
  const [audit, setAudit] = useState<ComputerAuditEntry[]>([])
  const [dirPath, setDirPath] = useState('')
  const [dirAction, setDirAction] = useState<PermissionAction>('file:read')
  const [regionLabel, setRegionLabel] = useState('')
  const [regionCoords, setRegionCoords] = useState('0,0,300,120')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const engine = getEngine()
      const [cfg, st, perms, gList, logs] = await Promise.all([
        engine.computer?.getConfig(),
        engine.computer?.getState(),
        engine.computer?.checkPermissions(),
        engine.security?.listGrants(),
        engine.computer?.auditLog(60),
      ])
      if (cfg) setConfig(cfg)
      if (st) setRunState(st)
      if (perms) setSysPerms(perms)
      if (gList) setGrants(gList)
      if (logs) setAudit(logs)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const patchConfig = async (patch: Partial<ComputerUseConfig>) => {
    try {
      const next = await getEngine().computer?.updateConfig(patch)
      if (next) setConfig(next)
      const st = await getEngine().computer?.getState()
      if (st) setRunState(st)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const toggleCapability = (cap: ComputerCapability) => {
    if (!config) return
    void patchConfig({
      capabilities: {
        ...config.capabilities,
        [cap]: !config.capabilities[cap],
      },
    })
  }

  const handleEmergencyStop = async () => {
    const res = await getEngine().computer?.emergencyStop()
    if (res) setRunState(res.state)
    await refresh()
  }

  const handleResume = async () => {
    const st = await getEngine().computer?.resume()
    if (st) setRunState(st)
  }

  const handleRevokeAll = async () => {
    await getEngine().computer?.revokeAll()
    await getEngine().security?.revokeAllGrants?.()
    await refresh()
  }

  const handleAddDirectoryGrant = async () => {
    const trimmed = dirPath.trim()
    if (!trimmed) return
    try {
      await getEngine().security?.grantDirectory?.({ action: dirAction, directory: trimmed })
      setDirPath('')
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleRevokeGrant = async (id: string) => {
    await getEngine().security?.revokeGrant(id)
    await refresh()
  }

  const handleAddRedactionRegion = () => {
    if (!config) return
    const parts = regionCoords.split(',').map((n) => Number(n.trim()))
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
      setError(zh ? '请输入 4 个数字坐标：x,y,width,height' : 'Enter 4 numeric coordinates: x,y,width,height')
      return
    }
    const [x, y, width, height] = parts
    const next = [
      ...config.redactionRegions,
      { id: crypto.randomUUID(), label: regionLabel.trim() || (zh ? '敏感区域' : 'Sensitive region'), x, y, width, height },
    ]
    setRegionLabel('')
    void patchConfig({ redactionRegions: next })
  }

  const capabilityRows: Array<{
    key: ComputerCapability
    title: string
    desc: string
    sysKey?: 'screen' | 'accessibility' | 'automation' | 'files'
    status?: SystemPermissionStatus
  }> = [
    {
      key: 'files',
      title: zh ? '文件访问授权' : 'Filesystem access',
      desc: zh ? '允许受控文件工具按权限模式访问已授权的项目外目录（仍保护引擎配置与凭据）。' : 'Allow file tools to access approved outside-workspace paths according to permission mode.',
      sysKey: 'files',
      status: sysPerms?.files,
    },
    {
      key: 'screen',
      title: zh ? '屏幕录制授权' : 'Screen recording',
      desc: zh ? '允许 computer_screenshot 捕获授权屏幕截图，支持外发前确认与敏感区域遮挡。' : 'Allow computer_screenshot with upload confirmation and sensitive-region redaction.',
      sysKey: 'screen',
      status: sysPerms?.screenRecording,
    },
    {
      key: 'accessibility',
      title: zh ? '辅助功能授权' : 'Accessibility control',
      desc: zh ? '允许读取结构化 UI 控件树（computer_ui_tree）及鼠标/键盘输入控制。' : 'Allow structured UI tree inspection and mouse/keyboard control.',
      sysKey: 'accessibility',
      status: sysPerms?.accessibility,
    },
    {
      key: 'apps',
      title: zh ? '应用控制授权' : 'Application control',
      desc: zh ? '允许查询窗口与进程列表、聚焦窗口与启动本地应用。' : 'Allow listing windows/processes, focusing windows, and launching local apps.',
      sysKey: 'automation',
      status: sysPerms?.automation,
    },
    {
      key: 'browser',
      title: zh ? '浏览器控制授权' : 'Browser control',
      desc: zh ? '允许受控读取当前标签页与打开受限 HTTP(S) 网页。' : 'Allow controlled tab inspection and opening http(s) URLs.',
      sysKey: 'automation',
      status: sysPerms?.browser,
    },
  ]

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-tight text-primary">
            <Monitor className="h-5 w-5 text-accent" />
            {zh ? '计算机控制' : 'Computer Control'}
          </h1>
          <p className="mt-1 text-[13px] text-secondary">
            {zh
              ? '管理本地计算机操作能力、系统官方隐私授权、指定目录授权与全局紧急停止。完全访问不会自动授予第三方插件或 MCP。'
              : 'Manage local Computer Use capabilities, OS privacy permissions, directory grants, and global emergency stop. Full access is never granted to third-party plugins or MCP.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-subtle bg-surface px-3 py-1.5 text-[12px] text-secondary hover:text-primary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {zh ? '刷新状态' : 'Refresh'}
          </button>
          {runState.emergencyStopped ? (
            <button
              type="button"
              onClick={() => void handleResume()}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] bg-emerald-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-emerald-500"
            >
              <Play className="h-3.5 w-3.5" />
              {zh ? '解除急停' : 'Resume'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleEmergencyStop()}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] bg-rose-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-rose-500"
            >
              <OctagonX className="h-3.5 w-3.5" />
              {zh ? '全局紧急停止' : 'Emergency Stop'}
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="rounded-[var(--radius-card)] border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-[12px] text-rose-300">
          {error}
        </div>
      )}

      {/* Master Switch & Shortcut */}
      <section className="rounded-[var(--radius-card)] border border-subtle bg-surface p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-[14px] font-medium text-primary">
              {zh ? '启用计算机控制总开关' : 'Enable Computer Control'}
            </div>
            <p className="mt-0.5 text-[12px] text-secondary">
              {zh
                ? `默认关闭。全局紧急停止快捷键：${config?.emergencyStopShortcut ?? 'CommandOrControl+Shift+Escape'}（随时一键中止全部计算机工具与子进程）。`
                : `Disabled by default. Global Emergency Stop shortcut: ${config?.emergencyStopShortcut ?? 'CommandOrControl+Shift+Escape'}.`}
            </p>
          </div>
          <input
            type="checkbox"
            checked={Boolean(config?.enabled)}
            onChange={(e) => void patchConfig({ enabled: e.target.checked })}
            aria-label={zh ? '计算机控制总开关' : 'Computer Control master toggle'}
            className="h-4 w-4 accent-[var(--accent-primary)]"
          />
        </div>
      </section>

      {/* Capability Switches + OS Permission Status */}
      <section className="rounded-[var(--radius-card)] border border-subtle bg-surface p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[14px] font-medium text-primary">
            {zh ? '分项能力与系统权限检测' : 'Capabilities & OS Permissions'}
          </h2>
          <button
            type="button"
            onClick={() => void handleRevokeAll()}
            className="text-[12px] text-rose-400 hover:underline"
          >
            {zh ? '一键撤销全部授权' : 'Revoke all permissions'}
          </button>
        </div>
        <div className="divide-y divide-subtle">
          {capabilityRows.map((row) => (
            <div key={row.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-primary">{row.title}</span>
                  {row.status && statusBadge(row.status, zh)}
                </div>
                <p className="mt-0.5 text-[12px] text-secondary">{row.desc}</p>
              </div>
              <div className="flex items-center gap-3">
                {row.sysKey && (
                  <button
                    type="button"
                    onClick={() => void getEngine().computer?.openPermissionSettings(row.sysKey!)}
                    className="inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-subtle px-2.5 py-1 text-[11px] text-secondary hover:text-primary"
                  >
                    {zh ? '系统设置' : 'OS Settings'}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
                <input
                  type="checkbox"
                  checked={Boolean(config?.capabilities[row.key])}
                  onChange={() => toggleCapability(row.key)}
                  aria-label={row.title}
                  className="h-4 w-4 accent-[var(--accent-primary)]"
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Screenshot Upload Confirmation & Sensitive Redaction */}
      <section className="rounded-[var(--radius-card)] border border-subtle bg-surface p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-[13px] font-medium text-primary">
              {zh ? '其他权限模式下，截图外发前需确认' : 'Confirm screenshot uploads in other permission modes'}
            </div>
            <p className="mt-0.5 text-[12px] text-secondary">
              {zh
                ? '完全访问下，内置电脑控制直接运行，包括截图。仅支持文字的模型可使用结构化控件树。'
                : 'In Full access, built-in computer controls run without approval, including screenshots. Text-only models can use the structured UI tree.'}
            </p>
          </div>
          <input
            type="checkbox"
            checked={config?.confirmScreenshotUpload !== false}
            onChange={(e) => void patchConfig({ confirmScreenshotUpload: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent-primary)]"
          />
        </div>

        <div className="border-t border-subtle pt-3">
          <div className="text-[12px] font-medium text-primary">
            {zh ? '截图敏感区域遮挡（x, y, width, height）' : 'Screenshot sensitive-region redaction'}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              type="text"
              value={regionLabel}
              onChange={(e) => setRegionLabel(e.target.value)}
              placeholder={zh ? '标签（如：状态栏/聊天窗口）' : 'Label (e.g. Menu bar)'}
              className="rounded-[var(--radius-control)] border border-subtle bg-canvas px-2.5 py-1.5 text-[12px] text-primary"
            />
            <input
              type="text"
              value={regionCoords}
              onChange={(e) => setRegionCoords(e.target.value)}
              placeholder="0,0,300,120"
              className="w-36 rounded-[var(--radius-control)] border border-subtle bg-canvas px-2.5 py-1.5 text-[12px] text-primary"
            />
            <button
              type="button"
              onClick={handleAddRedactionRegion}
              className="rounded-[var(--radius-control)] bg-soft px-3 py-1.5 text-[12px] text-primary hover:bg-subtle"
            >
              {zh ? '添加遮挡区' : 'Add region'}
            </button>
          </div>
          {config && config.redactionRegions.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {config.redactionRegions.map((r) => (
                <li key={r.id} className="flex items-center justify-between rounded-[var(--radius-control)] bg-canvas px-3 py-1.5 text-[12px]">
                  <span className="text-primary">
                    {r.label} <span className="text-muted-fg">({r.x}, {r.y}, {r.width}×{r.height})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void patchConfig({ redactionRegions: config.redactionRegions.filter((item) => item.id !== r.id) })}
                    className="text-muted-fg hover:text-rose-400"
                    aria-label="Remove redaction region"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Directory & Session/Project Grants */}
      <section className="rounded-[var(--radius-card)] border border-subtle bg-surface p-5 space-y-3">
        <h2 className="text-[14px] font-medium text-primary">
          {zh ? '已保存授权（会话 / 项目 / 指定目录）' : 'Active Grants (Session / Project / Directory)'}
        </h2>
        <div className="flex flex-wrap gap-2">
          <select
            value={dirAction}
            onChange={(e) => setDirAction(e.target.value as PermissionAction)}
            className="rounded-[var(--radius-control)] border border-subtle bg-canvas px-2.5 py-1.5 text-[12px] text-primary"
          >
            <option value="file:read">{zh ? '读取文件 (file:read)' : 'Read files (file:read)'}</option>
            <option value="file:write">{zh ? '编辑文件 (file:write)' : 'Edit files (file:write)'}</option>
            <option value="file:create">{zh ? '创建文件 (file:create)' : 'Create files (file:create)'}</option>
          </select>
          <input
            type="text"
            value={dirPath}
            onChange={(e) => setDirPath(e.target.value)}
            placeholder={zh ? '输入要授权的本地目录绝对路径' : 'Absolute directory path to authorize'}
            className="min-w-[240px] flex-1 rounded-[var(--radius-control)] border border-subtle bg-canvas px-2.5 py-1.5 text-[12px] text-primary"
          />
          <button
            type="button"
            onClick={() => void handleAddDirectoryGrant()}
            className="inline-flex items-center gap-1 rounded-[var(--radius-control)] bg-soft px-3 py-1.5 text-[12px] text-primary hover:bg-subtle"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            {zh ? '添加目录授权' : 'Authorize directory'}
          </button>
        </div>
        {grants.length === 0 ? (
          <p className="text-[12px] text-muted-fg">{zh ? '暂无持久化授权。' : 'No active grants.'}</p>
        ) : (
          <ul className="space-y-1.5">
            {grants.map((g) => (
              <li key={g.id} className="flex items-center justify-between rounded-[var(--radius-control)] bg-canvas px-3 py-2 text-[12px]">
                <div className="min-w-0 truncate">
                  <span className="rounded bg-soft px-1.5 py-0.5 text-[11px] text-secondary">{g.scope}</span>{' '}
                  <span className="font-mono text-primary">{g.action}</span>{' '}
                  <span className="text-muted-fg">{g.directory ?? g.projectRoot ?? g.resourcePattern}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevokeGrant(g.id)}
                  className="ml-2 text-rose-400 hover:underline"
                >
                  {zh ? '撤销' : 'Revoke'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Audit Log */}
      <section className="rounded-[var(--radius-card)] border border-subtle bg-surface p-5">
        <h2 className="mb-3 text-[14px] font-medium text-primary">
          {zh ? '计算机操作审计记录' : 'Computer Control Audit Log'}
        </h2>
        {audit.length === 0 ? (
          <p className="text-[12px] text-muted-fg">{zh ? '暂无计算机操作记录。' : 'No computer actions recorded yet.'}</p>
        ) : (
          <div className="max-h-64 space-y-1.5 overflow-y-auto">
            {audit.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] bg-canvas px-3 py-1.5 text-[12px]">
                <div className="min-w-0 truncate">
                  <span className="font-mono text-primary">{entry.tool}</span>{' '}
                  <span className="text-secondary">{entry.summary}</span>
                  {entry.error && <span className="ml-2 text-rose-400">({entry.error})</span>}
                </div>
                <span className="shrink-0 text-[11px] text-muted-fg">
                  {entry.status} · {entry.durationMs}ms
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
