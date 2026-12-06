import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { MotionButton } from './MotionButton'

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger = false,
  children,
  confirmDisabled,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  children?: ReactNode
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const dialogRef = useRef<HTMLDivElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => (dialogRef.current?.querySelector<HTMLElement>('[data-initial-focus]') ?? confirmRef.current)?.focus(), 50)
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', handleKey, true)
    }
  }, [onCancel, open])

  return typeof document === 'undefined'
    ? null
    : createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="fixed inset-0 z-[96] flex items-center justify-center bg-scrim px-4 backdrop-blur-[2px]"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) onCancel()
              }}
            >
              <motion.div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="confirm-dialog-title"
                initial={{ opacity: 0, y: 10, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.99 }}
                transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                className="w-full max-w-[390px] overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-elevated shadow-[var(--shadow-popover)]"
              >
                <div className="flex items-start gap-3 px-4 pb-3 pt-4">
                  <span
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border',
                      danger
                        ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]'
                        : 'border-line-strong bg-muted text-secondary',
                    )}
                  >
                    <AlertTriangle size={14} strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2
                      id="confirm-dialog-title"
                      className="text-[14px] font-semibold leading-5 text-primary"
                    >
                      {title}
                    </h2>
                    <p className="mt-1.5 text-[12.5px] leading-5 text-secondary">
                      {description}
                    </p>
                  </div>
                </div>
                {children && <div className="px-4 pb-3">{children}</div>}
                <div className="flex items-center justify-end gap-2 border-t border-line bg-muted px-4 py-3">
                  <MotionButton
                    type="button"
                    onClick={onCancel}
                    className="flex h-8 items-center rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                  >
                    {cancelLabel ?? t('common.cancel')}
                  </MotionButton>
                  <MotionButton
                    ref={confirmRef}
                    type="button"
                    onClick={onConfirm}
                    disabled={confirmDisabled}
                    className={cn(
                      'flex h-8 items-center rounded-[var(--radius-control)] px-3 text-[12.5px] font-medium transition-colors disabled:opacity-50',
                      danger
                        ? 'bg-[var(--danger)] text-[var(--danger-contrast)] hover:bg-[var(--danger-hover)]'
                        : 'bg-accent-primary text-[var(--text-on-accent)] hover:opacity-90',
                    )}
                  >
                    {confirmLabel}
                  </MotionButton>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )
}
