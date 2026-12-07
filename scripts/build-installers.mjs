import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const platform = process.argv[2]
const targets = platform === 'mac' ? ['arm64'] : platform === 'win' ? ['x64', 'arm64'] : []
if (!targets.length) throw new Error('Usage: node scripts/build-installers.mjs mac|win')

const env = { ...process.env }
for (const key of ['CSC_LINK', 'CSC_INSTALLER_LINK', 'WIN_CSC_LINK']) {
  if (!env[key]?.trim()) delete env[key]
}
const signed = Boolean(platform === 'win' ? env.WIN_CSC_LINK || env.CSC_LINK : env.CSC_LINK)
if (!signed) env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
if (env.ZXA_REQUIRE_SIGNING === 'true' && !signed) throw new Error('A signing certificate is required for publication.')
if (platform === 'mac' && signed && !['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']
  .every((key) => env[key]?.trim())) {
  throw new Error('APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER are required to notarize a signed macOS build.')
}
const cli = fileURLToPath(new URL('../node_modules/electron-builder/cli.js', import.meta.url))
for (const target of targets) {
  const result = spawnSync(process.execPath, [cli, '--config', 'electron-builder.config.cjs',
    '--' + platform, '--' + target, '--publish', 'never'], { stdio: 'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
