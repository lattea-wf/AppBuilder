/**
 * 桌面工具与渲染进程共享的类型定义。
 * 字段与《基于 WebView 的网站转 APK 桌面程序设计方案 v2.0》
 * 第 3 章、第 9 章（可选功能）、第 10 章（自定义设置）一一对应。
 */

/** 缓存模式，对应方案 10 章「无 / 默认 / 高」三档 */
export type CacheMode = 'none' | 'default' | 'high'

/** 非白名单域名处理策略，对应方案 2.2 */
export type ExternalLinkMode = 'block' | 'browser'

/** 签名来源，对应方案 3.5（saved = 使用密钥管理中已保存的密钥） */
export type KeystoreMode = 'debug' | 'custom' | 'saved'

/** 产物类型 */
export type BuildType = 'apk' | 'aab'

export interface BuildConfig {
  // ---- 3.1 基本信息 ----
  appName: string
  packageName: string
  versionCode: number
  versionName: string
  targetUrl: string

  // ---- 3.2 图标与启动图 ----
  iconPath: string | null
  splashEnabled: boolean
  /** 启动画面停留时长，默认 300ms */
  splashDurationMs: number

  // ---- 3.3 WebView 行为选项 ----
  userAgent: string
  javaScriptEnabled: boolean
  zoomEnabled: boolean
  /** 是否强制禁止混合内容（默认 true，对应方案 2.1 / 5.1） */
  mixedContentNeverAllow: boolean
  customCss: string
  customJs: string
  safeBrowsing: boolean
  mediaAutoplay: boolean
  /** 是否允许 file:// 访问（默认 false，对应方案 5.1） */
  allowFileAccess: boolean

  // ---- 2.2 域名白名单 ----
  domainWhitelist: string[]
  externalLinkMode: ExternalLinkMode

  // ---- 3.4 权限勾选 ----
  permissions: string[]

  // ---- 3.5 签名配置 ----
  keystoreMode: KeystoreMode
  /** keystoreMode 为 saved 时，指向密钥管理中的条目 id */
  keystoreId?: string
  keystorePath: string | null
  keystoreAlias: string
  keystorePassword: string

  // ---- 第 9 章 可选功能 ----
  pullToRefresh: boolean
  forceZoom: boolean
  httpsOnly: boolean
  textSelection: boolean
  /** 横竖屏自动适应：true 跟随设备旋转，false 锁定竖屏 */
  allowRotation: boolean

  // ---- 第 10 章 自定义设置 ----
  exitText: string
  cacheMode: CacheMode

  // ---- 构建方式 ----
  /** local = 本机编译；cloud = GitHub Actions 云端编译 */
  buildMode: BuildMode

  // ---- 构建输出 ----
  outputDir: string
  buildType: BuildType
}

/** 构建方式 */
export type BuildMode = 'local' | 'cloud'

/** 云端构建进度 */
export interface CloudProgress {
  phase: string
  percent: number
  detail?: string
  runUrl?: string
}

export interface CloudResult {
  ok: boolean
  apkPath?: string
  error?: string
  runUrl?: string
  durationMs: number
}

/** 单项工具链检测结果 */
export interface ToolStatus {
  ok: boolean
  path?: string
  version?: string
  message?: string
}

/** 构建环境整体检测结果，对应方案 3.7 / 3.8 */
export interface EnvStatus {
  java: ToolStatus
  sdk: ToolStatus
  buildTools: ToolStatus
  platform: ToolStatus
  gradle: ToolStatus
  /** 全部就绪 */
  ready: boolean
}

/** 构建日志级别，对应方案 6.1 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** 构建阶段 */
export type BuildStage =
  | 'prepare'
  | 'template'
  | 'icon'
  | 'compile'
  | 'align'
  | 'sign'
  | 'output'
  | 'done'

export interface BuildProgress {
  stage: BuildStage
  /** 0 - 100 */
  percent: number
  detail?: string
}

export interface BuildLogLine {
  level: LogLevel
  line: string
  ts: number
}

export interface BuildResult {
  ok: boolean
  apkPath?: string
  /** 失败时保留的工程目录，对应方案 3.6「失败现场保留」 */
  workDir?: string
  errorCode?: BuildErrorCode
  error?: string
  durationMs: number
}

/** 错误码，对应方案 6.3 故障排查指南 */
export type BuildErrorCode =
  | 'ENV_MISSING'
  | 'INVALID_INPUT'
  | 'TEMPLATE_ERROR'
  | 'GRADLE_TIMEOUT'
  | 'GRADLE_FAILED'
  | 'SIGNING_ERROR'
  | 'ALIGN_ERROR'
  | 'NETWORK_ERROR'
  | 'DISK_FULL'
  | 'CANCELLED'
  | 'UNKNOWN'

export const ERROR_MESSAGES: Record<BuildErrorCode, string> = {
  ENV_MISSING: '构建环境不完整（JDK / Android SDK / Gradle 缺失）',
  INVALID_INPUT: '配置校验未通过',
  TEMPLATE_ERROR: '模板工程生成失败',
  GRADLE_TIMEOUT: 'Gradle 构建超时',
  GRADLE_FAILED: 'Gradle 构建失败，请查看日志中的错误行',
  SIGNING_ERROR: 'APK 签名失败，请检查密钥与别名',
  ALIGN_ERROR: 'zipalign 对齐失败',
  NETWORK_ERROR: '依赖下载失败，请检查网络或代理',
  DISK_FULL: '磁盘空间不足',
  CANCELLED: '构建已取消',
  UNKNOWN: '未知错误'
}

/** 可勾选权限清单，对应方案 2.4 / 3.4 */
export interface PermissionOption {
  /** 权限标识，注入时映射为具体 Android 权限 */
  key: string
  /** 界面显示标签 */
  label: string
  /** 是否敏感权限（折叠在高级区） */
  sensitive: boolean
  /** 风险提示文案 */
  risk?: string
  /** 默认勾选 */
  defaultChecked: boolean
}

export const PERMISSION_OPTIONS: PermissionOption[] = [
  { key: 'camera', label: '相机', sensitive: true, risk: '允许网页调用摄像头拍照或录像', defaultChecked: false },
  { key: 'recordAudio', label: '麦克风', sensitive: true, risk: '允许网页录制音频，存在被窃听风险', defaultChecked: false },
  { key: 'location', label: '定位', sensitive: true, risk: '允许网页获取设备地理位置，可能泄露行踪', defaultChecked: false },
  { key: 'storage', label: '文件读写', sensitive: true, risk: '允许读取/写入共享存储，用于文件上传下载', defaultChecked: false },
  { key: 'notifications', label: '通知', sensitive: false, defaultChecked: false },
  { key: 'vibrate', label: '振动', sensitive: false, defaultChecked: false },
  { key: 'bluetooth', label: '蓝牙', sensitive: true, risk: '允许网页访问蓝牙设备', defaultChecked: false },
  { key: 'nfc', label: 'NFC', sensitive: false, defaultChecked: false },
  { key: 'clipboard', label: '剪贴板', sensitive: true, risk: '允许网页读写剪贴板内容', defaultChecked: false },
  { key: 'downloads', label: '下载文件', sensitive: false, defaultChecked: true }
]

/** 缺失依赖项描述 */
export interface DependencyItem {
  key: 'java' | 'sdk' | 'buildTools' | 'platform' | 'gradle'
  label: string
  sizeHint: string
}

/** 依赖安装进度 */
export interface InstallProgress {
  phase: string
  /** 0 - 100 */
  percent: number
  detail?: string
}

/** 已保存的项目 */
export interface SavedProject {
  id: string
  name: string
  config: BuildConfig
  savedAt: number
  lastApkPath?: string
}

/** 关于信息 */
export interface AppInfo {
  name: string
  version: string
  author: string
  githubProfile: string
  githubRepo: string
  /** 联系方式（QQ） */
  contact: string
  /** 赞助/支持链接 */
  supportUrl: string
  /** 反馈 issue 地址 */
  issuesUrl: string
  license: string
  licenseText: string
}

/** 渲染进程可通过 window.api 调用的能力 */
export interface DesktopApi {
  detectEnv(): Promise<EnvStatus>
  pickIcon(): Promise<string | null>
  pickKeystore(): Promise<string | null>
  pickOutputDir(): Promise<string | null>
  startBuild(config: BuildConfig): Promise<BuildResult>
  cancelBuild(): Promise<void>
  openPath(target: string): Promise<void>
  showItemInFolder(target: string): Promise<void>
  openExternal(url: string): Promise<void>
  getDefaults(): Promise<Partial<BuildConfig>>
  saveConfig(config: BuildConfig): Promise<void>
  loadConfig(): Promise<Partial<BuildConfig> | null>
  onLog(cb: (line: BuildLogLine) => void): () => void
  onProgress(cb: (p: BuildProgress) => void): () => void

  /** 依赖检测与自举安装 */
  checkDeps(): Promise<{ ready: boolean; missing: DependencyItem[] }>
  installDeps(): Promise<{ ok: boolean; error?: string }>
  onDepsProgress(cb: (p: InstallProgress) => void): () => void

  /** 项目持久化 */
  listProjects(): Promise<SavedProject[]>
  saveProject(project: SavedProject): Promise<void>
  deleteProject(id: string): Promise<void>

  /** 关于信息 */
  getAppInfo(): Promise<AppInfo>

  /** 语言 */
  getLang(): Promise<Lang>
  setLang(lang: Lang): Promise<void>

  /** 密钥管理 */
  listKeys(): Promise<KeyEntry[]>
  createKey(req: NewKeyRequest): Promise<KeyResult>
  importKey(req: ImportKeyRequest): Promise<KeyResult>
  deleteKey(id: string): Promise<void>
  revealKeyPassword(id: string): Promise<{ storePassword: string; keyPassword: string }>

  /** 检查更新 */
  checkUpdate(): Promise<UpdateCheckResult>

  /** 从目标网址抓取网站图标 */
  fetchSiteIcon(url: string): Promise<{ ok: boolean; path?: string; error?: string }>

  /** GitHub 云端构建 */
  cloudTokenStatus(): Promise<{ has: boolean; login?: string }>
  setCloudToken(token: string): Promise<{ ok: boolean; error?: string; login?: string }>
  startCloudBuild(config: BuildConfig): Promise<CloudResult>
  cancelCloudBuild(): Promise<void>
  onCloudProgress(cb: (p: CloudProgress) => void): () => void
}

/** 界面语言 */
export type Lang = 'zh' | 'en'

/** 密钥库条目（不含明文密码） */
export interface KeyEntry {
  id: string
  /** 显示用文件名，如 my-release.jks */
  fileName: string
  /** 密钥文件绝对路径 */
  path: string
  alias: string
  /** 有效期截止时间戳，null 表示未知 */
  validUntil: number | null
  createdAt: number
}

export interface NewKeyRequest {
  /** 不含 .jks 后缀的文件名 */
  fileName: string
  alias: string
  storePassword: string
  keyPassword: string
  /** 有效期天数 */
  validityDays: number
}

export interface ImportKeyRequest {
  sourcePath: string
  alias: string
  storePassword: string
  keyPassword: string
}

export interface KeyResult {
  ok: boolean
  error?: string
  entry?: KeyEntry
}

export interface UpdateCheckResult {
  ok: boolean
  current: string
  latest?: string
  url?: string
  hasUpdate?: boolean
  error?: string
}
