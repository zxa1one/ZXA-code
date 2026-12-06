import type { EngineBridge } from '../../electron/engine/contracts'

export type {
  EngineEvent,
  ModelInfo as EngineModelInfo,
  ProviderInfo as EngineProviderInfo,
  SessionInfo as EngineSessionInfo,
  TokenSummary,
} from '../../electron/engine/contracts'

export const ALIYUN_PROVIDER_ID = 'alibaba-cn'

export function getDesktopBridge(): ZCodeBridge | null {
  return typeof window === 'undefined' ? null : window.zcode ?? null
}

export function getEngine(): EngineBridge {
  if (typeof window !== 'undefined' && window.zEngine) return window.zEngine
  const language = typeof document === 'undefined' ? '' : document.documentElement.lang
  throw new Error(language.startsWith('zh') ? '请在 ZXA code 桌面版中使用 Z Engine。' : 'Open the ZXA code desktop app to use Z Engine.')
}

export function engineErrorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export const localConfigApi = {
  read: async () => getEngine().config.read(),
  update: async (patch: Record<string, unknown>) => getEngine().config.update(patch),
}
