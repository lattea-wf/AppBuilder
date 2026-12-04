import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import * as https from 'node:https'
import { dirname, join } from 'node:path'
import { getResourceRoot } from './env'

/** 依赖项标识，用于界面展示「缺什么」 */
export interface DependencyItem {
  key: 'java' | 'sdk' | 'buildTools' | 'platform' | 'gradle'
  label: string
  sizeHint: string
}

export interface InstallProgress {
  /** 当前阶段描述 */
  phase: string
  /** 0 - 100 */
  percent: number
  /** 当前文件的下载进度等细节 */
  detail?: string
}

/** 国内稳定镜像 */
const MIRRORS = {
  /** 清华 Adoptium 镜像（目录页需解析出具体文件名） */
  adoptiumDir: 'https://mirrors.tuna.tsinghua.edu.cn/Adoptium/17/jdk/x64/windows/',
  /** 腾讯云 Gradle 镜像 */
  gradle: 'https://mirrors.cloud.tencent.com/gradle/gradle-8.7-bin.zip',
  /** Google 官方 SDK 仓库（国内可直连） */
  cmdlineTools:
    'https://dl.google.com/android/repository/commandlinetools-win-16111833_latest.zip'
}

function fetchText(url: string, depth = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    if (depth > 5) {
      reject(new Error('重定向次数过多'))
      return
    }
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'ApkBuilder/1.0' } },
      (res: import('node:http').IncomingMessage) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume()
          resolve(fetchText(new URL(res.headers.location, url).toString(), depth + 1))
          return
        }
        if (status !== 200) {
          res.resume()
          reject(new Error(`请求失败（HTTP ${status}）：${url}`))
          return
        }
        let buf = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => (buf += c))
        res.on('end', () => resolve(buf))
        res.on('error', reject)
      }
    )
    req.on('error', reject)
  })
}

function downloadFile(
  url: string,
  dest: string,
  onProgress: (recv: number, total: number) => void,
  signal: AbortSignal,
  depth = 0
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (depth > 5) {
      reject(new Error('重定向次数过多'))
      return
    }
    if (signal.aborted) {
      reject(new Error('已取消'))
      return
    }
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'ApkBuilder/1.0' } },
      (res: import('node:http').IncomingMessage) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume()
          resolve(
            downloadFile(new URL(res.headers.location, url).toString(), dest, onProgress, signal, depth + 1)
          )
          return
        }
        if (status !== 200) {
          res.resume()
          reject(new Error(`下载失败（HTTP ${status}）：${url}`))
          return
        }
        const total = Number(res.headers['content-length'] ?? 0)
        let recv = 0
        mkdirSync(dirname(dest), { recursive: true })
        const ws = createWriteStream(dest)
        res.on('data', (chunk: Buffer) => {
          recv += chunk.length
          onProgress(recv, total)
        })
        res.pipe(ws)
        ws.on('finish', () => resolve())
        ws.on('error', reject)
        res.on('error', reject)
      }
    )
    req.on('error', reject)
    signal.addEventListener('abort', () => {
      req.destroy()
      reject(new Error('已取消'))
    }, { once: true })
  })
}

/** 用系统自带 PowerShell 解压 zip（流式，内存友好，不依赖第三方库） */
function unzip(zipPath: string, destDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    mkdirSync(destDir, { recursive: true })
    const p = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
      ],
      { windowsHide: true }
    )
    let err = ''
    p.stderr?.on('data', (d: Buffer) => (err += d.toString()))
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`解压失败（退出码 ${code}）：${err.slice(-400)}`))
    )
  })
}

/** 解析清华 Adoptium 目录页，拿到最新的 JDK 17 Windows x64 zip 文件名 */
async function resolveJdkUrl(): Promise<string> {
  const html = await fetchText(MIRRORS.adoptiumDir)
  const matches = html.match(/OpenJDK17U-jdk_x64_windows_hotspot_[0-9._]+\.zip/g)
  if (!matches || matches.length === 0) {
    throw new Error('无法从清华镜像解析到 JDK 17 安装包，请检查网络')
  }
  // 取版本号最大的一个
  const sorted = matches
    .filter((v, i, a) => a.indexOf(v) === i)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  return new URL(sorted[0], MIRRORS.adoptiumDir).toString()
}

function latestChildDir(parent: string): string | undefined {
  if (!existsSync(parent)) return undefined
  const dirs = readdirSync(parent)
    .filter((n) => statSync(join(parent, n)).isDirectory())
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  return dirs.length ? join(parent, dirs[0]) : undefined
}

/** 下载单个文件并把字节进度映射到整体百分比区间 */
async function downloadStage(
  url: string,
  dest: string,
  label: string,
  fromPct: number,
  toPct: number,
  onProgress: (p: InstallProgress) => void,
  signal: AbortSignal
): Promise<void> {
  let lastPct = -1
  await downloadFile(
    url,
    dest,
    (recv, total) => {
      const ratio = total > 0 ? recv / total : 0
      const pct = Math.min(toPct, Math.round(fromPct + (toPct - fromPct) * ratio))
      if (pct !== lastPct) {
        lastPct = pct
        const mb = (recv / 1024 / 1024).toFixed(1)
        const totalMb = total > 0 ? (total / 1024 / 1024).toFixed(0) : '?'
        onProgress({ phase: label, percent: pct, detail: `${mb} / ${totalMb} MB` })
      }
    },
    signal
  )
}

async function installSdkComponents(
  sdkRoot: string,
  javaHome: string,
  onProgress: (p: InstallProgress) => void,
  signal: AbortSignal
): Promise<void> {
  const androidCli = join(sdkRoot, 'cmdline-tools', 'latest', 'bin', 'android.exe')
  if (!existsSync(androidCli)) throw new Error('cmdline-tools 未正确解压，找不到 android.exe')

  onProgress({ phase: '安装 Android SDK 组件（platform-tools / platform 34 / build-tools 34）', percent: 68 })
  await new Promise<void>((resolve, reject) => {
    const p = spawn(
      androidCli,
      [
        `--sdk=${sdkRoot}`,
        'sdk',
        'install',
        'platform-tools',
        'platforms;android-34',
        'build-tools;34.0.0'
      ],
      {
        env: {
          ...process.env,
          JAVA_HOME: javaHome,
          PATH: `${join(javaHome, 'bin')};${process.env.PATH ?? ''}`
        },
        windowsHide: true
      }
    )
    let err = ''
    p.stderr?.on('data', (d: Buffer) => (err += d.toString()))
    p.stdout?.on('data', () => {
      onProgress({ phase: '安装 Android SDK 组件', percent: 90, detail: '正在下载并解压组件…' })
    })
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`SDK 组件安装失败（退出码 ${code}）：${err.slice(-600)}`))
    )
    signal.addEventListener('abort', () => {
      try {
        p.kill()
      } catch {
        /* ignore */
      }
      reject(new Error('已取消'))
    }, { once: true })
  })
}

/**
 * 从国内镜像下载并安装缺失的构建依赖。
 * 顺序：JDK → Gradle → cmdline-tools → Android SDK 组件（后者依赖 JDK）。
 */
export async function installDependencies(
  onProgress: (p: InstallProgress) => void,
  signal: AbortSignal
): Promise<void> {
  const root = getResourceRoot()
  mkdirSync(root, { recursive: true })
  const dl = join(root, 'downloads')
  mkdirSync(dl, { recursive: true })

  // ---------- JDK ----------
  onProgress({ phase: '解析 JDK 17 下载地址', percent: 1 })
  const jdkUrl = await resolveJdkUrl()
  const jdkZip = join(dl, 'jdk17.zip')
  await downloadStage(jdkUrl, jdkZip, '下载 JDK 17（清华镜像）', 2, 34, onProgress, signal)

  onProgress({ phase: '解压 JDK 17', percent: 35 })
  const jdkRoot = join(root, 'jdk')
  await unzip(jdkZip, jdkRoot)
  const javaHome = latestChildDir(jdkRoot)
  if (!javaHome) throw new Error('JDK 解压后未找到目录，安装失败')

  if (signal.aborted) throw new Error('已取消')

  // ---------- Gradle ----------
  onProgress({ phase: '下载 Gradle 8.7（腾讯云镜像）', percent: 38 })
  const gradleZip = join(dl, 'gradle-8.7-bin.zip')
  await downloadStage(MIRRORS.gradle, gradleZip, '下载 Gradle 8.7（腾讯云镜像）', 38, 52, onProgress, signal)

  onProgress({ phase: '解压 Gradle 8.7', percent: 53 })
  await unzip(gradleZip, join(root, 'gradle'))

  if (signal.aborted) throw new Error('已取消')

  // ---------- cmdline-tools ----------
  onProgress({ phase: '下载 Android 命令行工具', percent: 56 })
  const ctZip = join(dl, 'cmdline-tools.zip')
  await downloadStage(
    MIRRORS.cmdlineTools,
    ctZip,
    '下载 Android cmdline-tools（Google 官方）',
    56,
    66,
    onProgress,
    signal
  )

  onProgress({ phase: '解压 cmdline-tools', percent: 67 })
  const sdkRoot = join(root, 'android-sdk')
  const tmp = join(dl, 'cmdline-tools-tmp')
  if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true })
  await unzip(ctZip, tmp)
  const extracted = join(tmp, 'cmdline-tools')
  if (!existsSync(extracted)) throw new Error('cmdline-tools 压缩包结构与预期不符')
  mkdirSync(join(sdkRoot, 'cmdline-tools'), { recursive: true })
  const latest = join(sdkRoot, 'cmdline-tools', 'latest')
  if (existsSync(latest)) rmSync(latest, { recursive: true, force: true })
  renameSync(extracted, latest)
  rmSync(tmp, { recursive: true, force: true })

  if (signal.aborted) throw new Error('已取消')

  // ---------- Android SDK 组件 ----------
  await installSdkComponents(sdkRoot, javaHome, onProgress, signal)

  onProgress({ phase: '安装完成', percent: 100 })
}

/** 清理下载缓存，安装完成后调用，避免占用磁盘 */
export function cleanupDownloads(): void {
  try {
    const dl = join(getResourceRoot(), 'downloads')
    if (existsSync(dl)) rmSync(dl, { recursive: true, force: true })
  } catch {
    /* 清理失败不影响使用 */
  }
}
