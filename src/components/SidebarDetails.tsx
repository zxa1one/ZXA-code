import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function SidebarDetails({ id, trigger, children }: { id: string; trigger: HTMLElement; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number }>()

  useLayoutEffect(() => {
    const element = card.current
    if (!element) return
    const place = () => {
      const row = trigger.getBoundingClientRect()
      const { offsetWidth, offsetHeight } = element
      setPosition({
        left: Math.max(8, Math.min(row.right + 9, window.innerWidth - offsetWidth - 8)),
        top: Math.max(8, Math.min(row.top, window.innerHeight - offsetHeight - 8)),
      })
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(element)
    return () => resize.disconnect()
  }, [trigger])

  return createPortal(
    <div id={id} ref={card} role="tooltip" style={position ?? { visibility: 'hidden' }}
      className="pointer-events-none fixed z-[90] w-[min(290px,calc(100vw-16px))] rounded-xl border border-line-strong bg-elevated px-3 py-2.5 text-[12.5px] leading-5 shadow-[var(--shadow-popover)]">
      {children}
    </div>,
    document.body,
  )
}
