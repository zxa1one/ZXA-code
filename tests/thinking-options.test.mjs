import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeThinkingOptions, resolveThinkingForModel, thinkingLabel } from '../src/lib/thinkingOptions.ts'
import { loadModelPreferences, persistModelPreferences } from '../src/lib/modelPreferences.ts'

const options = (...ids) => ids.map((id) => ({ id, label: `provider:${id}` }))
const levels = ['low', 'medium', 'high', 'xhigh', 'max']

test('reasoning models expose five ordered levels and preserve optional Off and Default', () => {
  for (const provider of ['openai', 'anthropic', 'aliyun', 'custom']) {
    const result = normalizeThinkingOptions(provider, options('max', 'high', 'ultra', 'xhigh', 'none', 'default', 'high'))
    assert.deepEqual(result.map(({ id }) => id), ['none', 'default', ...levels])
    assert.deepEqual(result.map((o) => thinkingLabel(o, 'zh-CN')), ['关闭', '默认', '低', '中', '高', '极高', 'MAX'])
    assert.deepEqual(result.map((o) => thinkingLabel(o, 'en-US')), ['Off', 'Default', 'Low', 'Medium', 'High', 'Extra High', 'MAX'])
    assert.deepEqual(normalizeThinkingOptions(provider, options('high')).map(({ id }) => id), levels)
    assert.deepEqual(normalizeThinkingOptions(provider, []), [])
  }
})

test('reasoning defaults, model overrides, and the last selected level are stable across reload', () => {
  const id = 'openai/gpt-test'
  const model = { id, defaultThinkingId: 'high', thinkingOptions: normalizeThinkingOptions('openai', options('high', 'default')) }
  assert.equal(resolveThinkingForModel(model, {}), 'high')
  assert.equal(resolveThinkingForModel(model, { defaultThinkingId: 'xhigh' }), 'xhigh')
  assert.equal(resolveThinkingForModel(model, { defaultThinkingId: 'xhigh', modelThinkingOverrides: { [id]: 'max' } }), 'max')
  assert.equal(resolveThinkingForModel(model, { defaultThinkingId: 'default', modelThinkingOverrides: { [id]: 'ultra' } }), 'default')
  const disk = new Map()
  const storage = { getItem: (key) => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, value) }
  for (const level of ['xhigh', 'max']) {
    persistModelPreferences({ selectedModelId: id, selectedThinkingLevel: level }, storage)
    persistModelPreferences({ favoriteModelIds: [] }, storage)
    assert.deepEqual(loadModelPreferences(storage), { selectedModelId: id, selectedThinkingLevel: level, favoriteModelIds: [] })
  }
})
