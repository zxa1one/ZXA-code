import { readFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'))
const engineSrc = await readFile(path.join(root, 'electron/engine/version.ts'), 'utf8')
const engineMatch = /export const VERSION = '([^']+)'/.exec(engineSrc)

if (!engineMatch) {
  console.error('Could not find Z Engine VERSION export in electron/engine/version.ts')
  process.exit(1)
}

const appVersion = pkg.version
const engineVersion = engineMatch[1]
const releaseTag = process.env.RELEASE_TAG || process.argv[2]

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(appVersion)) {
  console.error(`Invalid package.json version: ${appVersion}`)
  process.exit(1)
}
if (lock.version !== appVersion || lock.packages?.['']?.version !== appVersion || !/^\d+\.\d+$/.test(engineVersion)) {
  console.error('Package, lockfile or engine version does not match the release contract.')
  process.exit(1)
}

if (releaseTag) {
  const expected = `v${appVersion}`
  if (releaseTag !== expected) {
    console.error(`Version mismatch: release tag is "${releaseTag}", but package.json version is "${appVersion}" (expected "${expected}").`)
    process.exit(1)
  }
}

console.log(`Version consistency check passed: ZXA code v${appVersion} / Z Engine ${engineVersion}`)
