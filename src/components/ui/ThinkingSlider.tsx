import { useCallback, useEffect, useRef, useState } from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { Brain } from 'lucide-react'
import { cn } from '../../lib/cn'
import { thinkingLabel } from '../../lib/thinkingOptions'
import { useAppStore } from '../../store/useAppStore'
import type { ThinkingOption } from '../../types'

interface ThinkingSliderProps {
  options: ThinkingOption[]
  value: string
  onChange: (levelId: string) => void
  disabled?: boolean
  disabledReason?: string
  compact?: boolean
  label?: string
  className?: string
}

function fluidGradient(ratio: number, isMax: boolean): string {
  if (isMax) {
    // Low-saturation multi-color fluid gradient at maximum reasoning level
    return 'linear-gradient(90deg, rgba(96,165,250,0.82), rgba(167,139,250,0.84), rgba(244,114,182,0.76), rgba(251,191,36,0.78), rgba(52,211,153,0.82), rgba(96,165,250,0.82))'
  }
  if (ratio <= 0.15) {
    return 'linear-gradient(90deg, rgba(148,163,184,0.52), rgba(148,163,184,0.68), rgba(148,163,184,0.52))'
  }
  if (ratio <= 0.55) {
    return 'linear-gradient(90deg, rgba(96,165,250,0.68), rgba(129,140,248,0.78), rgba(96,165,250,0.68))'
  }
  return 'linear-gradient(90deg, rgba(107,108,235,0.78), rgba(167,139,250,0.84), rgba(232,121,249,0.74), rgba(107,108,235,0.78))'
}

export function ThinkingSlider({
  options: stops,
  value,
  onChange,
  disabled = false,
  disabledReason,
  compact = false,
  label,
  className,
}: ThinkingSliderProps) {
  const prefersReduced = useReducedMotion()
  const motionPref = useAppStore((state) => state.preferences.motionPreference)
  const language = useAppStore((state) => state.preferences.language)
  const reducedMotion = Boolean(prefersReduced || motionPref === 'reduced')

  const maxIndex = Math.max(1, stops.length - 1)
  const activeIndex = Math.max(
    0,
    stops.findIndex((item) => item.id === value),
  )
  const activeOption = stops[activeIndex] ?? stops[0]

  const dragRect = useRef<DOMRect | null>(null)
  const [dragging, setDragging] = useState(false)
  const [previewIndex, setPreviewIndex] = useState(activeIndex)

  const rawProgress = useMotionValue(activeIndex / maxIndex)
  const springProgress = useSpring(
    rawProgress,
    reducedMotion
      ? { stiffness: 900, damping: 60 }
      : { stiffness: 420, damping: 32, mass: 0.55 },
  )
  const fillWidth = useTransform(springProgress, (p) => `${Math.max(0, Math.min(1, p)) * 100}%`)
  const thumbLeft = useTransform(springProgress, (p) => `${Math.max(0, Math.min(1, p)) * 100}%`)

  useEffect(() => {
    if (!dragging) {
      rawProgress.set(activeIndex / maxIndex)
      setPreviewIndex(activeIndex)
    }
  }, [activeIndex, dragging, maxIndex, rawProgress])

  const ratioFromClientX = useCallback((clientX: number) => {
    const rect = dragRect.current
    if (!rect || rect.width <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }, [])
  const indexAt = useCallback((ratio: number) => Math.max(0, Math.min(stops.length - 1, Math.round(ratio * maxIndex))), [maxIndex, stops.length])
  const updatePreview = (clientX: number) => {
    const ratio = ratioFromClientX(clientX)
    rawProgress.set(ratio)
    setPreviewIndex(indexAt(ratio))
  }

  const commitRatio = useCallback(
    (ratio: number) => {
      const snappedIndex = indexAt(ratio)
      rawProgress.set(snappedIndex / maxIndex)
      setPreviewIndex(snappedIndex)
      const chosen = stops[snappedIndex]
      if (chosen && chosen.id !== value) {
        onChange(chosen.id)
      }
    },
    [indexAt, maxIndex, onChange, rawProgress, stops, value],
  )

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0 || disabled || stops.length < 2) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRect.current = event.currentTarget.getBoundingClientRect()
    setDragging(true)
    updatePreview(event.clientX)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRect.current && event.currentTarget.hasPointerCapture(event.pointerId) && !disabled) updatePreview(event.clientX)
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRect.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const ratio = ratioFromClientX(event.clientX)
    dragRect.current = null
    setDragging(false)
    if (!disabled) commitRatio(ratio)
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || stops.length < 2) return
    let nextIndex = activeIndex
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      nextIndex = Math.min(stops.length - 1, activeIndex + 1)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      nextIndex = Math.max(0, activeIndex - 1)
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = stops.length - 1
    } else {
      return
    }
    event.preventDefault()
    const chosen = stops[nextIndex]
    if (chosen) onChange(chosen.id)
  }

  const previewRatio = previewIndex / maxIndex
  const previewOption = stops[previewIndex] ?? activeOption
  const previewLabel = thinkingLabel(previewOption, language)
  const isMaxLevel = previewOption?.id === 'max'

  if (disabled || stops.length < 2) {
    return (
      <div
        title={disabledReason}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated/60 px-2 py-1 text-[12px] text-muted-fg opacity-70',
          className,
        )}
      >
        <Brain size={12.5} strokeWidth={1.7} />
        <span className="truncate">{disabledReason ?? '—'}</span>
      </div>
    )
  }

  return (
    <div
      className={cn(
        'inline-flex items-center gap-2 select-none',
        compact ? 'h-7' : 'h-9',
        className,
      )}
      title={label ? `${label}: ${previewLabel}` : previewLabel}
    >
      <Brain
        size={compact ? 13 : 14}
        strokeWidth={1.8}
        className={cn(
          'shrink-0 transition-colors duration-200',
          isMaxLevel ? 'text-[var(--accent-primary)]' : 'text-muted-fg',
        )}
      />

      <div
        role="slider"
        tabIndex={0}
        aria-label={label ?? 'Thinking intensity'}
        aria-valuemin={0}
        aria-valuemax={stops.length - 1}
        aria-valuenow={previewIndex}
        aria-valuetext={previewLabel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onLostPointerCapture={() => {
          if (!dragRect.current) return
          dragRect.current = null
          setDragging(false)
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative flex cursor-pointer items-center touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
          compact ? 'h-5 w-[86px]' : 'h-6 w-[164px]',
        )}
      >
        {/* Background Track */}
        <div
          className={cn(
            'relative w-full overflow-hidden rounded-full border border-line-strong bg-elevated',
            compact ? 'h-[6px]' : 'h-[8px]',
          )}
        >
          {/* Fluid Gradient Fill */}
          <motion.div
            className="thinking-fluid-fill h-full rounded-full"
            style={{
              width: fillWidth,
              backgroundImage: fluidGradient(previewRatio, isMaxLevel),
              animationDuration: isMaxLevel ? '3.2s' : previewRatio > 0.5 ? '4.5s' : '6s',
            }}
          />
        </div>

        {/* Subtle Tick Dots */}
        <div className="pointer-events-none absolute inset-x-0 top-1/2">
          {stops.map((stop, idx) => (
            <span
              key={stop.id}
              style={{ left: `${idx / maxIndex * 100}%` }}
              className={cn(
                'absolute h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity',
                idx <= previewIndex ? 'bg-white/40 opacity-80' : 'bg-muted-fg/30 opacity-60',
              )}
            />
          ))}
        </div>

        {/* Spring Thumb with Gentle Drag Deformation */}
        <motion.div
          style={{ left: thumbLeft, x: '-50%', y: '-50%' }}
          animate={
            reducedMotion
              ? { scaleX: 1, scaleY: 1 }
              : dragging
                ? { scaleX: 1.18, scaleY: 0.88 }
                : { scaleX: 1, scaleY: 1 }
          }
          transition={{ type: 'spring', stiffness: 520, damping: 28 }}
          className={cn(
            'pointer-events-none absolute top-1/2 rounded-full border border-line-strong bg-[var(--switch-thumb)] shadow-[var(--shadow-knob)]',
            compact ? 'h-[13px] w-[13px]' : 'h-[16px] w-[16px]',
          )}
        />
      </div>

      <span
        className={cn(
          'min-w-[34px] font-mono text-right transition-colors duration-150',
          compact ? 'text-[12px]' : 'text-[12.5px]',
          isMaxLevel ? 'font-medium text-primary' : 'text-secondary',
        )}
      >
        {previewLabel}
      </span>
    </div>
  )
}
