import React from 'react'
import type { BuildLogLine } from '@shared/types'

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function fmtTime(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 构建日志控制台；默认收起，符合「构建时日志默认收起」的要求 */
export function Console(props: {
  logs: BuildLogLine[]
  onClear: () => void
}): React.ReactElement {
  const [open, setOpen] = React.useState(false)
  const bodyRef = React.useRef<HTMLDivElement | null>(null)
  const autoScroll = React.useRef(true)

  React.useEffect(() => {
    const el = bodyRef.current
    if (!el || !open) return
    if (autoScroll.current) el.scrollTop = el.scrollHeight
  }, [props.logs, open])

  const onScroll = (): void => {
    const el = bodyRef.current
    if (!el) return
    autoScroll.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  }

  const copyAll = async (): Promise<void> => {
    const text = props.logs.map((l) => `[${fmtTime(l.ts)}] [${l.level}] ${l.line}`).join('\n')
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      /* 剪贴板不可用时静默忽略 */
    }
  }

  const lastLine = props.logs.length > 0 ? props.logs[props.logs.length - 1] : null
  const errorCount = props.logs.filter((l) => l.level === 'error').length

  return (
    <div className={`console-pane${open ? ' open' : ' collapsed'}`}>
      <div className="console-head" onClick={() => setOpen((v) => !v)}>
        <span className="console-chev">{open ? '▾' : '▸'}</span>
        <h2>构建日志</h2>
        <span className="console-count">{props.logs.length} 行</span>
        {errorCount > 0 ? <span className="console-err-badge">{errorCount} 错误</span> : null}
        {!open && lastLine ? (
          <span className={`console-last ${lastLine.level}`} title={lastLine.line}>
            {lastLine.line}
          </span>
        ) : null}
        <div className="spacer" />
        <button
          className="btn sm ghost"
          onClick={(e) => {
            e.stopPropagation()
            void copyAll()
          }}
          disabled={props.logs.length === 0}
        >
          复制
        </button>
        <button
          className="btn sm ghost"
          onClick={(e) => {
            e.stopPropagation()
            props.onClear()
          }}
          disabled={props.logs.length === 0}
        >
          清空
        </button>
      </div>
      {open ? (
        <div className="console-body" ref={bodyRef} onScroll={onScroll}>
          {props.logs.length === 0 ? (
            <div className="console-empty">
              暂无日志
              <br />
              点击「开始构建」后，Gradle 与签名输出会实时显示在这里
            </div>
          ) : (
            props.logs.map((l, i) => (
              <div key={i} className={`log-line ${l.level}`}>
                <span className="ts">{fmtTime(l.ts)}</span>
                <span className="msg">{l.line}</span>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}
