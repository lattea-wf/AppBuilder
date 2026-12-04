import React from 'react'
import type { EnvStatus, ToolStatus } from '@shared/types'

const ITEMS: Array<{ key: keyof Omit<EnvStatus, 'ready'>; label: string }> = [
  { key: 'java', label: 'JDK 17' },
  { key: 'sdk', label: 'Android SDK' },
  { key: 'buildTools', label: 'Build-Tools' },
  { key: 'platform', label: 'Platform 34' },
  { key: 'gradle', label: 'Gradle' }
]

function tip(t: ToolStatus): string {
  if (!t) return '未检测'
  if (t.ok) return t.path ?? '就绪'
  return t.message ?? '不可用'
}

/** 底部环境状态条，对应方案 3.7 / 3.8 环境检测与提示 */
export function EnvBar(props: {
  env: EnvStatus | null
  checking: boolean
  onRecheck: () => void
}): React.ReactElement {
  const { env, checking } = props
  return (
    <div className="envbar">
      {ITEMS.map((it) => {
        const t = env ? env[it.key] : null
        const cls = !t ? 'pending' : t.ok ? 'ok' : 'bad'
        return (
          <div className="env-item" key={it.key} title={t ? tip(t) : '检测中'}>
            <span className={`dot ${checking ? 'pending' : cls}`} />
            <span>{it.label}</span>
          </div>
        )
      })}
      <div className="spacer" />
      {env && !env.ready ? (
        <span style={{ color: 'var(--error)' }}>
          环境不完整，请检查上方红色项（鼠标悬停查看原因）
        </span>
      ) : null}
      <button className="btn sm ghost" onClick={props.onRecheck} disabled={checking}>
        {checking ? '检测中…' : '重新检测'}
      </button>
    </div>
  )
}
