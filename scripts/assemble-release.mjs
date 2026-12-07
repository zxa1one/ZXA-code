import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const { TAG, SOURCE_SHA } = process.env
assert.match(TAG ?? '', /^v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/)
assert.match(SOURCE_SHA ?? '', /^[a-f0-9]{40}$/)
const version = TAG.slice(1)
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
assert.equal(pkg.version, version)
const output = 'verified-release'
await mkdir(output)

async function hash(filename) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(filename)) digest.update(chunk)
  return digest.digest('hex')
}

const platforms = [
  { artifact: 'zxa-macos-arm64', platform: 'macos', files: [`ZXA.code-${version}-arm64.dmg`],
    statuses: ['notarized', 'ad-hoc'] },
  { artifact: 'zxa-windows', platform: 'windows', files: [
    `ZXA.code-${version}-x64-setup.exe`, `ZXA.code-${version}-arm64-setup.exe`,
  ], statuses: ['authenticode', 'unsigned'] },
]
const sums = []
const signing = {}
for (const { artifact, platform, files, statuses } of platforms) {
  const directory = path.join('artifacts', artifact)
  const entries = (await readFile(path.join(directory, 'SHA256SUMS.txt'), 'utf8')).trim().split(/\r?\n/)
  const sbom = `sbom-${TAG}.cdx.json`
  for (const name of [...files, sbom]) {
    const matching = entries.filter((line) => line.slice(66) === name)
    assert.equal(matching.length, 1, `Missing or duplicated checksum for ${name}`)
    assert.match(matching[0], /^[a-f0-9]{64} {2}/)
    const source = path.join(directory, name)
    assert.ok((await stat(source)).size > 0, `Empty release asset: ${name}`)
    const sha256 = await hash(source)
    assert.equal(sha256, matching[0].slice(0, 64), `Checksum mismatch for ${name}`)
    const destination = name === sbom ? `sbom-${platform}-${TAG}.cdx.json` : name
    await copyFile(source, path.join(output, destination))
    sums.push(`${sha256}  ${destination}`)
  }
  const state = (await readFile(path.join(directory, 'signing-status.txt'), 'utf8')).replace(/^\uFEFF/, '').trim()
  assert.ok(statuses.includes(state), `Invalid signing status for ${platform}`)
  signing[platform] = state
  await writeFile(path.join(output, `signing-${platform}.txt`), state + '\n')
}

const notes = path.join('docs', TAG, 'CHANGELOG.md')
await copyFile(notes, path.join(output, 'CHANGELOG.md'))
await writeFile(path.join(output, 'build-source.json'), JSON.stringify({
  tag: TAG, sha: SOURCE_SHA, repository: process.env.GITHUB_REPOSITORY ?? null,
  runId: process.env.GITHUB_RUN_ID ?? null, signing,
}, null, 2) + '\n')
for (const name of ['CHANGELOG.md', 'build-source.json', 'signing-macos.txt', 'signing-windows.txt']) {
  sums.push(`${await hash(path.join(output, name))}  ${name}`)
}
await writeFile(path.join(output, 'SHA256SUMS.txt'), sums.sort().join('\n') + '\n')
