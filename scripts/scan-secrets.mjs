import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

const ROOT = process.cwd()
const IGNORED = new Set(['.git', 'node_modules', 'dist', 'dist-electron', 'release', 'tests'])
const PATTERNS = [
  { name: 'private-key', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: 'github-pat', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'github-token', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'openai-key', regex: /\bsk-(?:proj-|ant-|live-)[A-Za-z0-9_-]{20,}\b/ },
  { name: 'aws-key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
]

const findings = []

async function scan(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (IGNORED.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await scan(full)
      continue
    }
    if (!entry.isFile()) continue
    if (!/\.(?:ts|tsx|js|jsx|mjs|cjs|json|yml|yaml|md|env)$/i.test(entry.name)) continue
    if (entry.name === 'package-lock.json') continue
    const content = await readFile(full, 'utf8').catch(() => '')
    for (const { name, regex } of PATTERNS) {
      if (regex.test(content)) {
        findings.push({ file: path.relative(ROOT, full), rule: name })
      }
    }
  }
}

await scan(ROOT)
if (findings.length > 0) {
  console.error('Potential secret leaks detected:')
  for (const item of findings) {
    console.error(`  - [${item.rule}] ${item.file}`)
  }
  process.exit(1)
}
console.log('Secret scan passed: 0 leaks detected.')
