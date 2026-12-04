import { app, nativeImage } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as http from 'node:http'
import * as https from 'node:https'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ApkBuilder/1.0'

interface FetchResult {
  buf: Buffer
  contentType: string
}

function request(url: string, maxBytes: number, depth = 0): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    if (depth > 5) {
      reject(new Error('重定向次数过多'))
      return
    }
    let u: URL
    try {
      u = new URL(url)
    } catch {
      reject(new Error(`非法地址：${url}`))
      return
    }
    const mod = u.protocol === 'http:' ? http : https
    const req = mod.get(
      url,
      { headers: { 'User-Agent': UA, Accept: '*/*' }, timeout: 12000 },
      (res) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume()
          resolve(request(new URL(res.headers.location, url).toString(), maxBytes, depth + 1))
          return
        }
        if (status !== 200) {
          res.resume()
          reject(new Error(`HTTP ${status}`))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size <= maxBytes) chunks.push(c)
          else res.destroy()
        })
        const done = (): void => {
          resolve({
            buf: Buffer.concat(chunks),
            contentType: String(res.headers['content-type'] ?? '')
          })
        }
        res.on('end', done)
        res.on('close', () => {
          if (size > maxBytes) done()
        })
        res.on('error', reject)
      }
    )
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('请求超时'))
    })
    req.on('error', reject)
  })
}

/** 从 HTML 头部挑选最合适的 icon 链接 */
function pickIconFromHtml(html: string, baseUrl: string): string {
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? []
  const candidates: Array<{ href: string; score: number }> = []
  for (const tag of linkTags) {
    const rel = (tag.match(/\brel\s*=\s*["']([^"']+)["']/i)?.[1] ?? '').toLowerCase()
    if (!rel.includes('icon')) continue
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]
    if (!href) continue
    let score = 1
    if (rel.includes('apple-touch-icon')) score = 3
    else if (rel.includes('shortcut')) score = 2
    const sizes = tag.match(/\bsizes\s*=\s*["'](\d+)x\d+["']/i)?.[1]
    if (sizes) score += Math.min(Number(sizes) / 100, 3)
    candidates.push({ href, score })
  }
  candidates.sort((a, b) => b.score - a.score)
  if (candidates.length === 0) return ''
  try {
    return new URL(candidates[0].href, baseUrl).toString()
  } catch {
    return ''
  }
}

/**
 * 抓取网站图标：解析页面 <link rel="icon">，回退到 /favicon.ico，
 * 转成 PNG 存到临时目录后返回文件路径（供图标上传功能直接使用）。
 */
export async function fetchSiteIcon(pageUrl: string): Promise<string> {
  let u: URL
  try {
    u = new URL(pageUrl)
  } catch {
    throw new Error('目标网址无效，请先在「基本信息」里填写完整网址')
  }
  const origin = `${u.protocol}//${u.host}`

  let iconFromHtml = ''
  try {
    const page = await request(pageUrl, 400 * 1024)
    iconFromHtml = pickIconFromHtml(page.buf.toString('utf8'), pageUrl)
  } catch {
    /* 页面抓不到时直接尝试 favicon.ico */
  }

  const candidates = [iconFromHtml, `${origin}/favicon.ico`].filter(Boolean)
  for (const url of candidates) {
    try {
      const { buf } = await request(url, 4 * 1024 * 1024)
      const img = nativeImage.createFromBuffer(buf)
      if (img.isEmpty()) continue
      const dir = join(app.getPath('temp'), 'apkbuilder-icons')
      mkdirSync(dir, { recursive: true })
      const out = join(dir, `site-icon-${Date.now()}.png`)
      // 统一转成 512×512 PNG，保证后续多分辨率生成质量
      const png = img.resize({ width: 512, height: 512, quality: 'best' }).toPNG()
      writeFileSync(out, png)
      return out
    } catch {
      /* 试下一个候选 */
    }
  }
  throw new Error('未能获取网站图标：页面没有有效的 icon 声明，且 /favicon.ico 不可用')
}
