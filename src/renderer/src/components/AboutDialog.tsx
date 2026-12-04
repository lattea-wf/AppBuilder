import React from 'react'
import type { AppInfo, UpdateCheckResult } from '@shared/types'
import { Icon } from './Icon'
import { useI18n } from '../i18n-react'

type Tab = 'about' | 'feedback' | 'update'

export function AboutDialog(props: { onClose: () => void }): React.ReactElement {
  const { t } = useI18n()
  const [tab, setTab] = React.useState<Tab>('about')
  const [info, setInfo] = React.useState<AppInfo | null>(null)
  const [checking, setChecking] = React.useState(false)
  const [result, setResult] = React.useState<UpdateCheckResult | null>(null)

  React.useEffect(() => {
    void window.api.getAppInfo().then(setInfo)
  }, [])

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [props])

  const open = (url: string): void => {
    void window.api.openExternal(url)
  }

  const doCheck = async (): Promise<void> => {
    setChecking(true)
    setResult(null)
    try {
      setResult(await window.api.checkUpdate())
    } finally {
      setChecking(false)
    }
  }

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'about', label: t('aboutTab') },
    { key: 'feedback', label: t('feedbackTab') },
    { key: 'update', label: t('updateTab') }
  ]

  return (
    <div className="modal-mask" onClick={props.onClose}>
      <div className="dialog about-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="dialog-head">
          <span>{t('about')}</span>
          <button className="icon-btn subtle" aria-label={t('close')} title={t('close')} onClick={props.onClose}>
            <Icon.Close size={16} />
          </button>
        </div>

        <div className="about-body">
          <nav className="about-tabs" aria-label={t('about')}>
            {tabs.map((x) => (
              <button
                key={x.key}
                className={`about-tab${tab === x.key ? ' active' : ''}`}
                onClick={() => setTab(x.key)}
                aria-current={tab === x.key ? 'page' : undefined}
              >
                {x.label}
              </button>
            ))}
          </nav>

          <section className="about-panel">
            {tab === 'about' ? (
              <>
                <dl className="kv">
                  <div className="kv-row">
                    <dt>{t('author')}</dt>
                    <dd>{info?.author ?? '—'}</dd>
                  </div>
                  <div className="kv-row">
                    <dt>{t('repo')}</dt>
                    <dd>
                      <button className="link" onClick={() => info && open(info.githubRepo)}>
                        {info?.githubRepo ?? '—'}
                      </button>
                    </dd>
                  </div>
                  <div className="kv-row">
                    <dt>{t('contact')}</dt>
                    <dd>{info?.contact ?? '—'}</dd>
                  </div>
                  <div className="kv-row">
                    <dt>{t('support')}</dt>
                    <dd>
                      <button className="link" onClick={() => info && open(info.supportUrl)}>
                        {t('supportLabel')}
                      </button>
                    </dd>
                  </div>
                  <div className="kv-row">
                    <dt>Version</dt>
                    <dd className="mono">v{info?.version ?? '—'}</dd>
                  </div>
                </dl>
                <div className="license-block">
                  <div className="license-title">
                    {t('licenseTitle')}（{info?.license ?? 'MIT'}）
                  </div>
                  <pre className="license-text">{info?.licenseText ?? ''}</pre>
                </div>
              </>
            ) : null}

            {tab === 'feedback' ? (
              <div className="panel-block">
                <p className="panel-text">{t('feedbackDesc')}</p>
                <button className="btn primary" onClick={() => info && open(info.issuesUrl)}>
                  {t('openIssue')}
                </button>
              </div>
            ) : null}

            {tab === 'update' ? (
              <div className="panel-block">
                <p className="panel-text">{t('updateDesc')}</p>
                <button className="btn primary" disabled={checking} onClick={() => void doCheck()}>
                  {checking ? t('checking') : t('checkUpdate')}
                </button>
                {result ? (
                  <div className={`update-result${result.ok && result.hasUpdate ? ' has-update' : ''}`}>
                    {!result.ok ? (
                      <span className="muted">{t('updateFailed')}</span>
                    ) : result.hasUpdate ? (
                      <>
                        <div className="update-line">
                          {t('updateAvailable')}：<span className="mono">v{result.latest}</span>
                        </div>
                        <div className="update-line muted">
                          {t('updateCurrent')} <span className="mono">v{result.current}</span>
                        </div>
                        <button className="btn sm" onClick={() => result.url && open(result.url)}>
                          {t('updateGoDownload')}
                        </button>
                      </>
                    ) : (
                      <span className="muted">
                        {t('updateLatest')} · <span className="mono">v{result.current}</span>
                      </span>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  )
}
