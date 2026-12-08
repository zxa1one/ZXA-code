import type { ModelOption } from '../types'

export const MODEL_PREFERENCES_KEY = 'zcode.desktop.model-preferences.v1'

export interface ModelPreferences {
  selectedModelId: string
  selectedThinkingLevel?: string
  /** null means that favorites have never been saved; [] is an intentional empty list. */
  favoriteModelIds: string[] | null
}

interface StorageLike {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

const emptyModelPreferences = (): ModelPreferences => ({
  selectedModelId: '',
  favoriteModelIds: null,
})

function modelIDs(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
}

export function parseModelPreferences(raw: string | null): ModelPreferences {
  if (!raw) return emptyModelPreferences()
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyModelPreferences()
    const value = parsed as Record<string, unknown>
    return {
      selectedModelId: typeof value.selectedModelId === 'string' ? value.selectedModelId : '',
      ...(typeof value.selectedThinkingLevel === 'string' ? { selectedThinkingLevel: value.selectedThinkingLevel } : {}),
      favoriteModelIds: modelIDs(value.favoriteModelIds),
    }
  } catch {
    return emptyModelPreferences()
  }
}

export function loadModelPreferences(storage?: StorageLike): ModelPreferences {
  try {
    const target = storage ?? (typeof window === 'undefined' ? null : window.localStorage)
    return target ? parseModelPreferences(target.getItem(MODEL_PREFERENCES_KEY)) : emptyModelPreferences()
  } catch {
    return emptyModelPreferences()
  }
}

export function persistModelPreferences(patch: Partial<ModelPreferences>, storage?: StorageLike) {
  try {
    const target = storage ?? (typeof window === 'undefined' ? null : window.localStorage)
    if (!target) return
    const next = { ...loadModelPreferences(target), ...patch }
    target.setItem(MODEL_PREFERENCES_KEY, JSON.stringify(next))
  } catch {
    // Model preferences remain available in memory when storage is unavailable.
  }
}

export function resolveFavoriteModels(
  models: Array<Pick<ModelOption, 'id' | 'category'>>,
  selectedModelId: string,
  savedFavorites: string[] | null,
): string[] {
  const available = new Set(models.map((model) => model.id))
  if (savedFavorites !== null) {
    return [...new Set(savedFavorites.filter((id) => available.has(id)))]
  }

  const next: string[] = []
  if (selectedModelId && available.has(selectedModelId)) next.push(selectedModelId)
  const deepSeek = models.find((model) => model.category === 'deepseek' && !next.includes(model.id))
  if (deepSeek) next.push(deepSeek.id)
  if (next.length === 0 && models[0]) next.push(models[0].id)
  return next
}
