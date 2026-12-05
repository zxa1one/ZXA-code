import { useCallback } from 'react'
import { useAppStore } from '../store/useAppStore'
import type { MessageKey } from './translations'
import { translate } from './translations'

export function useI18n() {
  const language = useAppStore((state) => state.preferences.language ?? 'zh-CN')
  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) =>
      translate(language, key, params),
    [language],
  )
  return { language, t }
}