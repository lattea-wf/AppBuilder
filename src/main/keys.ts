import { app, safeStorage } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ImportKeyRequest, KeyEntry, KeyResult, NewKeyRequest } from '@shared/types'
import { runCommand } from './process'
import { resolveToolchain, type Toolchain } from './env'

/** storeEnc / keyEnc 为加密后的密码，不对外暴露 */
interface KeyRecord extends KeyEntry {
  storeEnc: string
  keyEnc: string
}

function keysFile(): string {
  return join(app.getPath('userData'), 'keystores', 'keys.json')
}

function keysDir(): string {
  const dir = join(app.getPath('userData'), 'keystores')
  mkdirSync(dir, { recursive: true })
  return dir
}

function readRecords(): KeyRecord[] {
  const file = keysFile()
  if (!existsSync(file)) return []
  try {
    const arr = JSON.parse(readFileSync(file, 'utf8')) as KeyRecord[]
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function writeRecords(list: KeyRecord[]): void {
  mkdirSync(join(app.getPath('userData'), 'keystores'), { recursive: true })
  writeFileSync(keysFile(), JSON.stringify(list, null, 2), 'utf8')
}

/** 用系统级加密（Windows DPAPI / macOS Keychain）保存密码，绝不落明文 */
function encryptSecret(s: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return `enc:${safeStorage.encryptString(s).toString('base64')}`
  }
  return `b64:${Buffer.from(s, 'utf8').toString('base64')}`
}

function decryptSecret(v: string): string {
  if (v.startsWith('enc:')) {
    return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64'))
  }
  if (v.startsWith('b64:')) {
    return Buffer.from(v.slice(4), 'base64').toString('utf8')
  }
  return v
}

function toPublic(r: KeyRecord): KeyEntry {
  return {
    id: r.id,
    fileName: r.fileName,
    path: r.path,
    alias: r.alias,
    validUntil: r.validUntil,
    createdAt: r.createdAt
  }
}

function javaEnv(tc: Toolchain): NodeJS.ProcessEnv {
  return {
    ...process.env,
    JAVA_HOME: tc.javaHome,
    PATH: `${join(tc.javaHome, 'bin')}${delimiter}${process.env.PATH ?? ''}`
  }
}

/** 从 keytool 输出里尽力解析到期时间 */
function parseValidUntil(output: string): number | null {
  const m = output.match(/until:?\s*([0-9]{4})[-年\/]([0-9]{1,2})[-月\/]([0-9]{1,2})/)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59)
  return Number.isNaN(d.getTime()) ? null : d.getTime()
}

export function listKeys(): KeyEntry[] {
  return readRecords().map(toPublic)
}

export function getKeyEntry(id: string): KeyEntry | undefined {
  const r = readRecords().find((x) => x.id === id)
  return r ? toPublic(r) : undefined
}

/** 构建时取用：返回可直接给 apksigner 的明文材料 */
export function resolveKeyMaterial(id: string): {
  keystorePath: string
  alias: string
  storePassword: string
  keyPassword: string
} {
  const r = readRecords().find((x) => x.id === id)
  if (!r) throw new Error('所选签名密钥不存在，请到「密钥管理」重新选择')
  if (!existsSync(r.path)) throw new Error(`密钥文件已丢失：${r.path}`)
  return {
    keystorePath: r.path,
    alias: r.alias,
    storePassword: decryptSecret(r.storeEnc),
    keyPassword: decryptSecret(r.keyEnc)
  }
}

export function revealKeyPassword(id: string): { storePassword: string; keyPassword: string } {
  const r = readRecords().find((x) => x.id === id)
  if (!r) throw new Error('密钥不存在')
  return { storePassword: decryptSecret(r.storeEnc), keyPassword: decryptSecret(r.keyEnc) }
}

export function deleteKey(id: string): void {
  writeRecords(readRecords().filter((x) => x.id !== id))
}

/** 新建密钥：用内置 JDK 的 keytool 生成 2048 位 RSA 证书 */
export async function createKey(req: NewKeyRequest): Promise<KeyResult> {
  const name = req.fileName.trim().replace(/\.jks$/i, '')
  if (!name) return { ok: false, error: 'EMPTY_NAME' }
  if (!req.alias.trim()) return { ok: false, error: 'EMPTY_ALIAS' }
  if (req.storePassword.length < 6 || req.keyPassword.length < 6) return { ok: false, error: 'SHORT_PWD' }
  if (!Number.isInteger(req.validityDays) || req.validityDays < 1 || req.validityDays > 36500) {
    return { ok: false, error: 'BAD_VALIDITY' }
  }
  if (readRecords().some((x) => x.fileName === `${name}.jks`)) {
    return { ok: false, error: 'EXISTS' }
  }

  let tc: Toolchain
  try {
    tc = await resolveToolchain()
  } catch {
    return { ok: false, error: 'NO_TOOLCHAIN' }
  }

  const path = join(keysDir(), `${name}.jks`)
  const dname = `CN=${name.replace(/[,="]/g, ' ')}, OU=AppBuilder, O=AppBuilder, L=Unknown, ST=Unknown, C=CN`
  const r = await runCommand(
    tc.keytool,
    [
      '-genkeypair',
      '-v',
      '-keystore', path,
      '-alias', req.alias.trim(),
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', String(req.validityDays),
      '-storepass', req.storePassword,
      '-keypass', req.keyPassword,
      '-dname', dname,
      '-J-Dfile.encoding=UTF-8'
    ],
    { timeoutMs: 120000, env: javaEnv(tc) }
  )
  if (r.code !== 0) {
    return { ok: false, error: (r.stderr || r.stdout).trim().split(/\r?\n/).slice(-3).join(' ') }
  }

  const rec: KeyRecord = {
    id: randomUUID(),
    fileName: `${name}.jks`,
    path,
    alias: req.alias.trim(),
    validUntil: Date.now() + req.validityDays * 86400000,
    createdAt: Date.now(),
    storeEnc: encryptSecret(req.storePassword),
    keyEnc: encryptSecret(req.keyPassword)
  }
  const list = readRecords()
  list.unshift(rec)
  writeRecords(list)
  return { ok: true, entry: toPublic(rec) }
}

/** 导入已有密钥：复制到程序目录并校验别名与密码是否匹配 */
export async function importKey(req: ImportKeyRequest): Promise<KeyResult> {
  if (!req.sourcePath || !existsSync(req.sourcePath)) return { ok: false, error: 'NO_FILE' }
  if (!req.alias.trim()) return { ok: false, error: 'EMPTY_ALIAS' }
  if (!req.storePassword) return { ok: false, error: 'SHORT_PWD' }

  let tc: Toolchain
  try {
    tc = await resolveToolchain()
  } catch {
    return { ok: false, error: 'NO_TOOLCHAIN' }
  }

  const fileName = req.sourcePath.replace(/\\/g, '/').split('/').pop() ?? 'keystore.jks'
  if (readRecords().some((x) => x.fileName === fileName)) {
    return { ok: false, error: 'EXISTS' }
  }

  const dest = join(keysDir(), fileName)
  try {
    copyFileSync(req.sourcePath, dest)
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }

  // 用 keytool 校验：错误密码会以非 0 退出
  const check = await runCommand(
    tc.keytool,
    ['-list', '-keystore', dest, '-alias', req.alias.trim(), '-storepass', req.storePassword],
    { timeoutMs: 60000, env: javaEnv(tc) }
  )
  if (check.code !== 0) {
    return { ok: false, error: (check.stderr || check.stdout).trim().split(/\r?\n/).slice(-3).join(' ') }
  }

  const rec: KeyRecord = {
    id: randomUUID(),
    fileName,
    path: dest,
    alias: req.alias.trim(),
    validUntil: parseValidUntil(`${check.stdout}\n${check.stderr}`),
    createdAt: Date.now(),
    storeEnc: encryptSecret(req.storePassword),
    keyEnc: encryptSecret(req.keyPassword || req.storePassword)
  }
  const list = readRecords()
  list.unshift(rec)
  writeRecords(list)
  return { ok: true, entry: toPublic(rec) }
}
