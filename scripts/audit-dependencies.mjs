import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

const exceptions = JSON.parse(await readFile(new URL('../docs/v6.2.0/dependency-exceptions.json', import.meta.url), 'utf8'))
const npm = process.env.npm_execpath
if (!npm) throw new Error('Run this check with npm run audit:dependencies.')

function audit(args) {
  const result = spawnSync(process.execPath, [npm, 'audit', '--json', '--audit-level=low', ...args], {
    encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, timeout: 120_000,
  })
  if (result.error || ![0, 1].includes(result.status)) throw new Error('npm audit did not complete.', { cause: result.error })
  const report = JSON.parse(result.stdout)
  if (report.error || !report.metadata?.vulnerabilities || !report.vulnerabilities) {
    throw new Error('npm audit did not return a complete advisory report.')
  }
  return report
}

const runtime = audit(['--omit=dev'])
if (runtime.metadata.vulnerabilities.total !== 0) throw new Error('The production dependency graph contains security advisories.')

const date = new Date().toISOString().slice(0, 10)
const all = audit([])
const blocked = []
for (const [name, vulnerability] of Object.entries(all.vulnerabilities)) {
  if (['critical', 'high'].includes(vulnerability.severity)) blocked.push(`${name} · ${vulnerability.severity}`)
  for (const via of vulnerability.via) {
    if (typeof via === 'string') {
      if (!Object.hasOwn(all.vulnerabilities, via)) blocked.push(`${name}: missing advisory data for ${via}`)
      continue
    }
    const exception = exceptions.find((entry) => entry.module === name && entry.advisory === via.url &&
      entry.expires >= date && entry.owner && entry.reason)
    if (via.severity !== 'moderate' || !exception) blocked.push(`${name}: ${via.url}`)
    else console.log(`Temporary build-tool exception until ${exception.expires}: ${via.url}`)
  }
}
if (blocked.length) throw new Error('Unapproved dependency advisories:\n' + blocked.join('\n'))
console.log('Dependency audit passed. The production graph has no known advisories.')
