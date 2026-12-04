import React from 'react'
import type { AppInfo } from '@shared/types'

/** 关于菜单：作者主页、仓库地址、开源说明 */
export function AboutMenu(props: {
  info: AppInfo
  onClose: () => void
}): React.ReactElement {
  const { info } = props

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])

  const open = (url: string): void => {
    void window.api.openExternal(url)
  }

  return (
    <div className="modal-mask" onClick={props.onClose}>
      <div className="about-card" onClick={(e) => e.stopPropagation()}>
        <div className="about-head">
          <span>关于</span>
          <button className="about-close" onClick={props.onClose} title="关闭">
            ×
          </button>
        </div>

        <div className="about-body">
          <div className="about-title">{info.name}</div>
          <div className="about-version">
            v{info.version} · 作者 {info.author}
          </div>

          <div className="about-sep" />

          <button className="about-link" onClick={() => open(info.githubProfile)}>
            <span className="about-link-label">作者 GitHub 主页</span>
            <span className="about-link-url">{info.githubProfile}</span>
          </button>

          <button className="about-link" onClick={() => open(info.githubRepo)}>
            <span className="about-link-label">GitHub 仓库地址</span>
            <span className="about-link-url">{info.githubRepo}</span>
          </button>

          <div className="about-sep" />

          <div className="about-license-title">开源说明（{info.license}）</div>
          <div className="about-license">{info.licenseText}</div>
        </div>
      </div>
    </div>
  )
}
