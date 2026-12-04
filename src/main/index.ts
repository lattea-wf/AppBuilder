import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron'
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs'
import * as https from 'node:https'
import { join, dirname } from 'node:path'
import type {
  AppInfo,
  BuildConfig,
  BuildLogLine,
  BuildMode,
  BuildProgress,
  BuildResult,
  CloudProgress,
  CloudResult,
  DependencyItem,
  EnvStatus,
  ImportKeyRequest,
  InstallProgress,
  Lang,
  NewKeyRequest,
  SavedProject,
  UpdateCheckResult
} from '@shared/types'
import { detectEnv } from './env'
import { executeBuild } from './builder'
import { cleanupDownloads, installDependencies } from './bootstrap'
import { createKey, deleteKey, importKey, listKeys, revealKeyPassword } from './keys'
import { fetchSiteIcon } from './favicon'
import { getToken, runCloudBuild, saveToken } from './cloud'
import { randomUUID } from 'node:crypto'

let mainWindow: BrowserWindow | null = null
let activeBuild: AbortController | null = null
let activeInstall: AbortController | null = null
let activeCloud: AbortController | null = null

interface AppState {
  firstRunDone?: boolean
  buildMode?: BuildMode
}

function appStateFile(): string {
  return join(app.getPath('userData'), 'app-state.json')
}

function readAppState(): AppState {
  const f = appStateFile()
  if (!existsSync(f)) return {}
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as AppState
  } catch {
    return {}
  }
}

function writeAppState(patch: Partial<AppState>): void {
  const next: AppState = { ...readAppState(), ...patch }
  mkdirSync(dirname(appStateFile()), { recursive: true })
  writeFileSync(appStateFile(), JSON.stringify(next, null, 2), 'utf8')
}

function configFile(): string {
  return join(app.getPath('userData'), 'config.json')
}

function projectsFile(): string {
  return join(app.getPath('userData'), 'projects.json')
}

function readProjects(): SavedProject[] {
  const file = projectsFile()
  if (!existsSync(file)) return []
  try {
    const arr = JSON.parse(readFileSync(file, 'utf8')) as SavedProject[]
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function writeProjects(list: SavedProject[]): void {
  const file = projectsFile()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(list, null, 2), 'utf8')
}

/** 依赖项展示信息，用于「缺少哪些依赖」的弹窗文案 */
const DEP_LABELS: Record<DependencyItem['key'], { label: string; sizeHint: string }> = {
  java: { label: 'JDK 17（清华 Adoptium 镜像）', sizeHint: '约 182 MB' },
  gradle: { label: 'Gradle 8.7（腾讯云镜像）', sizeHint: '约 128 MB' },
  sdk: { label: 'Android SDK 命令行工具（Google 官方）', sizeHint: '约 148 MB' },
  platform: { label: 'Android Platform 34', sizeHint: '约 95 MB' },
  buildTools: { label: 'Android Build-Tools 34.0.0', sizeHint: '约 137 MB' }
}

/** 检测缺失依赖并转成可读列表 */
async function checkMissingDeps(): Promise<{ ready: boolean; missing: DependencyItem[] }> {
  const env = await detectEnv()
  const missing: DependencyItem[] = []
  const add = (key: DependencyItem['key']): void => {
    missing.push({ key, label: DEP_LABELS[key].label, sizeHint: DEP_LABELS[key].sizeHint })
  }
  if (!env.java.ok) add('java')
  if (!env.gradle.ok) add('gradle')
  // SDK 与 build-tools / platform 同属 android-sdk，缺任一都提示 SDK 整体缺失，
  // 安装流程会一次性装齐 cmdline-tools + platform-tools + platform + build-tools。
  if (!env.sdk.ok || !env.buildTools.ok || !env.platform.ok) add('sdk')
  return { ready: missing.length === 0, missing }
}

/** 默认配置，字段对应方案 3.1 - 3.5、第 9 章、第 10 章 */
function defaultConfig(): BuildConfig {
  return {
    appName: '我的应用',
    packageName: 'com.example.webapp',
    versionCode: 1,
    versionName: '1.0.0',
    targetUrl: 'https://example.com',

    iconPath: null,
    splashEnabled: true,
    splashDurationMs: 300,

    userAgent: '',
    javaScriptEnabled: true,
    zoomEnabled: true,
    mixedContentNeverAllow: true,
    customCss: '',
    customJs: '',
    safeBrowsing: true,
    mediaAutoplay: false,
    allowFileAccess: false,

    domainWhitelist: [],
    externalLinkMode: 'browser',

    permissions: ['downloads'],

    keystoreMode: 'debug',
    keystorePath: null,
    keystoreAlias: '',
    keystorePassword: '',

    pullToRefresh: false,
    forceZoom: false,
    httpsOnly: false,
    textSelection: true,
    allowRotation: false,

    exitText: '再按一次返回键退出',
    cacheMode: 'default',

    outputDir: app.getPath('downloads'),
    buildType: 'apk',
    buildMode: readAppState().buildMode ?? 'local'
  }
}

function createWindow(): void {
  const workArea = screen.getPrimaryDisplay().workArea
  const width = Math.min(1320, Math.max(960, workArea.width - 40))
  const height = Math.min(880, Math.max(640, workArea.height - 60))

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0f1115',
    title: 'WebView 转 APK 构建工具',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    activeBuild?.abort()
    activeBuild = null
  })
}

function sendLog(line: BuildLogLine): void {
  mainWindow?.webContents.send('build:log', line)
}

function sendProgress(p: BuildProgress): void {
  mainWindow?.webContents.send('build:progress', p)
}

function registerIpc(): void {
  ipcMain.handle('env:detect', async (): Promise<EnvStatus> => {
    try {
      return await detectEnv()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return {
        java: { ok: false, message: msg },
        sdk: { ok: false, message: msg },
        buildTools: { ok: false, message: msg },
        platform: { ok: false, message: msg },
        gradle: { ok: false, message: msg },
        ready: false
      }
    }
  })

  ipcMain.handle('dialog:pickIcon', async () => {
    if (!mainWindow) return null
    const r = await dialog.showOpenDialog(mainWindow, {
      title: '选择应用图标',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'ico', 'svg'] }]
    })
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })

  ipcMain.handle('dialog:pickKeystore', async () => {
    if (!mainWindow) return null
    const r = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Keystore 文件',
      properties: ['openFile'],
      filters: [{ name: 'Keystore', extensions: ['jks', 'keystore', 'p12'] }]
    })
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })

  ipcMain.handle('dialog:pickOutputDir', async () => {
    if (!mainWindow) return null
    const r = await dialog.showOpenDialog(mainWindow, {
      title: '选择 APK 输出目录',
      properties: ['openDirectory', 'createDirectory']
    })
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })

  ipcMain.handle('build:start', async (_e, config: BuildConfig): Promise<BuildResult> => {
    if (activeBuild) {
      return {
        ok: false,
        errorCode: 'UNKNOWN',
        error: '已有构建任务正在执行，请先取消或等待完成',
        durationMs: 0
      }
    }
    const controller = new AbortController()
    activeBuild = controller

    sendLog({ level: 'info', line: '========== 构建开始 ==========', ts: Date.now() })

    try {
      const result = await executeBuild(
        config,
        {
          log: (level, line) => sendLog({ level, line, ts: Date.now() }),
          progress: sendProgress
        },
        controller.signal
      )
      sendLog({
        level: result.ok ? 'info' : 'error',
        line: result.ok
          ? `========== 构建成功：${result.apkPath} ==========`
          : `========== 构建失败：${result.error} ==========`,
        ts: Date.now()
      })
      return result
    } finally {
      activeBuild = null
    }
  })

  ipcMain.handle('build:cancel', async () => {
    activeBuild?.abort()
  })

  ipcMain.handle('shell:openPath', async (_e, target: string) => {
    if (!target) return
    const err = await shell.openPath(target)
    if (err) throw new Error(err)
  })

  ipcMain.handle('shell:showItem', async (_e, target: string) => {
    if (target && existsSync(target)) shell.showItemInFolder(target)
  })

  ipcMain.handle('config:getDefaults', async () => defaultConfig())

  ipcMain.handle('config:save', async (_e, config: BuildConfig) => {
    const file = configFile()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(config, null, 2), 'utf8')
  })

  ipcMain.handle('config:load', async () => {
    const file = configFile()
    if (!existsSync(file)) return null
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as Partial<BuildConfig>
    } catch {
      return null
    }
  })

  // ---- 对外打开链接 ----
  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  })

  // ---- 依赖检测与自举安装 ----
  ipcMain.handle('deps:check', async () => {
    try {
      return await checkMissingDeps()
    } catch (e) {
      return { ready: false, missing: [] as DependencyItem[], error: (e as Error).message }
    }
  })

  ipcMain.handle('deps:install', async (): Promise<{ ok: boolean; error?: string }> => {
    return runInstall()
  })

  // ---- 项目持久化 ----
  ipcMain.handle('projects:list', async () => readProjects())

  ipcMain.handle('projects:save', async (_e, project: SavedProject) => {
    const list = readProjects()
    const item: SavedProject = {
      ...project,
      id: project.id || randomUUID(),
      savedAt: Date.now()
    }
    const idx = list.findIndex((p) => p.id === item.id)
    if (idx >= 0) list[idx] = item
    else list.unshift(item)
    writeProjects(list)
    return item.id
  })

  ipcMain.handle('projects:delete', async (_e, id: string) => {
    writeProjects(readProjects().filter((p) => p.id !== id))
  })

  // ---- 关于信息 ----
  ipcMain.handle('app:info', async (): Promise<AppInfo> => {
    return {
      name: 'App Builder',
      version: app.getVersion(),
      author: 'lattea-wf',
      githubProfile: 'https://github.com/lattea-wf',
      githubRepo: 'https://github.com/lattea-wf/AppBuilder',
      contact: 'QQ 1926774812（不常在线）',
      supportUrl: 'https://afdian.com/a/23tgj7u8',
      issuesUrl: 'https://github.com/lattea-wf/AppBuilder/issues/new',
      license: 'MIT',
      licenseText: `MIT License

Copyright (c) 2026 lattea-wf

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`
    }
  })

  // ---- 语言 ----
  ipcMain.handle('lang:get', async (): Promise<Lang> => {
    const file = join(app.getPath('userData'), 'lang.txt')
    if (!existsSync(file)) return 'zh'
    const v = readFileSync(file, 'utf8').trim()
    return v === 'en' ? 'en' : 'zh'
  })

  ipcMain.handle('lang:set', async (_e, lang: Lang) => {
    const file = join(app.getPath('userData'), 'lang.txt')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, lang === 'en' ? 'en' : 'zh', 'utf8')
  })

  // ---- 密钥管理 ----
  ipcMain.handle('keys:list', async () => listKeys())
  ipcMain.handle('keys:create', async (_e, req: NewKeyRequest) => createKey(req))
  ipcMain.handle('keys:import', async (_e, req: ImportKeyRequest) => importKey(req))
  ipcMain.handle('keys:delete', async (_e, id: string) => deleteKey(id))
  ipcMain.handle('keys:reveal', async (_e, id: string) => revealKeyPassword(id))

  // ---- 检查更新（GitHub releases） ----
  ipcMain.handle('app:checkUpdate', async (): Promise<UpdateCheckResult> => {
    const current = app.getVersion()
    const repo = 'lattea-wf/AppBuilder'
    try {
      const json = await httpsGetJson(`https://api.github.com/repos/${repo}/releases/latest`)
      const latest = String(json.tag_name ?? '').replace(/^v/i, '')
      if (!latest) {
        return { ok: false, current, error: 'NO_RELEASE' }
      }
      return {
        ok: true,
        current,
        latest,
        url: String(json.html_url ?? `https://github.com/${repo}/releases`),
        hasUpdate: compareVersion(latest, current) > 0
      }
    } catch (e) {
      return { ok: false, current, error: (e as Error).message }
    }
  })

  // ---- 抓取网站图标 ----
  ipcMain.handle('favicon:fetch', async (_e, url: string) => {
    try {
      const path = await fetchSiteIcon(url)
      return { ok: true, path }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  // ---- GitHub 云端构建 ----
  ipcMain.handle('cloud:tokenStatus', async () => {
    const t = getToken()
    if (!t) return { has: false }
    try {
      const me = await cloudUser(t)
      return { has: true, login: me }
    } catch {
      return { has: true }
    }
  })

  ipcMain.handle('cloud:setToken', async (_e, token: string) => {
    const t = (token ?? '').trim()
    if (!t) return { ok: false, error: 'EMPTY' }
    try {
      const login = await cloudUser(t)
      saveToken(t)
      return { ok: true, login }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('cloud:start', async (_e, config: BuildConfig): Promise<CloudResult> => {
    if (activeCloud) return { ok: false, error: '已有云端构建在进行中', durationMs: 0 }
    const controller = new AbortController()
    activeCloud = controller
    try {
      return await runCloudBuild(
        config,
        (p: CloudProgress) => mainWindow?.webContents.send('cloud:progress', p),
        controller.signal
      )
    } finally {
      activeCloud = null
    }
  })

  ipcMain.handle('cloud:cancel', async () => {
    activeCloud?.abort()
  })
}

/** 用 token 查一次当前用户，既验证令牌有效性也顺便拿到登录名 */
function cloudUser(token: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: 'api.github.com',
        path: '/user',
        method: 'GET',
        headers: { 'User-Agent': 'ApkBuilder', Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
        timeout: 15000
      },
      (res) => {
        let buf = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => (buf += c))
        res.on('end', () => {
          const status = res.statusCode ?? 0
          if (status !== 200) {
            reject(new Error(`令牌无效（HTTP ${status}）`))
            return
          }
          try {
            resolve(String((JSON.parse(buf) as { login?: string }).login ?? 'unknown'))
          } catch {
            reject(new Error('令牌校验响应无法解析'))
          }
        })
        res.on('error', reject)
      }
    )
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('校验令牌超时'))
    })
    req.on('error', reject)
    req.end()
  })
}

/** 简易语义化版本比较：a > b 返回 1 */
function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0)
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

/** 请求 GitHub API 并解析 JSON（带 User-Agent，GitHub 强制要求） */
function httpsGetJson(url: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'AppBuilder', Accept: 'application/vnd.github+json' } },
      (res) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 307, 308].includes(status) && res.headers.location) {
          res.resume()
          resolve(httpsGetJson(new URL(res.headers.location, url).toString()))
          return
        }
        if (status === 404) {
          res.resume()
          reject(new Error('NO_RELEASE'))
          return
        }
        if (status !== 200) {
          res.resume()
          reject(new Error(`HTTP ${status}`))
          return
        }
        let buf = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => (buf += c))
        res.on('end', () => {
          try {
            resolve(JSON.parse(buf) as Record<string, unknown>)
          } catch (e) {
            reject(e as Error)
          }
        })
        res.on('error', reject)
      }
    )
    req.on('error', reject)
    req.setTimeout(15000, () => {
      req.destroy()
      reject(new Error('TIMEOUT'))
    })
  })
}

/** 统一的依赖安装执行入口（供界面按钮与启动自检共用） */
async function runInstall(): Promise<{ ok: boolean; error?: string }> {
  if (activeInstall) return { ok: false, error: '已有安装任务在进行' }
  const controller = new AbortController()
  activeInstall = controller
  const send = (p: InstallProgress): void => {
    mainWindow?.webContents.send('deps:progress', p)
  }
  try {
    send({ phase: '开始安装依赖', percent: 0 })
    await installDependencies(send, controller.signal)
    cleanupDownloads()
    send({ phase: '安装完成', percent: 100 })
    return { ok: true }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    send({ phase: '安装失败', percent: 100, detail: msg })
    return { ok: false, error: msg }
  } finally {
    activeInstall = null
  }
}

/**
 * 启动流程：
 * 1. 首次运行先询问「云端构建 / 本地构建」，选择存进 app-state.json
 * 2. 只有本地构建才做依赖检测（云端构建不需要本机工具链）
 */
async function bootstrapOnStart(): Promise<void> {
  try {
    const state = readAppState()

    if (!state.firstRunDone) {
      if (!mainWindow) return
      const res = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: '选择构建方式',
        message: 'App Builder 支持两种构建方式',
        detail:
          '云端构建：使用 GitHub Actions 编译，本机无需安装 JDK / SDK / Gradle，' +
          '但需要 GitHub 访问令牌，产物为临时 debug 签名（仅供测试安装）。\n\n' +
          '本地构建：在本机编译，可自定义签名，需要 JDK 17 / Android SDK / Gradle。',
        buttons: ['本地构建', '云端构建'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      })
      const mode: BuildMode = res.response === 1 ? 'cloud' : 'local'
      writeAppState({ firstRunDone: true, buildMode: mode })
      if (mode === 'local') await autoBootstrap()
      return
    }

    // 非首次：只有当前选择本地构建时才检查依赖
    if ((state.buildMode ?? 'local') === 'local') await autoBootstrap()
  } catch {
    /* 自检失败不应阻断启动 */
  }
}

/**
 * 启动自检：依赖不齐时弹窗询问是否从国内镜像下载。
 * 这是「双击即用」的关键一环——用户只拷了 exe 或清理过 resource 目录时能自愈。
 */
async function autoBootstrap(): Promise<void> {
  try {
    const { ready, missing } = await checkMissingDeps()
    if (ready || !mainWindow) return

    const listText = missing.map((m, i) => `${i + 1}. ${m.label}　${m.sizeHint}`).join('\n')
    const res = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '构建依赖不完整',
      message: '检测到构建所需的依赖环境不齐全',
      detail:
        `缺少以下组件：\n\n${listText}\n\n` +
        '是否现在从国内镜像自动下载并安装？（合计约 690 MB，视网速可能需要数分钟）\n' +
        '镜像来源：清华 Adoptium、腾讯云 Gradle、Google 官方 Android 仓库。',
      buttons: ['是，开始下载', '暂不处理'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    })
    if (res.response !== 0) return
    await runInstall()
  } catch {
    /* 自检失败不应阻断启动 */
  }
}

/**
 * 无人值守构建入口：供自动化验证使用。
 * 传入 --e2e-build 时读取 APK_BUILDER_E2E_CONFIG 指定的配置执行一次构建，
 * 结果写入 APK_BUILDER_E2E_OUT，随后退出，不创建窗口。
 * 日志只写文件：后台运行时 stdout 管道可能已关闭，console.log 会抛 EPIPE。
 */
async function runHeadlessBuild(): Promise<void> {
  const cfgPath = process.env.APK_BUILDER_E2E_CONFIG
  const outPath =
    process.env.APK_BUILDER_E2E_OUT ?? join(app.getPath('temp'), 'apk-builder-e2e.json')
  const logPath = `${outPath}.log`
  const trace = (s: string): void => {
    try {
      appendFileSync(logPath, `${new Date().toISOString()} ${s}\n`, 'utf8')
    } catch {
      /* ignore */
    }
  }
  process.on('uncaughtException', (e) => trace(`UNCAUGHT ${e.stack ?? e.message}`))
  process.on('unhandledRejection', (e) => trace(`UNHANDLED ${String(e)}`))

  let result: BuildResult
  try {
    if (!cfgPath) throw new Error('未设置 APK_BUILDER_E2E_CONFIG')
    const overrides = JSON.parse(readFileSync(cfgPath, 'utf8')) as Partial<BuildConfig>
    const config: BuildConfig = { ...defaultConfig(), ...overrides }
    trace('config loaded, build starting')
    result = await executeBuild(
      config,
      {
        log: (level, line) => trace(`[${level}] ${line}`),
        progress: (p) => trace(`[progress] ${p.stage} ${p.percent}% ${p.detail ?? ''}`)
      },
      new AbortController().signal
    )
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : String(e), durationMs: 0 }
    trace(`THROWN ${result.error}`)
  }
  try {
    writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8')
    trace(`result written ok=${result.ok}`)
  } catch (e) {
    trace(`result write failed: ${(e as Error).message}`)
  }
  app.exit(result.ok ? 0 : 1)
}

if (process.argv.includes('--e2e-build')) {
  app.whenReady().then(() => void runHeadlessBuild())
} else {
  app.whenReady().then(() => {
    registerIpc()
    createWindow()

    // 窗口加载完成后：首次运行先询问构建方式，选本地才做依赖检测
    mainWindow?.webContents.once('did-finish-load', () => {
      void bootstrapOnStart()
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  activeBuild?.abort()
  activeInstall?.abort()
  if (process.platform !== 'darwin') app.quit()
})
