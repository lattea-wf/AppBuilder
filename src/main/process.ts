import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { extname } from 'node:path'

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

export interface RunOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  /** 逐行回调，用于把构建日志实时推送到界面 */
  onLine?: (line: string) => void
  /** 超时毫秒数，默认 30 分钟 */
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * 执行外部命令。
 * Windows 下 .bat / .cmd 必须经 shell 转发，否则 spawn 直接 ENOENT；
 * 且工具链路径含空格（如 "E:\Deep Seek\..."），需手工加引号。
 */
export function runCommand(
  command: string,
  args: string[],
  opts: RunOptions = {}
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (!existsSync(command) && !/^[a-zA-Z]+$/.test(command)) {
      reject(new Error(`可执行文件不存在：${command}`))
      return
    }

    const ext = extname(command).toLowerCase()
    const useShellWrapper = ext === '.bat' || ext === '.cmd'
    const quoteWin = (s: string): string =>
      /[\s"&|<>^]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s

    const child = useShellWrapper
      ? spawn([command, ...args].map(quoteWin).join(' '), {
          cwd: opts.cwd,
          env: opts.env,
          windowsHide: true,
          shell: true
        })
      : spawn(command, args, {
          cwd: opts.cwd,
          env: opts.env,
          windowsHide: true
        })

    let stdout = ''
    let stderr = ''
    let settled = false

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        try {
          child.kill('SIGKILL')
        } catch {
          /* ignore */
        }
        reject(new Error(`命令执行超时：${command} ${args.join(' ')}`))
      }
    }, opts.timeoutMs ?? 30 * 60 * 1000)

    const emit = (chunk: string): void => {
      if (!opts.onLine) return
      for (const line of chunk.split(/\r?\n/)) {
        const t = line.trimEnd()
        if (t) opts.onLine(t)
      }
    }

    child.stdout?.on('data', (d: Buffer) => {
      const s = d.toString('utf8')
      stdout += s
      emit(s)
    })
    child.stderr?.on('data', (d: Buffer) => {
      const s = d.toString('utf8')
      stderr += s
      emit(s)
    })

    const onAbort = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      reject(new Error('构建已取消'))
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new Error(`无法启动命令 ${command}：${err.message}`))
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

/** 执行命令并要求退出码为 0，否则抛出带 stderr 摘要的错误 */
export async function runOrThrow(
  command: string,
  args: string[],
  opts: RunOptions = {}
): Promise<RunResult> {
  const r = await runCommand(command, args, opts)
  if (r.code !== 0) {
    const detail = (r.stderr || r.stdout).trim().split(/\r?\n/).slice(-25).join('\n')
    throw new Error(`命令失败（退出码 ${r.code}）：${command}\n${detail}`)
  }
  return r
}
