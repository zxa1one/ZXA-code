import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'))
const outDir = path.join(root, 'release')
await mkdir(outDir, { recursive: true })

const components = []
const references = new Set()
const packages = lock.packages ?? {}
for (const [pkgPath, meta] of Object.entries(packages)) {
  if (!pkgPath || !meta || typeof meta !== 'object') continue
  const name = meta.name ?? pkgPath.replace(/^node_modules\//, '').split('/node_modules/').at(-1)
  if (!name || !meta.version) continue
  const purl = `pkg:npm/${name.split('/').map(encodeURIComponent).join('/')}@${encodeURIComponent(meta.version)}`
  if (references.has(purl)) continue
  references.add(purl)
  components.push({
    type: 'library',
    name,
    version: meta.version,
    'bom-ref': purl,
    purl,
    ...(meta.license ? { licenses: [{ license: { id: meta.license } }] } : {}),
  })
}

const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    component: {
      type: 'application',
      name: pkg.name,
      version: pkg.version,
      description: pkg.description,
    },
  },
  components,
}

const sbomPath = path.join(outDir, `sbom-v${pkg.version}.cdx.json`)
await writeFile(sbomPath, JSON.stringify(sbom, null, 2) + '\n', 'utf8')

// Generate SHA-256 checksums for release installers and SBOM if present
const files = await readdir(outDir)
const checksumLines = []
for (const file of files.sort()) {
  if (file === 'SHA256SUMS.txt') continue
  if (!/\.(?:dmg|exe|zip|cdx\.json)$/i.test(file)) continue
  const full = path.join(outDir, file)
  const info = await stat(full).catch(() => undefined)
  if (!info?.isFile()) continue
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(full)) hash.update(chunk)
  checksumLines.push(`${hash.digest('hex')}  ${file}`)
}
const sumsPath = path.join(outDir, 'SHA256SUMS.txt')
await writeFile(sumsPath, checksumLines.join('\n') + (checksumLines.length ? '\n' : ''), 'utf8')

console.log(`Generated SBOM (${components.length} components): ${path.relative(root, sbomPath)}`)
console.log(`Generated SHA-256 checksums (${checksumLines.length} artifacts): ${path.relative(root, sumsPath)}`)
