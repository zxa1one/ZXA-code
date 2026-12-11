import { useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import dino from '../../brand/dino-pixels.json'
import { cn } from '../lib/cn'
import { useAppStore } from '../store/useAppStore'

interface PixelDinoProps {
  className?: string
  height?: number
  blinking?: boolean
  tailWag?: boolean
}

export function PixelDino({ className, height, blinking = false, tailWag = false }: PixelDinoProps) {
  return (
    <svg
      viewBox={`0 0 ${dino.width} ${dino.height}`}
      fill="none"
      aria-hidden="true"
      shapeRendering="crispEdges"
      style={height === undefined ? undefined : { height, width: height * dino.width / dino.height }}
      className={cn('h-4 w-4 text-[var(--dino-ink)]', className)}
    >
      {dino.rows.flatMap((row, y) =>
        [...row].map((cell, x) => {
          // Preserve exact original pixel silhouette; on brief hover blink, close eye pixel (x=11, y=2)
          const isEye = x === 11 && y === 2
          const isTailTip = x <= 2 && y >= 8 && y <= 12
          const filled = cell === '#' || (blinking && isEye)
          if (!filled) return null
          return (
            <rect
              key={`${x}-${y}`}
              x={x}
              y={tailWag && isTailTip ? Math.max(0, y - 0.5) : y}
              width={1}
              height={1}
              fill="currentColor"
            />
          )
        }),
      )}
    </svg>
  )
}

interface PixelDinoSettingsButtonProps {
  onClick: () => void
  tooltip: string
  ariaLabel: string
  className?: string
}

export function PixelDinoSettingsButton({
  onClick,
  tooltip,
  ariaLabel,
  className,
}: PixelDinoSettingsButtonProps) {
  const prefersReduced = useReducedMotion()
  const motionPref = useAppStore((state) => state.preferences.motionPreference)
  const reducedMotion = Boolean(prefersReduced || motionPref === 'reduced')
  const [hovered, setHovered] = useState(false)
  const [blinking, setBlinking] = useState(false)
  const [tailWag, setTailWag] = useState(false)

  useEffect(() => {
    if (!hovered || reducedMotion) {
      setBlinking(false)
      setTailWag(false)
      return
    }
    const blinkStart = window.setTimeout(() => setBlinking(true), 120)
    const blinkEnd = window.setTimeout(() => setBlinking(false), 260)
    const wagStart = window.setTimeout(() => setTailWag(true), 60)
    const wagEnd = window.setTimeout(() => setTailWag(false), 320)
    return () => {
      window.clearTimeout(blinkStart)
      window.clearTimeout(blinkEnd)
      window.clearTimeout(wagStart)
      window.clearTimeout(wagEnd)
    }
  }, [hovered, reducedMotion])

  return (
    <motion.button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      title={tooltip}
      aria-label={ariaLabel}
      data-testid="dino-settings-trigger"
      initial={false}
      animate={
        reducedMotion
          ? { y: 0, rotate: 0, scale: 1 }
          : hovered
            ? { y: -2, rotate: -2, scale: 1.04 }
            : { y: 0, rotate: 0, scale: 1 }
      }
      whileTap={reducedMotion ? { scale: 0.98 } : { scale: 0.94, y: 1, rotate: 0 }}
      transition={{ type: 'spring', stiffness: 460, damping: 26, mass: 0.7 }}
      className={cn(
        'group relative flex size-10 shrink-0 items-center justify-center rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-sidebar)]',
        className,
      )}
    >
      <PixelDino className="shrink-0" height={36} blinking={blinking} tailWag={tailWag} />
    </motion.button>
  )
}
