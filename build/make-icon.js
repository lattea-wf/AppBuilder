// 生成 build/icon.png (256x256) 与 build/icon.ico。
// 纯像素计算 + zlib，不依赖任何图像库。
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const S = 256
const buf = Buffer.alloc(S * S * 4)

function blend(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= S || y >= S) return
  const i = (y * S + x) * 4
  const sa = a / 255
  const da = buf[i + 3] / 255
  const oa = sa + da * (1 - sa)
  if (oa <= 0) return
  buf[i] = Math.round((r * sa + buf[i] * da * (1 - sa)) / oa)
  buf[i + 1] = Math.round((g * sa + buf[i + 1] * da * (1 - sa)) / oa)
  buf[i + 2] = Math.round((b * sa + buf[i + 2] * da * (1 - sa)) / oa)
  buf[i + 3] = Math.round(oa * 255)
}

// 圆角矩形有向距离（正数表示在内部）
function roundedRect(x, y, pad, radius) {
  const lo = pad + radius
  const hi = S - pad - radius
  const cx = Math.min(Math.max(x, lo), hi)
  const cy = Math.min(Math.max(y, lo), hi)
  const d = Math.hypot(x - cx, y - cy)
  const inside = x >= pad && x <= S - pad && y >= pad && y <= S - pad
  return inside ? radius - d : -1
}

const PAD = 10
const RADIUS = 54
const SS = 3

for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    let bgCover = 0
    let ringCover = 0
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS
        const py = y + (sy + 0.5) / SS
        if (roundedRect(px, py, PAD, RADIUS) > 0) bgCover++
        const d = Math.hypot(px - S / 2, py - S / 2)
        if (d >= 44 && d <= 62) ringCover++
      }
    }
    const n = SS * SS
    bgCover /= n
    ringCover /= n

    if (bgCover > 0) {
      const t = y / (S - 1)
      const r = Math.round(46 + (27 - 46) * t)
      const g = Math.round(127 + (95 - 127) * t)
      const b = Math.round(212 + (168 - 212) * t)
      blend(x, y, r, g, b, Math.round(255 * bgCover))
    }
    if (ringCover > 0) {
      blend(x, y, 255, 255, 255, Math.round(240 * ringCover * bgCover))
    }
  }
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()

function crc32(b) {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const t = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
  return Buffer.concat([len, t, data, crc])
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(S, 0)
ihdr.writeUInt32BE(S, 4)
ihdr[8] = 8
ihdr[9] = 6
const stride = S * 4 + 1
const raw = Buffer.alloc(stride * S)
for (let y = 0; y < S; y++) {
  raw[y * stride] = 0
  buf.copy(raw, y * stride + 1, y * S * 4, (y + 1) * S * 4)
}
const idat = zlib.deflateSync(raw, { level: 9 })
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', idat),
  chunk('IEND', Buffer.alloc(0))
])

const ico = Buffer.alloc(22)
ico.writeUInt16LE(0, 0)
ico.writeUInt16LE(1, 2)
ico.writeUInt16LE(1, 4)
ico[6] = 0
ico[7] = 0
ico[8] = 0
ico[9] = 0
ico.writeUInt16LE(1, 10)
ico.writeUInt16LE(32, 12)
ico.writeUInt32LE(png.length, 14)
ico.writeUInt32LE(22, 18)

const outDir = __dirname
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'icon.png'), png)
fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([ico, png]))
console.log('icon.png ' + png.length + ' bytes, icon.ico ' + (ico.length + png.length) + ' bytes')
