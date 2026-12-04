import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type {
  BuildConfig,
  BuildErrorCode,
  BuildProgress,
  BuildResult,
  LogLevel
} from '@shared/types'
import { ERROR_MESSAGES } from '@shared/types'
import { resolveToolchain, type Toolchain } from './env'
import { validateConfig } from './validate'
import { prepareProject } from './template'
import { runOrThrow, runCommand } from './process'
import { alignApk, prepareSigning, signApk, verifyApk } from './signing'

export interface BuildHandlers {
  log: (level: LogLevel, line: string) => void
  progress: (p: BuildProgress) => void
}

/**
 * 模板工程根目录。
 * 模板已打进 app.asar 内，因此打包态与开发态都指向 app.getAppPath()。
 * Electron 对 asar 内的路径做了 fs 补丁，readdirSync / readFileSync 均可正常读取。
 */
export function getTemplateDir(): string {
  return join(app.getAppPath(), 'templates', 'webview-template')
}

function safeFileName(s: string): string {
  const cleaned = s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim()
  return cleaned || 'app'
}

/** 在目录中递归查找第一个 apk */
function findApk(dir: string): string | null {
  if (!existsSync(dir)) return null
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()!
    let entries: string[]
    try {
      entries = readdirSync(cur)
    } catch {
      continue
    }
    for (const name of entries) {
      const full = join(cur, name)
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isDirectory()) stack.push(full)
      else if (name.toLowerCase().endsWith('.apk')) return full
    }
  }
  return null
}

/** 根据错误信息推断错误码，对应方案 6.3 故障排查指南 */
function classifyError(err: unknown): BuildErrorCode {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase()
  if (msg.includes('构建已取消')) return 'CANCELLED'
  if (msg.includes('超时')) return 'GRADLE_TIMEOUT'
  if (
    msg.includes('could not resolve') ||
    msg.includes('connection timed out') ||
    msg.includes('unknownhost') ||
    msg.includes('network is unreachable') ||
    msg.includes('ssl')
  ) {
    return 'NETWORK_ERROR'
  }
  if (msg.includes('no space left') || msg.includes('磁盘空间')) return 'DISK_FULL'
  if (msg.includes('apksigner') || msg.includes('keystore') || msg.includes('签名')) {
    return 'SIGNING_ERROR'
  }
  if (msg.includes('zipalign') || msg.includes('对齐')) return 'ALIGN_ERROR'
  if (msg.includes('配置校验')) return 'INVALID_INPUT'
  if (msg.includes('模板')) return 'TEMPLATE_ERROR'
  if (msg.includes('环境')) return 'ENV_MISSING'
  if (msg.includes('gradle') || msg.includes('任务执行失败')) return 'GRADLE_FAILED'
  return 'UNKNOWN'
}

/**
 * 构建结束后停止 Gradle Daemon，对应方案 4.5「Daemon 清理：释放内存」。
 * Daemon 由内置 JDK 启动并常驻，会一直占用 resource 目录下的 jar 与 dll，
 * 导致重新打包 exe（覆盖 release 目录）时报「文件正由另一进程使用」。
 * 停止失败不影响构建结果。
 */
async function stopGradleDaemon(toolchain: Toolchain, log: (level: LogLevel, line: string) => void): Promise<void> {
  try {
    log('debug', '正在停止 Gradle Daemon 以释放资源…')
    await runCommand(toolchain.gradleBat, ['--stop'], {
      cwd: toolchain.resourceRoot,
      env: { ...process.env, JAVA_HOME: toolchain.javaHome },
      timeoutMs: 60000
    })
    log('debug', 'Gradle Daemon 已停止')
  } catch {
    // 停止失败不影响构建结果
  }
}

/**
 * 完整构建流程编排，对应方案 4.2 / 4.3。
 * 模板展开 → 配置注入 → 图标生成 → Gradle 编译 → zipalign → apksigner → 产物复制
 */
export async function executeBuild(
  cfg: BuildConfig,
  handlers: BuildHandlers,
  signal: AbortSignal
): Promise<BuildResult> {
  const startedAt = Date.now()
  const { log, progress } = handlers
  let workDir = ''
  let toolchainRef: Toolchain | null = null

  const step = (stage: BuildProgress['stage'], percent: number, detail?: string): void => {
    progress({ stage, percent, detail })
  }

  try {
    // ---- 1. 输入校验 ----
    step('prepare', 2, '校验配置')
    const issues = validateConfig(cfg)
    if (issues.length > 0) {
      const text = issues.map((i) => `${i.field}: ${i.message}`).join('；')
      throw new Error(`配置校验未通过：${text}`)
    }
    log('info', '配置校验通过')

    // ---- 2. 环境检测 ----
    step('prepare', 5, '检测构建环境')
    const toolchain: Toolchain = await resolveToolchain()
    toolchainRef = toolchain
    log('info', `JDK: ${toolchain.javaHome}`)
    log('info', `Android SDK: ${toolchain.sdkDir}`)
    log('info', `Build-Tools: ${toolchain.buildToolsDir}`)
    log('info', `Gradle: ${toolchain.gradleBat}`)

    // ---- 3. 建立工作目录 ----
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    workDir = join(app.getPath('userData'), 'workspace', `build-${stamp}`)
    mkdirSync(workDir, { recursive: true })
    log('info', `工作目录：${workDir}`)

    if (signal.aborted) throw new Error('构建已取消')

    // ---- 4. 展开模板并注入配置 ----
    step('template', 8, '生成工程文件')
    const prepared = prepareProject({
      config: cfg,
      workspaceDir: workDir,
      templateDir: getTemplateDir(),
      sdkDir: toolchain.sdkDir
    })
    log('info', `工程已生成：${prepared.projectDir}`)
    log('debug', `注入权限 ${prepared.permissions.length} 项：${prepared.permissions.join(', ')}`)

    // ---- 5. 图标生成 ----
    step('icon', 12, '生成启动器图标')
    log('info', `图标生成完成，自适应图标背景色 ${prepared.iconBackground}`)

    if (signal.aborted) throw new Error('构建已取消')

    // ---- 6. Gradle 编译 ----
    step('compile', 15, 'Gradle 编译中')
    log('info', '开始执行 Gradle assembleRelease（首次构建需下载依赖，可能耗时数分钟）')

    let taskCount = 0
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      JAVA_HOME: toolchain.javaHome,
      ANDROID_HOME: toolchain.sdkDir,
      ANDROID_SDK_ROOT: toolchain.sdkDir,
      GRADLE_OPTS: '-Dfile.encoding=UTF-8'
    }

    await runOrThrow(
      toolchain.gradleBat,
      ['assembleRelease', '--console=plain', '--stacktrace'],
      {
        cwd: prepared.projectDir,
        env,
        signal,
        timeoutMs: 30 * 60 * 1000,
        onLine: (line) => {
          if (line.startsWith('> Task ') || line.startsWith('> Task:')) {
            taskCount++
            const pct = Math.min(84, 15 + Math.round((taskCount / 60) * 69))
            step('compile', pct, `Gradle 编译中（已完成 ${taskCount} 个任务）`)
          }
          const level: LogLevel = /^FAILURE|^error:|FAILED|Exception/i.test(line)
            ? 'error'
            : /^warn|warning:|deprecat/i.test(line)
              ? 'warn'
              : 'info'
          log(level, line)
        }
      }
    )
    log('info', `Gradle 构建完成，共执行 ${taskCount} 个任务`)

    // ---- 7. 定位未签名产物 ----
    const outputsDir = join(prepared.projectDir, 'app/build/outputs/apk/release')
    const unsignedApk = findApk(outputsDir)
    if (!unsignedApk) throw new Error(`Gradle 未产出 APK，请检查 ${outputsDir}`)
    log('info', `未签名 APK：${unsignedApk}`)

    if (signal.aborted) throw new Error('构建已取消')

    // ---- 8. zipalign 对齐 ----
    step('align', 86, '对齐 APK')
    const alignedApk = join(workDir, 'app-aligned.apk')
    await alignApk(toolchain, unsignedApk, alignedApk, (l) => log('info', l))

    if (signal.aborted) throw new Error('构建已取消')

    // ---- 9. 准备签名材料并签名 ----
    step('sign', 91, '签名 APK')
    const material = await prepareSigning(cfg, {
      toolchain,
      keystoreHome: join(app.getPath('userData'), 'keystores'),
      log: (l) => log('info', l)
    })
    const signedApk = join(workDir, 'app-signed.apk')
    await signApk(toolchain, alignedApk, signedApk, material, (l) => log('info', l))

    // ---- 10. 验证签名 ----
    step('sign', 95, '验证签名')
    const verified = await verifyApk(toolchain, signedApk)
    if (!verified.verified) {
      throw new Error(`APK 签名验证失败：\n${verified.raw.slice(0, 2000)}`)
    }
    log('info', `签名验证通过，签名方案：${verified.schemes.join(' + ') || '未知'}`)
    log('info', `证书主体：${verified.certDn}`)

    // ---- 11. 复制到输出目录 ----
    step('output', 98, '写入输出目录')
    if (!existsSync(cfg.outputDir)) mkdirSync(cfg.outputDir, { recursive: true })
    const finalName = `${safeFileName(cfg.appName)}-${safeFileName(cfg.versionName)}.apk`
    const finalPath = join(cfg.outputDir, finalName)
    copyFileSync(signedApk, finalPath)
    log('info', `APK 已输出：${finalPath}`)

    step('done', 100, '构建完成')
    log('info', `构建成功，耗时 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒`)

    return { ok: true, apkPath: finalPath, workDir, durationMs: Date.now() - startedAt }
  } catch (err) {
    const code = classifyError(err)
    const raw = err instanceof Error ? err.message : String(err)
    const message = raw || ERROR_MESSAGES[code]
    log('error', message)
    progress({ stage: 'done', percent: 100, detail: '构建失败' })
    return {
      ok: false,
      errorCode: code,
      error: message,
      workDir: workDir || undefined,
      durationMs: Date.now() - startedAt
    }
  } finally {
    if (toolchainRef) await stopGradleDaemon(toolchainRef, log)
  }
}
