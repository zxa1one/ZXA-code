import { forwardRef } from 'react'
import type { ComponentPropsWithoutRef } from 'react'
import { motion } from 'framer-motion'
import type { TargetAndTransition, Transition } from 'framer-motion'
import { useAppStore } from '../../store/useAppStore'
import { pressSpring } from '../../lib/motion'

interface MotionButtonProps extends ComponentPropsWithoutRef<'button'> {
  whileHover?: TargetAndTransition
  whileTap?: TargetAndTransition
  transition?: Transition
}

/** A button with the app-wide physical press language. */
export const MotionButton = forwardRef<HTMLButtonElement, MotionButtonProps>(
  function MotionButton(
    {
      whileHover = { scale: 1.03 },
      whileTap = { scale: 0.94 },
      transition = pressSpring,
      disabled,
      ...props
    },
    ref,
  ) {
    const reduced = useAppStore(
      (state) => state.preferences.motionPreference === 'reduced',
    )
    return (
      <motion.button
        ref={ref}
        disabled={disabled}
        whileHover={reduced || disabled ? undefined : whileHover}
        whileTap={reduced || disabled ? undefined : whileTap}
        transition={transition}
        {...(props as Record<string, unknown>)}
      />
    )
  },
)
