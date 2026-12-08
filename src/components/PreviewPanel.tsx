import { useCallback, useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  FileImage,
  FileText,
  RefreshCw,
  X,
} from 'lucide-react'
import type { FilePreview } from '../../electron/engine/contracts'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import { fileName } from '../lib/composer'
import { engineErrorMessage, getEngine } from '../services/zEngine'
import { useAppStore } from '../store/useAppStore'
import type { ChatMessage } from '../types'
import { MarkdownMessage } from './MarkdownMessage'
import { IconButton } from './ui/Controls'
import { MotionButton } from './ui/MotionButton'

export interface GeneratedFileItem {
  path: string
  additions?: number
  deletions?: number
  updatedAt: number
}

export function extractGeneratedFiles(messages: readonly ChatMessage[] | undefined): GeneratedFileItem[] {
  if (!messages?.length) return []
  const byPath = new Map<string, GeneratedFileItem>()
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      if (part.type !== 'tool' || part.status !== 'completed') continue
      if (part.category === 'edit' && part.files) {
        for (const { filePath, additions, deletions } of part.files) {
          byPath.set(filePath, { path: filePath, additions, deletions, updatedAt: message.createdAt })
        }
        continue
      }
      if (part.name !== 'write_file' && part.name !== 'edit_file') continue
      let target = part.category === 'edit' ? part.filePath : ''
      if (!target) {
        try {
          const parsed = typeof part.input === 'string' ? JSON.parse(part.input) : part.input
          if (parsed && typeof parsed.path === 'string') target = parsed.path
        } catch {
          // Ignore malformed input.
        }
      }
      if (!target) continue
      byPath.set(target, {
        path: target,
        additions: part.category === 'edit' ? part.additions : undefined,
        deletions: part.category === 'edit' ? part.deletions : undefined,
        updatedAt: message.createdAt,
      })
    }
  }
  return Array.from(byPath.values()).reverse()
}

interface PreviewStore {
  open: boolean
  selectedPath: string | null
  toggle: () => void
  openFile: (path: string) => void
  selectFile: (path: string | null) => void
  close: () => void
}

export const usePreviewStore = create<PreviewStore>((set) => ({
  open: false,
  selectedPath: null,
  toggle: () => set((state) => {
    const next = !state.open
    if (next && useAppStore.getState().rightPanelOpen) {
      useAppStore.getState().toggleRightPanel()
    }
    return { open: next, ...(next ? { selectedPath: null } : {}) }
  }),
  openFile: (path) => {
    if (useAppStore.getState().rightPanelOpen) {
      useAppStore.getState().toggleRightPanel()
    }
    set({ open: true, selectedPath: path })
  },
  selectFile: (selectedPath) => set({ selectedPath }),
  close: () => set({ open: false }),
}))

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function fileIcon(target: string) {
  if (/\.(?:png|jpe?g|gif|webp|bmp|ico|svg)$/i.test(target)) return FileImage
  if (/\.(?:md|mdx|txt)$/i.test(target)) return FileText
  return FileCode2
}

export function PreviewPanel() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const open = usePreviewStore((state) => state.open)
  const selectedPath = usePreviewStore((state) => state.selectedPath)
  const selectFile = usePreviewStore((state) => state.selectFile)
  const close = usePreviewStore((state) => state.close)
  const activeSession = useAppStore((state) =>
    state.activeSessionId
      ? state.sessions.find((session) => session.id === state.activeSessionId) ?? null
      : null,
  )
  const openSourceFile = useAppStore((state) => state.openSourceFile)

  const files = useMemo(() => extractGeneratedFiles(activeSession?.messages), [activeSession?.messages])
  const activePath = useMemo(() => {
    if (!selectedPath) return null
    return files.some((item) => item.path === selectedPath) ? selectedPath : null
  }, [files, selectedPath])

  const [mode, setMode] = useState<'rendered' | 'source'>('rendered')
  const [preview, setPreview] = useState<FilePreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    selectFile(null)
  }, [activeSession?.id, selectFile])

  const loadPreview = useCallback(async () => {
    if (!open || !activeSession?.id || !activePath) {
      setPreview(null)
      setError(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const result = await getEngine().workspace.readPreview(activeSession.id, activePath)
      setPreview(result)
    } catch (err) {
      setPreview(null)
      setError(engineErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [open, activeSession?.id, activePath])

  useEffect(() => {
    setMode('rendered')
  }, [activePath])

  useEffect(() => {
    void loadPreview()
  }, [loadPreview, activeSession?.updatedAt])

  const canRender = Boolean(
    activePath && preview && (preview.kind === 'html' || preview.kind === 'markdown' || preview.kind === 'svg'),
  )

  const copyContent = async () => {
    if (!preview?.content) return
    try {
      await navigator.clipboard.writeText(preview.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.aside
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 480, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="relative h-full shrink-0 overflow-hidden border-l border-line bg-sidebar"
          aria-label={zh ? '文件预览' : 'File preview'}
        >
          <div className="flex h-full w-[480px] flex-col">
            <div className="flex h-[48px] shrink-0 items-center justify-between gap-2 border-b border-line px-3.5">
              {activePath ? (
                <div className="flex min-w-0 items-center gap-1.5">
                  <MotionButton
                    type="button"
                    onClick={() => selectFile(null)}
                    aria-label={zh ? '返回文件列表' : 'Back to file list'}
                    className="flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-control)] px-2 text-[12.5px] font-medium text-secondary transition-colors hover:bg-hover hover:text-primary"
                  >
                    <ArrowLeft size={14} strokeWidth={1.8} />
                    <span>{zh ? '返回' : 'Back'}</span>
                  </MotionButton>
                  <span className="h-3.5 w-px shrink-0 bg-line" />
                  <span className="truncate font-mono text-[13px] font-medium text-primary" title={activePath}>
                    {fileName(activePath)}
                  </span>
                </div>
              ) : (
                <div className="flex min-w-0 items-center gap-2">
                  <Eye size={14.5} className="shrink-0 text-accent-primary" />
                  <span className="truncate text-[14px] font-medium text-primary">
                    {zh ? '文件预览' : 'Preview'}
                  </span>
                  {files.length > 0 && (
                    <span className="rounded-full bg-hover px-1.5 py-0.5 font-mono text-[11px] text-muted-fg">
                      {files.length}
                    </span>
                  )}
                </div>
              )}

              <div className="flex shrink-0 items-center gap-1">
                {canRender && (
                  <div className="mr-1 flex items-center rounded-[7px] border border-line-strong bg-surface p-0.5 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setMode('rendered')}
                      className={cn(
                        'rounded-[5px] px-2 py-0.5 transition-colors',
                        mode === 'rendered' ? 'bg-hover font-medium text-primary' : 'text-muted-fg hover:text-secondary',
                      )}
                    >
                      {zh ? '预览' : 'Preview'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('source')}
                      className={cn(
                        'flex items-center gap-1 rounded-[5px] px-2 py-0.5 transition-colors',
                        mode === 'source' ? 'bg-hover font-medium text-primary' : 'text-muted-fg hover:text-secondary',
                      )}
                    >
                      <Code2 size={11} />
                      {zh ? '源码' : 'Source'}
                    </button>
                  </div>
                )}
                {activePath && (
                  <IconButton
                    label={zh ? '刷新预览' : 'Refresh preview'}
                    icon={<RefreshCw size={13.5} className={cn(loading && 'animate-spin')} />}
                    size="sm"
                    onClick={() => void loadPreview()}
                  />
                )}
                {activePath && preview?.content && (
                  <IconButton
                    label={copied ? (zh ? '已复制' : 'Copied') : (zh ? '复制内容' : 'Copy content')}
                    icon={copied ? <Check size={13.5} /> : <Copy size={13.5} />}
                    size="sm"
                    onClick={() => void copyContent()}
                  />
                )}
                {activeSession?.id && activePath && (
                  <IconButton
                    label={zh ? '在编辑器中打开' : 'Open in editor'}
                    icon={<ExternalLink size={13.5} />}
                    size="sm"
                    onClick={() => void openSourceFile(activeSession.id, { path: activePath, line: 1 })}
                  />
                )}
                <IconButton
                  label={zh ? '关闭预览' : 'Close preview'}
                  icon={<X size={14} strokeWidth={1.8} />}
                  size="sm"
                  onClick={close}
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              {!activeSession || !files.length ? (
                <div className="flex h-full flex-col items-center justify-center px-8 text-center">
                  <Eye size={28} className="mb-3 text-faint" strokeWidth={1.5} />
                  <p className="text-[14px] font-medium text-secondary">
                    {zh ? '当前对话暂无可预览的生成文件' : 'No generated files to preview yet'}
                  </p>
                  <p className="mt-1.5 text-[12.5px] leading-5 text-muted-fg">
                    {zh
                      ? '当 AI 在本对话中创建或修改文件后（HTML、Markdown、SVG、图片或代码），会自动列在这里供查看与预览。'
                      : 'Files created or edited by AI in this chat (HTML, Markdown, SVG, images, or code) will be listed here for preview.'}
                  </p>
                </div>
              ) : !activePath ? (
                <div className="p-3">
                  <div className="mb-2 px-1 text-[12px] text-muted-fg">
                    {zh
                      ? `共 ${files.length} 个生成或修改的文件，点击查看详情`
                      : `${files.length} generated or modified files — click to inspect`}
                  </div>
                  <div className="space-y-1.5">
                    {files.map((item) => {
                      const Icon = fileIcon(item.path)
                      return (
                        <MotionButton
                          key={item.path}
                          type="button"
                          onClick={() => selectFile(item.path)}
                          className="group flex w-full items-center gap-3 rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-hover"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-line-strong bg-elevated text-[var(--chat-inline-path)]">
                            <Icon size={15} strokeWidth={1.7} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-mono text-[13px] font-medium text-primary">
                              {fileName(item.path)}
                            </span>
                            <span className="mt-0.5 block truncate font-mono text-[11.5px] text-muted-fg">
                              {item.path}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11.5px]">
                            {typeof item.additions === 'number' && item.additions > 0 && (
                              <span className="text-[var(--chat-added)]">+{item.additions}</span>
                            )}
                            {typeof item.deletions === 'number' && item.deletions > 0 && (
                              <span className="text-[var(--chat-removed)]">-{item.deletions}</span>
                            )}
                            <ChevronRight size={14} className="text-muted-fg transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                          </span>
                        </MotionButton>
                      )
                    })}
                  </div>
                </div>
              ) : error ? (
                <div className="p-4 text-[13px] text-warning">{error}</div>
              ) : !preview ? (
                <div className="p-4 text-[13px] text-muted-fg">
                  {zh ? '正在加载预览…' : 'Loading preview…'}
                </div>
              ) : preview.kind === 'image' && preview.dataUri ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-5">
                  <img
                    src={preview.dataUri}
                    alt={preview.path}
                    className="max-h-[75vh] max-w-full rounded-[8px] border border-line-strong object-contain"
                  />
                  <span className="font-mono text-[12px] text-muted-fg">
                    {preview.path} · {formatBytes(preview.size)}
                  </span>
                </div>
              ) : preview.kind === 'html' && mode === 'rendered' ? (
                <iframe
                  title={preview.path}
                  sandbox="allow-scripts"
                  srcDoc={preview.content ?? ''}
                  className="h-full w-full border-0 bg-white"
                />
              ) : preview.kind === 'svg' && mode === 'rendered' ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-5">
                  <iframe
                    title={preview.path}
                    sandbox=""
                    srcDoc={`<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:transparent;">${preview.content ?? ''}</body></html>`}
                    className="h-[360px] w-full rounded-[8px] border border-line-strong bg-white"
                  />
                  <span className="font-mono text-[12px] text-muted-fg">
                    {preview.path} · {formatBytes(preview.size)}
                  </span>
                </div>
              ) : preview.kind === 'markdown' && mode === 'rendered' ? (
                <div className="p-5">
                  <MarkdownMessage content={preview.content ?? ''} />
                </div>
              ) : preview.kind === 'binary' ? (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center text-[13px] text-muted-fg">
                  <p>{zh ? '该文件为二进制格式，暂不支持直接预览。' : 'Binary file cannot be previewed directly.'}</p>
                  <p className="mt-1 font-mono text-[12px]">{preview.path} · {formatBytes(preview.size)}</p>
                </div>
              ) : (
                <div className="p-4">
                  <div className="mb-2 flex items-center justify-between font-mono text-[11.5px] text-muted-fg">
                    <span className="truncate">{preview.path}</span>
                    <span className="shrink-0">{formatBytes(preview.size)}</span>
                  </div>
                  <MarkdownMessage
                    content={`\`\`\`${preview.language || (preview.kind === 'html' ? 'html' : preview.kind === 'svg' ? 'xml' : preview.kind === 'markdown' ? 'markdown' : 'text')}\n${preview.content ?? ''}\n\`\`\``}
                  />
                </div>
              )}
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
