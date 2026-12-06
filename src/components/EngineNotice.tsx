import { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, X } from 'lucide-react'
import {
  floatingAnimate,
  floatingExit,
  floatingInitial,
  floatingSpring,
} from '../lib/motion'
import { useI18n } from '../i18n/useI18n'
import { useAppStore } from '../store/useAppStore'
import { MotionButton } from './ui/MotionButton'

export function EngineNotice() {
  const { t } = useI18n()
  const error = useAppStore((state) => state.lastError)
  const dismiss = useAppStore((state) => state.dismissError)

  useEffect(() => {
    if (!error) return
    const timer = window.setTimeout(() => dismiss(), 8000)
    return () => window.clearTimeout(timer)
  }, [dismiss, error])

  return (
    <AnimatePresence>
      {error && (
        <motion.div
          initial={floatingInitial}
          animate={floatingAnimate}
          exit={floatingExit}
          transition={floatingSpring}
          className="fixed right-4 top-16 z-[120] w-[min(380px,calc(100vw-32px))] origin-top-right rounded-[var(--radius-card)] border border-line-strong bg-elevated p-3"
          role="status"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              size={14}
              strokeWidth={1.8}
              className="mt-[1px] shrink-0 text-warning"
            />
            <p className="min-w-0 flex-1 text-[12.5px] leading-[1.6] text-secondary">
              {error}
            </p>
            <MotionButton
              type="button"
              onClick={dismiss}
              aria-label={t('app.close')}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-muted-fg transition-colors hover:bg-hover hover:text-primary"
            >
              <X size={11} />
            </MotionButton>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}