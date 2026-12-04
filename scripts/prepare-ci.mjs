// GitHub Actions 云端构建用的工程生成脚本（零依赖，纯 Node）
// 由 workflow 通过 CONFIG_JSON 环境变量传入 base64 编码的配置对象，
// 输出可直接编译的 Android 工程到 ./project
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { deflateSync } from 'node:zlib'

const ROOT = process.cwd()
const TPL = join(ROOT, 'templates', 'webview-template')
const PROJECT = join(ROOT, 'project')

const cfg = JSON.parse(Buffer.from(process.env.CONFIG_JSON || '', 'base64').toString('utf8'))

const PERMISSION_MAP = {
  camera: [{ name: 'android.permission.CAMERA' }],
  recordAudio: [
    { name: 'android.permission.RECORD_AUDIO' },
    { name: 'android.permission.MODIFY_AUDIO_SETTINGS' }
  ],
  location: [
    { name: 'android.permission.ACCESS_FINE_LOCATION' },
    { name: 'android.permission.ACCESS_COARSE_LOCATION' }
  ],
  storage: [
    { name: 'android.permission.READ_EXTERNAL_STORAGE', maxSdkVersion: 32 },
    { name: 'android.permission.WRITE_EXTERNAL_STORAGE', maxSdkVersion: 29 },
    { name: 'android.permission.READ_MEDIA_IMAGES' },
    { name: 'android.permission.READ_MEDIA_VIDEO' },
    { name: 'android.permission.READ_MEDIA_AUDIO' }
  ],
  notifications: [{ name: 'android.permission.POST_NOTIFICATIONS' }],
  vibrate: [{ name: 'android.permission.VIBRATE' }],
  bluetooth: [
    { name: 'android.permission.BLUETOOTH', maxSdkVersion: 30 },
    { name: 'android.permission.BLUETOOTH_CONNECT' },
    { name: 'android.permission.BLUETOOTH_SCAN' }
  ],
  nfc: [{ name: 'android.permission.NFC' }],
  clipboard: [],
  downloads: [
    { name: 'android.permission.INTERNET' },
    { name: 'android.permission.WRITE_EXTERNAL_STORAGE', maxSdkVersion: 29 }
  ]
}

const MANDATORY = [
  { name: 'android.permission.INTERNET' },
  { name: 'android.permission.ACCESS_NETWORK_STATE' }
]

function resolvePermissions(c) {
  const list = [...MANDATORY]
  for (const key of c.permissions || []) {
    for (const p of PERMISSION_MAP[key] || []) {
      if (!list.some((x) => x.name === p.name)) list.push(p)
    }
  }
  return list
}

function jstr(s) {
  return `"${String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')}"`
}

function xmlEscape(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function cacheModeToInt(m) {
  if (m === 'none') return 0
  if (m === 'high') return 2
  return 1
}

// ---- 1. 展开模板 ----
if (existsSync(PROJECT)) rmSync(PROJECT, { recursive: true, force: true })
mkdirSync(PROJECT, { recursive: true })
cpSync(TPL, PROJECT, { recursive: true })

// ---- 2. 重命名包目录 ----
const pkgSrc = join(PROJECT, 'app/src/main/java/{{PACKAGE_PATH}}')
const pkgDst = join(PROJECT, 'app/src/main/java', ...cfg.packageName.split('.'))
mkdirSync(dirname(pkgDst), { recursive: true })
rmSync(pkgDst, { recursive: true, force: true })
renameSync(pkgSrc, pkgDst)

// ---- 3. 占位符替换 ----
const pairs = {
  '{{PACKAGE_NAME}}': cfg.packageName,
  '{{VERSION_CODE}}': String(cfg.versionCode),
  '{{VERSION_NAME}}': cfg.versionName,
  '{{PROJECT_NAME}}': (cfg.appName || 'app').replace(/[^A-Za-z0-9_-]/g, '_') || 'webview_app'
}
for (const rel of [
  'settings.gradle',
  'app/build.gradle',
  'app/proguard-rules.pro',
  join('app/src/main/java', ...cfg.packageName.split('.'), 'MainActivity.java')
]) {
  const p = join(PROJECT, rel)
  if (!existsSync(p)) continue
  let t = readFileSync(p, 'utf8')
  for (const [k, v] of Object.entries(pairs)) t = t.split(k).join(v)
  writeFileSync(p, t, 'utf8')
}

// ---- 4. strings.xml ----
writeFileSync(
  join(PROJECT, 'app/src/main/res/values/strings.xml'),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">${xmlEscape(cfg.appName)}</string>\n</resources>\n`,
  'utf8'
)

// ---- 5. 生成 Config.java ----
const whitelist = (cfg.domainWhitelist || []).map((d) => jstr(String(d).trim().toLowerCase())).join(', ')
const configJava = `package ${cfg.packageName};

/** 由 App Builder 云端构建自动生成，请勿手工修改 */
public final class Config {
    private Config() {}

    public static final String TARGET_URL = ${jstr(cfg.targetUrl)};
    public static final String APP_NAME = ${jstr(cfg.appName)};
    public static final String USER_AGENT = ${jstr(cfg.userAgent)};
    public static final boolean JS_ENABLED = ${cfg.javaScriptEnabled === true};
    public static final boolean ZOOM_ENABLED = ${cfg.zoomEnabled === true};
    public static final boolean FORCE_ZOOM = ${cfg.forceZoom === true};
    public static final boolean MIXED_CONTENT_NEVER = ${cfg.mixedContentNeverAllow === true};
    public static final boolean SAFE_BROWSING = ${cfg.safeBrowsing === true};
    public static final boolean MEDIA_AUTOPLAY = ${cfg.mediaAutoplay === true};
    public static final boolean ALLOW_FILE_ACCESS = ${cfg.allowFileAccess === true};
    public static final String[] DOMAIN_WHITELIST = new String[]{${whitelist}};
    public static final boolean EXTERNAL_OPEN_BROWSER = ${cfg.externalLinkMode === 'browser'};
    public static final boolean PULL_TO_REFRESH = ${cfg.pullToRefresh === true};
    public static final boolean HTTPS_ONLY = ${cfg.httpsOnly === true};
    public static final boolean TEXT_SELECTION = ${cfg.textSelection !== false};
    public static final boolean ALLOW_ROTATION = ${cfg.allowRotation === true};
    public static final String EXIT_TEXT = ${jstr(cfg.exitText)};
    public static final int CACHE_MODE = ${cacheModeToInt(cfg.cacheMode)};
    public static final boolean SPLASH_ENABLED = ${cfg.splashEnabled === true};
    public static final int SPLASH_DURATION_MS = ${Number(cfg.splashDurationMs) || 300};
    public static final String CUSTOM_CSS = ${jstr(cfg.customCss)};
    public static final String CUSTOM_CSS_LITERAL = ${JSON.stringify(String(cfg.customCss ?? ''))};
    public static final String CUSTOM_JS = ${jstr(cfg.customJs)};
}
`
writeFileSync(join(PROJECT, 'app/src/main/java', ...cfg.packageName.split('.'), 'Config.java'), configJava, 'utf8')

// ---- 6. 注入权限（模板里留了固定的锚点注释，插入节点即可）----
const manifestPath = join(PROJECT, 'app/src/main/AndroidManifest.xml')
let manifest = readFileSync(manifestPath, 'utf8')
const perms = resolvePermissions(cfg)
const nodes = perms
  .map(
    (p) =>
      `<uses-permission android:name="${p.name}"${p.maxSdkVersion ? ` android:maxSdkVersion="${p.maxSdkVersion}"` : ''} />`
  )
  .join('\n    ')
manifest = manifest.replace('<!-- PERMISSIONS_ANCHOR -->', `<!-- PERMISSIONS_ANCHOR -->\n    ${nodes}`)
manifest = manifest.replace(
  /android:usesCleartextTraffic="[^"]*"/,
  `android:usesCleartextTraffic="${String(cfg.targetUrl || '').startsWith('http://') ? 'true' : 'false'}"`
)
writeFileSync(manifestPath, manifest, 'utf8')

// ---- 7. 图标：CI 环境无 Electron，用纯 JS 生成一套默认图标 ----
//      （云端构建不支持自定义图标，统一使用内置默认图标）
//      实际调用放在文件末尾，避免 TDZ（编码表是 const）

function writeDefaultIcons(resDir) {
  const SIZES = { 'mipmap-mdpi': 48, 'mipmap-hdpi': 72, 'mipmap-xhdpi': 96, 'mipmap-xxhdpi': 144, 'mipmap-xxxhdpi': 192 }
  for (const [dir, size] of Object.entries(SIZES)) {
    const outDir = join(resDir, dir)
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'ic_launcher.png'), renderIcon(size, false))
    writeFileSync(join(outDir, 'ic_launcher_round.png'), renderIcon(size, true))
  }
  const drawableDir = join(resDir, 'drawable')
  mkdirSync(drawableDir, { recursive: true })
  writeFileSync(join(drawableDir, 'ic_launcher_foreground.png'), renderIcon(432, false))

  const anydpi = join(resDir, 'mipmap-anydpi-v26')
  mkdirSync(anydpi, { recursive: true })
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`
  writeFileSync(join(anydpi, 'ic_launcher.xml'), adaptive)
  writeFileSync(join(anydpi, 'ic_launcher_round.xml'), adaptive)

  mkdirSync(join(resDir, 'values'), { recursive: true })
  writeFileSync(
    join(resDir, 'values', 'colors.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="splash_bg">#FFFFFF</color>
    <color name="status_bar">#FFFFFF</color>
    <color name="ic_launcher_background">#358AD0</color>
</resources>
`
  )
  console.log('[prepare-ci] 已生成默认图标')
}

/** 画一张圆角方块 + 白色圆环的图标（round=true 时裁成圆形） */
function renderIcon(size, round) {
  const buf = Buffer.alloc(size * size * 4, 0)
  const pad = size * 0.04
  const radius = size * 0.21
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const ringIn = size * 0.17
  const ringOut = size * 0.24
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      // 圆角矩形内部判定
      const dx = Math.max(pad + radius - x, x - (size - pad - radius), 0)
      const dy = Math.max(pad + radius - y, y - (size - pad - radius), 0)
      const inRect = x >= pad && x <= size - pad && y >= pad && y <= size - pad && Math.hypot(dx, dy) <= radius
      if (!inRect) continue
      if (round) {
        if (Math.hypot(x - cx, y - cy) > size / 2) continue
      }
      const t = y / (size - 1)
      let r = Math.round(46 + (27 - 46) * t)
      let g = Math.round(127 + (95 - 127) * t)
      let b = Math.round(212 + (168 - 212) * t)
      const d = Math.hypot(x - cx, y - cy)
      if (d >= ringIn && d <= ringOut) {
        r = 255
        g = 255
        b = 255
      }
      buf[i] = r
      buf[i + 1] = g
      buf[i + 2] = b
      buf[i + 3] = 255
    }
  }
  return encodePng(buf, size)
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

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const t = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
  return Buffer.concat([len, t, data, crc])
}

function encodePng(rgba, size) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// ---- 8. 生成图标（放在最后，保证编码表等 const 已初始化）----
writeDefaultIcons(join(PROJECT, 'app/src/main/res'))

console.log(`[prepare-ci] 工程已生成：${PROJECT}`)
console.log(`[prepare-ci] 包名 ${cfg.packageName}，权限 ${perms.length} 项`)
