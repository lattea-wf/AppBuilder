import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import type { Node as XmlNode, Element as XmlElement } from '@xmldom/xmldom'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { BuildConfig } from '@shared/types'
import { generateIcons } from './icons'

/**
 * 递归复制目录。
 * 不用 fs.cpSync：模板打在 app.asar 内，Electron 的 asar 补丁对 cp/copyFile
 * 支持不完全可靠；而 readdirSync + readFileSync 是确定可用的，因此自行实现。
 */
function copyTree(src: string, dst: string): void {
  const st = statSync(src)
  if (st.isDirectory()) {
    mkdirSync(dst, { recursive: true })
    for (const name of readdirSync(src)) {
      copyTree(join(src, name), join(dst, name))
    }
    return
  }
  mkdirSync(dirname(dst), { recursive: true })
  writeFileSync(dst, readFileSync(src))
}

/** 权限映射表，对应方案 2.4 权限策略与 2.6 各版本适配 */
interface PermissionSpec {
  name: string
  maxSdkVersion?: number
}

const PERMISSION_MAP: Record<string, PermissionSpec[]> = {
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
    // Android 12 及以下使用旧存储权限
    { name: 'android.permission.READ_EXTERNAL_STORAGE', maxSdkVersion: 32 },
    { name: 'android.permission.WRITE_EXTERNAL_STORAGE', maxSdkVersion: 29 },
    // Android 13+ 细分媒体权限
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

/** 无论用户如何勾选都必须具备的权限（方案 2.4：网络权限默认添加） */
const MANDATORY_PERMISSIONS: PermissionSpec[] = [
  { name: 'android.permission.INTERNET' },
  { name: 'android.permission.ACCESS_NETWORK_STATE' }
]

function javaString(s: string): string {
  const escaped = s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
  return `"${escaped}"`
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function replaceAll(content: string, pairs: Record<string, string>): string {
  let out = content
  for (const [k, v] of Object.entries(pairs)) out = out.split(k).join(v)
  return out
}

/** 计算最终权限列表（去重） */
export function resolvePermissions(cfg: BuildConfig): PermissionSpec[] {
  const list: PermissionSpec[] = [...MANDATORY_PERMISSIONS]
  for (const key of cfg.permissions) {
    const specs = PERMISSION_MAP[key]
    if (!specs) continue
    for (const s of specs) {
      if (!list.some((p) => p.name === s.name)) list.push(s)
    }
  }
  return list
}

/**
 * 使用 DOM 解析器向 AndroidManifest.xml 注入权限节点，
 * 严格遵循方案 4.2「不使用字符串替换修改清单文件」。
 */
function injectManifest(
  manifestPath: string,
  permissions: PermissionSpec[],
  cfg: BuildConfig
): void {
  const raw = readFileSync(manifestPath, 'utf8')
  const doc = new DOMParser({
    onError: (level, msg) => {
      if (level === 'error' || level === 'fatalError') {
        throw new Error(`AndroidManifest.xml 解析失败：${msg}`)
      }
    }
  }).parseFromString(raw, 'text/xml')

  const manifest = doc.documentElement
  if (!manifest || manifest.tagName !== 'manifest') {
    throw new Error('AndroidManifest.xml 缺少 manifest 根节点')
  }

  const ANDROID_NS = 'http://schemas.android.com/apk/res/android'

  // 定位注释锚点，权限节点插入其後
  let anchor: XmlNode | null = null
  for (let i = 0; i < manifest.childNodes.length; i++) {
    const n = manifest.childNodes.item(i)
    if (n && n.nodeType === 8 && (n.nodeValue ?? '').includes('PERMISSIONS_ANCHOR')) {
      anchor = n
      break
    }
  }

  const existing = new Set<string>()
  for (let i = 0; i < manifest.childNodes.length; i++) {
    const n = manifest.childNodes.item(i)
    if (n && n.nodeType === 1 && n.nodeName === 'uses-permission') {
      const el = n as XmlElement
      const name = el.getAttributeNS(ANDROID_NS, 'name') ?? el.getAttribute('android:name')
      if (name) existing.add(name)
    }
  }

  for (const p of permissions) {
    if (existing.has(p.name)) continue
    const el = doc.createElement('uses-permission')
    el.setAttributeNS(ANDROID_NS, 'android:name', p.name)
    if (p.maxSdkVersion !== undefined) {
      el.setAttributeNS(ANDROID_NS, 'android:maxSdkVersion', String(p.maxSdkVersion))
    }
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(el, anchor.nextSibling)
    } else {
      manifest.appendChild(el)
    }
    existing.add(p.name)
  }

  // 明文流量开关：目标为 http 时放行（Android 9+ 默认禁止）
  const application = Array.from(manifest.childNodes).find(
    (n) => n.nodeType === 1 && (n as XmlElement).tagName === 'application'
  ) as XmlElement | undefined
  if (!application) {
    throw new Error('AndroidManifest.xml 缺少 application 节点')
  }
  application.setAttributeNS(
    ANDROID_NS,
    'android:usesCleartextTraffic',
    cfg.targetUrl.startsWith('http://') ? 'true' : 'false'
  )

  const xml = new XMLSerializer().serializeToString(doc)
  writeFileSync(
    manifestPath,
    `<?xml version="1.0" encoding="utf-8"?>\n${xml.replace(/^<\?xml[^>]*\?>\s*/, '')}`,
    'utf8'
  )
}

/** 缓存模式映射为 Android WebSettings 常量，对应方案第 10 章三档设置 */
function cacheModeToInt(mode: BuildConfig['cacheMode']): number {
  switch (mode) {
    case 'none':
      return 0 // LOAD_NO_CACHE
    case 'high':
      return 2 // LOAD_CACHE_ELSE_NETWORK
    default:
      return 1 // LOAD_DEFAULT
  }
}

/** 生成 Config.java，把全部用户配置固化为 Java 常量 */
function writeConfigJava(projectDir: string, cfg: BuildConfig): string {
  const pkgDir = join(projectDir, 'app/src/main/java', ...cfg.packageName.split('.'))
  mkdirSync(pkgDir, { recursive: true })
  const file = join(pkgDir, 'Config.java')

  const whitelist = cfg.domainWhitelist.map((d) => javaString(d.trim().toLowerCase())).join(', ')

  const content = `package ${cfg.packageName};

/**
 * 由桌面端构建工具自动生成，请勿手工修改。
 * 生成时间：${new Date().toISOString()}
 */
public final class Config {

    private Config() {
    }

    /** 目标网址 */
    public static final String TARGET_URL = ${javaString(cfg.targetUrl)};

    /** 应用显示名称 */
    public static final String APP_NAME = ${javaString(cfg.appName)};

    /** 自定义 User-Agent，空字符串表示使用系统默认 */
    public static final String USER_AGENT = ${javaString(cfg.userAgent)};

    /** JavaScript 开关 */
    public static final boolean JS_ENABLED = ${cfg.javaScriptEnabled};

    /** 支持双指缩放 */
    public static final boolean ZOOM_ENABLED = ${cfg.zoomEnabled};

    /** 强制缩放模式 */
    public static final boolean FORCE_ZOOM = ${cfg.forceZoom};

    /** 混合内容策略：true 为强制禁止 */
    public static final boolean MIXED_CONTENT_NEVER = ${cfg.mixedContentNeverAllow};

    /** SafeBrowsing 安全浏览 */
    public static final boolean SAFE_BROWSING = ${cfg.safeBrowsing};

    /** 是否允许媒体自动播放 */
    public static final boolean MEDIA_AUTOPLAY = ${cfg.mediaAutoplay};

    /** 是否允许 WebView 访问本地文件 */
    public static final boolean ALLOW_FILE_ACCESS = ${cfg.allowFileAccess};

    /** 域名白名单，空数组表示仅允许目标网址的域名 */
    public static final String[] DOMAIN_WHITELIST = new String[]{${whitelist}};

    /** 非白名单链接是否用系统浏览器打开 */
    public static final boolean EXTERNAL_OPEN_BROWSER = ${cfg.externalLinkMode === 'browser'};

    /** 下拉刷新 */
    public static final boolean PULL_TO_REFRESH = ${cfg.pullToRefresh};

    /** 仅允许 HTTPS 内容 */
    public static final boolean HTTPS_ONLY = ${cfg.httpsOnly};

    /** 允许长按选择文本 */
    public static final boolean TEXT_SELECTION = ${cfg.textSelection};

    /** 横竖屏自动适应：true 跟随设备旋转，false 锁定竖屏 */
    public static final boolean ALLOW_ROTATION = ${cfg.allowRotation === true};

    /** 退出应用时的提示文本，空字符串表示直接退出 */
    public static final String EXIT_TEXT = ${javaString(cfg.exitText)};

    /** 缓存模式：0 无 / 1 默认 / 2 高 */
    public static final int CACHE_MODE = ${cacheModeToInt(cfg.cacheMode)};

    /** 启动画面开关 */
    public static final boolean SPLASH_ENABLED = ${cfg.splashEnabled};

    /** 启动画面停留时长（毫秒） */
    public static final int SPLASH_DURATION_MS = ${cfg.splashDurationMs};

    /** 自定义 CSS */
    public static final String CUSTOM_CSS = ${javaString(cfg.customCss)};

    /** 自定义 CSS 的 JS 字符串字面量形式，供 evaluateJavascript 使用 */
    public static final String CUSTOM_CSS_LITERAL = ${JSON.stringify(cfg.customCss)};

    /** 自定义 JavaScript */
    public static final String CUSTOM_JS = ${javaString(cfg.customJs)};
}
`
  writeFileSync(file, content, 'utf8')
  return file
}

export interface PrepareOptions {
  config: BuildConfig
  /** 任务工作目录，工程将创建在 <workspace>/project */
  workspaceDir: string
  /** 模板根目录 */
  templateDir: string
  /** Android SDK 路径，用于写 local.properties */
  sdkDir: string
}

export interface PreparedProject {
  projectDir: string
  manifestPath: string
  configJavaPath: string
  permissions: string[]
  iconBackground: string
}

/**
 * 把模板工程展开为可构建的真实工程：
 * 复制 → 替换占位符 → 重命名包目录 → 生成 Config.java → 注入权限 → 生成图标。
 */
export function prepareProject(opts: PrepareOptions): PreparedProject {
  const { config: cfg, workspaceDir, templateDir, sdkDir } = opts

  if (!existsSync(templateDir)) {
    throw new Error(`模板目录不存在：${templateDir}`)
  }

  const projectDir = join(workspaceDir, 'project')
  if (existsSync(projectDir)) rmSync(projectDir, { recursive: true, force: true })
  mkdirSync(projectDir, { recursive: true })
  copyTree(templateDir, projectDir)

  // 重命名 Java 包目录
  const pkgSrc = join(projectDir, 'app/src/main/java/{{PACKAGE_PATH}}')
  const pkgDst = join(projectDir, 'app/src/main/java', ...cfg.packageName.split('.'))
  if (!existsSync(pkgSrc)) {
    throw new Error('模板缺少 app/src/main/java/{{PACKAGE_PATH}} 目录')
  }
  mkdirSync(dirname(pkgDst), { recursive: true })
  if (existsSync(pkgDst)) rmSync(pkgDst, { recursive: true, force: true })
  renameSync(pkgSrc, pkgDst)

  // 文本占位符替换
  const pairs: Record<string, string> = {
    '{{PACKAGE_NAME}}': cfg.packageName,
    '{{VERSION_CODE}}': String(cfg.versionCode),
    '{{VERSION_NAME}}': cfg.versionName,
    '{{PROJECT_NAME}}': cfg.appName.replace(/[^A-Za-z0-9_-]/g, '_') || 'webview_app'
  }

  const textFiles = [
    'settings.gradle',
    'app/build.gradle',
    'app/proguard-rules.pro',
    join('app/src/main/java', ...cfg.packageName.split('.'), 'MainActivity.java')
  ]
  for (const rel of textFiles) {
    const p = join(projectDir, rel)
    if (!existsSync(p)) continue
    writeFileSync(p, replaceAll(readFileSync(p, 'utf8'), pairs), 'utf8')
  }

  // strings.xml 中的应用名需 XML 转义
  writeFileSync(
    join(projectDir, 'app/src/main/res/values/strings.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${xmlEscape(cfg.appName)}</string>
</resources>
`,
    'utf8'
  )

  const configJavaPath = writeConfigJava(projectDir, cfg)

  const manifestPath = join(projectDir, 'app/src/main/AndroidManifest.xml')
  const permissions = resolvePermissions(cfg)
  injectManifest(manifestPath, permissions, cfg)

  const resDir = join(projectDir, 'app/src/main/res')
  const iconResult = generateIcons(cfg.iconPath, resDir)

  // local.properties（Gradle 定位 SDK）
  const sdkProp = sdkDir.replace(/\\/g, '\\\\').replace(/:/g, '\\:')
  writeFileSync(join(projectDir, 'local.properties'), `sdk.dir=${sdkProp}\n`, 'utf8')

  return {
    projectDir,
    manifestPath,
    configJavaPath,
    permissions: permissions.map((p) => p.name),
    iconBackground: iconResult.backgroundColor
  }
}
