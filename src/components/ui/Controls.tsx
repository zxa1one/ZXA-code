import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { motion } from 'framer-motion'
import { cn } from '../../lib/cn'
import { MotionButton } from './MotionButton'

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  active?: boolean
  icon: ReactNode
  size?: 'sm' | 'md'
}

export function IconButton({
  label,
  active = false,
  icon,
  size = 'md',
  className,
  ...props
}: IconButtonProps) {
  return (
    <MotionButton
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-[var(--radius-control)] text-secondary transition-colors duration-150',
        'hover:bg-hover hover:text-primary',
        'disabled:pointer-events-none disabled:opacity-30',
        size === 'md' ? 'h-7 w-7' : 'h-6 w-6',
        active && 'bg-hover text-primary',
        className,
      )}
      {...props}
    >
      {icon}
    </MotionButton>
  )
}

export function Kbd({
  children,
  className,
  muted = false,
}: {
  children: ReactNode
  className?: string
  muted?: boolean
}) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-[4px] border border-line-soft bg-soft px-1.5 font-sans text-[13px] font-medium leading-none text-secondary',
        muted && 'border-transparent bg-transparent px-0',
        className,
      )}
    >
      {children}
    </kbd>
  )
}

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <MotionButton
      type="button"
      role="switch"
      disabled={disabled}
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="flex h-[22px] w-[40px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 disabled:opacity-50"
      style={{
        backgroundColor: checked ? 'var(--accent-primary)' : 'var(--switch-off)',
      }}
    >
      <motion.span
        animate={{ x: checked ? 18 : 0 }}
        transition={{ type: 'spring', stiffness: 500, damping: 34 }}
        className="h-[18px] w-[18px] shrink-0 rounded-full bg-white shadow-[var(--shadow-knob)]"
      />
    </MotionButton>
  )
}



export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="text-[13.5px] font-semibold uppercase tracking-[0.13em] text-muted-fg">
      {children}
    </div>
  )
}