import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { EnvStatus, ToolStatus } from '@shared/types'

const execFileAsync = promisify(execFile)

/** 目标 Android API 级别，对应方案 2.6 Target SDK 规划 */
export const TARGET_SDK = 34
/** 使用的 Build-Tools 版本 */
export const BUILD_TOOLS_VERSION = '34.0.0'

/**
 * 工具链根目录（resource）。
 * 打包后位于 exe 同级的 resource 目录；开发态位于工程目录的上一级。
 * 对应方案 4.1「环境隔离：所有工具存入程序数据目录」。
 */
export function getResourceRoot(): string {
  const envOverride = process.env.APK_BUILDER_RESOURCE
  if (envOverride && existsSync(envOverride)) return envOverride
  if (app.isPackaged) {
    return join(resolve(app.getPath('exe'), '..'), 'resource')
  }
  return resolve(app.getAppPath(), '..', 'resource')
}

function firstExisting(candidates: string[]): string | undefined {
  for (const c of candidates) {
    try {
      if (c && existsSync(c)) return c
    } catch {
      /* ignore */
    }
  }
  return undefined
}

/** 在指定目录下按版本号倒序取第一个子目录（用于 build-tools / platforms） */
function latestChildDir(parent: string): string | undefined {
  try {
    if (!existsSync(parent)) return undefined
    const dirs = readdirSync(parent)
      .filter((n) => statSync(join(parent, n)).isDirectory())
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    return dirs.length ? join(parent, dirs[0]) : undefined
  } catch {
    return undefined
  }
}

async function probeJava(javaExe: string): Promise<ToolStatus> {
  try {
    const { stderr, stdout } = await execFileAsync(javaExe, ['-version'], {
      timeout: 15000,
      windowsHide: true
    })
    const text = `${stderr}\n${stdout}`
    const m = text.match(/version "([^"]+)"/)
    const ver = m ? m[1] : 'unknown'
    const major = Number(ver.split('.')[0])
    if (Number.isFinite(major) && major < 17) {
      return {
        ok: false,
        path: javaExe,
        version: ver,
        message: `JDK 版本过低（${ver}），AGP 8.x 需要 JDK 17 及以上`
      }
    }
    return { ok: true, path: javaExe, version: ver }
  } catch (e) {
    return { ok: false, path: javaExe, message: `无法执行 java：${(e as Error).message}` }
  }
}

/**
 * 检测构建环境。
 * 优先使用 resource 目录下的隔离工具链，其次回落到系统环境变量。
 */
export async function detectEnv(): Promise<EnvStatus> {
  const res = getResourceRoot()

  // ---- JDK ----
  const jdkDir = latestChildDir(join(res, 'jdk'))
  const javaExe = firstExisting([
    jdkDir ? join(jdkDir, 'bin', 'java.exe') : '',
    process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java.exe') : '',
    'C:\\Program Files\\Java\\jdk-17\\bin\\java.exe'
  ])
  const java: ToolStatus = javaExe
    ? await probeJava(javaExe)
    : { ok: false, message: '未找到 JDK 17，请将 JDK 放入 resource\\jdk 或设置 JAVA_HOME' }

  // ---- Android SDK ----
  const sdkCandidates = [
    join(res, 'android-sdk'),
    process.env.ANDROID_HOME ?? '',
    process.env.ANDROID_SDK_ROOT ?? '',
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : ''
  ]
  const sdkDir = firstExisting(sdkCandidates)
  const sdk: ToolStatus = sdkDir
    ? { ok: true, path: sdkDir }
    : { ok: false, message: '未找到 Android SDK，请将 SDK 放入 resource\\android-sdk' }

  // ---- Build-Tools ----
  let buildTools: ToolStatus = { ok: false, message: '未找到 Build-Tools' }
  if (sdkDir) {
    const exact = join(sdkDir, 'build-tools', BUILD_TOOLS_VERSION)
    const btDir = existsSync(exact) ? exact : latestChildDir(join(sdkDir, 'build-tools'))
    if (btDir) {
      const apksigner = join(btDir, 'apksigner.bat')
      const zipalign = join(btDir, 'zipalign.exe')
      const ok = existsSync(apksigner) && existsSync(zipalign)
      buildTools = {
        ok,
        path: btDir,
        version: btDir.split(/[\\/]/).pop(),
        message: ok ? undefined : 'Build-Tools 缺少 apksigner 或 zipalign'
      }
    }
  }

  // ---- Platform ----
  let platform: ToolStatus = { ok: false, message: `未找到 platforms\\android-${TARGET_SDK}` }
  if (sdkDir) {
    const p = join(sdkDir, 'platforms', `android-${TARGET_SDK}`)
    if (existsSync(join(p, 'android.jar'))) {
      platform = { ok: true, path: p, version: String(TARGET_SDK) }
    }
  }

  // ---- Gradle ----
  const gradleDir = latestChildDir(join(res, 'gradle'))
  const gradleBat = gradleDir ? join(gradleDir, 'bin', 'gradle.bat') : undefined
  const gradle: ToolStatus =
    gradleBat && existsSync(gradleBat)
      ? { ok: true, path: gradleDir, version: gradleDir!.split(/[\\/]/).pop() }
      : { ok: false, message: '未找到 Gradle，请将 Gradle 放入 resource\\gradle' }

  return {
    java,
    sdk,
    buildTools,
    platform,
    gradle,
    ready: java.ok && sdk.ok && buildTools.ok && platform.ok && gradle.ok
  }
}

/** 供编排层使用的工具链路径集合 */
export interface Toolchain {
  javaHome: string
  javaExe: string
  sdkDir: string
  buildToolsDir: string
  apksigner: string
  zipalign: string
  keytool: string
  gradleBat: string
  resourceRoot: string
}

/** 从环境检测结果中提取可用路径，缺失时抛错 */
export async function resolveToolchain(): Promise<Toolchain> {
  const env = await detectEnv()
  if (!env.ready) {
    const missing = Object.entries(env)
      .filter(([k, v]) => k !== 'ready' && typeof v === 'object' && !(v as ToolStatus).ok)
      .map(([k]) => k)
      .join(', ')
    throw new Error(`构建环境不完整，缺少：${missing}`)
  }
  const javaExe = env.java.path!
  return {
    javaHome: resolve(javaExe, '..', '..'),
    javaExe,
    sdkDir: env.sdk.path!,
    buildToolsDir: env.buildTools.path!,
    apksigner: join(env.buildTools.path!, 'apksigner.bat'),
    zipalign: join(env.buildTools.path!, 'zipalign.exe'),
    keytool: resolve(javaExe, '..', 'keytool.exe'),
    gradleBat: join(env.gradle.path!, 'bin', 'gradle.bat'),
    resourceRoot: getResourceRoot()
  }
}
