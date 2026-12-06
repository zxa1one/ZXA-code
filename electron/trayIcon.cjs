const zlib = require('node:zlib')
const dino = require('../brand/dino-pixels.json')

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let k = 0; k < 8; k += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[n] = value
  }
  return table
})()

function crc32(buffer) {
  let crc = -1
  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ -1) >>> 0
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)
  return Buffer.concat([length, typeBuffer, data, checksum])
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  header[10] = 0
  header[11] = 0
  header[12] = 0

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function renderTemplatePng(scale = 1, color = [0, 0, 0]) {
  const width = dino.width * scale
  const height = dino.height * scale
  const rgba = Buffer.alloc(width * height * 4)

  dino.rows.forEach((row, rowIndex) => {
    ;[...row].forEach((cell, columnIndex) => {
      if (cell !== '#') return
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const x = columnIndex * scale + dx
          const y = rowIndex * scale + dy
          const offset = (y * width + x) * 4
          rgba[offset] = color[0]
          rgba[offset + 1] = color[1]
          rgba[offset + 2] = color[2]
          rgba[offset + 3] = 255
        }
      }
    })
  })

  return encodePng(width, height, rgba)
}

// macOS tints template images itself; Windows and Linux need the glyph painted in the
// colour that contrasts with the taskbar, so the caller passes it in.
function createTrayImage(nativeImage, { template = true, color = [0, 0, 0] } = {}) {
  const image = nativeImage.createEmpty()
  image.addRepresentation({
    scaleFactor: 1,
    width: dino.width,
    height: dino.height,
    buffer: renderTemplatePng(1, color),
  })
  image.addRepresentation({
    scaleFactor: 2,
    width: dino.width * 2,
    height: dino.height * 2,
    buffer: renderTemplatePng(2, color),
  })
  image.setTemplateImage(template)
  return image
}

module.exports = {
  createTrayImage,
  encodePng,
  renderTemplatePng,
}