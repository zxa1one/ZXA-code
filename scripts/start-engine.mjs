#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

function readEnvFile(file) {
  if (!existsSync(file)) return {}
  const env = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match) continue
    env[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
  }
  return env
}

const fileEnv = readEnvFile(path.join(process.cwd(), '.env.local'))
const configuredUrl =
  process.env.OPENCODE_SERVER_URL ??
  fileEnv.OPENCODE_SERVER_URL ??
  'http://127.0.0.1:4096'
const password =
  process.env.OPENCODE_SERVER_PASSWORD ??
  fileEnv.OPENCODE_SERVER_PASSWORD ??
  'opencode-local'
const port = process.env.OPENCODE_PORT || new URL(configuredUrl).port || '4096'

const candidates = [
  process.env.OPENCODE_BIN,
  '/Applications/OpenCode.app/Contents/Resources/opencode-cli',
  path.join(
    homedir(),
    'Library/Application Support/ai.opencode.desktop/cli/2.4.4-arm64/opencode-cli',
  ),
  'opencode',
].filter(Boolean)

const binary = candidates.find(
  (candidate) => candidate === 'opencode' || existsSync(candidate),
)

if (!binary) {
  console.error('Unable to find the OpenCode CLI. Set OPENCODE_BIN and retry.')
  process.exit(1)
}

console.log(`Starting OpenCode engine on 127.0.0.1:${port} …`)
console.log('The Vite proxy will use OPENCODE_SERVER_PASSWORD from .env.local.')

const child = spawn(
  binary,
  ['serve', '--hostname', '127.0.0.1', '--port', String(port)],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      OPENCODE_SERVER_PASSWORD: password,
    },
  },
)

child.on('error', (error) => {
  console.error(error.message)
  process.exit(1)
})
child.on('exit', (code) => process.exit(code ?? 0))

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}