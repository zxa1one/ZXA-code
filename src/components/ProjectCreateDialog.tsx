import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { FolderOpen, FolderPlus, LoaderCircle, X } from 'lucide-react'
import { useI18n } from '../i18n/useI18n'
import { getDesktopBridge } from '../services/zEngine'
import { useAppStore } from '../store/useAppStore'
import { cn } from '../lib/cn'
import { MotionButton } from './ui/MotionButton'

export function ProjectCreateDialog() {
  const { t } = useI18n()
  const open = useAppStore((state) => state.projectCreateOpen)
  const close = useAppStore((state) => state.closeProjectCreate)
  const createProject = useAppStore((state) => state.createProject)
  const initialParent = useAppStore((state) => {
    const selectedPath =
      state.projects.find((project) => project.id === state.selectedProjectId)?.path ?? ''
    if (!selectedPath) return ''
    const normalized = selectedPath.replace(/\/+$/, '')
    const separator = normalized.lastIndexOf('/')
    return separator > 0 ? normalized.slice(0, separator) : normalized
  })
  const [name, setName] = useState('')
  const [parent, setParent] = useState(initialParent)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setName('')
    setParent(initialParent)
    setError(null)
    setBusy(false)
    const focusTimer = window.setTimeout(() => nameRef.current?.focus(), 40)
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [close, initialParent, open])

  const chooseParent = async () => {
    const bridge = getDesktopBridge()
    if (!bridge) {
      const next = window.prompt(t('projectCreate.parentPrompt'), parent)
      if (next) setParent(next.trim())
      return
    }
    const directory = await bridge.selectDirectory({
      title: t('projectCreate.parentPickerTitle'),
      defaultPath: parent || undefined,
    })
    if (directory) setParent(directory)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      await createProject(name, parent)
      close()
    } catch (submitError) {
      const message =
        submitError instanceof Error ? submitError.message : String(submitError)
      if (/already exists/i.test(message)) {
        setError(t('projectCreate.existsError'))
      } else if (/parent folder does not exist/i.test(message)) {
        setError(t('projectCreate.parentMissing'))
      } else if (/valid project name/i.test(message)) {
        setError(t('projectCreate.invalidName'))
      } else {
        setError(message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="fixed inset-0 z-[94] flex items-center justify-center bg-scrim px-5 backdrop-blur-[2px]"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) close()
                }}
              >
                <motion.form
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="project-create-title"
                  initial={{ opacity: 0, y: 10, scale: 0.985 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.99 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  onSubmit={(event) => void submit(event)}
                  className="w-full max-w-[420px] overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-elevated shadow-[var(--shadow-popover)]"
                >
                  <div className="flex items-start gap-3 border-b border-line px-4 py-4">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-line-strong bg-surface text-secondary">
                      <FolderPlus size={15} strokeWidth={1.8} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2
                        id="project-create-title"
                        className="text-[15px] font-semibold text-primary"
                      >
                        {t('projectCreate.title')}
                      </h2>
                      <p className="mt-1 text-[12.5px] leading-5 text-muted-fg">
                        {t('projectCreate.description')}
                      </p>
                    </div>
                    <MotionButton
                      type="button"
                      onClick={close}
                      aria-label={t('app.close')}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
                    >
                      <X size={14} />
                    </MotionButton>
                  </div>

                  <div className="space-y-3.5 px-4 py-4">
                    <label className="block">
                      <span className="mb-1.5 block text-[12.5px] font-medium text-secondary">
                        {t('projectCreate.name')}
                      </span>
                      <input
                        ref={nameRef}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder={t('projectCreate.namePlaceholder')}
                        className="h-9 w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 text-[13px] text-primary outline-none transition-colors focus:border-line-focus"
                      />
                    </label>

                    <label className="block">
                      <span className="mb-1.5 block text-[12.5px] font-medium text-secondary">
                        {t('projectCreate.parent')}
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          value={parent}
                          onChange={(event) => setParent(event.target.value)}
                          placeholder={t('projectCreate.parentPlaceholder')}
                          spellCheck={false}
                          className="h-9 min-w-0 flex-1 rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 font-mono text-[12.5px] text-primary outline-none transition-colors focus:border-line-focus"
                        />
                        <MotionButton
                          type="button"
                          onClick={() => void chooseParent()}
                          className="flex h-9 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                        >
                          <FolderOpen size={13} strokeWidth={1.7} />
                          {t('projectCreate.browse')}
                        </MotionButton>
                      </div>
                    </label>

                    {parent && name.trim() && (
                      <p className="truncate rounded-[6px] border border-line bg-muted px-2.5 py-2 font-mono text-[12px] text-muted-fg">
                        {parent.replace(/\/+$/, '')}/{name.trim()}
                      </p>
                    )}

                    {error && (
                      <p className="rounded-[6px] border border-warning-border bg-warning-surface px-2.5 py-2 text-[12.5px] text-warning">
                        {error}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 border-t border-line bg-muted px-4 py-3">
                    <MotionButton
                      type="button"
                      onClick={close}
                      className="flex h-8 items-center rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                    >
                      {t('projectCreate.cancel')}
                    </MotionButton>
                    <MotionButton
                      type="submit"
                      disabled={busy || !name.trim() || !parent.trim()}
                      className={cn(
                        'flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] bg-accent-primary px-3 text-[12.5px] font-medium text-[var(--text-on-accent)] transition-all hover:opacity-90',
                        (busy || !name.trim() || !parent.trim()) &&
                          'cursor-not-allowed opacity-50',
                      )}
                    >
                      {busy && <LoaderCircle size={13} className="animate-spin" />}
                      {busy ? t('projectCreate.creating') : t('projectCreate.create')}
                    </MotionButton>
                  </div>
                </motion.form>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  )
}