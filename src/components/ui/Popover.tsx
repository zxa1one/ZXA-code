import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Check } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import {
  floatingAnimate,
  floatingExit,
  floatingInitial,
  floatingSpring,
} from '../../lib/motion'
import { MotionButton } from './MotionButton'

interface PopoverProps {
  open: boolean
  onClose: () => void
  children: ReactNode
  side?: 'top' | 'bottom'
  align?: 'left' | 'center' | 'right'
  className?: string
  originClassName?: string
  padded?: boolean
  dismissOnOutsidePointerDown?: boolean
  keepAbove?: boolean
}

type FloatingCoordinates = { left: number; top: number } | { right: number; bottom: number; maxWidth: number; maxHeight: number }

const VIEWPORT_MARGIN = 8
const ANCHOR_GAP = 8

export function Popover({
  open,
  onClose,
  children,
  side = 'bottom',
  align = 'left',
  className,
  originClassName,
  padded = true,
  dismissOnOutsidePointerDown = false,
  keepAbove = false,
}: PopoverProps) {
  const markerRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [coordinates, setCoordinates] = useState<FloatingCoordinates | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setCoordinates(null)
      return
    }

    const updatePosition = () => {
      const anchor = markerRef.current?.parentElement
      const panel = panelRef.current
      if (!anchor || !panel) return

      const anchorRect = anchor.getBoundingClientRect()
      if (keepAbove) {
        setCoordinates({
          right: Math.max(VIEWPORT_MARGIN, window.innerWidth - anchorRect.right),
          bottom: window.innerHeight - anchorRect.top + ANCHOR_GAP,
          maxWidth: Math.max(0, Math.min(anchorRect.right, window.innerWidth - VIEWPORT_MARGIN) - VIEWPORT_MARGIN),
          maxHeight: Math.max(0, anchorRect.top - ANCHOR_GAP - VIEWPORT_MARGIN),
        })
        return
      }
      const panelWidth = panel.offsetWidth
      const panelHeight = panel.offsetHeight
      const maxLeft = window.innerWidth - panelWidth - VIEWPORT_MARGIN

      let left = align === 'right' ? anchorRect.right - panelWidth
        : align === 'center' ? anchorRect.left + (anchorRect.width - panelWidth) / 2 : anchorRect.left
      left = Math.min(Math.max(VIEWPORT_MARGIN, left), Math.max(VIEWPORT_MARGIN, maxLeft))

      let top =
        side === 'top'
          ? anchorRect.top - panelHeight - ANCHOR_GAP
          : anchorRect.bottom + ANCHOR_GAP

      if (top < VIEWPORT_MARGIN) {
        top = anchorRect.bottom + ANCHOR_GAP
      } else if (top + panelHeight > window.innerHeight - VIEWPORT_MARGIN) {
        top = anchorRect.top - panelHeight - ANCHOR_GAP
      }

      setCoordinates({
        left,
        top: Math.max(VIEWPORT_MARGIN, top),
      })
    }

    updatePosition()

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updatePosition) : null
    if (markerRef.current?.parentElement) {
      resizeObserver?.observe(markerRef.current.parentElement)
    }
    if (panelRef.current && !keepAbove) {
      resizeObserver?.observe(panelRef.current)
    }

    window.addEventListener('resize', updatePosition)
    document.addEventListener('scroll', updatePosition, true)

    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', updatePosition)
      document.removeEventListener('scroll', updatePosition, true)
    }
  }, [align, keepAbove, open, side])

  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const closeOnOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || panelRef.current?.contains(target) || markerRef.current?.parentElement?.contains(target)) return
      onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    if (dismissOnOutsidePointerDown) window.addEventListener('pointerdown', closeOnOutsidePointerDown)
    return () => {
      window.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('pointerdown', closeOnOutsidePointerDown)
    }
  }, [dismissOnOutsidePointerDown, onClose, open])

  return (
    <>
      <span ref={markerRef} className="pointer-events-none absolute left-0 top-0 h-0 w-0" aria-hidden="true" />

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <>
                {!dismissOnOutsidePointerDown && <div
                  className="fixed inset-0 z-[80] cursor-default"
                  aria-hidden="true"
                  onMouseDown={onClose}
                />}
                <motion.div
                  ref={panelRef}
                  initial={floatingInitial}
                  animate={floatingAnimate}
                  exit={floatingExit}
                  transition={floatingSpring}
                  style={{
                    ...coordinates,
                    visibility: coordinates ? 'visible' : 'hidden',
                  }}
                  className={cn(
                    'fixed z-[81] rounded-[var(--radius-card)] border border-line-strong bg-elevated',
                    'shadow-[var(--shadow-popover)]',
                    originClassName ?? (side === 'top' ? 'origin-bottom-left' : 'origin-top-left'),
                    padded && 'p-1',
                    className,
                  )}
                >
                  {children}
                </motion.div>
              </>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  )
}

interface MenuItemProps {
  title: string
  description?: string
  icon?: ReactNode
  selected?: boolean
  accent?: 'default' | 'warning'
  onClick: () => void
}

export function MenuItem({
  title,
  description,
  icon,
  selected = false,
  accent = 'default',
  onClick,
}: MenuItemProps) {
  const { t } = useI18n()
  return (
    <MotionButton
      type="button"
      onClick={onClick}
      className={cn(
        'group flex w-full items-start gap-2.5 rounded-[var(--radius-control)] px-2 py-2 text-left transition-colors',
        'hover:bg-hover focus-visible:bg-hover',
      )}
    >
      {icon && (
        <span
          className={cn(
            'mt-[2px] flex h-3.5 w-3.5 shrink-0 items-center justify-center',
            accent === 'warning' ? 'text-warning' : 'text-secondary group-hover:text-primary',
          )}
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-primary">
          {title}
          {accent === 'warning' && (
            <span className="rounded-[3px] border border-warning-border bg-warning-surface px-1 py-px text-[12.5px] font-normal tracking-wide text-warning">
              {t('common.highPermission')}
            </span>
          )}
        </span>
        {description && (
          <span className="mt-0.5 block text-[12.5px] leading-4 text-secondary">{description}</span>
        )}
      </span>
      {selected && <Check size={13} className="mt-[2px] shrink-0 text-primary" />}
    </MotionButton>
  )
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-2 pb-1 pt-1.5 text-[12.5px] font-medium uppercase tracking-[0.12em] text-muted-fg">
      {children}
    </div>
  )
}

export function MenuSeparator() {
  return <div className="mx-1 my-1 h-px bg-line" />
}
