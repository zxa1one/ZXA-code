import type { GeneralPreferences, ModelOption, ModelProviderId, ThinkingOption } from '../types'
import { translate } from '../i18n/translations.ts'

const levels = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const orderedIds = ['none', 'default', ...levels] as const

export function normalizeThinkingOptions(category: ModelProviderId, options: ThinkingOption[]): ThinkingOption[] {
  const supplied = new Set(options.map(({ id }) => id.trim().toLowerCase()))
  // Legacy providers used a few other IDs for enabled reasoning. Keep their
  // opt-in capability, but expose only the standardized request IDs.
  const enabled = levels.some((id) => supplied.has(id)) || supplied.has('minimal') ||
    supplied.has('ultra') || (category !== 'openai' && supplied.has('enabled'))
  return orderedIds.filter((id) => levels.some((level) => level === id)
    ? enabled : supplied.has(id) || (id === 'none' && supplied.has('off')))
    .map((id) => ({ id, label: thinkingLabel({ id, label: id }, 'en') }))
}

export function thinkingLabel(option: ThinkingOption | undefined, language: 'zh-CN' | 'en' | 'en-US'): string {
  if (!option) return ''
  const id = orderedIds.find((id) => id === option.id)
  return id ? translate(language === 'zh-CN' ? language : 'en', `thinking.${id}`) : option.label
}

export function modelSupportsThinking(model?: ModelOption): boolean {
  return Boolean(model?.thinkingOptions.some(({ id }) => levels.some((level) => level === id)))
}

export function resolveThinkingForModel(
  model: ModelOption | undefined,
  prefs: Pick<GeneralPreferences, 'defaultThinkingId' | 'modelThinkingOverrides'>,
): string {
  if (!model || !modelSupportsThinking(model)) return ''
  const ids = new Set(model.thinkingOptions.map(({ id }) => id))
  const override = prefs.modelThinkingOverrides?.[model.id]
  if (override && ids.has(override)) return override
  if (prefs.defaultThinkingId && ids.has(prefs.defaultThinkingId)) return prefs.defaultThinkingId
  if (model.defaultThinkingId && ids.has(model.defaultThinkingId)) return model.defaultThinkingId
  return model.thinkingOptions.at(-1)?.id ?? ''
}
