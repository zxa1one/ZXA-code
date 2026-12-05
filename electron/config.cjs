const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { applyEdits, modify, parse } = require('jsonc-parser')

const ALLOWED_TOP_LEVEL_KEYS = new Set(['providers', 'mcp', 'skills'])
const REPLACE_KEYS = new Set(['models', 'mcp', 'skills'])
const FORMAT_OPTIONS = { insertSpaces: true, tabSize: 2 }

function getConfigPaths() {
  const directory =
    process.env.OPENCODE_CONFIG_DIR || path.join(os.homedir(), '.config', 'opencode')
  const file =
    process.env.ZCODE_OPENCODE_CONFIG_FILE ||
    process.env.OPENCODE_CONFIG_FILE ||
    path.join(directory, 'opencode.json')
  return { directory, file }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize)
  if (!isPlainObject(value)) return value
  const result = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    result[key] = sanitize(item)
  }
  return result
}

function deepMerge(base, patch) {
  if (!isPlainObject(base) || !isPlainObject(patch)) return sanitize(patch)
  const result = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (!REPLACE_KEYS.has(key) && isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], value)
    } else {
      result[key] = sanitize(value)
    }
  }
  return result
}

async function readConfig() {
  const { file } = getConfigPaths()
  let text = ''
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  let data = {}
  if (text.trim()) {
    const errors = []
    data = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
    if (errors.length > 0) {
      const firstError = errors[0]
      throw new Error(`OpenCode config JSONC parse error near offset ${firstError.offset}`)
    }
  }

  return {
    path: file,
    data: isPlainObject(data) ? data : {},
    content: text,
  }
}

async function updateConfig(patch) {
  if (!isPlainObject(patch)) throw new Error('Config patch must be an object')

  const keys = Object.keys(patch)
  if (keys.length === 0) throw new Error('Config patch is empty')
  for (const key of keys) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      throw new Error(`Config key "${key}" is not allowed through the Z code bridge`)
    }
  }

  const { file } = getConfigPaths()
  const current = await readConfig()
  const merged = deepMerge(current.data, patch)

  let text = current.content.trim()
    ? current.content
    : `${JSON.stringify({ $schema: 'https://opencode.ai/config.json' }, null, 2)}\n`

  for (const key of keys) {
    const edits = modify(text, [key], merged[key], { formattingOptions: FORMAT_OPTIONS })
    text = applyEdits(text, edits)
  }

  await fs.mkdir(path.dirname(file), { recursive: true })
  const tempFile = `${file}.tmp-${process.pid}`
  await fs.writeFile(tempFile, text, { encoding: 'utf8', mode: 0o600 })
  await fs.rename(tempFile, file)
  await fs.chmod(file, 0o600)

  const updated = await readConfig()
  return { path: file, data: updated.data }
}

module.exports = {
  getConfigPaths,
  readConfig,
  updateConfig,
}