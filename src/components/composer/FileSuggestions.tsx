import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { FileCode2 } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { fileName } from '../../lib/composer'
import { floatingSpring } from '../../lib/motion'
import { getEngine } from '../../services/zEngine'

const empty: string[] = []

export function useFileSuggestions(directory: string | undefined, query: string | undefined) {
  const [result, setResult] = useState<{ directory: string; query: string; files: string[]; failed: boolean }>()
  useEffect(() => {
    if (!directory || query === undefined) return
    let alive = true
    const timer = window.setTimeout(() => {
      Promise.resolve().then(() => getEngine().workspace.searchFiles(directory, query)).then(
        (files) => { if (alive) setResult({ directory, query, files, failed: false }) },
        () => { if (alive) setResult({ directory, query, files: empty, failed: true }) },
      )
    }, 55)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [directory, query])

  const current = result && result.directory === directory && result.query === query ? result : undefined
  return {
    files: current?.files ?? empty,
    loading: Boolean(directory && query !== undefined && !current),
    failed: Boolean(current?.failed),
  }
}

export function FileSuggestions({
  id, files, loading, failed, hasProject, selected, onHighlight, onChoose,
}: {
  id: string
  files: string[]
  loading: boolean
  failed: boolean
  hasProject: boolean
  selected: number
  onHighlight: (index: number) => void
  onChoose: (file: string) => void
}) {
  const { t } = useI18n()
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
      transition={floatingSpring}
      className="absolute bottom-full left-2 z-30 mb-2 w-[min(440px,calc(100%-16px))] overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-elevated shadow-[var(--shadow-popover)]"
    >
      <div className="border-b border-line px-2.5 py-1.5 text-[11.5px] text-muted-fg">{t('composer.filesSearch')}</div>
      <div ref={list} role="listbox" id={id} aria-label={t('composer.filesSearch')} aria-busy={loading}
        className="max-h-56 overflow-y-auto p-1">
        {files.map((file, index) => (
          <div key={file} id={`${id}-${index}`} role="option" aria-selected={index === selected}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => { if (index !== selected) onHighlight(index) }}
            onClick={() => onChoose(file)}
            className={cn('flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[12px] text-secondary',
              index === selected && 'bg-hover text-primary')}>
            <FileCode2 size={13} className="shrink-0 text-muted-fg" />
            <span className="max-w-[55%] shrink-0 truncate font-medium">{fileName(file)}</span>
            <span className="min-w-0 truncate font-mono text-[11.5px] text-muted-fg" title={file}>{file}</span>
          </div>
        ))}
        {!files.length && <div role="status" className="px-2.5 py-2 text-[12px] text-muted-fg">
          {t(!hasProject ? 'hero.noDirectory' : failed ? 'composer.filesFailed' : loading ? 'composer.filesLoading' : 'composer.filesEmpty')}
        </div>}
      </div>
    </motion.div>
  )
}
