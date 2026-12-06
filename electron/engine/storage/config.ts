import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ConfigSnapshot, ModelInfo, ModelRef, ProviderInfo } from '../contracts.js'
import { endpoint } from '../core/provider.js'
import type { ProviderConnection } from '../core/provider.js'
import { EngineError } from '../core/errors.js'
import { missing, readJSON, serialQueue, writeJSON } from './files.js'

interface ModelConfig {
  name?: string
  modelID?: string
  context?: number
  tools?: boolean
  images?: boolean
  variants?: Record<string, { label?: string }>
}

interface StoredProvider {
  name?: string
  apiKey?: string
  settings: Omit<ProviderConnection, 'apiKey'>
  models?: Record<string, ModelConfig>
}

interface Config {
  providers?: Record<string, StoredProvider>
  preferences?: Record<string, unknown>
  mcp?: unknown
  skills?: unknown
}

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function safeKey(key: string) {
  return !['__proto__', 'constructor', 'prototype'].includes(key)
}

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 20) throw new Error('Configuration is nested too deeply.')
  if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1))
  if (!object(value)) return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => safeKey(key)).map(([key, item]) => [
    key, sanitize(item, depth + 1),
  ]))
}

function redact(data: Config): Record<string, unknown> {
  return {
    preferences: data.preferences, skills: data.skills,
    providers: Object.fromEntries(Object.entries(data.providers ?? {}).map(([id, provider]) => [
      id, {
        name: provider.name,
        settings: { baseURL: provider.settings?.baseURL, reasoning: provider.settings?.reasoning },
        models: provider.models,
        hasApiKey: Boolean(provider.apiKey),
      },
    ])),
  }
}

export class ConfigStore {
  readonly path: string
  readonly #queue = serialQueue()

  constructor(directory: string) {
    this.path = path.join(directory, 'config.json')
  }

  async #read() {
    return await readJSON<Config>(this.path) ?? {}
  }

  async legacyMcp() {
    return (await this.#read()).mcp
  }

  async read(): Promise<ConfigSnapshot> {
    return { path: this.path, data: redact(await this.#read()) }
  }

  ensureFile() {
    return this.#queue(async () => {
      try {
        await stat(this.path)
      } catch (error) {
        if (!missing(error)) throw error
        await writeJSON(this.path, {})
      }
      return this.path
    })
  }

  async ensureDirectory() {
    const directory = path.dirname(this.path)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    return directory
  }

  update(input: Record<string, unknown>): Promise<ConfigSnapshot> {
    return this.#queue(async () => {
      if (!object(input) || JSON.stringify(input).length > 1024 * 1024) throw new Error('Invalid configuration patch.')
      const patch = sanitize(input) as Record<string, unknown>
      if (Object.keys(patch).some((key) => !['providers', 'preferences'].includes(key))) {
        throw new Error('Unknown Z Engine configuration key.')
      }
      const data = await this.#read()
      if ('providers' in patch) {
        if (!object(patch.providers)) throw new Error('Invalid providers configuration.')
        data.providers ??= {}
        for (const [id, value] of Object.entries(patch.providers)) {
          if (!/^[\w-]{1,100}$/.test(id) || !safeKey(id)) throw new Error('Invalid provider identifier.')
          if (value === null) { delete data.providers[id]; continue }
          if (!object(value)) throw new Error('Invalid provider configuration.')
          const old = data.providers[id]
          const settings = { ...old?.settings, ...(object(value.settings) ? value.settings : {}) } as StoredProvider['settings']
          if (typeof settings.baseURL !== 'string') throw new Error('Provider Base URL is required.')
          const target = endpoint(settings.baseURL, 'chat/completions')
          const same = old?.settings?.baseURL && endpoint(old.settings.baseURL, 'chat/completions').href === target.href
          const apiKey = typeof value.apiKey === 'string' ? value.apiKey.trim() : same ? old.apiKey : undefined
          if (value.models !== undefined && !object(value.models)) throw new Error('Invalid model configuration.')
          data.providers[id] = {
            name: typeof value.name === 'string' ? value.name.trim() : old?.name ?? id,
            settings: { baseURL: settings.baseURL.trim(), reasoning: settings.reasoning },
            models: (value.models as StoredProvider['models']) ?? old?.models,
            apiKey,
          }
        }
      }
      if (object(patch.preferences)) data.preferences = { ...data.preferences, ...patch.preferences }
      await writeJSON(this.path, data)
      return { path: this.path, data: redact(data) }
    })
  }

  async disabledSkills() {
    const { skills } = await this.#read()
    const disabled = object(skills) ? skills.disabled : undefined
    return new Set(Array.isArray(disabled) ? disabled.filter((id): id is string => typeof id === 'string') : [])
  }

  setSkillEnabled(id: string, enabled: boolean) {
    return this.#queue(async () => {
      const data = await this.#read()
      const settings = object(data.skills) ? data.skills : {}
      const disabled = new Set(Array.isArray(settings.disabled)
        ? settings.disabled.filter((item): item is string => typeof item === 'string') : [])
      if (enabled) disabled.delete(id)
      else disabled.add(id)
      data.skills = { ...settings, disabled: [...disabled] }
      await writeJSON(this.path, data)
    })
  }

  async connection(providerId: string): Promise<ProviderConnection | undefined> {
    const { providers } = await this.#read()
    const provider = providers && Object.hasOwn(providers, providerId) ? providers[providerId] : undefined
    if (!provider?.settings?.baseURL) return undefined
    return { ...provider.settings, apiKey: provider.apiKey }
  }

  async catalog() {
    const data = await this.#read()
    const models: ModelInfo[] = []
    const providers: ProviderInfo[] = []
    for (const [providerID, provider] of Object.entries(data.providers ?? {})) {
      if (!provider?.settings?.baseURL) continue
      providers.push({ id: providerID, name: provider.name || providerID })
      for (const [id, metadata] of Object.entries(provider.models ?? {})) {
        const modelID = metadata?.modelID || id
        models.push({
          id: modelID,
          modelID,
          providerID,
          name: metadata?.name || modelID,
          type: 'chat',
          capabilities: { tools: metadata?.tools !== false, input: metadata?.images ? ['text', 'image'] : ['text'] },
          limit: metadata?.context ? { context: metadata.context } : undefined,
          variants: metadata?.variants ?? { default: {}, none: {}, low: {}, medium: {}, high: {} },
          defaultVariant: 'default',
        })
      }
    }
    const defaultModel = models.find((item) => `${item.providerID}/${item.id}` === data.preferences?.defaultModelId) ?? null
    return { providers, models, defaultModel }
  }

  async model(ref: ModelRef) {
    const { models } = await this.catalog()
    const connection = await this.connection(ref?.providerID)
    const model = models.find((item) => item.providerID === ref?.providerID && item.id === ref?.id)
    if (!connection || !model) throw new EngineError('missing-model', '请选择已配置的模型。', 'Choose a configured model.')
    return { model, connection }
  }

  async maxRounds() {
    const raw = (await this.#read()).preferences?.maxRounds
    return typeof raw === 'number' && Number.isInteger(raw) ? Math.max(1, Math.min(raw, 100)) : 25
  }
}
