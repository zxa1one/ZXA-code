import dino from '../../brand/dino-pixels.json'
import { cn } from '../lib/cn'

export function PixelDino({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${dino.width} ${dino.height}`}
      fill="none"
      aria-hidden="true"
      shapeRendering="crispEdges"
      className={cn('h-4 w-4 text-[var(--dino-ink)]', className)}
    >
      {dino.rows.flatMap((row, y) =>
        [...row].map((cell, x) =>
          cell === '#' ? (
            <rect
              key={`${x}-${y}`}
              x={x}
              y={y}
              width={1}
              height={1}
              fill="currentColor"
            />
          ) : null,
        ),
      )}
    </svg>
  )
}