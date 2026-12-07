export type ZxaExtensionPermission =
  | 'workspace:read'
  | 'tools:register'
  | 'ui:settings-panel'
  | 'events:subscribe'

export interface ZxaToolDefinition {
  name: string
  description: string
  parameters?: Record<string, unknown>
}

export interface ZxaExtensionManifest {
  id: string
  name: string
  version: string
  author: string
  description?: string
  main: string
  engines: {
    zEngine: string
  }
  permissions: ZxaExtensionPermission[]
  contributes?: {
    tools?: ZxaToolDefinition[]
    settingsPanel?: {
      title: string
      description?: string
    }
  }
}

export interface ZxaPluginContext {
  readonly extensionId: string
  readonly permissions: readonly ZxaExtensionPermission[]
  log(message: string): void
  workspace: {
    listFiles(relativePath?: string, depth?: number): Promise<string>
    readFile(relativePath: string, startLine?: number, endLine?: number): Promise<string>
  }
}

export interface ZxaExtensionModule {
  executeTool(
    toolName: string,
    args: Record<string, unknown>,
    ctx: ZxaPluginContext,
  ): Promise<string | Record<string, unknown>> | string | Record<string, unknown>
}

export function defineExtension(module: ZxaExtensionModule): ZxaExtensionModule
