import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { encodePng } = require('../electron/trayIcon.cjs')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const buildDir = path.join(root, 'build')
const publicDir = path.join(root, 'public')
const dino = JSON.parse(
  fs.readFileSync(path.join(root, 'brand', 'dino-pixels.json'), 'utf8'),
)

const ICON_SIZE = 1024
const SQUIRCLE_SIZE = 824
const SQUIRCLE_X = 100
const SQUIRCLE_Y = 100
const ICON_RADIUS = 185
const PIXEL_SCALE = 23
const DINO_WIDTH = dino.width * PIXEL_SCALE
const DINO_HEIGHT = dino.height * PIXEL_SCALE
const OFFSET_X = 282
const OFFSET_Y = 270

if (
  SQUIRCLE_X + SQUIRCLE_SIZE > ICON_SIZE ||
  SQUIRCLE_Y + SQUIRCLE_SIZE > ICON_SIZE ||
  OFFSET_X + DINO_WIDTH > SQUIRCLE_X + SQUIRCLE_SIZE ||
  OFFSET_Y + DINO_HEIGHT > SQUIRCLE_Y + SQUIRCLE_SIZE
) {
  throw new Error('Icon geometry does not fit inside the squircle')
}

function pixelRects({ x, y, size }) {
  return dino.rows
    .flatMap((row, rowIndex) =>
      [...row].map((cell, columnIndex) => {
        if (cell !== '#') return ''
        const rectX = x + columnIndex * size
        const rectY = y + rowIndex * size
        return `<rect x="${rectX}" y="${rectY}" width="${size}" height="${size}"/>`
      }),
    )
    .filter(Boolean)
    .join('\n    ')
}

const dinoPaths = pixelRects({ x: 0, y: 0, size: 1 })
const appIconPaths = pixelRects({ x: OFFSET_X, y: OFFSET_Y, size: PIXEL_SCALE })

const appIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}">
  <title>ZXA code</title>
  <desc>Black 20 by 21 pixel dinosaur on a white squircle with a pale outline.</desc>
  <rect x="${SQUIRCLE_X}" y="${SQUIRCLE_Y}" width="${SQUIRCLE_SIZE}" height="${SQUIRCLE_SIZE}" rx="${ICON_RADIUS}" fill="#FFFFFF" stroke="#E4E4E8" stroke-width="6"/>
  <g fill="#000000" shape-rendering="crispEdges">
    ${appIconPaths}
  </g>
</svg>
`

const dinoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dino.width}" height="${dino.height}" viewBox="0 0 ${dino.width} ${dino.height}">
  <title>ZXA code dinosaur</title>
  <desc>Classic 20 by 21 pixel dinosaur. Dark pixels are opaque; all other cells are transparent.</desc>
  <g fill="#000000" shape-rendering="crispEdges">
    ${dinoPaths}
  </g>
</svg>
`

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dino.width}" height="${dino.height}" viewBox="0 0 ${dino.width} ${dino.height}" shape-rendering="crispEdges">
  <rect width="${dino.width}" height="${dino.height}" fill="#FFFFFF"/>
  <g fill="#000000">
    ${dinoPaths}
  </g>
</svg>
`

fs.mkdirSync(buildDir, { recursive: true })
fs.mkdirSync(publicDir, { recursive: true })
fs.writeFileSync(path.join(buildDir, 'icon.svg'), appIconSvg)
fs.writeFileSync(path.join(buildDir, 'dino.svg'), dinoSvg)
fs.writeFileSync(path.join(publicDir, 'favicon.svg'), faviconSvg)

function roundedRectDistance(x, y, halfWidth, halfHeight, radius) {
  const dx = Math.abs(x) - halfWidth + radius
  const dy = Math.abs(y) - halfHeight + radius
  return (
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) +
    Math.min(Math.max(dx, dy), 0) -
    radius
  )
}

const rgba = Buffer.alloc(ICON_SIZE * ICON_SIZE * 4)
const samples = 4
const center = ICON_SIZE / 2
const squircleHalf = SQUIRCLE_SIZE / 2
const OUTLINE_WIDTH = 6
const OUTLINE_COLOR = [228, 228, 232]
const SURFACE_COLOR = [255, 255, 255]
const totalSamples = samples * samples

for (let y = 0; y < ICON_SIZE; y += 1) {
  for (let x = 0; x < ICON_SIZE; x += 1) {
    let hits = 0
    let colorHits = 0
    let red = 0
    let green = 0
    let blue = 0
    for (let sy = 0; sy < samples; sy += 1) {
      for (let sx = 0; sx < samples; sx += 1) {
        const px = x + (sx + 0.5) / samples
        const py = y + (sy + 0.5) / samples
        const distance = roundedRectDistance(
          px - center,
          py - center,
          squircleHalf,
          squircleHalf,
          ICON_RADIUS,
        )
        if (distance <= 0) {
          hits += 1
          colorHits += 1
          const color = distance > -OUTLINE_WIDTH ? OUTLINE_COLOR : SURFACE_COLOR
          red += color[0]
          green += color[1]
          blue += color[2]
        }
      }
    }
    const offset = (y * ICON_SIZE + x) * 4
    if (colorHits === 0) {
      rgba[offset] = 0
      rgba[offset + 1] = 0
      rgba[offset + 2] = 0
      rgba[offset + 3] = 0
    } else {
      rgba[offset] = Math.round(red / colorHits)
      rgba[offset + 1] = Math.round(green / colorHits)
      rgba[offset + 2] = Math.round(blue / colorHits)
      rgba[offset + 3] = Math.round((hits / totalSamples) * 255)
    }
  }
}

dino.rows.forEach((row, rowIndex) => {
  ;[...row].forEach((cell, columnIndex) => {
    if (cell !== '#') return
    for (let dy = 0; dy < PIXEL_SCALE; dy += 1) {
      for (let dx = 0; dx < PIXEL_SCALE; dx += 1) {
        const x = OFFSET_X + columnIndex * PIXEL_SCALE + dx
        const y = OFFSET_Y + rowIndex * PIXEL_SCALE + dy
        const offset = (y * ICON_SIZE + x) * 4
        rgba[offset] = 0
        rgba[offset + 1] = 0
        rgba[offset + 2] = 0
        rgba[offset + 3] = 255
      }
    }
  })
})

const pngPath = path.join(buildDir, 'icon.png')
fs.writeFileSync(pngPath, encodePng(ICON_SIZE, ICON_SIZE, rgba))

// Area-average resampling keeps the pixel dinosaur crisp at ICO sizes smaller than the 1024 canvas.
function resizeRgba(source, sourceSize, targetSize) {
  const ratio = sourceSize / targetSize
  const horizontal = new Float32Array(targetSize * sourceSize * 4)
  for (let y = 0; y < sourceSize; y += 1) {
    const row = y * sourceSize
    for (let x = 0; x < targetSize; x += 1) {
      const start = x * ratio
      const end = start + ratio
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      for (let sx = Math.floor(start); sx < Math.ceil(end) && sx < sourceSize; sx += 1) {
        const weight = Math.min(end, sx + 1) - Math.max(start, sx)
        if (weight <= 0) continue
        const offset = (row + sx) * 4
        const coverage = (source[offset + 3] / 255) * weight
        red += source[offset] * coverage
        green += source[offset + 1] * coverage
        blue += source[offset + 2] * coverage
        alpha += coverage
      }
      const offset = (y * targetSize + x) * 4
      horizontal[offset] = red
      horizontal[offset + 1] = green
      horizontal[offset + 2] = blue
      horizontal[offset + 3] = alpha
    }
  }
  const output = Buffer.alloc(targetSize * targetSize * 4)
  const total = ratio * ratio
  for (let y = 0; y < targetSize; y += 1) {
    const start = y * ratio
    const end = start + ratio
    for (let x = 0; x < targetSize; x += 1) {
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      for (let sy = Math.floor(start); sy < Math.ceil(end) && sy < sourceSize; sy += 1) {
        const weight = Math.min(end, sy + 1) - Math.max(start, sy)
        if (weight <= 0) continue
        const offset = (sy * targetSize + x) * 4
        red += horizontal[offset] * weight
        green += horizontal[offset + 1] * weight
        blue += horizontal[offset + 2] * weight
        alpha += horizontal[offset + 3] * weight
      }
      if (alpha <= 0) continue
      const offset = (y * targetSize + x) * 4
      output[offset] = Math.min(255, Math.round(red / alpha))
      output[offset + 1] = Math.min(255, Math.round(green / alpha))
      output[offset + 2] = Math.min(255, Math.round(blue / alpha))
      output[offset + 3] = Math.round(Math.min(1, alpha / total) * 255)
    }
  }
  return output
}

function encodeIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  const directory = Buffer.alloc(entries.length * 16)
  let offset = 6 + directory.length
  entries.forEach(({ size, png }, index) => {
    const entry = index * 16
    directory[entry] = size >= 256 ? 0 : size
    directory[entry + 1] = size >= 256 ? 0 : size
    directory[entry + 2] = 0
    directory[entry + 3] = 0
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, directory, ...entries.map(({ png }) => png)])
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const icoEntries = icoSizes.map((size) => ({
  size,
  png: size === ICON_SIZE ? encodePng(size, size, rgba) : encodePng(size, size, resizeRgba(rgba, ICON_SIZE, size)),
}))
const icoPath = path.join(buildDir, 'icon.ico')
fs.writeFileSync(icoPath, encodeIco(icoEntries))

if (process.platform === 'darwin') {
  const iconsetDir = path.join(buildDir, 'icon.iconset')
  fs.rmSync(iconsetDir, { recursive: true, force: true })
  fs.mkdirSync(iconsetDir, { recursive: true })

  const variants = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
    [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'],
    [1024, 'icon_512x512@2x.png'],
  ]

  for (const [pixels, name] of variants) {
    execFileSync('/usr/bin/sips', [
      '-z',
      String(pixels),
      String(pixels),
      pngPath,
      '--out',
      path.join(iconsetDir, name),
    ], { stdio: 'ignore' })
  }

  execFileSync('/usr/bin/iconutil', [
    '-c',
    'icns',
    iconsetDir,
    '-o',
    path.join(buildDir, 'icon.icns'),
  ])
  fs.rmSync(iconsetDir, { recursive: true, force: true })
}

console.log(
  `Generated build/icon.svg, build/icon.png, build/icon.ico, build/dino.svg, and public/favicon.svg${process.platform === 'darwin' ? ', plus build/icon.icns' : ''}`,
)