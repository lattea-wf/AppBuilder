import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { BuildConfig } from '@shared/types'
import { runOrThrow, runCommand } from './process'
import { resolveKeyMaterial } from './keys'
import type { Toolchain } from './env'

/**
 * apksigner.bat / keytool 依赖 JAVA_HOME 或 PATH 中的 java。
 * 桌面端可能从未配置过系统级 JAVA_HOME（工具链是随程序内置的），
 * 因此每次调用签名相关命令都必须显式注入内置 JDK 的路径。
 */
function javaEnv(toolchain: Toolchain): NodeJS.ProcessEnv {
  return {
    ...process.env,
    JAVA_HOME: toolchain.javaHome,
    PATH: `${join(toolchain.javaHome, 'bin')}${delimiter}${process.env.PATH ?? ''}`
  }
}

export interface SignContext {
  toolchain: Toolchain
  /** 自动签名 keystore 的持久化目录（userData/keystores） */
  keystoreHome: string
  log: (line: string) => void
}

export interface SigningMaterial {
  keystorePath: string
  alias: string
  storePassword: string
  keyPassword: string
  generated: boolean
}

/** 生成随机密码，仅字母数字，避免命令行转义问题 */
function randomPassword(length = 20): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const bytes = randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) out += chars[bytes[i] % chars.length]
  return out
}

function defaultAlias(packageName: string): string {
  return packageName.split('.').pop() || 'appkey'
}

interface AutoKeystoreMeta {
  alias: string
  storePassword: string
  keyPassword: string
  createdAt: string
}

/**
 * 准备签名材料，对应方案 3.5：
 * - 自动模式：按包名维护一套长期有效的 keystore，保证同一应用多次构建签名一致。
 * - 自定义模式：直接使用用户提供的 keystore。
 */
export async function prepareSigning(cfg: BuildConfig, ctx: SignContext): Promise<SigningMaterial> {
  // 使用「密钥管理」中已保存的密钥
  if (cfg.keystoreMode === 'saved') {
    if (!cfg.keystoreId) throw new Error('未选择签名密钥，请到「密钥管理」选择或新建一个')
    const m = resolveKeyMaterial(cfg.keystoreId)
    ctx.log(`使用密钥管理中的已有密钥：${m.keystorePath}`)
    return { ...m, generated: false }
  }

  if (cfg.keystoreMode === 'custom') {
    if (!cfg.keystorePath || !existsSync(cfg.keystorePath)) {
      throw new Error(`Keystore 文件不存在：${cfg.keystorePath}`)
    }
    if (!cfg.keystoreAlias) throw new Error('未填写密钥别名')
    if (!cfg.keystorePassword) throw new Error('未填写密钥密码')
    return {
      keystorePath: cfg.keystorePath,
      alias: cfg.keystoreAlias,
      storePassword: cfg.keystorePassword,
      keyPassword: cfg.keystorePassword,
      generated: false
    }
  }

  mkdirSync(ctx.keystoreHome, { recursive: true })
  const safeName = cfg.packageName.replace(/[^A-Za-z0-9._-]/g, '_')
  const keystorePath = join(ctx.keystoreHome, `${safeName}.jks`)
  const metaPath = join(ctx.keystoreHome, `${safeName}.json`)

  if (existsSync(keystorePath) && existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as AutoKeystoreMeta
      ctx.log(`复用已有自动签名证书：${keystorePath}`)
      return {
        keystorePath,
        alias: meta.alias,
        storePassword: meta.storePassword,
        keyPassword: meta.keyPassword,
        generated: false
      }
    } catch {
      ctx.log('自动签名配置损坏，将重新生成证书')
    }
  }

  const alias = defaultAlias(cfg.packageName)
  const password = randomPassword(20)
  const dname = `CN=${cfg.appName.replace(/[,="]/g, ' ')}, OU=AppBuilder, O=AppBuilder, L=Unknown, ST=Unknown, C=CN`

  ctx.log('未检测到自动签名证书，正在生成新的 2048 位 RSA 证书（有效期 10000 天）…')

  await runOrThrow(
    ctx.toolchain.keytool,
    [
      '-genkeypair',
      '-v',
      '-keystore',
      keystorePath,
      '-alias',
      alias,
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '10000',
      '-storepass',
      password,
      '-keypass',
      password,
      '-dname',
      dname,
      '-J-Dfile.encoding=UTF-8'
    ],
    { onLine: ctx.log, timeoutMs: 120000, env: javaEnv(ctx.toolchain) }
  )

  const meta: AutoKeystoreMeta = {
    alias,
    storePassword: password,
    keyPassword: password,
    createdAt: new Date().toISOString()
  }
  writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8')
  ctx.log(`自动签名证书已生成：${keystorePath}`)

  return { keystorePath, alias, storePassword: password, keyPassword: password, generated: true }
}

/**
 * zipalign 4 字节对齐。
 * 必须先对齐再签名，否则对齐填充会破坏签名（方案 4.3 原文顺序需修正）。
 */
export async function alignApk(
  toolchain: Toolchain,
  inputApk: string,
  outputApk: string,
  log: (line: string) => void
): Promise<void> {
  log('正在执行 zipalign 4 字节对齐…')
  await runOrThrow(toolchain.zipalign, ['-p', '-f', '-v', '4', inputApk, outputApk], {
    onLine: log,
    timeoutMs: 180000,
    env: javaEnv(toolchain)
  })
}

/** 使用 apksigner 签名，启用 v1/v2/v3 */
export async function signApk(
  toolchain: Toolchain,
  inputApk: string,
  outputApk: string,
  material: SigningMaterial,
  log: (line: string) => void
): Promise<void> {
  log('正在使用 apksigner 签名（v1 + v2 + v3）…')
  await runOrThrow(
    toolchain.apksigner,
    [
      'sign',
      '--ks',
      material.keystorePath,
      '--ks-key-alias',
      material.alias,
      '--ks-pass',
      `pass:${material.storePassword}`,
      '--key-pass',
      `pass:${material.keyPassword}`,
      '--v1-signing-enabled',
      'true',
      '--v2-signing-enabled',
      'true',
      '--v3-signing-enabled',
      'true',
      '--out',
      outputApk,
      inputApk
    ],
    { onLine: log, timeoutMs: 180000, env: javaEnv(toolchain) }
  )
}

export interface VerifyResult {
  verified: boolean
  schemes: string[]
  certDn: string
  raw: string
}

/** 验证签名有效性，用于构建结束后的自检 */
export async function verifyApk(toolchain: Toolchain, apkPath: string): Promise<VerifyResult> {
  const r = await runCommand(toolchain.apksigner, ['verify', '--verbose', '--print-certs', apkPath], {
    timeoutMs: 120000,
    env: javaEnv(toolchain)
  })
  const raw = `${r.stdout}\n${r.stderr}`.trim()
  const schemes: string[] = []
  if (/Verified using v1 scheme.*true/i.test(raw)) schemes.push('v1')
  if (/Verified using v2 scheme.*true/i.test(raw)) schemes.push('v2')
  if (/Verified using v3 scheme.*true/i.test(raw)) schemes.push('v3')
  if (/Verified using v4 scheme.*true/i.test(raw)) schemes.push('v4')

  const dnMatch = raw.match(/Signer #1 certificate DN:\s*(.+)/)
  return {
    verified: r.code === 0,
    schemes,
    certDn: dnMatch ? dnMatch[1].trim() : '',
    raw
  }
}
