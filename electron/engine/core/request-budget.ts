export const requestBudget = { min: 1, max: 500, initial: 100 } as const

export function normalizeRequestBudget(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value)
    ? Math.min(requestBudget.max, Math.max(requestBudget.min, value))
    : requestBudget.initial
}
