import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MODEL_PREFERENCES_KEY,
  loadModelPreferences,
  parseModelPreferences,
  persistModelPreferences,
  resolveFavoriteModels,
} from '../src/lib/modelPreferences.ts'

function storageFixture() {
  const values = new Map()
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
}

const models = [
  { id: 'aliyun/qwen', category: 'aliyun' },
  { id: 'kimi/k3.1-pro', category: 'kimi' },
  { id: 'deepseek/chat', category: 'deepseek' },
]

test('model preferences default safely when storage is missing or malformed', () => {
  assert.deepEqual(loadModelPreferences(storageFixture()), { selectedModelId: '', favoriteModelIds: null })
  for (const raw of ['', '{bad json', 'null', '[]', '{"selectedModelId":1,"favoriteModelIds":{}}']) {
    assert.deepEqual(parseModelPreferences(raw), { selectedModelId: '', favoriteModelIds: null })
  }
  assert.deepEqual(
    parseModelPreferences('{"selectedModelId":"kimi/k3.1-pro","favoriteModelIds":["kimi/k3.1-pro","kimi/k3.1-pro",7,""]}'),
    { selectedModelId: 'kimi/k3.1-pro', favoriteModelIds: ['kimi/k3.1-pro'] },
  )
})

test('the last selected model and custom favorites survive a reload', () => {
  const storage = storageFixture()
  persistModelPreferences({ selectedModelId: 'kimi/k3.1-pro' }, storage)
  persistModelPreferences({ favoriteModelIds: ['kimi/k3.1-pro', 'aliyun/qwen'] }, storage)

  assert.equal(storage.values.has(MODEL_PREFERENCES_KEY), true)
  assert.deepEqual(loadModelPreferences(storage), {
    selectedModelId: 'kimi/k3.1-pro',
    favoriteModelIds: ['kimi/k3.1-pro', 'aliyun/qwen'],
  })
  assert.deepEqual(
    resolveFavoriteModels(models, 'kimi/k3.1-pro', loadModelPreferences(storage).favoriteModelIds),
    ['kimi/k3.1-pro', 'aliyun/qwen'],
  )
})

test('an intentionally empty favorite list stays empty after reload', () => {
  const storage = storageFixture()
  persistModelPreferences({ selectedModelId: 'kimi/k3.1-pro', favoriteModelIds: [] }, storage)
  const restored = loadModelPreferences(storage)
  assert.deepEqual(restored.favoriteModelIds, [])
  assert.deepEqual(resolveFavoriteModels(models, restored.selectedModelId, restored.favoriteModelIds), [])
})

test('default favorites are only generated before favorites have been saved', () => {
  assert.deepEqual(
    resolveFavoriteModels(models, 'kimi/k3.1-pro', null),
    ['kimi/k3.1-pro', 'deepseek/chat'],
  )
  assert.deepEqual(
    resolveFavoriteModels(models, 'kimi/k3.1-pro', ['kimi/k3.1-pro', 'missing/model', 'kimi/k3.1-pro']),
    ['kimi/k3.1-pro'],
  )
})

test('storage failures do not break in-memory model controls', () => {
  const storage = {
    getItem: () => { throw new Error('denied') },
    setItem: () => { throw new Error('denied') },
  }
  assert.deepEqual(loadModelPreferences(storage), { selectedModelId: '', favoriteModelIds: null })
  assert.doesNotThrow(() => persistModelPreferences({ selectedModelId: 'kimi/k3.1-pro' }, storage))
})
