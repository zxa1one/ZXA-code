import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import { cn } from '../../lib/cn'
import { MotionButton } from './MotionButton'

interface MenuAction {
  label: string
  icon: LucideIcon
  run: () => void
  disabled?: boolean
  danger?: boolean
}

export function ContextMenu({ anchor, label, actions, onClose }: {
  anchor?: { x: number; y: number }
  label: string
  actions: MenuAction[]
  onClose: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const reduced = useAppStore((state) => state.preferences.motionPreference === 'reduced')
  useEffect(() => {
    if (!anchor) return
    menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const resize = () => onClose()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [anchor, onClose])

  const width = 200
  const left = Math.max(8, Math.min(anchor?.x ?? 8, window.innerWidth - width - 8))
  const top = Math.max(8, Math.min(anchor?.y ?? 8, window.innerHeight - actions.length * 32 - 20))
  return createPortal(<AnimatePresence>
    {anchor && (
      <div className="fixed inset-0 z-[95]" onPointerDown={onClose}
        onContextMenu={(event) => { event.preventDefault(); onClose() }}>
        <motion.div ref={menu} role="menu" aria-label={label} style={{ left, top, width }}
          initial={reduced ? false : { opacity: 0, scale: 0.97, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: reduced ? 1 : 0.98 }} transition={{ type: 'spring', stiffness: 520, damping: 38 }}
          onContextMenu={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}
          className="absolute max-h-[calc(100vh-16px)] origin-top-left overflow-y-auto rounded-[var(--radius-control)] border border-line-strong bg-elevated p-1 shadow-[var(--shadow-popover)]"
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Tab') {
              if (event.key === 'Escape') event.preventDefault()
              onClose()
              return
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const entries = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
            const current = entries.indexOf(document.activeElement as HTMLButtonElement)
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + entries.length) % entries.length
            entries[next]?.focus()
          }}>
          {actions.map(({ label: title, icon: Icon, run, disabled, danger }) => (
            <MotionButton key={title} type="button" role="menuitem" disabled={disabled}
              onClick={() => { onClose(); run() }} whileHover={{}} whileTap={{ scale: 0.98 }}
              className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-hover focus-visible:bg-hover disabled:opacity-40',
                danger ? 'text-[var(--danger)]' : 'text-secondary')}>
              <Icon size={14} aria-hidden="true" />{title}
            </MotionButton>
          ))}
        </motion.div>
      </div>
    )}
  </AnimatePresence>, document.body)
}
