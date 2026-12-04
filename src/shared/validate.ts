import type { BuildConfig } from './types'

export interface ValidationIssue {
  field: keyof BuildConfig | 'general'
  message: string
}

/**
 * 包名校验，对应方案 3.1 / 5.2。
 * 规则：至少两段、每段以字母开头、仅含字母数字下划线、总长 <= 255。
 */
export function validatePackageName(name: string): string | null {
  if (!name) return '包名不能为空'
  if (name.length > 255) return '包名长度不能超过 255 个字符'
  if (/[^A-Za-z0-9._]/.test(name)) return '包名仅允许字母、数字、点和下划线'
  const parts = name.split('.')
  if (parts.length < 2) return '包名至少需要两段，例如 com.example.app'
  for (const p of parts) {
    if (!p) return '包名不能包含连续的或首尾的点号'
    if (!/^[A-Za-z_]/.test(p)) return `包名段「${p}」必须以字母或下划线开头`
  }
  const reserved = ['java', 'android', 'kotlin', 'javax']
  if (reserved.includes(parts[0].toLowerCase())) {
    return `包名首段不能使用保留字「${parts[0]}」`
  }
  return null
}

/** URL 校验，仅允许 http / https */
export function validateUrl(raw: string): string | null {
  if (!raw) return '目标网址不能为空'
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return '目标网址格式不正确，需以 http:// 或 https:// 开头'
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return '目标网址仅支持 http 或 https 协议'
  }
  if (!u.hostname) return '目标网址缺少主机名'
  return null
}

/** 从网址反向推导默认包名，对应方案 3.1 */
export function derivePackageName(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    const host = u.hostname.replace(/^www\./, '')
    const segs = host.split('.').filter(Boolean).reverse()
    const cleaned = segs.map((s) => s.replace(/[^a-zA-Z0-9]/g, '_'))
    const fixed = cleaned.map((s) => (/^[0-9]/.test(s) ? `a${s}` : s))
    const pkg = fixed.join('.')
    return validatePackageName(pkg) ? 'com.example.webapp' : pkg
  } catch {
    return 'com.example.webapp'
  }
}

/** 应用名校验 */
export function validateAppName(name: string): string | null {
  if (!name || !name.trim()) return '应用名称不能为空'
  if (name.length > 60) return '应用名称不能超过 60 个字符'
  if (/[<>"'&\\]/.test(name)) return '应用名称不能包含 < > " \' & \\ 等字符'
  return null
}

/** 版本名校验 */
export function validateVersionName(v: string): string | null {
  if (!v) return '版本名不能为空'
  if (!/^[A-Za-z0-9._-]+$/.test(v)) return '版本名仅允许字母、数字、点、下划线和连字符'
  return null
}

/** 域名白名单条目校验 */
export function validateDomain(d: string): string | null {
  if (!d) return '域名不能为空'
  if (/^https?:\/\//.test(d)) return '域名白名单请填写纯域名，不要带协议头'
  if (!/^(\*\.)?([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/.test(d)) return `域名「${d}」格式不正确`
  return null
}

/**
 * 全量配置校验，返回所有问题（而非遇到第一个就停），
 * 便于 GUI 一次性标红全部错误字段。
 */
export function validateConfig(cfg: BuildConfig): ValidationIssue[] {
  const issues: ValidationIssue[] = []

  const appNameErr = validateAppName(cfg.appName)
  if (appNameErr) issues.push({ field: 'appName', message: appNameErr })

  const pkgErr = validatePackageName(cfg.packageName)
  if (pkgErr) issues.push({ field: 'packageName', message: pkgErr })

  const urlErr = validateUrl(cfg.targetUrl)
  if (urlErr) issues.push({ field: 'targetUrl', message: urlErr })

  if (!Number.isInteger(cfg.versionCode) || cfg.versionCode < 1) {
    issues.push({ field: 'versionCode', message: '版本号必须为大于 0 的整数' })
  }
  if (cfg.versionCode > 2100000000) {
    issues.push({ field: 'versionCode', message: '版本号不能超过 2100000000' })
  }

  const vnErr = validateVersionName(cfg.versionName)
  if (vnErr) issues.push({ field: 'versionName', message: vnErr })

  for (const d of cfg.domainWhitelist) {
    const e = validateDomain(d)
    if (e) issues.push({ field: 'domainWhitelist', message: e })
  }

  if (cfg.httpsOnly && cfg.targetUrl.startsWith('http://')) {
    issues.push({
      field: 'targetUrl',
      message: '已开启「仅 HTTPS 内容」，目标网址不能使用 http://'
    })
  }

  if (!cfg.outputDir) {
    issues.push({ field: 'outputDir', message: '请选择输出目录' })
  }

  if (cfg.splashEnabled && (!Number.isInteger(cfg.splashDurationMs) || cfg.splashDurationMs < 0)) {
    issues.push({ field: 'splashDurationMs', message: '启动画面时长必须为非负整数（毫秒）' })
  }

  if (cfg.keystoreMode === 'custom') {
    if (!cfg.keystorePath) issues.push({ field: 'keystorePath', message: '请选择 Keystore 文件' })
    if (!cfg.keystoreAlias) issues.push({ field: 'keystoreAlias', message: '请填写密钥别名' })
    if (!cfg.keystorePassword) {
      issues.push({ field: 'keystorePassword', message: '请填写密钥密码' })
    }
  }

  return issues
}
