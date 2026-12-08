import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { Check, ChevronDown, Hand, ListChecks, PencilLine, Zap } from 'lucide-react'
import type { MessageKey } from '../../i18n/translations'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { floatingSpring } from '../../lib/motion'
import { useAppStore } from '../../store/useAppStore'
import type { PermissionModeId } from '../../types'
import { Kbd } from '../ui/Controls'
import { Popover } from '../ui/Popover'
import { MotionButton } from '../ui/MotionButton'

const modeIcons: Record<PermissionModeId, LucideIcon> = {
  ask: Hand,
  auto: PencilLine,
  plan: ListChecks,
  full: Zap,
}

const modeCopy: Record<
  PermissionModeId,
  { nameKey: MessageKey; descriptionKey: MessageKey }
> = {
  ask: { nameKey: 'permission.ask.name', descriptionKey: 'permission.ask.description' },
  auto: { nameKey: 'permission.auto.name', descriptionKey: 'permission.auto.description' },
  plan: { nameKey: 'permission.plan.name', descriptionKey: 'permission.plan.description' },
  full: { nameKey: 'permission.full.name', descriptionKey: 'permission.full.description' },
}

export function PermissionPicker() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const permissionModes = useAppStore((state) => state.permissionModes)
  const permissionMode = useAppStore((state) => state.permissionMode)
  const setPermissionMode = useAppStore((state) => state.setPermissionMode)
  const selectedMode =
    permissionModes.find((mode) => mode.id === permissionMode)
    ?? permissionModes.find((mode) => mode.id === 'ask')
    ?? permissionModes[0]
  const SelectedIcon = modeIcons[selectedMode.id]

  useEffect(() => {
    if (!open) return

    const selectWithNumber = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const index = Number.parseInt(event.key, 10) - 1
      const mode = permissionModes[index]
      if (!mode) return
      event.preventDefault()
      setPermissionMode(mode.id)
      setOpen(false)
    }

    window.addEventListener('keydown', selectWithNumber)
    return () => window.removeEventListener('keydown', selectWithNumber)
  }, [open, permissionModes, setPermissionMode])

  return (
    <div className="relative">
      <MotionButton
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] px-1.5 text-secondary transition-colors hover:bg-hover hover:text-primary"
        aria-label={t('permission.chooseAria')}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('permission.title')}
      >
        <SelectedIcon
          size={12.5}
          strokeWidth={1.8}
          className={permissionMode === 'full' ? 'text-warning' : 'text-muted-fg'}
        />
        <span className="max-w-[138px] truncate text-[13px] font-medium">
          {t(modeCopy[selectedMode.id].nameKey)}
        </span>
        <ChevronDown size={10} strokeWidth={1.8} className="text-muted-fg" />
      </MotionButton>

      <Popover
        open={open}
        onClose={() => setOpen(false)}
        side="top"
        originClassName="origin-bottom-left"
        padded={false}
        className="w-[336px] overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-line px-3.5 pb-2.5 pt-3">
          <span className="text-[13px] font-medium text-secondary">
            {t('permission.title')}
          </span>
          <span className="text-[12.5px] text-muted-fg">
            {t('permission.quickSelect')}
          </span>
        </div>

        <div className="p-1.5">
          {permissionModes.map((mode, index) => {
            const Icon = modeIcons[mode.id]
            const active = mode.id === permissionMode
            const highPermission = mode.id === 'full'

            return (
              <MotionButton
                key={mode.id}
                type="button"
                onClick={() => {
                  setPermissionMode(mode.id)
                  setOpen(false)
                }}
                className={cn(
                  'group flex w-full items-start gap-2.5 rounded-[var(--radius-control)] px-2 py-2.5 text-left transition-colors',
                  active ? 'bg-[var(--accent-soft)]' : 'hover:bg-soft',
                )}
              >
                <span
                  className={cn(
                    'mt-[1px] flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border bg-surface',
                    active ? 'border-line-strong' : 'border-line',
                    highPermission ? 'text-warning' : 'text-secondary',
                  )}
                >
                  <Icon size={14} strokeWidth={1.8} />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-primary">
                    {t(modeCopy[mode.id].nameKey)}
                  </span>
                  <span className="mt-0.5 block text-[12.5px] leading-4 text-secondary">
                    {t(modeCopy[mode.id].descriptionKey)}
                  </span>
                </span>

                <span className="flex shrink-0 items-center gap-1.5 pt-[1px]">
                  <Kbd>{index + 1}</Kbd>
                  <span className="flex h-4 w-4 items-center justify-center">
                    <AnimatePresence initial={false}>
                      {active && (
                        <motion.span
                          initial={{ opacity: 0, scale: 0.5 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.5 }}
                          transition={floatingSpring}
                          className="flex h-4 w-4 items-center justify-center text-primary"
                        >
                          <Check size={13} strokeWidth={2.2} />
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </span>
                </span>
              </MotionButton>
            )
          })}
        </div>
      </Popover>
    </div>
  )
}