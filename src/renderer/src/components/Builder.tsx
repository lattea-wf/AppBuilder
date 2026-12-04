import React from 'react'
import type {
  BuildConfig,
  BuildLogLine,
  BuildProgress,
  BuildResult,
  CloudProgress,
  CloudResult,
  EnvStatus,
  KeyEntry
} from '@shared/types'
import { PERMISSION_OPTIONS } from '@shared/types'
import { derivePackageName, validateConfig, validateDomain, validateUrl } from '@shared/validate'
import { Section, Field, Toggle, RadioGroup, Segmented } from './ui'
import { Console } from './Console'
import { EnvBar } from './EnvBar'
import { Icon } from './Icon'
import { useI18n } from '../i18n-react'
import type { Dict } from '@shared/i18n'

function toFileUrl(p: string): string {
  const normalized = p.replace(/\\/g, '/')
  const withSlash = /^[A-Za-z]:/.test(normalized) ? `/${normalized}` : normalized
  return encodeURI(`file://${withSlash}`)
}

export function Builder(props: {
  initial: BuildConfig
  projectId?: string
  onBack: () => void
  onSaved: () => void
}): React.ReactElement {
  const { t } = useI18n()
  const [cfg, setCfg] = React.useState<BuildConfig | null>(props.initial)
  const [env, setEnv] = React.useState<EnvStatus | null>(null)
  const [checkingEnv, setCheckingEnv] = React.useState(true)
  const [logs, setLogs] = React.useState<BuildLogLine[]>([])
  const [progress, setProgress] = React.useState<BuildProgress>({ stage: 'prepare', percent: 0 })
  const [building, setBuilding] = React.useState(false)
  const [result, setResult] = React.useState<BuildResult | null>(null)
  const [pkgTouched, setPkgTouched] = React.useState(false)
  const [domainInput, setDomainInput] = React.useState('')
  const [domainError, setDomainError] = React.useState<string | null>(null)
  const [askSave, setAskSave] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [keys, setKeys] = React.useState<KeyEntry[]>([])

  // ---- 云端构建相关 ----
  const [cloudHasToken, setCloudHasToken] = React.useState(false)
  const [cloudLogin, setCloudLogin] = React.useState<string | undefined>()
  const [tokenInput, setTokenInput] = React.useState('')
  const [tokenBusy, setTokenBusy] = React.useState(false)
  const [tokenError, setTokenError] = React.useState<string | null>(null)
  const [cloudRunning, setCloudRunning] = React.useState(false)
  const [cloudProgress, setCloudProgress] = React.useState<CloudProgress>({ phase: '', percent: 0 })
  const [cloudResult, setCloudResult] = React.useState<CloudResult | null>(null)
  const [iconFetching, setIconFetching] = React.useState(false)
  const [iconError, setIconError] = React.useState<string | null>(null)

  const checkEnv = React.useCallback(async () => {
    setCheckingEnv(true)
    try {
      setEnv(await window.api.detectEnv())
    } finally {
      setCheckingEnv(false)
    }
  }, [])

  React.useEffect(() => {
    void checkEnv()
    void window.api.listKeys().then(setKeys)
    void window.api.cloudTokenStatus().then((s) => {
      setCloudHasToken(s.has)
      setCloudLogin(s.login)
    })
  }, [checkEnv])

  // 云端构建进度
  React.useEffect(() => {
    return window.api.onCloudProgress((p) => setCloudProgress(p))
  }, [])

  React.useEffect(() => {
    const offLog = window.api.onLog((l) => {
      setLogs((prev) => {
        const next = prev.length >= 2000 ? prev.slice(prev.length - 1500) : prev
        return [...next, l]
      })
    })
    const offProgress = window.api.onProgress((p) => setProgress(p))
    return () => {
      offLog()
      offProgress()
    }
  }, [])

  const issues = React.useMemo(() => (cfg ? validateConfig(cfg) : []), [cfg])
  const errOf = (field: keyof BuildConfig | 'general'): string | undefined =>
    issues.find((i) => i.field === field)?.message

  const set = React.useCallback(
    <K extends keyof BuildConfig>(key: K, value: BuildConfig[K]): void => {
      setCfg((c) => (c ? { ...c, [key]: value } : c))
    },
    []
  )

  if (!cfg) {
    return <div className="page" />
  }

  const isCloud = cfg.buildMode === 'cloud'
  const canBuild =
    !building &&
    !cloudRunning &&
    (isCloud ? cloudHasToken : (env?.ready ?? false)) &&
    issues.length === 0

  const startBuild = async (): Promise<void> => {
    if (!cfg) return
    setBuilding(true)
    setLogs([])
    setResult(null)
    setProgress({ stage: 'prepare', percent: 0 })
    try {
      await window.api.saveConfig(cfg)
      const r = await window.api.startBuild(cfg)
      setResult(r)
      if (r.ok) {
        setProgress({ stage: 'done', percent: 100 })
        setAskSave(true)
      }
    } catch (e) {
      setResult({ ok: false, error: e instanceof Error ? e.message : String(e), durationMs: 0 })
    } finally {
      setBuilding(false)
    }
  }

  const doSave = async (): Promise<void> => {
    if (!cfg) return
    setSaving(true)
    try {
      await window.api.saveProject({
        id: props.projectId ?? '',
        name: cfg.appName,
        config: cfg,
        savedAt: Date.now(),
        lastApkPath: result?.apkPath ?? cloudResult?.apkPath
      })
      setAskSave(false)
      props.onSaved()
    } finally {
      setSaving(false)
    }
  }

  /** 保存 GitHub 访问令牌（校验通过后加密存在本机） */
  const saveCloudToken = async (): Promise<void> => {
    setTokenBusy(true)
    setTokenError(null)
    const r = await window.api.setCloudToken(tokenInput)
    setTokenBusy(false)
    if (!r.ok) {
      setTokenError(t('cloudTokenBad'))
      return
    }
    setCloudHasToken(true)
    setCloudLogin(r.login)
    setTokenInput('')
  }

  /** 抓取目标网站图标并填入图标路径 */
  const fetchIcon = async (): Promise<void> => {
    if (!cfg) return
    setIconFetching(true)
    setIconError(null)
    const r = await window.api.fetchSiteIcon(cfg.targetUrl)
    setIconFetching(false)
    if (!r.ok || !r.path) {
      setIconError(r.error ?? t('iconFetchFail'))
      return
    }
    set('iconPath', r.path)
  }

  /** 走 GitHub Actions 云端构建 */
  const startCloud = async (): Promise<void> => {
    if (!cfg) return
    setCloudRunning(true)
    setCloudResult(null)
    setCloudProgress({ phase: t('cloudStarting'), percent: 0 })
    try {
      await window.api.saveConfig(cfg)
      const r = await window.api.startCloudBuild(cfg)
      setCloudResult(r)
      if (r.ok) setAskSave(true)
    } catch (e) {
      setCloudResult({ ok: false, error: e instanceof Error ? e.message : String(e), durationMs: 0 })
    } finally {
      setCloudRunning(false)
    }
  }

  const onUrlChange = (v: string): void => {
    setCfg((c) => {
      if (!c) return c
      const next: BuildConfig = { ...c, targetUrl: v }
      if (!pkgTouched && validateUrl(v) === null) next.packageName = derivePackageName(v)
      return next
    })
  }

  const addDomain = (): void => {
    if (!cfg) return
    const raw = domainInput.trim().toLowerCase()
    if (!raw) return
    const err = validateDomain(raw)
    if (err) {
      setDomainError(err)
      return
    }
    if (cfg.domainWhitelist.includes(raw)) {
      setDomainError(errTextLike(t, 'keyFileExists'))
      return
    }
    set('domainWhitelist', [...cfg.domainWhitelist, raw])
    setDomainInput('')
    setDomainError(null)
  }

  const togglePerm = (key: string, on: boolean): void => {
    if (!cfg) return
    const s = new Set(cfg.permissions)
    if (on) s.add(key)
    else s.delete(key)
    set('permissions', Array.from(s))
  }

  const progressClass = isCloud
    ? cloudResult
      ? cloudResult.ok
        ? 'done'
        : 'fail'
      : ''
    : result && !result.ok
      ? 'fail'
      : result?.ok
        ? 'done'
        : ''
  const signMode = cfg.keystoreMode === 'saved' ? 'saved' : cfg.keystoreMode === 'custom' ? 'custom' : 'debug'
  const signOptions: Array<{ value: string; label: string }> = [
    { value: 'debug', label: t('signAuto') }
  ]
  if (keys.length > 0) signOptions.push({ value: 'saved', label: t('signSaved') })
  signOptions.push({ value: 'custom', label: t('signCustom') })

  return (
    <div className="page builder">
      <header className="page-head">
        <button className="icon-btn" aria-label={t('back')} title={t('back')} onClick={props.onBack}>
          <Icon.ArrowLeft />
        </button>
        <h1 className="page-title">{props.projectId ? t('editProject') : t('newProject')}</h1>
        <span className="page-sub mono">
          {cfg.appName} · {cfg.packageName}
        </span>
      </header>

      <div className="page-body builder-body">
        <div className="form-pane">
          <Section idx="1" title={t('sectionBasic')}>
            <Field label={t('fieldAppName')} required error={errOf('appName')} help={t('helpAppName')}>
              <input
                value={cfg.appName}
                className={errOf('appName') ? 'invalid' : ''}
                onChange={(e) => set('appName', e.target.value)}
              />
            </Field>
            <Field label={t('fieldPackage')} required error={errOf('packageName')} help={t('helpPackage')}>
              <input
                value={cfg.packageName}
                className={`mono${errOf('packageName') ? ' invalid' : ''}`}
                onChange={(e) => {
                  setPkgTouched(true)
                  set('packageName', e.target.value)
                }}
              />
            </Field>
            <Field label={t('fieldVersionCode')} required error={errOf('versionCode')} help={t('helpVersionCode')}>
              <input
                type="number"
                min={1}
                value={cfg.versionCode}
                onChange={(e) => set('versionCode', Number(e.target.value))}
              />
            </Field>
            <Field label={t('fieldVersionName')} required error={errOf('versionName')} help={t('helpVersionName')}>
              <input value={cfg.versionName} onChange={(e) => set('versionName', e.target.value)} />
            </Field>
            <Field label={t('fieldTargetUrl')} required error={errOf('targetUrl')} help={t('helpTargetUrl')}>
              <input
                value={cfg.targetUrl}
                className={`mono${errOf('targetUrl') ? ' invalid' : ''}`}
                onChange={(e) => onUrlChange(e.target.value)}
                placeholder="https://example.com"
              />
            </Field>
            <Field label={t('fieldOutputDir')} required error={errOf('outputDir')}>
              <input value={cfg.outputDir} readOnly className="mono" />
              <button
                className="btn"
                onClick={async () => {
                  const p = await window.api.pickOutputDir()
                  if (p) set('outputDir', p)
                }}
              >
                {t('btnBrowse')}
              </button>
            </Field>
          </Section>

          <Section idx="2" title={t('sectionIcon')}>
            <Field label={t('fieldIcon')} help={t('helpIcon')} error={iconError}>
              <div className="icon-preview">
                {cfg.iconPath ? (
                  <img src={toFileUrl(cfg.iconPath)} alt="" />
                ) : (
                  <span className="ph">{t('none')}</span>
                )}
              </div>
              <input value={cfg.iconPath ?? ''} readOnly placeholder="512×512 PNG" />
              <button
                className="btn"
                onClick={async () => {
                  const p = await window.api.pickIcon()
                  if (p) set('iconPath', p)
                }}
              >
                {t('btnChoose')}
              </button>
              <button className="btn" disabled={iconFetching} onClick={() => void fetchIcon()}>
                {iconFetching ? t('iconFetching') : t('iconFromSite')}
              </button>
              {cfg.iconPath ? (
                <button className="btn ghost" onClick={() => set('iconPath', null)}>
                  {t('btnClear')}
                </button>
              ) : null}
            </Field>
            <Toggle
              checked={cfg.splashEnabled}
              onChange={(v) => set('splashEnabled', v)}
              title={t('fieldSplash')}
            />
            <Field
              label={t('fieldSplashDuration')}
              error={errOf('splashDurationMs')}
              help={t('helpSplashDuration')}
            >
              <input
                type="number"
                min={0}
                step={100}
                disabled={!cfg.splashEnabled}
                value={cfg.splashDurationMs}
                onChange={(e) => set('splashDurationMs', Number(e.target.value))}
              />
            </Field>
          </Section>

          <Section idx="3" title={t('sectionWebView')}>
            <Field label={t('fieldUserAgent')} help={t('helpUserAgent')}>
              <input
                value={cfg.userAgent}
                onChange={(e) => set('userAgent', e.target.value)}
                placeholder="—"
              />
            </Field>
            <Toggle
              checked={cfg.javaScriptEnabled}
              onChange={(v) => set('javaScriptEnabled', v)}
              title={t('termJavaScript')}
            />
            <Toggle checked={cfg.zoomEnabled} onChange={(v) => set('zoomEnabled', v)} title={t('termZoom')} />
            <Toggle checked={cfg.forceZoom} onChange={(v) => set('forceZoom', v)} title={t('termForceZoom')} />
            <Toggle
              checked={cfg.mixedContentNeverAllow}
              onChange={(v) => set('mixedContentNeverAllow', v)}
              title={t('termBlockMixedContent')}
            />
            <Toggle
              checked={cfg.safeBrowsing}
              onChange={(v) => set('safeBrowsing', v)}
              title={t('termSafeBrowsing')}
            />
            <Toggle
              checked={cfg.mediaAutoplay}
              onChange={(v) => set('mediaAutoplay', v)}
              title={t('termMediaAutoplay')}
            />
            <Toggle
              checked={cfg.allowFileAccess}
              onChange={(v) => set('allowFileAccess', v)}
              title={t('termAllowFileAccess')}
            />
            <Toggle
              checked={cfg.textSelection}
              onChange={(v) => set('textSelection', v)}
              title={t('termTextSelection')}
            />
            <Field label={t('fieldCacheMode')} help={t('helpCacheMode')}>
              <Segmented
                value={cfg.cacheMode}
                options={[
                  { value: 'none', label: t('cacheNone') },
                  { value: 'default', label: t('cacheDefault') },
                  { value: 'high', label: t('cacheHigh') }
                ]}
                onChange={(v) => set('cacheMode', v)}
              />
            </Field>
            <Field label={t('fieldCustomCss')} help={t('helpCustomCss')}>
              <textarea
                value={cfg.customCss}
                onChange={(e) => set('customCss', e.target.value)}
                spellCheck={false}
                placeholder=".header { display: none; }"
              />
            </Field>
            <Field label={t('fieldCustomJs')} help={t('helpCustomJs')}>
              <textarea
                value={cfg.customJs}
                onChange={(e) => set('customJs', e.target.value)}
                spellCheck={false}
              />
            </Field>
          </Section>

          <Section idx="4" title={t('sectionDomain')}>
            <Field
              label={t('fieldDomainList')}
              error={errOf('domainWhitelist') ?? domainError}
              help={t('helpDomain')}
            >
              <input
                value={domainInput}
                className="mono"
                onChange={(e) => {
                  setDomainInput(e.target.value)
                  setDomainError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addDomain()
                }}
                placeholder="example.com / *.example.com"
              />
              <button className="btn" onClick={addDomain}>
                {t('btnAdd')}
              </button>
            </Field>
            {cfg.domainWhitelist.length > 0 ? (
              <div className="tag-row">
                {cfg.domainWhitelist.map((d) => (
                  <span className="tag" key={d}>
                    <span className="mono">{d}</span>
                    <button
                      aria-label={t('delete')}
                      onClick={() => set('domainWhitelist', cfg.domainWhitelist.filter((x) => x !== d))}
                    >
                      <Icon.Close size={12} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <Field label={t('fieldExternalLink')} help={t('helpExternalLink')}>
              <RadioGroup
                value={cfg.externalLinkMode}
                options={[
                  { value: 'browser', label: t('externalBrowser') },
                  { value: 'block', label: t('externalBlock') }
                ]}
                onChange={(v) => set('externalLinkMode', v)}
              />
            </Field>
          </Section>

          <Section idx="5" title={t('sectionPermission')}>
            <div className="perm-grid">
              {PERMISSION_OPTIONS.map((p) => {
                const checked = cfg.permissions.includes(p.key)
                return (
                  <label className={`perm-item${checked ? ' checked' : ''}`} key={p.key} title={p.risk ?? p.label}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => togglePerm(p.key, e.target.checked)}
                    />
                    <span className="label">{p.label}</span>
                    {p.sensitive ? <span className="risk">!</span> : null}
                  </label>
                )
              })}
            </div>
            <p className="perm-note">{t('permNote')}</p>
          </Section>

          <Section idx="6" title={t('sectionSigning')}>
            <Field label={t('fieldSignMode')} help={t('helpSignMode')}>
              <Segmented
                value={signMode}
                options={signOptions}
                onChange={(v) => {
                  setCfg((c) => {
                    if (!c) return c
                    const next = { ...c, keystoreMode: v as BuildConfig['keystoreMode'] }
                    if (v === 'saved' && !next.keystoreId && keys.length > 0) next.keystoreId = keys[0].id
                    return next
                  })
                }}
              />
            </Field>

            {signMode === 'saved' ? (
              <Field label={t('chooseSavedKey')}>
                <select
                  value={cfg.keystoreId ?? ''}
                  onChange={(e) => set('keystoreId', e.target.value)}
                >
                  <option value="">—</option>
                  {keys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.fileName} ({k.alias})
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            {signMode === 'custom' ? (
              <>
                <Field label={t('keyFieldSource')} required error={errOf('keystorePath')}>
                  <input value={cfg.keystorePath ?? ''} readOnly className="mono" />
                  <button
                    className="btn"
                    onClick={async () => {
                      const p = await window.api.pickKeystore()
                      if (p) set('keystorePath', p)
                    }}
                  >
                    {t('btnBrowse')}
                  </button>
                </Field>
                <Field label={t('keyFieldAlias')} required error={errOf('keystoreAlias')}>
                  <input value={cfg.keystoreAlias} onChange={(e) => set('keystoreAlias', e.target.value)} />
                </Field>
                <Field label={t('keyFieldStorePwd')} required error={errOf('keystorePassword')}>
                  <input
                    type="password"
                    value={cfg.keystorePassword}
                    onChange={(e) => set('keystorePassword', e.target.value)}
                  />
                </Field>
              </>
            ) : null}

            {signMode === 'debug' ? <p className="perm-note">{t('signAutoNote')}</p> : null}
          </Section>

          <Section idx="7" title={t('sectionExtra')}>
            <Toggle
              checked={cfg.pullToRefresh}
              onChange={(v) => set('pullToRefresh', v)}
              title={t('termPullToRefresh')}
            />
            <Toggle checked={cfg.httpsOnly} onChange={(v) => set('httpsOnly', v)} title={t('termHttpsOnly')} />
            <Toggle
              checked={cfg.allowRotation}
              onChange={(v) => set('allowRotation', v)}
              title={t('fieldAllowRotation')}
              desc={t('helpAllowRotation')}
            />
            <Field label={t('fieldExitText')} help={t('helpExitText')}>
              <input value={cfg.exitText} onChange={(e) => set('exitText', e.target.value)} />
            </Field>
          </Section>

          <Section idx="8" title={t('buildMode')}>
            <div className="seg-row">
              <Segmented
                value={cfg.buildMode === 'cloud' ? 'cloud' : 'local'}
                options={[
                  { value: 'local', label: t('buildLocal') },
                  { value: 'cloud', label: t('buildCloud') }
                ]}
                onChange={(v) => set('buildMode', v as BuildConfig['buildMode'])}
              />
            </div>

            {cfg.buildMode === 'cloud' ? (
              <>
                <p className="perm-note">{t('cloudNote')}</p>
                {cloudHasToken ? (
                  <p className="perm-note">
                    GitHub：<span className="mono">{cloudLogin ?? 'configured'}</span>
                  </p>
                ) : (
                  <Field label={t('cloudToken')} help={t('cloudNeedTokenHint')} error={tokenError}>
                    <input
                      type="password"
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder={t('cloudTokenPlaceholder')}
                    />
                    <button className="btn" disabled={tokenBusy} onClick={() => void saveCloudToken()}>
                      {t('cloudTokenSave')}
                    </button>
                  </Field>
                )}

                {cloudRunning || cloudResult ? (
                  <div className="cloud-status">
                    <div className="progress-row">
                      <div className={`progress${cloudResult ? (cloudResult.ok ? ' done' : ' fail') : ''}`}>
                        <i style={{ width: `${cloudRunning ? cloudProgress.percent : 100}%` }} />
                      </div>
                      <span className="progress-label">
                        {cloudRunning
                          ? `${cloudProgress.phase} ${cloudProgress.percent}%`
                          : cloudResult?.ok
                            ? t('stateDone')
                            : t('stateFailed')}
                      </span>
                    </div>
                    {(cloudResult?.runUrl ?? cloudProgress.runUrl) ? (
                      <button
                        className="link"
                        onClick={() =>
                          void window.api.openExternal((cloudResult?.runUrl ?? cloudProgress.runUrl)!)
                        }
                      >
                        {t('cloudRunUrl')}
                      </button>
                    ) : null}
                    {cloudResult && !cloudResult.ok ? (
                      <div className="form-error break">{cloudResult.error}</div>
                    ) : null}
                    {cloudResult?.ok && cloudResult.apkPath ? (
                      <div className="cloud-apk mono break">
                        {t('cloudDownloaded')}：{cloudResult.apkPath}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </Section>

          <div className="buildbar">
            {result ? (
              <div className={`result-box ${result.ok ? 'ok' : 'fail'}`}>
                <span className="result-title">
                  {result.ok ? t('buildSuccess') : t('buildFailed')}
                </span>
                <span className="result-path mono" title={result.ok ? result.apkPath : result.error}>
                  {result.ok ? result.apkPath : result.error}
                </span>
                <span className="muted mono">{(result.durationMs / 1000).toFixed(1)}s</span>
                {result.ok && result.apkPath ? (
                  <button className="btn sm" onClick={() => void window.api.showItemInFolder(result.apkPath!)}>
                    {t('btnOpenFolder')}
                  </button>
                ) : null}
                {!result.ok && result.workDir ? (
                  <button className="btn sm" onClick={() => void window.api.openPath(result.workDir!)}>
                    {t('btnViewProject')}
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="progress-row">
              <div className={`progress ${progressClass}`}>
                <i
                  style={{
                    width: `${
                      isCloud
                        ? cloudRunning
                          ? cloudProgress.percent
                          : cloudResult
                            ? 100
                            : 0
                        : building || result
                          ? progress.percent
                          : 0
                    }%`
                  }}
                />
              </div>
              <span className="progress-label">
                {isCloud
                  ? cloudRunning
                    ? `${cloudProgress.percent}%`
                    : cloudResult
                      ? cloudResult.ok
                        ? t('stateDone')
                        : t('stateFailed')
                      : cloudHasToken
                        ? t('stateReady')
                        : t('cloudNoToken')
                  : building
                    ? `${progress.percent}%`
                    : result
                      ? result.ok
                        ? t('stateDone')
                        : t('stateFailed')
                      : issues.length > 0
                        ? t('stateConfigIssues', { n: issues.length })
                        : env && !env.ready
                          ? t('stateEnvIncomplete')
                          : t('stateReady')}
              </span>
            </div>

            <div className="build-actions">
              <button
                className="btn primary lg"
                disabled={!canBuild}
                onClick={() => void (isCloud ? startCloud() : startBuild())}
              >
                {isCloud
                  ? cloudRunning
                    ? t('btnBuilding')
                    : t('buildCloud')
                  : building
                    ? t('btnBuilding')
                    : t('btnStartBuild')}
              </button>
              {building || cloudRunning ? (
                <button
                  className="btn danger"
                  onClick={() => void (isCloud ? window.api.cancelCloudBuild() : window.api.cancelBuild())}
                >
                  {t('btnCancel')}
                </button>
              ) : null}
              <span className="spacer" />
              <span className="muted small">{t('productNote')}</span>
            </div>
          </div>
        </div>

        <Console logs={logs} onClear={() => setLogs([])} />
      </div>

      <EnvBar env={env} checking={checkingEnv} onRecheck={() => void checkEnv()} />

      {askSave ? (
        <div className="modal-mask">
          <div className="dialog confirm" role="dialog" aria-modal="true">
            <div className="dialog-head">{t('buildSuccess')}</div>
            <div className="dialog-body">
              <p className="mono small break">{result?.apkPath ?? cloudResult?.apkPath}</p>
              <p>{t('askSaveProject')}</p>
            </div>
            <div className="dialog-foot">
              <button className="btn" onClick={() => setAskSave(false)} disabled={saving}>
                {t('saveNo')}
              </button>
              <button className="btn primary" onClick={() => void doSave()} disabled={saving}>
                {saving ? t('savingNow') : t('save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function errTextLike(t: (k: keyof Dict) => string, key: keyof Dict): string {
  return t(key)
}
