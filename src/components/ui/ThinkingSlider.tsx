import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { Brain } from 'lucide-react'
import { cn } from '../../lib/cn'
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
  options,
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
  const reducedMotion = Boolean(prefersReduced || motionPref === 'reduced')

  // Exclude synthetic 'default' from continuous scale if real levels exist
  const stops = useMemo(() => {
    const real = options.filter((o) => o.id && o.id !== 'default')
    return real.length >= 2 ? real : options
  }, [options])

  const maxIndex = Math.max(1, stops.length - 1)
  const activeIndex = Math.max(
    0,
    stops.findIndex((item) => item.id === value),
  )
  const activeOption = stops[activeIndex] ?? stops[0]

  const trackRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [liveRatio, setLiveRatio] = useState(() => activeIndex / maxIndex)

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
      const next = activeIndex / maxIndex
      rawProgress.set(next)
      setLiveRatio(next)
    }
  }, [activeIndex, dragging, maxIndex, rawProgress])

  const ratioFromClientX = useCallback((clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }, [])

  const commitRatio = useCallback(
    (ratio: number) => {
      const snappedIndex = Math.max(0, Math.min(stops.length - 1, Math.round(ratio * maxIndex)))
      const snappedRatio = snappedIndex / maxIndex
      rawProgress.set(snappedRatio)
      setLiveRatio(snappedRatio)
      const chosen = stops[snappedIndex]
      if (chosen && chosen.id !== value) {
        onChange(chosen.id)
      }
    },
    [maxIndex, onChange, rawProgress, stops, value],
  )

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || stops.length < 2) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
    const ratio = ratioFromClientX(event.clientX)
    rawProgress.set(ratio)
    setLiveRatio(ratio)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || disabled) return
    const ratio = ratioFromClientX(event.clientX)
    rawProgress.set(ratio)
    setLiveRatio(ratio)
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return
    const ratio = ratioFromClientX(event.clientX)
    setDragging(false)
    commitRatio(ratio)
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

  const previewIndex = Math.max(0, Math.min(stops.length - 1, Math.round(liveRatio * maxIndex)))
  const previewOption = stops[previewIndex] ?? activeOption
  const isMaxLevel = previewIndex === stops.length - 1 && stops.length >= 2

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
      title={label ? `${label}: ${previewOption?.label ?? ''}` : previewOption?.label}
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
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={label ?? 'Thinking intensity'}
        aria-valuemin={0}
        aria-valuemax={stops.length - 1}
        aria-valuenow={activeIndex}
        aria-valuetext={previewOption?.label ?? ''}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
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
              backgroundImage: fluidGradient(liveRatio, isMaxLevel),
              animationDuration: isMaxLevel ? '3.2s' : liveRatio > 0.5 ? '4.5s' : '6s',
            }}
          />
        </div>

        {/* Subtle Tick Dots */}
        <div className="pointer-events-none absolute inset-x-1 flex items-center justify-between">
          {stops.map((stop, idx) => (
            <span
              key={stop.id}
              className={cn(
                'h-[3px] w-[3px] rounded-full transition-opacity',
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
        {previewOption?.label ?? ''}
      </span>
    </div>
  )
}
