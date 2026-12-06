import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import { useI18n } from '../../../i18n/useI18n'
import { floatingSpring } from '../../../lib/motion'
import { engineErrorMessage } from '../../../services/zEngine'
import { MotionButton } from '../../ui/MotionButton'

export const actionClass = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] font-medium text-secondary transition-colors hover:border-line-focus hover:bg-hover hover:text-primary disabled:opacity-50'
export const primaryClass = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-control)] bg-primary px-2.5 text-[13px] font-medium text-canvas transition-opacity hover:opacity-85 disabled:opacity-50'
export const iconClass = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-fg transition-colors hover:bg-hover hover:text-primary disabled:opacity-40'
export const fieldClass = 'min-w-0 w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 py-1.5 text-[13px] leading-5 text-primary outline-none placeholder:text-placeholder focus:border-line-focus'

export function useExtensionPanel<T>(area: 'mcp' | 'skills' | 'hooks', read: () => Promise<T>) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const request = useRef(0)
  const busy = useRef(false)

  const refresh = useCallback(async () => {
    const id = ++request.current
    try {
      const next = await read()
      if (id === request.current) {
        setData(next)
        setError('')
      }
    } catch (error) {
      if (id === request.current) setError(engineErrorMessage(error))
    } finally {
      if (id === request.current) setLoading(false)
    }
  }, [read])

  useEffect(() => {
    void refresh()
    const off = window.zEngine?.onEvent((event) => {
      if ((event.type === 'ecosystem-change' && event.area === area) || (area === 'hooks' && event.type === 'hook-event')) {
        void refresh()
      }
    })
    return () => { request.current++; off?.() }
  }, [area, refresh])

  const run = async (operation: () => Promise<unknown>) => {
    if (busy.current) return
    busy.current = true
    setWorking(true)
    setError('')
    try {
      await operation()
      await refresh()
    } catch (error) {
      setError(engineErrorMessage(error))
    } finally {
      busy.current = false
      setWorking(false)
    }
  }
  return { data, error, working, loading, refresh, run }
}

export function ExtensionError({ children }: { children?: string }) {
  return children ? <p role="alert" className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-2 text-[12.5px] leading-5 text-primary [overflow-wrap:anywhere]">{children}</p> : null
}

export function ExtensionField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 space-y-1 text-[13px] font-medium text-secondary"><span>{label}</span>{children}</label>
}

export function ExtensionDialog({ title, open, onClose, children }: {
  title: string
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useI18n()
  const titleId = useId()
  const dialog = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement
    const focus = window.requestAnimationFrame(() => {
      const first = dialog.current?.querySelector<HTMLElement>('[data-initial-focus]') ??
        dialog.current?.querySelector<HTMLElement>('input, textarea, select')
      const target = first ?? dialog.current
      target?.focus()
    })
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        close.current()
      }
      if (event.key !== 'Tab' || !dialog.current) return
      const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]')]
      const first = focusable[0]
      const last = focusable.at(-1)
      if (!first || !last) { event.preventDefault(); return }
      if (!dialog.current.contains(document.activeElement) ||
          (event.shiftKey ? document.activeElement === first || document.activeElement === dialog.current : document.activeElement === last)) {
        event.preventDefault()
        if (event.shiftKey) last.focus()
        else first.focus()
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => {
      window.cancelAnimationFrame(focus)
      window.removeEventListener('keydown', keydown, true)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [open])

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}
          className="fixed inset-0 z-[95] flex items-center justify-center bg-scrim px-4 backdrop-blur-[2px]"
          onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
        >
          <motion.section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
            initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.985 }} transition={floatingSpring}
            className="max-h-[calc(100vh-48px)] w-full max-w-[520px] overflow-y-auto rounded-[var(--radius-card)] border border-line-strong bg-elevated shadow-[var(--shadow-popover)] outline-none">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <h2 id={titleId} className="min-w-0 truncate text-[15px] font-semibold text-primary">{title}</h2>
              <MotionButton type="button" className={iconClass} onClick={onClose} aria-label={t('app.close')}><X size={15} /></MotionButton>
            </div>
            <div className="p-4">{children}</div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

export function ExtensionForm({ children, submitLabel, onSubmit, onClose }: {
  children: ReactNode
  submitLabel: string
  onSubmit: () => Promise<unknown>
  onClose: () => void
}) {
  const { t } = useI18n()
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      await onSubmit()
      onClose()
    } catch (error) {
      setError(engineErrorMessage(error))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <form className="space-y-3" onSubmit={(event) => void submit(event)}>
      {children}
      <ExtensionError>{error}</ExtensionError>
      <div className="flex justify-end gap-2">
        <MotionButton type="button" className={actionClass} onClick={onClose}>{t('common.cancel')}</MotionButton>
        <MotionButton type="submit" className={primaryClass} disabled={busy}>{busy ? t('settings.mcp.saving') : submitLabel}</MotionButton>
      </div>
    </form>
  )
}
