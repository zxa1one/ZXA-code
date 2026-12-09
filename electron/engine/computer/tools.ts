import type { PermissionAction, PermissionMode } from '../contracts.js'
import type { ToolSchema } from '../core/provider.js'
import type { ComputerToolName } from '../core/permissions.js'
import { computerReadOnlyTools } from '../core/permissions.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import { computerBatchAvailable, computerBatchSchema, runComputerBatch } from './batch.js'
import type { ComputerUseController } from './controller.js'
import type { ComputerCapability, ComputerUseConfig } from './types.js'

const num = { type: 'number' }
const int = { type: 'integer' }
const str = { type: 'string' }

export const computerToolSchemaMap: Record<ComputerToolName, ToolSchema['function']> = {
  computer_batch: computerBatchSchema,
  computer_screenshot: {
    name: 'computer_screenshot',
    description: 'Capture an authorized screenshot (optional region). Use computer_ui_tree to get actionable controls, coordinates and text, especially when the current model cannot see images.',
    parameters: {
      type: 'object',
      properties: {
        x: int,
        y: int,
        width: int,
        height: int,
      },
      additionalProperties: false,
    },
  },
  computer_click: {
    name: 'computer_click',
    description: 'Click the mouse at screen coordinates (x, y).',
    parameters: {
      type: 'object',
      properties: {
        x: num,
        y: num,
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        double: { type: 'boolean' },
      },
      required: ['x', 'y'],
      additionalProperties: false,
    },
  },
  computer_move: {
    name: 'computer_move',
    description: 'Move the mouse cursor to screen coordinates (x, y).',
    parameters: {
      type: 'object',
      properties: { x: num, y: num },
      required: ['x', 'y'],
      additionalProperties: false,
    },
  },
  computer_scroll: {
    name: 'computer_scroll',
    description: 'Scroll the mouse wheel vertically/horizontally, optionally at (x, y).',
    parameters: {
      type: 'object',
      properties: { x: num, y: num, delta_x: num, delta_y: num },
      required: ['delta_y'],
      additionalProperties: false,
    },
  },
  computer_drag: {
    name: 'computer_drag',
    description: 'Drag the mouse from (from_x, from_y) to (to_x, to_y).',
    parameters: {
      type: 'object',
      properties: { from_x: num, from_y: num, to_x: num, to_y: num },
      required: ['from_x', 'from_y', 'to_x', 'to_y'],
      additionalProperties: false,
    },
  },
  computer_type: {
    name: 'computer_type',
    description: 'Type plain text into the currently focused UI element.',
    parameters: {
      type: 'object',
      properties: { text: str },
      required: ['text'],
      additionalProperties: false,
    },
  },
  computer_hotkey: {
    name: 'computer_hotkey',
    description: 'Send a keyboard shortcut such as ["cmd", "c"] or ["ctrl", "s"].',
    parameters: {
      type: 'object',
      properties: { keys: { type: 'array', items: str, minItems: 1, maxItems: 5 } },
      required: ['keys'],
      additionalProperties: false,
    },
  },
  computer_get_windows: {
    name: 'computer_get_windows',
    description: 'List visible desktop application windows with title, PID, and bounds.',
    parameters: {
      type: 'object',
      properties: { app: str },
      additionalProperties: false,
    },
  },
  computer_focus_window: {
    name: 'computer_focus_window',
    description: 'Bring a local application window to the foreground.',
    parameters: {
      type: 'object',
      properties: { app: str, title: str },
      required: ['app'],
      additionalProperties: false,
    },
  },
  computer_launch_app: {
    name: 'computer_launch_app',
    description: 'Launch a local desktop application by name or executable path.',
    parameters: {
      type: 'object',
      properties: { app: str, args: { type: 'array', items: str } },
      required: ['app'],
      additionalProperties: false,
    },
  },
  computer_ui_tree: {
    name: 'computer_ui_tree',
    description: 'Inspect the frontmost or named app for accessibility controls, labels, displayed values and screen bounds. Inspect once, then use computer_batch for known consecutive inputs when available. Works without vision.',
    parameters: {
      type: 'object',
      properties: { app: str, max_depth: int, max_nodes: int },
      additionalProperties: false,
    },
  },
  computer_browser: {
    name: 'computer_browser',
    description: 'Perform controlled browser actions: list_tabs, get_active_tab, or open_url (http/https only).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list_tabs', 'get_active_tab', 'open_url'] },
        url: str,
        browser: str,
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  computer_process_list: {
    name: 'computer_process_list',
    description: 'List running local OS processes with optional name filter.',
    parameters: {
      type: 'object',
      properties: { filter: str, limit: int },
      additionalProperties: false,
    },
  },
}

export function isComputerTool(name: string): name is ComputerToolName {
  return Object.hasOwn(computerToolSchemaMap, name)
}

export function computerToolPermissionAction(name: ComputerToolName): PermissionAction {
  switch (name) {
    case 'computer_screenshot': return 'computer:screenshot'
    case 'computer_batch':
    case 'computer_click':
    case 'computer_move':
    case 'computer_scroll':
    case 'computer_drag':
    case 'computer_type':
    case 'computer_hotkey':
      return 'computer:input'
    case 'computer_get_windows':
    case 'computer_focus_window':
    case 'computer_ui_tree':
      return 'computer:window'
    case 'computer_launch_app':
      return 'computer:app'
    case 'computer_browser':
      return 'computer:browser'
    case 'computer_process_list':
      return 'computer:process'
  }
}

export function computerToolCapability(name: ComputerToolName): ComputerCapability {
  switch (name) {
    case 'computer_screenshot': return 'screen'
    case 'computer_batch':
    case 'computer_click':
    case 'computer_move':
    case 'computer_scroll':
    case 'computer_drag':
    case 'computer_type':
    case 'computer_hotkey':
    case 'computer_ui_tree':
      return 'accessibility'
    case 'computer_get_windows':
    case 'computer_focus_window':
    case 'computer_launch_app':
    case 'computer_process_list':
      return 'apps'
    case 'computer_browser':
      return 'browser'
  }
}

export function computerToolSchemas(mode: PermissionMode, config?: ComputerUseConfig, modelSupportsVision = true): ToolSchema[] {
  if (!config?.enabled) return []
  const names = mode === 'plan'
    ? ([...computerReadOnlyTools] as ComputerToolName[])
    : (Object.keys(computerToolSchemaMap) as ComputerToolName[])
  return names
    .filter((name) => (name !== 'computer_batch' || computerBatchAvailable(mode, config)) &&
      (name !== 'computer_screenshot' || modelSupportsVision))
    .filter((name) => config.capabilities[computerToolCapability(name)])
    .map((name) => ({ type: 'function', function: computerToolSchemaMap[name] }))
}

function asNumber(input: Record<string, unknown>, key: string): number {
  const v = input[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Parameter "${key}" must be a finite number.`)
  return v
}

function asString(input: Record<string, unknown>, key: string): string {
  const v = input[key]
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Parameter "${key}" must be a non-empty string.`)
  return v
}

export async function executeComputerTool(
  name: ComputerToolName,
  input: Record<string, unknown>,
  options: {
    controller: ComputerUseController
    sessionId: string
    signal: AbortSignal
    modelSupportsVision?: boolean
    confirmUpload?: (summary: string) => Promise<void>
  },
): Promise<{ output: string }> {
  const capability = computerToolCapability(name)
  const summary = `${name}(${JSON.stringify(input).slice(0, 140)})`
  const raw = await options.controller.runGuarded(
    { tool: name, capability, summary, sessionId: options.sessionId, signal: options.signal },
    async (adapter, signal) => {
      switch (name) {
        case 'computer_batch':
          options.controller.assertCapability('apps')
          return runComputerBatch(input, adapter, signal)
        case 'computer_screenshot': {
          if (options.modelSupportsVision === false) {
            return JSON.stringify({
              supported: false,
              reason: 'The active model does not support image/vision input. Do not fabricate visual observations; use computer_ui_tree or computer_get_windows for structured UI inspection instead.',
            })
          }
          const cfg = options.controller.config()
          if (cfg.confirmScreenshotUpload && options.confirmUpload) {
            await options.confirmUpload(
              `Authorize sending screenshot to external model${cfg.redactionRegions.length ? ` (${cfg.redactionRegions.length} sensitive region(s) redacted)` : ''}`,
            )
          }
          const hasRegion =
            typeof input.x === 'number' && typeof input.y === 'number' &&
            typeof input.width === 'number' && typeof input.height === 'number'
          const outputPath = await options.controller.nextScreenshotPath()
          const shot = await adapter.screenshot({
            outputPath,
            region: hasRegion
              ? { x: input.x as number, y: input.y as number, width: input.width as number, height: input.height as number }
              : undefined,
            redactionRegions: cfg.redactionRegions,
            signal,
          })
          return JSON.stringify({
            filePath: shot.filePath,
            mimeType: shot.mimeType,
            width: shot.width,
            height: shot.height,
            redactedRegions: shot.redactedCount,
            bytes: shot.base64 ? Buffer.byteLength(shot.base64, 'base64') : 0,
          })
        }
        case 'computer_click':
          return adapter.click({
            x: asNumber(input, 'x'),
            y: asNumber(input, 'y'),
            button: input.button === 'right' || input.button === 'middle' ? input.button : 'left',
            double: input.double === true,
            signal,
          })
        case 'computer_move':
          return adapter.move({ x: asNumber(input, 'x'), y: asNumber(input, 'y'), signal })
        case 'computer_scroll':
          return adapter.scroll({
            x: typeof input.x === 'number' ? input.x : undefined,
            y: typeof input.y === 'number' ? input.y : undefined,
            deltaX: typeof input.delta_x === 'number' ? input.delta_x : 0,
            deltaY: asNumber(input, 'delta_y'),
            signal,
          })
        case 'computer_drag':
          return adapter.drag({
            fromX: asNumber(input, 'from_x'),
            fromY: asNumber(input, 'from_y'),
            toX: asNumber(input, 'to_x'),
            toY: asNumber(input, 'to_y'),
            signal,
          })
        case 'computer_type':
          return adapter.typeText({ text: asString(input, 'text'), signal })
        case 'computer_hotkey': {
          if (!Array.isArray(input.keys) || !input.keys.length || input.keys.some((k) => typeof k !== 'string')) {
            throw new Error('Parameter "keys" must be a non-empty array of strings.')
          }
          return adapter.hotkey({ keys: input.keys as string[], signal })
        }
        case 'computer_get_windows':
          return JSON.stringify(await adapter.getWindows({ app: typeof input.app === 'string' ? input.app : undefined, signal }), null, 2)
        case 'computer_focus_window':
          return adapter.focusWindow({
            app: asString(input, 'app'),
            title: typeof input.title === 'string' ? input.title : undefined,
            signal,
          })
        case 'computer_launch_app':
          return adapter.launchApp({
            app: asString(input, 'app'),
            args: Array.isArray(input.args) ? input.args.filter((a): a is string => typeof a === 'string') : [],
            signal,
          })
        case 'computer_ui_tree':
          return JSON.stringify(
            await adapter.uiTree({
              app: typeof input.app === 'string' ? input.app : undefined,
              maxDepth: typeof input.max_depth === 'number' ? input.max_depth : 3,
              maxNodes: typeof input.max_nodes === 'number' ? input.max_nodes : 80,
              signal,
            }),
          )
        case 'computer_browser': {
          const action = input.action
          if (action !== 'list_tabs' && action !== 'get_active_tab' && action !== 'open_url') {
            throw new Error('Parameter "action" must be list_tabs, get_active_tab, or open_url.')
          }
          return adapter.browser({
            action,
            url: typeof input.url === 'string' ? input.url : undefined,
            browser: typeof input.browser === 'string' ? input.browser : undefined,
            signal,
          })
        }
        case 'computer_process_list':
          return JSON.stringify(
            await adapter.processList({
              filter: typeof input.filter === 'string' ? input.filter : undefined,
              limit: typeof input.limit === 'number' ? input.limit : 50,
              signal,
            }),
            null,
            2,
          )
      }
    },
  )
  const sanitized = sanitizeToolOutput('computer-output', name, raw)
  return { output: sanitized.content }
}
