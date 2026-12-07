import { useCallback, useEffect, useState } from 'react'
import { Archive, FolderOpen, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import type { BackupInfo } from '../../../electron/engine/contracts'
import { useI18n } from '../../i18n/useI18n'
import { engineErrorMessage, getDesktopBridge, getEngine } from '../../services/zEngine'
import { MotionButton } from '../ui/MotionButton'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

export function PrivacyBackupSettingsPage() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [schemaVersion, setSchemaVersion] = useState<number>(3)
  const [directory, setDirectory] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!window.zEngine) return
    try {
      const [info, list] = await Promise.all([
        getEngine().data.info(),
        getEngine().data.listBackups?.() ?? Promise.resolve([]),
      ])
      setDirectory(info.directory)
      setSchemaVersion(info.schemaVersion ?? 3)
      setBackups(list)
    } catch (error) {
      setNotice(engineErrorMessage(error))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const createBackup = async () => {
    if (busy || !window.zEngine?.data.createBackup) return
    setBusy(true)
    setNotice(null)
    try {
      const created = await getEngine().data.createBackup!('manual')
      setNotice(zh ? `已创建本地备份：${created.id}` : `Created local backup: ${created.id}`)
      await refresh()
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const restoreBackup = async (id: string) => {
    if (busy || !window.zEngine?.data.restoreBackup) return
    if (!window.confirm(zh ? `确定从备份「${id}」恢复本地配置和会话数据吗？` : `Restore local config and sessions from backup "${id}"?`)) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await getEngine().data.restoreBackup!(id)
      setNotice(zh ? `已恢复 ${res.restored.length} 项数据文件，建议重启应用以完整重载。` : `Restored ${res.restored.length} data items. Restart the app to fully reload.`)
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const clearCache = async () => {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      await getDesktopBridge()?.clearCache()
      setNotice(zh ? '已清理本地界面缓存。' : 'Cleared local UI cache.')
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <SettingsPageHeader
        title={zh ? '数据与隐私' : 'Data & Privacy'}
        description={
          zh
            ? 'Local First：所有会话、配置、凭据密文、检查点与知识库索引均保存在本机。不向第三方收集遥测或私自上传代码。'
            : 'Local First: all sessions, configs, encrypted credentials, checkpoints, and knowledge indexes stay on your machine.'
        }
      />

      <div className="space-y-4">
        <SettingsCard
          icon={ShieldCheck}
          title={zh ? '凭据与隐私保护' : 'Credentials & Privacy'}
          description={zh ? `当前数据目录：${directory || '~/.zcode'} · 存储结构 v${schemaVersion}` : `Data folder: ${directory || '~/.zcode'} · Schema v${schemaVersion}`}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={zh ? '系统安全凭据存储' : 'System Credential Storage'}
              description={zh ? 'API Key 与 GitHub PAT 仅以系统钥匙串/加密信封存储，严禁写入普通 JSON、日志、聊天记录或崩溃报告。' : 'API keys and GitHub PATs are stored using OS keychain / encrypted envelopes and never logged in plaintext.'}
            >
              <MotionButton
                type="button"
                onClick={() => void getEngine().data.openFolder()}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
              >
                <FolderOpen size={13} />
                {zh ? '打开数据目录' : 'Open Data Folder'}
              </MotionButton>
            </SettingsRow>
            <SettingsRow
              title={zh ? '清理界面缓存' : 'Clear UI Cache'}
              description={zh ? '清理 Electron 渲染缓存，不影响会话与加密凭据。' : 'Clears Electron renderer cache without touching sessions or credentials.'}
            >
              <MotionButton
                type="button"
                disabled={busy}
                onClick={() => void clearCache()}
                className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-3 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
              >
                <Trash2 size={13} />
                {zh ? '清理缓存' : 'Clear Cache'}
              </MotionButton>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Archive}
          title={zh ? '数据备份与回滚' : 'Backups & Rollback'}
          description={zh ? '升级前自动创建备份，也可随时手动备份并回滚配置与会话。' : 'Automatic backups run before schema upgrades; create or restore backups anytime.'}
          action={
            <MotionButton
              type="button"
              disabled={busy}
              onClick={() => void createBackup()}
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[12.5px] font-medium text-primary hover:bg-hover"
            >
              <Archive size={13} />
              {zh ? '立即备份' : 'Create Backup'}
            </MotionButton>
          }
        >
          <div className="divide-y divide-line">
            {backups.length === 0 ? (
              <div className="px-4 py-6 text-center text-[13px] text-muted-fg">
                {zh ? '暂无本地备份' : 'No local backups yet'}
              </div>
            ) : (
              backups.map((item) => (
                <SettingsRow
                  key={item.id}
                  title={item.id}
                  description={`${item.files.join(', ') || (zh ? '空备份' : 'Empty')}`}
                >
                  <MotionButton
                    type="button"
                    disabled={busy}
                    onClick={() => void restoreBackup(item.id)}
                    className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-3 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
                  >
                    <RotateCcw size={13} />
                    {zh ? '恢复' : 'Restore'}
                  </MotionButton>
                </SettingsRow>
              ))
            )}
          </div>
        </SettingsCard>

        {notice && <p role="status" className="text-[13px] text-secondary">{notice}</p>}
      </div>
    </div>
  )
}
