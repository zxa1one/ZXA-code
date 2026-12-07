import { EngineError } from './errors.js'

export const requestBudget = { min: 1, max: 500, initial: 100 } as const

export function normalizeRequestBudget(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value)
    ? Math.min(requestBudget.max, Math.max(requestBudget.min, value))
    : requestBudget.initial
}

export class HttpRequestBudget {
  #used = 0
  readonly limit: number

  constructor(limit: number) {
    this.limit = limit
  }

  get used() { return this.#used }
  get remaining() { return this.limit - this.#used }

  consume(reserve = 0) {
    if (this.remaining <= reserve) {
      throw new EngineError('request-limit', '已用完本轮 HTTP 请求预算。', 'The turn has exhausted its HTTP request budget.')
    }
    this.#used++
  }
}
