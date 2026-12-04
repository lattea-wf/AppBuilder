import { app, safeStorage } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as https from 'node:https'
import AdmZip from 'adm-zip'
import type { BuildConfig, CloudProgress, CloudResult } from '@shared/types'

/** 云端构建使用的仓库（与本项目源码仓库一致） */
const OWNER = 'lattea-wf'
const REPO = 'AppBuilder'
const WORKFLOW = 'build-apk.yml'
const REF = 'main'

function tokenFile(): string {
  return join(app.getPath('userData'), 'github-token.bin')
}

export function getToken(): string | null {
  const f = tokenFile()
  if (!existsSync(f)) return null
  try {
    const raw = readFileSync(f)
    if (safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(raw)
    return raw.toString('utf8')
  } catch {
    return null
  }
}

export function saveToken(t: string): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const data = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(t)
    : Buffer.from(t, 'utf8')
  writeFileSync(tokenFile(), data)
}

interface ApiOptions {
  method: string
  path: string
  token: string
  body?: unknown
}

function apiRequest(opts: ApiOptions): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const payload = opts.body ? Buffer.from(JSON.stringify(opts.body)) : null
    const headers: Record<string, string | number> = {
      'User-Agent': 'ApkBuilder',
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${opts.token}`
    }
    if (payload) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = payload.length
    }
    const req = https.request(
      { host: 'api.github.com', path: opts.path, method: opts.method, headers, timeout: 20000 },
      (res) => {
        let buf = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => (buf += c))
        res.on('end', () => {
          const status = res.statusCode ?? 0
          if (status >= 200 && status < 300) {
            try {
              resolve(buf ? (JSON.parse(buf) as Record<string, unknown>) : {})
            } catch {
              resolve({})
            }
          } else {
            reject(new Error(`GitHub API ${status}：${buf.slice(0, 300)}`))
          }
        })
        res.on('error', reject)
      }
    )
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('GitHub API 请求超时'))
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

/** 下载 artifact zip；GitHub 会 302 到对象存储，跳转后不再带 token */
function downloadArtifact(url: string, token: string, dest: string, depth = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    if (depth > 5) {
      reject(new Error('重定向次数过多'))
      return
    }
    const headers: Record<string, string> =
      depth === 0
        ? { 'User-Agent': 'ApkBuilder', Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` }
        : { 'User-Agent': 'ApkBuilder' }
    const req = https.get(url, { headers, timeout: 60000 }, (res) => {
      const status = res.statusCode ?? 0
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume()
        resolve(downloadArtifact(res.headers.location, token, dest, depth + 1))
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`下载产物失败（HTTP ${status}）`))
        return
      }
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        mkdirSync(join(dest, '..'), { recursive: true })
        writeFileSync(dest, Buffer.concat(chunks))
        resolve()
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('下载产物超时'))
    })
  })
}

/** 云端只需要「与设备无关」的配置，本地路径与密钥一律不发 */
function toCloudPayload(cfg: BuildConfig): Record<string, unknown> {
  return {
    appName: cfg.appName,
    packageName: cfg.packageName,
    versionCode: cfg.versionCode,
    versionName: cfg.versionName,
    targetUrl: cfg.targetUrl,
    splashEnabled: cfg.splashEnabled,
    splashDurationMs: cfg.splashDurationMs,
    userAgent: cfg.userAgent,
    javaScriptEnabled: cfg.javaScriptEnabled,
    zoomEnabled: cfg.zoomEnabled,
    forceZoom: cfg.forceZoom,
    mixedContentNeverAllow: cfg.mixedContentNeverAllow,
    customCss: cfg.customCss,
    customJs: cfg.customJs,
    safeBrowsing: cfg.safeBrowsing,
    mediaAutoplay: cfg.mediaAutoplay,
    allowFileAccess: cfg.allowFileAccess,
    domainWhitelist: cfg.domainWhitelist,
    externalLinkMode: cfg.externalLinkMode,
    permissions: cfg.permissions,
    pullToRefresh: cfg.pullToRefresh,
    httpsOnly: cfg.httpsOnly,
    textSelection: cfg.textSelection,
    allowRotation: cfg.allowRotation,
    exitText: cfg.exitText,
    cacheMode: cfg.cacheMode
  }
}

function readInt(v: unknown, def: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : def
}

interface RunInfo {
  id: number
  status: string
  conclusion: string | null
  html_url: string
  created_at: string
}

async function findRun(token: string, sinceMs: number): Promise<RunInfo | null> {
  const res = await apiRequest({
    method: 'GET',
    path: `/repos/${OWNER}/${REPO}/actions/runs?event=workflow_dispatch&per_page=10`,
    token
  })
  const runs = (res.workflow_runs as RunInfo[] | undefined) ?? []
  const fresh = runs
    .filter((r) => new Date(r.created_at).getTime() >= sinceMs - 90_000)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  return fresh[0] ?? null
}

/** 在解压目录里递归找第一个 apk */
function findApk(dir: string): string | null {
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()!
    for (const name of readdirSync(cur)) {
      const full = join(cur, name)
      const st = statSync(full)
      if (st.isDirectory()) stack.push(full)
      else if (name.toLowerCase().endsWith('.apk')) return full
    }
  }
  return null
}

/**
 * GitHub Actions 云端构建：
 * 触发 workflow_dispatch → 轮询运行状态 → 下载 artifact → 取出 APK 复制到输出目录。
 * 云端为临时 debug 签名，仅用于测试安装。
 */
export async function runCloudBuild(
  cfg: BuildConfig,
  onProgress: (p: CloudProgress) => void,
  signal: AbortSignal
): Promise<CloudResult> {
  const started = Date.now()
  const token = getToken()
  if (!token) {
    return { ok: false, error: '未配置 GitHub 访问令牌，请先在构建页填写', durationMs: 0 }
  }

  try {
    // 1. 触发工作流
    onProgress({ phase: '触发 GitHub Actions', percent: 3 })
    const encoded = Buffer.from(JSON.stringify(toCloudPayload(cfg)), 'utf8').toString('base64')
    await apiRequest({
      method: 'POST',
      path: `/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}/dispatches`,
      token,
      body: { ref: REF, inputs: { config_json: encoded } }
    })

    if (signal.aborted) throw new Error('构建已取消')

    // 2. 等待运行实例出现
    onProgress({ phase: '等待运行实例创建', percent: 6 })
    let run: RunInfo | null = null
    for (let i = 0; i < 20 && !run; i++) {
      await delay(3000)
      if (signal.aborted) throw new Error('构建已取消')
      run = await findRun(token, started)
    }
    if (!run) throw new Error('未能找到刚触发的工作流运行，请到仓库 Actions 页面确认')
    onProgress({ phase: '云端排队中', percent: 10, runUrl: run.html_url })

    // 3. 轮询状态（最多 20 分钟）
    const deadline = Date.now() + 20 * 60 * 1000
    let lastPercent = 10
    while (Date.now() < deadline) {
      if (signal.aborted) throw new Error('构建已取消')
      await delay(5000)
      const res = await apiRequest({
        method: 'GET',
        path: `/repos/${OWNER}/${REPO}/actions/runs/${run.id}`,
        token
      })
      const status = String(res.status ?? '')
      const conclusion = res.conclusion == null ? null : String(res.conclusion)
      const percent = Math.min(88, lastPercent + 3)
      lastPercent = percent
      onProgress({
        phase: status === 'queued' ? '云端排队中' : status === 'in_progress' ? '云端编译中' : '云端处理中',
        percent,
        detail: status,
        runUrl: run.html_url
      })
      if (status === 'completed') {
        if (conclusion !== 'success') {
          throw new Error(`云端构建失败（${conclusion ?? '未知原因'}），详见 ${run.html_url}`)
        }
        break
      }
    }
    if (Date.now() >= deadline) throw new Error('云端构建超时（20 分钟）')

    // 4. 下载产物
    onProgress({ phase: '下载构建产物', percent: 90, runUrl: run.html_url })
    const arts = await apiRequest({
      method: 'GET',
      path: `/repos/${OWNER}/${REPO}/actions/runs/${run.id}/artifacts`,
      token
    })
    const list = (arts.artifacts as Array<{ id: number; name: string }> | undefined) ?? []
    const art = list.find((a) => a.name.toLowerCase().includes('apk')) ?? list[0]
    if (!art) throw new Error('云端构建成功但没有找到产物 artifact')

    const work = join(app.getPath('temp'), `apkbuilder-cloud-${run.id}`)
    mkdirSync(work, { recursive: true })
    const zipPath = join(work, 'artifact.zip')
    await downloadArtifact(
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/artifacts/${art.id}/zip`,
      token,
      zipPath
    )

    const extractDir = join(work, 'out')
    mkdirSync(extractDir, { recursive: true })
    new AdmZip(zipPath).extractAllTo(extractDir, true)
    const apk = findApk(extractDir)
    if (!apk) throw new Error('产物压缩包中没有 APK 文件')

    if (!existsSync(cfg.outputDir)) mkdirSync(cfg.outputDir, { recursive: true })
    const safeName = (cfg.appName || 'app').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'app'
    const finalPath = join(cfg.outputDir, `${safeName}-${cfg.versionName}-cloud.apk`)
    copyFileSync(apk, finalPath)

    onProgress({ phase: '构建完成', percent: 100, runUrl: run.html_url })
    return { ok: true, apkPath: finalPath, runUrl: run.html_url, durationMs: Date.now() - started }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (!signal.aborted) onProgress({ phase: '构建失败', percent: 100, detail: msg })
    return { ok: false, error: msg, durationMs: Date.now() - started }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export { readInt }
