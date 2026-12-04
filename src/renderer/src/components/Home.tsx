import React from 'react'
import type { DependencyItem, EnvStatus, InstallProgress, SavedProject } from '@shared/types'
import { Icon } from './Icon'
import { LanguageMenu } from './LanguageMenu'
import { useI18n } from '../i18n-react'

export function Home(props: {
  projects: SavedProject[]
  onReload: () => void
  onCreate: () => void
  onOpen: (p: SavedProject) => void
  onDelete: (id: string) => void
  onOpenKeys: () => void
  onOpenAbout: () => void
}): React.ReactElement {
  const { t, lang, setLang } = useI18n()
  const [env, setEnv] = React.useState<EnvStatus | null>(null)
  const [missing, setMissing] = React.useState<DependencyItem[]>([])
  const [checking, setChecking] = React.useState(true)
  const [installing, setInstalling] = React.useState(false)
  const [installPct, setInstallPct] = React.useState(0)
  const [installPhase, setInstallPhase] = React.useState('')
  const [installDetail, setInstallDetail] = React.useState<string | undefined>()
  const [installError, setInstallError] = React.useState<string | null>(null)
  const [langOpen, setLangOpen] = React.useState(false)
  const langBtnRef = React.useRef<HTMLButtonElement | null>(null)

  const refreshEnv = React.useCallback(async () => {
    setChecking(true)
    try {
      setEnv(await window.api.detectEnv())
      const c = await window.api.checkDeps()
      setMissing(c.missing)
    } finally {
      setChecking(false)
    }
  }, [])

  React.useEffect(() => {
    void refreshEnv()
  }, [refreshEnv])

  React.useEffect(() => {
    return window.api.onDepsProgress((p: InstallProgress) => {
      if (p.phase === '开始安装依赖') {
        setInstalling(true)
        setInstallError(null)
        setInstallPct(0)
        setInstallPhase(t('installing'))
      } else if (p.phase === '安装完成') {
        setInstalling(false)
        setInstallPct(100)
        void refreshEnv()
      } else if (p.phase === '安装失败') {
        setInstalling(false)
        setInstallError(p.detail ?? t('updateFailed'))
      } else {
        setInstalling(true)
        setInstallPct(p.percent)
        setInstallPhase(p.phase)
        setInstallDetail(p.detail)
      }
    })
  }, [refreshEnv, t])

  const startInstall = async (): Promise<void> => {
    setInstalling(true)
    setInstallError(null)
    const r = await window.api.installDeps()
    if (!r.ok) {
      setInstalling(false)
      setInstallError(r.error ?? t('updateFailed'))
    }
  }

  const envReady = env?.ready ?? false
  const depDots = [
    { key: 'java', ok: !!env?.java.ok },
    { key: 'sdk', ok: !!env?.sdk.ok },
    { key: 'buildTools', ok: !!env?.buildTools.ok },
    { key: 'platform', ok: !!env?.platform.ok },
    { key: 'gradle', ok: !!env?.gradle.ok }
  ]

  return (
    <div className="home">
      <header className="topbar">
        <div className="topbar-left">
          <button
            ref={langBtnRef}
            className={`icon-btn${langOpen ? ' active' : ''}`}
            aria-label={t('language')}
            title={t('language')}
            onClick={() => setLangOpen((v) => !v)}
          >
            <Icon.Globe />
          </button>
          <button
            className="icon-btn"
            aria-label={t('keyManager')}
            title={t('keyManager')}
            onClick={props.onOpenKeys}
          >
            <Icon.Key />
          </button>
          <button
            className="icon-btn"
            aria-label={t('about')}
            title={t('about')}
            onClick={props.onOpenAbout}
          >
            <Icon.Menu />
          </button>
        </div>
        <div className="topbar-brand">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-text">App Builder</span>
        </div>
      </header>

      <main className="home-main">
        {!envReady && !checking && !installing ? (
          <div className="banner warn" role="status">
            <Icon.Alert size={16} />
            <span className="banner-text">
              {t('envMissingTip')}
              {missing.length > 0 ? `（${missing.length}）` : ''}
            </span>
            <button className="btn primary sm" onClick={() => void startInstall()}>
              {t('installFromMirror')}
            </button>
          </div>
        ) : null}

        {installing || installError ? (
          <div className={`banner install${installError ? ' error' : ''}`} role="status">
            <div className="install-head">
              <span>{installPhase || t('installing')}</span>
              <span className="install-pct">{installPct}%</span>
            </div>
            <div className="install-bar">
              <i style={{ width: `${installPct}%` }} />
            </div>
            <div className="install-detail">{installError ?? installDetail ?? t('installDoNotClose')}</div>
          </div>
        ) : null}

        <div className="project-section">
          {props.projects.length > 0 ? (
            <div className="section-label">{t('savedProjects')}</div>
          ) : null}
          <div className="project-grid">
            {props.projects.map((p) => (
              <article
                key={p.id}
                className="project-card"
                tabIndex={0}
                role="button"
                onClick={() => props.onOpen(p)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    props.onOpen(p)
                  }
                }}
              >
                <div className="project-top">
                  <span className="project-name" title={p.name}>
                    {p.name}
                  </span>
                  <button
                    className="project-del"
                    aria-label={t('delete')}
                    title={t('delete')}
                    onClick={(e) => {
                      e.stopPropagation()
                      props.onDelete(p.id)
                    }}
                  >
                    <Icon.Trash size={14} />
                  </button>
                </div>
                <div className="project-pkg">{p.config.packageName}</div>
                <div className="project-url" title={p.config.targetUrl}>
                  {p.config.targetUrl}
                </div>
                <div className="project-foot">
                  <span className="mono">v{p.config.versionName}</span>
                  <span className="mono">{new Date(p.savedAt).toLocaleDateString()}</span>
                </div>
              </article>
            ))}

            <button className="project-new" onClick={props.onCreate} aria-label={t('newProject')}>
              <span className="project-new-plus">
                <Icon.Plus size={26} />
              </span>
              <span className="project-new-label">{t('newProject')}</span>
            </button>
          </div>
          {props.projects.length === 0 ? <p className="home-empty">{t('noProjects')}</p> : null}
        </div>
      </main>

      <footer className="statusbar">
        <div className="status-left" title={checking ? t('envChecking') : envReady ? t('envReady') : t('envMissing')}>
          <span className="dep-dots" aria-hidden="true">
            {depDots.map((d) => (
              <span key={d.key} className={`dep-dot ${checking ? 'pending' : d.ok ? 'ok' : 'bad'}`} />
            ))}
          </span>
          <span className="status-text">
            {checking ? t('envChecking') : envReady ? t('envReady') : t('envMissing')}
          </span>
        </div>
        <div className="status-right">
          <span className="copyright">© lattea-wf</span>
        </div>
      </footer>

      {langOpen ? (
        <LanguageMenu
          anchor={langBtnRef.current}
          current={lang}
          onPick={(l) => {
            setLang(l)
            setLangOpen(false)
          }}
          onClose={() => setLangOpen(false)}
        />
      ) : null}
    </div>
  )
}
