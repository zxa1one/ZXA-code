import { useState } from 'react'
import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { Check, ChevronDown } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { floatingSpring } from '../../lib/motion'
import { Popover } from '../ui/Popover'
import { MotionButton } from '../ui/MotionButton'

export function SettingsPageHeader({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <div className="mb-7">
      <h1 className="text-[24px] font-semibold tracking-[-0.028em] text-primary">{title}</h1>
      <p className="mt-2 max-w-[660px] text-[14px] leading-6 text-secondary">{description}</p>
    </div>
  )
}

export function SettingsCard({
  icon: Icon,
  title,
  description,
  action,
  children,
}: {
  icon?: LucideIcon
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-surface shadow-[var(--shadow-card)]">
      <div className="border-b border-line px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {Icon && (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-line-strong bg-elevated text-secondary">
                <Icon size={13.5} strokeWidth={1.8} />
              </span>
            )}
            <h2 className="truncate text-[15px] font-semibold text-primary">{title}</h2>
          </div>
          {action}
        </div>
        {description && (
          <p className="mt-1.5 text-[13px] leading-5 text-muted-fg">{description}</p>
        )}
      </div>
      {children}
    </section>
  )
}

export function SettingsRow({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <div className="flex min-h-[56px] items-center justify-between gap-6 px-4 py-3.5">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-primary">{title}</div>
        {description && (
          <p className="mt-1 text-[13px] leading-5 text-muted-fg">{description}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  )
}

interface SegmentOption<T extends string> {
  value: T
  label: string
}

export function SettingsSegment<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  className,
}: {
  options: Array<SegmentOption<T>>
  value: T
  onChange: (value: T) => void
  layoutId: string
  className?: string
}) {
  return (
    <div
      className={cn(
        'relative flex rounded-[var(--radius-control)] border border-line bg-elevated p-0.5',
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <MotionButton
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            className={cn(
              'relative flex h-[30px] items-center justify-center whitespace-nowrap rounded-[6px] px-3 text-[13px] font-medium transition-colors',
              active ? 'text-primary' : 'text-muted-fg hover:text-secondary',
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={floatingSpring}
                className="absolute inset-0 rounded-[5px] border border-line-focus bg-[var(--accent-soft)]"
              />
            )}
            <span className="relative z-10">{option.label}</span>
          </MotionButton>
        )
      })}
    </div>
  )
}

interface SelectOption<T extends string> {
  value: T
  label: string
  description?: string
}

export function SettingsSelect<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  widthClassName = 'w-[164px]',
  menuWidthClassName = 'w-[236px]',
}: {
  options: Array<SelectOption<T>>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  widthClassName?: string
  menuWidthClassName?: string
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const selected = options.find((option) => option.value === value)

  return (
    <div className="relative">
      <MotionButton
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={cn(
          'flex h-8 items-center justify-between gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[14px] text-primary transition-colors hover:border-line-focus hover:bg-hover',
          widthClassName,
        )}
      >
        <span className="truncate">{selected?.label ?? t('common.select')}</span>
        <ChevronDown size={11} strokeWidth={1.8} className="shrink-0 text-muted-fg" />
      </MotionButton>

      <Popover
        open={open}
        onClose={() => setOpen(false)}
        side="bottom"
        align="right"
        padded={false}
        className={menuWidthClassName}
      >
        <div className="p-1">
          {options.map((option) => (
            <MotionButton
              key={option.value}
              type="button"
              onClick={() => {
                onChange(option.value)
                setOpen(false)
              }}
              className="flex w-full items-start gap-2 rounded-[var(--radius-control)] px-2 py-2 text-left transition-colors hover:bg-hover"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] text-primary">{option.label}</span>
                {option.description && (
                  <span className="mt-0.5 block text-[13.5px] leading-5 text-muted-fg">
                    {option.description}
                  </span>
                )}
              </span>
              {option.value === value && (
                <Check size={12} strokeWidth={2} className="mt-0.5 shrink-0 text-primary" />
              )}
            </MotionButton>
          ))}
        </div>
      </Popover>
    </div>
  )
}