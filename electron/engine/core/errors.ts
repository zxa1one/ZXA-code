import type { EngineLanguage, LocalizedError } from '../contracts.js'

export class EngineError extends Error {
  readonly details: LocalizedError

  constructor(code: string, zh: string, en: string, status?: number) {
    super(en)
    this.details = { code, zh, en, status }
  }
}

export const aborted = () => new EngineError('aborted', '已停止生成。', 'Generation stopped.')

export function localize(details: LocalizedError, language: EngineLanguage): string {
  return language === 'zh-CN' ? details.zh : details.en
}

export function errorDetails(error: unknown): LocalizedError {
  if (error instanceof EngineError) return error.details
  const message = error instanceof Error ? error.message : String(error)
  return { code: 'engine', zh: `Z Engine 操作失败：${message}`, en: `Z Engine operation failed: ${message}` }
}
