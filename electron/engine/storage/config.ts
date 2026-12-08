import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ConfigSnapshot, ModelInfo, ModelRef, ProviderInfo } from '../contracts.js'
import { endpoint } from '../core/provider.js'
import type { ProviderConnection } from '../core/provider.js'
import { EngineError } from '../core/errors.js'
import { normalizeRequestBudget } from '../core/request-budget.js'
import { credentialUnavailable } from './credentials.js'
import type { CredentialVault } from './credentials.js'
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
  apiKey?: string // v1 legacy input, migrated before use.
  credential?: { version: 1; ciphertext: string }
  settings: Omit<ProviderConnection, 'apiKey'>
  models?: Record<string, ModelConfig>
}

interface Config {
  providers?: Record<string, StoredProvider>
  webSearch?: { credential: { version: 1; ciphertext: string } }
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
    webSearch: { hasApiKey: Boolean(data.webSearch?.credential) },
    providers: Object.fromEntries(Object.entries(data.providers ?? {}).map(([id, provider]) => [
      id, {
        name: provider.name,
        settings: { baseURL: provider.settings?.baseURL, reasoning: provider.settings?.reasoning, protocol: provider.settings?.protocol },
        models: provider.models,
        hasApiKey: Boolean(provider.credential || provider.apiKey),
      },
    ])),
  }
}

export class ConfigStore {
  readonly path: string
  readonly #queue = serialQueue()

  constructor(directory: string, private readonly vault?: CredentialVault) {
    this.path = path.join(directory, 'config.json')
  }

  async #read() {
    return await readJSON<Config>(this.path) ?? {}
  }

  async #seal(id: string, baseURL: string, key: string) {
    try {
      if (!this.vault) throw credentialUnavailable()
      const material = JSON.stringify([id, endpoint(baseURL, 'chat/completions').href, key])
      const ciphertext = await this.vault.seal(material)
      if (!ciphertext || await this.vault.open(ciphertext) !== material) throw credentialUnavailable()
      return { version: 1 as const, ciphertext }
    } catch {
      throw credentialUnavailable()
    }
  }

  async #encryptLegacy(data: Config) {
    let changed = false
    for (const [id, provider] of Object.entries(data.providers ?? {})) {
      if (!Object.hasOwn(provider, 'apiKey')) continue
      if (!provider.credential && provider.apiKey?.trim()) {
        provider.credential = await this.#seal(id, provider.settings.baseURL, provider.apiKey.trim())
      }
      delete provider.apiKey
      changed = true
    }
    return changed
  }

  migrateCredentials() {
    return this.#queue(async () => {
      const data = await this.#read()
      if (await this.#encryptLegacy(data)) await writeJSON(this.path, data)
    })
  }

  async webSearchKey(): Promise<string | undefined> {
    const credential = (await this.#read()).webSearch?.credential
    if (!this.vault || credential?.version !== 1) return
    try {
      const [purpose, key] = JSON.parse(await this.vault.open(credential.ciphertext)) as unknown[]
      if (purpose === 'brave-web-search' && typeof key === 'string' && /^[\x21-\x7e]{6,512}$/.test(key)) return key
    } catch { /* Unavailable credentials fall back to keyless search. */ }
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
      if (Object.keys(patch).some((key) => !['providers', 'preferences', 'webSearch'].includes(key))) {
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
          if (settings.protocol !== undefined && !['auto', 'chat-completions', 'responses'].includes(settings.protocol)) {
            throw new Error('Invalid provider transport protocol.')
          }
          const target = endpoint(settings.baseURL, 'chat/completions')
          const same = old?.settings?.baseURL && endpoint(old.settings.baseURL, 'chat/completions').href === target.href
          const key = typeof value.apiKey === 'string' ? value.apiKey.trim() : undefined
          const credential = key !== undefined
            ? key ? await this.#seal(id, settings.baseURL, key) : undefined
            : same ? old.credential : undefined
          if (value.models !== undefined && !object(value.models)) throw new Error('Invalid model configuration.')
          data.providers[id] = {
            name: typeof value.name === 'string' ? value.name.trim() : old?.name ?? id,
            settings: { baseURL: settings.baseURL.trim(), reasoning: settings.reasoning, protocol: settings.protocol },
            models: (value.models as StoredProvider['models']) ?? old?.models,
            credential,
            ...(key === undefined && same && old.apiKey ? { apiKey: old.apiKey } : {}),
          }
        }
      }
      if (object(patch.preferences)) data.preferences = { ...data.preferences, ...patch.preferences }
      if ('webSearch' in patch) {
        if (patch.webSearch === null) delete data.webSearch
        else {
          const key = object(patch.webSearch) && typeof patch.webSearch.apiKey === 'string' ? patch.webSearch.apiKey.trim() : ''
          if (!/^[\x21-\x7e]{6,512}$/.test(key)) throw new Error('Invalid Brave Search API key.')
          try {
            if (!this.vault) throw credentialUnavailable()
            const material = JSON.stringify(['brave-web-search', key])
            const ciphertext = await this.vault.seal(material)
            if (!ciphertext || await this.vault.open(ciphertext) !== material) throw credentialUnavailable()
            data.webSearch = { credential: { version: 1, ciphertext } }
          } catch { throw credentialUnavailable() }
        }
      }
      await this.#encryptLegacy(data)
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
      await this.#encryptLegacy(data)
      await writeJSON(this.path, data)
    })
  }

  async connection(providerId: string): Promise<ProviderConnection | undefined> {
    const readProvider = async () => {
      const { providers } = await this.#read()
      return providers && Object.hasOwn(providers, providerId) ? providers[providerId] : undefined
    }
    let provider = await readProvider()
    if (provider && Object.hasOwn(provider, 'apiKey')) {
      await this.migrateCredentials()
      provider = await readProvider()
    }
    if (!provider?.settings?.baseURL) return undefined
    if (!provider.credential) return { ...provider.settings }
    try {
      if (provider.credential.version !== 1 || !this.vault) throw credentialUnavailable()
      const [id, target, key] = JSON.parse(await this.vault.open(provider.credential.ciphertext))
      const base = new URL(provider.settings.baseURL)
      const canonical = endpoint(base.href, 'chat/completions').href
      // Previous versions did not recognize bare OpenAI URLs or the Responses suffix.
      base.pathname = base.pathname.replace(/\/+$/, '').replace(/\/(?:models|chat\/completions)$/i, '') + '/chat/completions'
      if (id !== providerId || (target !== canonical && target !== base.href) ||
          typeof key !== 'string' || !key) throw credentialUnavailable()
      return { ...provider.settings, apiKey: key }
    } catch {
      throw credentialUnavailable()
    }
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
    return normalizeRequestBudget((await this.#read()).preferences?.maxRounds)
  }
}
