import { useCallback, useEffect, useState } from 'react'
import { BookOpen, RefreshCw, Search, Trash2 } from 'lucide-react'
import type { KnowledgeSearchHit, KnowledgeWorkspaceSummary } from '../../../electron/engine/contracts'
import { useI18n } from '../../i18n/useI18n'
import { engineErrorMessage, getEngine } from '../../services/zEngine'
import { useAppStore } from '../../store/useAppStore'
import { Switch } from '../ui/Controls'
import { MotionButton } from '../ui/MotionButton'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

export function KnowledgeBaseSettingsPage() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const selectedProject = useAppStore((state) =>
    state.projects.find((item) => item.id === state.selectedProjectId) ?? state.projects[0] ?? null,
  )
  const [enabled, setEnabled] = useState(false)
  const [summary, setSummary] = useState<KnowledgeWorkspaceSummary | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeSearchHit[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!window.zEngine?.knowledge) return
    try {
      const result = await getEngine().knowledge!.status(selectedProject?.path ?? '')
      setEnabled(result.enabled)
      setSummary(result.summary)
    } catch (error) {
      setNotice(engineErrorMessage(error))
    }
  }, [selectedProject?.path])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const toggleEnabled = async (next: boolean) => {
    if (busy || !window.zEngine?.knowledge) return
    setBusy(true)
    setNotice(null)
    try {
      setEnabled(await getEngine().knowledge!.setEnabled(next))
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const runIndex = async (rebuild: boolean) => {
    if (busy || !selectedProject || !window.zEngine?.knowledge) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await getEngine().knowledge!.indexWorkspace(selectedProject.path, rebuild)
      setSummary({ workspaceRoot: res.workspaceRoot, documentCount: res.documentCount, updatedAt: res.updatedAt })
      setNotice(
        zh
          ? `索引完成：共 ${res.documentCount} 份文档（新增/更新 ${res.indexed}，跳过 ${res.skipped}，移除 ${res.removed}）。`
          : `Indexed ${res.documentCount} documents (${res.indexed} updated, ${res.skipped} unchanged, ${res.removed} removed).`,
      )
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const clearIndex = async () => {
    if (busy || !selectedProject || !window.zEngine?.knowledge) return
    setBusy(true)
    setNotice(null)
    try {
      await getEngine().knowledge!.removeWorkspace(selectedProject.path)
      setSummary(null)
      setHits([])
      setNotice(zh ? '已清除当前工作区本地索引。' : 'Cleared local workspace index.')
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const runSearch = async () => {
    if (!selectedProject || !query.trim() || !window.zEngine?.knowledge) return
    setBusy(true)
    setNotice(null)
    try {
      setHits(await getEngine().knowledge!.search(selectedProject.path, query.trim(), 6))
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <SettingsPageHeader
        title={zh ? '本地知识库' : 'Local Knowledge Base'}
        description={
          zh
            ? '可选的纯本地工作区索引与 BM25 全文检索模块。默认不扫描工作区外文件，默认不向任何外部服务发送文件内容或索引数据。'
            : 'Optional local-only workspace indexing and BM25 full-text search. Never scans outside the selected workspace or uploads index content externally.'
        }
      />

      <div className="space-y-4">
        <SettingsCard
          icon={BookOpen}
          title={zh ? '工作区索引管理' : 'Workspace Index'}
          description={selectedProject ? `${selectedProject.name} (${selectedProject.path})` : (zh ? '请先在主界面选择一个项目工作区。' : 'Select a project workspace first.')}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={zh ? '启用按需上下文检索注入' : 'Enable On-demand Context Retrieval'}
              description={zh ? '开启后，发送消息时自动从当前工作区本地索引中检索相关片段。' : 'When enabled, relevant snippets from the local workspace index are injected on demand.'}
            >
              <Switch
                checked={enabled}
                disabled={busy}
                onChange={(checked) => void toggleEnabled(checked)}
                label={zh ? '启用本地知识库' : 'Enable Local Knowledge Base'}
              />
            </SettingsRow>
            <SettingsRow
              title={zh ? '索引状态' : 'Index Status'}
              description={
                summary
                  ? (zh ? `已索引 ${summary.documentCount} 份工作区文件` : `${summary.documentCount} workspace files indexed`)
                  : (zh ? '当前工作区尚未建立索引' : 'No index built for the current workspace')
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                <MotionButton
                  type="button"
                  disabled={busy || !selectedProject}
                  onClick={() => void runIndex(false)}
                  className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[12.5px] text-primary hover:bg-hover disabled:opacity-50"
                >
                  <RefreshCw size={13} strokeWidth={1.8} />
                  {zh ? '增量更新索引' : 'Incremental Index'}
                </MotionButton>
                <MotionButton
                  type="button"
                  disabled={busy || !selectedProject}
                  onClick={() => void runIndex(true)}
                  className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-3 text-[12.5px] text-secondary hover:bg-hover hover:text-primary disabled:opacity-50"
                >
                  {zh ? '重建索引' : 'Rebuild'}
                </MotionButton>
                <MotionButton
                  type="button"
                  disabled={busy || !summary}
                  onClick={() => void clearIndex()}
                  className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-2.5 text-[12.5px] text-muted-fg hover:text-red-400 disabled:opacity-50"
                >
                  <Trash2 size={13} />
                  {zh ? '清除' : 'Clear'}
                </MotionButton>
              </div>
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Search}
          title={zh ? '本地全文检索测试' : 'Local Search Preview'}
          description={zh ? '仅在本地内存与磁盘索引中执行 BM25 检索，不产生任何网络请求。' : 'Runs BM25 search locally without any network requests.'}
        >
          <div className="space-y-3 p-4">
            <div className="flex gap-2">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') void runSearch() }}
                placeholder={zh ? '输入关键词检索当前工作区…' : 'Enter keywords to search workspace…'}
                className="h-9 flex-1 rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 text-[13.5px] text-primary outline-none focus:border-line-focus"
              />
              <MotionButton
                type="button"
                disabled={busy || !selectedProject || !query.trim()}
                onClick={() => void runSearch()}
                className="flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3.5 text-[13px] text-primary hover:bg-hover disabled:opacity-50"
              >
                <Search size={14} />
                {zh ? '检索' : 'Search'}
              </MotionButton>
            </div>
            {hits.length > 0 && (
              <div className="space-y-2">
                {hits.map((hit) => (
                  <div key={hit.relativePath} className="rounded-[var(--radius-control)] border border-line bg-surface p-3">
                    <div className="flex items-center justify-between text-[13px] font-medium text-primary">
                      <span className="font-mono">{hit.relativePath}</span>
                      <span className="font-mono text-[12px] text-muted-fg">score {hit.score}</span>
                    </div>
                    <pre className="mt-1.5 max-h-28 overflow-hidden whitespace-pre-wrap font-mono text-[12px] text-muted-fg">
                      {hit.snippet}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </SettingsCard>

        {notice && <p role="status" className="text-[13px] text-secondary">{notice}</p>}
      </div>
    </div>
  )
}
