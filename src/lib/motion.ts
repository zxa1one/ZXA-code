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