import type { Transition } from 'framer-motion'

/** Shared spring used by every floating surface in the app. */
export const floatingSpring: Transition = {
  type: 'spring',
  stiffness: 500,
  damping: 32,
}

export const floatingInitial = {
  opacity: 0,
  scale: 0.96,
}

export const floatingAnimate = {
  opacity: 1,
  scale: 1,
}

export const floatingExit = {
  opacity: 0,
  scale: 0.96,
}
/** High-response spring used for press and hover feedback. */
export const pressSpring: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 28,
}

/** Navigation rows and conversation items. */
export const rowMotion = {
  whileHover: { scale: 1.005 },
  whileTap: { scale: 0.985 },
} as const

/** Provider cards, theme previews, and other floating modules. */
export const cardMotion = {
  whileHover: { y: -2 },
  whileTap: { scale: 0.98 },
} as const
