import { nativeImage, type NativeImage } from 'electron'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { extname, join } from 'node:path'

/** Android 各密度对应的启动器图标尺寸，对应方案 3.2 */
const LAUNCHER_SIZES: Array<{ dir: string; size: number }> = [
  { dir: 'mipmap-mdpi', size: 48 },
  { dir: 'mipmap-hdpi', size: 72 },
  { dir: 'mipmap-xhdpi', size: 96 },
  { dir: 'mipmap-xxhdpi', size: 144 },
  { dir: 'mipmap-xxxhdpi', size: 192 }
]

/** 自适应图标画布 108dp，安全区 72dp */
const ADAPTIVE_CANVAS = 432
const ADAPTIVE_SAFE = 288

/** 加载源图标。支持 PNG/JPG/WEBP/ICO；SVG 走 data URL 交给 Chromium 解码。 */
export function loadSourceIcon(srcPath: string): NativeImage {
  const ext = extname(srcPath).toLowerCase()
  let img: NativeImage
  if (ext === '.svg') {
    const b64 = readFileSync(srcPath).toString('base64')
    img = nativeImage.createFromDataURL(`data:image/svg+xml;base64,${b64}`)
  } else {
    img = nativeImage.createFromPath(srcPath)
  }
  if (img.isEmpty()) {
    throw new Error(`无法读取图标文件：${srcPath}（格式不受支持或文件损坏）`)
  }
  return img
}

function toBitmap(img: NativeImage, size: number): Buffer {
  return img.resize({ width: size, height: size, quality: 'best' }).toBitmap()
}

/** 圆形裁剪，带 1px 抗锯齿过渡 */
function makeRound(buf: Buffer, size: number): Buffer {
  const out = Buffer.from(buf)
  const c = (size - 1) / 2
  const radius = size / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - c
      const dy = y - c
      const d = Math.sqrt(dx * dx + dy * dy)
      const i = (y * size + x) * 4
      if (d > radius) {
        out[i + 3] = 0
      } else if (d > radius - 1) {
        out[i + 3] = Math.round(out[i + 3] * (radius - d))
      }
    }
  }
  return out
}

/** 把 srcSize 小图居中贴到透明大画布 */
function centerOnCanvas(src: Buffer, srcSize: number, canvas: number): Buffer {
  const out = Buffer.alloc(canvas * canvas * 4, 0)
  const offset = Math.floor((canvas - srcSize) / 2)
  for (let y = 0; y < srcSize; y++) {
    const srcStart = y * srcSize * 4
    const dstStart = ((y + offset) * canvas + offset) * 4
    src.copy(out, dstStart, srcStart, srcStart + srcSize * 4)
  }
  return out
}

/** 采样四周像素平均色，作为自适应图标背景色 */
function sampleEdgeColor(buf: Buffer, size: number): string {
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  const acc = (i: number): void => {
    b += buf[i]
    g += buf[i + 1]
    r += buf[i + 2]
    n++
  }
  for (let y = 0; y < size; y++) {
    acc(y * size * 4)
    acc((y * size + size - 1) * 4)
  }
  for (let x = 0; x < size; x++) {
    acc(x * 4)
    acc(((size - 1) * size + x) * 4)
  }
  const hex = (v: number): string =>
    Math.round(v / n)
      .toString(16)
      .padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase()
}

/** 无图标时的默认图标：品牌色圆角方块 + 白色圆点 */
function buildDefaultIcon(): NativeImage {
  const size = 512
  const buf = Buffer.alloc(size * size * 4, 0)
  const radius = size * 0.22
  // BGRA 顺序
  const bg = { b: 0xd0, g: 0x8a, r: 0x35 }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const dx = Math.max(radius - x, x - (size - 1 - radius), 0)
      const dy = Math.max(radius - y, y - (size - 1 - radius), 0)
      if (Math.sqrt(dx * dx + dy * dy) > radius) continue
      const cx = x - size / 2
      const cy = y - size / 2
      const isDot = Math.sqrt(cx * cx + cy * cy) < size * 0.16
      buf[i] = isDot ? 0xff : bg.b
      buf[i + 1] = isDot ? 0xff : bg.g
      buf[i + 2] = isDot ? 0xff : bg.r
      buf[i + 3] = 0xff
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size })
}

export interface IconResult {
  generated: string[]
  backgroundColor: string
}

/**
 * 生成全套启动器图标资源，对应方案 3.2：
 * - 5 种密度方形图标 + 圆形图标
 * - Android 8.0+ 自适应图标（前景 / 背景分离）
 */
export function generateIcons(srcPath: string | null | undefined, resDir: string): IconResult {
  const generated: string[] = []

  let source: NativeImage
  let isDefault = false
  if (srcPath && existsSync(srcPath)) {
    source = loadSourceIcon(srcPath)
  } else {
    source = buildDefaultIcon()
    isDefault = true
  }

  for (const { dir, size } of LAUNCHER_SIZES) {
    const outDir = join(resDir, dir)
    mkdirSync(outDir, { recursive: true })

    const square = nativeImage.createFromBitmap(toBitmap(source, size), {
      width: size,
      height: size
    })
    writeFileSync(join(outDir, 'ic_launcher.png'), square.toPNG())
    generated.push(`${dir}/ic_launcher.png`)

    const round = nativeImage.createFromBitmap(makeRound(toBitmap(source, size), size), {
      width: size,
      height: size
    })
    writeFileSync(join(outDir, 'ic_launcher_round.png'), round.toPNG())
    generated.push(`${dir}/ic_launcher_round.png`)
  }

  const drawableDir = join(resDir, 'drawable')
  mkdirSync(drawableDir, { recursive: true })
  const fg = nativeImage.createFromBitmap(
    centerOnCanvas(toBitmap(source, ADAPTIVE_SAFE), ADAPTIVE_SAFE, ADAPTIVE_CANVAS),
    { width: ADAPTIVE_CANVAS, height: ADAPTIVE_CANVAS }
  )
  writeFileSync(join(drawableDir, 'ic_launcher_foreground.png'), fg.toPNG())
  generated.push('drawable/ic_launcher_foreground.png')

  const backgroundColor = isDefault ? '#358AD0' : sampleEdgeColor(toBitmap(source, 64), 64)

  const anydpiDir = join(resDir, 'mipmap-anydpi-v26')
  mkdirSync(anydpiDir, { recursive: true })
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`
  writeFileSync(join(anydpiDir, 'ic_launcher.xml'), adaptiveXml)
  writeFileSync(join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml)
  generated.push('mipmap-anydpi-v26/ic_launcher.xml', 'mipmap-anydpi-v26/ic_launcher_round.xml')

  const colorsFile = join(resDir, 'values', 'colors.xml')
  mkdirSync(join(resDir, 'values'), { recursive: true })
  writeFileSync(
    colorsFile,
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="splash_bg">#FFFFFF</color>
    <color name="status_bar">#FFFFFF</color>
    <color name="ic_launcher_background">${backgroundColor}</color>
</resources>
`,
    'utf8'
  )
  generated.push('values/colors.xml')

  return { generated, backgroundColor }
}
