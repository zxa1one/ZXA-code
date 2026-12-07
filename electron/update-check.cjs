const { createHash, createPublicKey, verify } = require('node:crypto')
const { createReadStream } = require('node:fs')

const project = 'zxa1one/ZXA-code-release'
const releases = `https://github.com/${project}/releases`
const endpoint = `https://api.github.com/repos/${project}/releases/latest`
const stableVersion = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/

function versionParts(value) {
  if (typeof value !== 'string' || !stableVersion.test(value)) throw new Error('Invalid stable update version.')
  return value.split('.').map(Number)
}

function newerThan(candidate, current) {
  const next = versionParts(candidate)
  const installed = versionParts(current)
  for (const [index, part] of next.entries()) {
    if (part !== installed[index]) return part > installed[index]
  }
  return false
}

async function releaseJson(response) {
  if (!response.ok || !response.body) throw new Error(`Update lookup failed (HTTP ${response.status}).`)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > 512 * 1024) throw new Error('Update response exceeds its size limit.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function checkLatestRelease(currentVersion, fetcher = fetch) {
  versionParts(currentVersion)
  const response = await fetcher(endpoint, {
    headers: { accept: 'application/vnd.github+json' }, redirect: 'error', signal: AbortSignal.timeout(10_000),
  })
  const release = await releaseJson(response)
  const tag = typeof release?.tag_name === 'string' ? release.tag_name : ''
  if (!tag.startsWith('v') || !stableVersion.test(tag.slice(1)) || release.draft !== false || release.prerelease !== false) {
    throw new Error('The release source did not return a stable version.')
  }
  const version = tag.slice(1)
  return {
    currentVersion, version, available: newerThan(version, currentVersion),
    notes: typeof release.body === 'string' ? release.body.slice(0, 12_000) : '',
    url: `${releases}/tag/${tag}`,
    verification: 'release-metadata-only',
  }
}

// Trust comes from the public key bundled with the caller, never from the manifest or asset server.
function verifyUpdateManifest(bytes, signature, trustedKey, currentVersion, target) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 64 * 1024 || !Buffer.isBuffer(signature) || signature.length !== 64) {
    throw new Error('Invalid signed update envelope.')
  }
  const key = createPublicKey(trustedKey)
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, signature)) {
    throw new Error('Update manifest signature is invalid.')
  }
  const manifest = JSON.parse(bytes.toString('utf8'))
  if (manifest?.schema !== 1 || !newerThan(manifest.version, currentVersion) || !/^[a-f0-9]{40}$/.test(manifest.sourceSha ?? '')) {
    throw new Error('Update manifest version or source is invalid.')
  }
  const filenames = {
    'darwin-arm64': `ZXA.code-${manifest.version}-arm64.dmg`,
    'win32-x64': `ZXA.code-${manifest.version}-x64-setup.exe`,
    'win32-arm64': `ZXA.code-${manifest.version}-arm64-setup.exe`,
  }
  const expectedFile = Object.hasOwn(filenames, target) ? filenames[target] : undefined
  const entry = manifest.assets?.[target]
  if (!expectedFile || entry?.name !== expectedFile || !/^[a-f0-9]{64}$/.test(entry.sha256 ?? '') ||
      !Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > 2 * 1024 ** 3) {
    throw new Error('The signed release has no compatible asset.')
  }
  return { ...entry, version: manifest.version, sourceSha: manifest.sourceSha,
    url: `${releases}/download/v${manifest.version}/${expectedFile}` }
}

async function verifyUpdateAsset(filename, metadata) {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(filename)) {
    size += chunk.length
    if (size > metadata.size) throw new Error('Update asset size does not match the signed manifest.')
    hash.update(chunk)
  }
  if (size !== metadata.size || hash.digest('hex') !== metadata.sha256) throw new Error('Update asset checksum verification failed.')
}

module.exports = { checkLatestRelease, verifyUpdateAsset, verifyUpdateManifest }
