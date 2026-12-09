import type { PermissionMode } from '../contracts.js'
import type { ToolSchema } from '../core/provider.js'
import type { ComputerPlatformAdapter, ComputerUseConfig } from './types.js'

const MAX_ACTIONS = 12
const MAX_TEXT = 2_000
type BatchAction =
  | { action: 'click'; x: number; y: number }
  | { action: 'type'; text: string }
  | { action: 'hotkey'; keys: string[] }

export const computerBatchSchema: ToolSchema['function'] = {
  name: 'computer_batch',
  description: 'In the named foreground macOS app, run known clicks, text and shortcuts in order. Use observed screen coordinates. Stops on errors or focus changes. Set inspect_after to read the resulting controls and values in the same call.',
  parameters: {
    type: 'object',
    properties: {
      app: { type: 'string', description: 'Exact app name from computer_get_windows, such as Calculator.' },
      actions: {
        type: 'array', minItems: 1, maxItems: MAX_ACTIONS,
        items: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['click', 'type', 'hotkey'] },
            x: { type: 'number' }, y: { type: 'number' },
            text: { type: 'string', maxLength: MAX_TEXT },
            keys: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 },
          },
          required: ['action'], additionalProperties: false,
        },
      },
      inspect_after: { type: 'boolean' },
    },
    required: ['app', 'actions'], additionalProperties: false,
  },
}

export function computerBatchAvailable(mode: PermissionMode, config?: ComputerUseConfig): boolean {
  return process.platform === 'darwin' && mode === 'full-access' &&
    Boolean(config?.enabled && config.capabilities.apps && config.capabilities.accessibility)
}

function parseAction(value: unknown, index: number): BatchAction {
  if (value && typeof value === 'object') {
    const action = value as Record<string, unknown>
    const { x, y, text, keys } = action
    if (action.action === 'click' && typeof x === 'number' && typeof y === 'number' &&
        Number.isFinite(x) && Number.isFinite(y)) return { action: 'click', x, y }
    if (action.action === 'type' && typeof text === 'string' && text.length > 0 &&
        text.length <= MAX_TEXT && !text.includes('\0')) return { action: 'type', text }
    if (action.action === 'hotkey' && Array.isArray(keys) && keys.length > 0 && keys.length <= 5 &&
        keys.every((key) => typeof key === 'string' && key.trim() && key.length <= 24)) {
      return { action: 'hotkey', keys }
    }
  }
  throw new Error(`Invalid desktop action at position ${index + 1}. No input was sent.`)
}

export async function runComputerBatch(input: Record<string, unknown>, adapter: ComputerPlatformAdapter, signal: AbortSignal): Promise<string> {
  if (adapter.platform !== 'darwin') throw new Error('Batched desktop input is currently available on macOS.')
  const app = typeof input.app === 'string' ? input.app.trim() : ''
  if (!app || app.length > 150 || app.includes('\0')) throw new Error('Provide an exact app name from computer_get_windows.')
  if (!Array.isArray(input.actions) || input.actions.length < 1 || input.actions.length > MAX_ACTIONS) {
    throw new Error(`Provide between 1 and ${MAX_ACTIONS} desktop actions.`)
  }
  const actions = input.actions.map(parseAction)
  const appName = app.toLowerCase()
  const windows = await adapter.getWindows({ app, signal })
  signal.throwIfAborted()
  const focused = windows.filter((window) => window.focused && window.app.toLowerCase() === appName && Boolean(window.pid))
  const targetPid = focused[0]?.pid
  if (!targetPid) throw new Error(`"${app}" is not the foreground app. No input was sent.`)
  const results: string[] = []
  try {
    for (const action of actions) {
      signal.throwIfAborted()
      if (action.action === 'click') {
        const { x, y } = action
        if (!focused.some(({ pid, bounds }) => pid === targetPid && bounds && x >= bounds.x && y >= bounds.y &&
          x < bounds.x + bounds.width && y < bounds.y + bounds.height)) {
          throw new Error('Click coordinates are outside the target app windows. Inspect fresh coordinates.')
        }
        results.push(await adapter.click({ x, y, targetPid, signal }))
      } else if (action.action === 'type') {
        results.push(await adapter.typeText({ text: action.text, targetPid, signal }))
      } else {
        results.push(await adapter.hotkey({ keys: action.keys, targetPid, signal }))
      }
    }
    signal.throwIfAborted()
    if (input.inspect_after === true) {
      const current = await adapter.getWindows({ app, signal })
      if (!current.some((window) => window.pid === targetPid && window.focused)) {
        throw new Error(`"${app}" lost focus before inspection. Inspect the current window before continuing.`)
      }
      const ui = await adapter.uiTree({ app, maxDepth: 5, maxNodes: 55, signal })
      return JSON.stringify({ app, actionsCompleted: results.length, results, ui })
    }
    return JSON.stringify({ app, actionsCompleted: results.length, results })
  } catch (error) {
    signal.throwIfAborted()
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Desktop batch stopped after ${results.length}/${actions.length} actions. Prior inputs may already have changed the UI. ${message}`, { cause: error })
  }
}
