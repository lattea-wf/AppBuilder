import React from 'react'
import type { KeyEntry, KeyResult } from '@shared/types'
import { Icon } from './Icon'
import { useI18n } from '../i18n-react'
import type { Dict } from '@shared/i18n'

/** 把主进程返回的错误码映射成可读文案 */
function errText(code: string | undefined, t: (k: keyof Dict) => string): string {
  switch (code) {
    case 'EMPTY_NAME':
      return t('keyInvalidName')
    case 'EMPTY_ALIAS':
      return t('keyInvalidAlias')
    case 'SHORT_PWD':
      return t('keyInvalidPwd')
    case 'BAD_VALIDITY':
      return t('keyInvalidValidity')
    case 'EXISTS':
      return t('keyFileExists')
    case 'NO_TOOLCHAIN':
      return t('envMissing')
    case 'NO_FILE':
      return t('keyPickFile')
    default:
      return code || t('updateFailed')
  }
}

export function KeyManager(props: { onBack: () => void }): React.ReactElement {
  const { t } = useI18n()
  const [keys, setKeys] = React.useState<KeyEntry[]>([])
  const [revealed, setRevealed] = React.useState<Record<string, { storePassword: string; keyPassword: string }>>({})
  const [mode, setMode] = React.useState<'none' | 'create' | 'import'>('none')
  const [confirmDelete, setConfirmDelete] = React.useState<KeyEntry | null>(null)

  const reload = React.useCallback(async () => {
    setKeys(await window.api.listKeys())
  }, [])

  React.useEffect(() => {
    void reload()
  }, [reload])

  const toggleReveal = async (id: string): Promise<void> => {
    if (revealed[id]) {
      setRevealed((r) => {
        const next = { ...r }
        delete next[id]
        return next
      })
      return
    }
    const v = await window.api.revealKeyPassword(id)
    setRevealed((r) => ({ ...r, [id]: v }))
  }

  const doDelete = async (): Promise<void> => {
    if (!confirmDelete) return
    await window.api.deleteKey(confirmDelete.id)
    setConfirmDelete(null)
    await reload()
  }

  const fmtDate = (ts: number | null): string =>
    ts ? new Date(ts).toLocaleDateString() : t('unknown')

  return (
    <div className="page">
      <header className="page-head">
        <button className="icon-btn" aria-label={t('back')} title={t('back')} onClick={props.onBack}>
          <Icon.ArrowLeft />
        </button>
        <h1 className="page-title">{t('keyManagerTitle')}</h1>
      </header>

      <div className="page-body">
        <div className="key-table-wrap">
          <table className="key-table">
            <thead>
              <tr>
                <th>{t('keyFileName')}</th>
                <th>{t('keyAlias')}</th>
                <th>{t('keyStorePassword')}</th>
                <th>{t('keyKeyPassword')}</th>
                <th>{t('keyValidUntil')}</th>
                <th aria-label="actions" />
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const rv = revealed[k.id]
                return (
                  <tr key={k.id}>
                    <td className="mono">{k.fileName}</td>
                    <td>{k.alias}</td>
                    <td>
                      <span className="secret-cell">
                        <span className="mono">{rv ? rv.storePassword : '••••••'}</span>
                        <button
                          className="icon-btn subtle tiny"
                          aria-label={rv ? t('keyHide') : t('keyReveal')}
                          title={rv ? t('keyHide') : t('keyReveal')}
                          onClick={() => void toggleReveal(k.id)}
                        >
                          {rv ? <Icon.EyeOff size={14} /> : <Icon.Eye size={14} />}
                        </button>
                      </span>
                    </td>
                    <td>
                      <span className="secret-cell">
                        <span className="mono">{rv ? rv.keyPassword : '••••••'}</span>
                      </span>
                    </td>
                    <td className="mono">{fmtDate(k.validUntil)}</td>
                    <td>
                      <button
                        className="icon-btn subtle tiny"
                        aria-label={t('delete')}
                        title={t('delete')}
                        onClick={() => setConfirmDelete(k)}
                      >
                        <Icon.Trash size={14} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {keys.length === 0 ? <p className="table-empty">{t('keyEmpty')}</p> : null}
        </div>

        <div className="key-actions">
          <button className="key-action-btn" onClick={() => setMode('create')} aria-label={t('keyNew')}>
            <Icon.Plus size={28} />
            <span>{t('keyNew')}</span>
          </button>
          <button className="key-action-btn" onClick={() => setMode('import')} aria-label={t('keyUpload')}>
            <Icon.Upload size={28} />
            <span>{t('keyUpload')}</span>
          </button>
        </div>
      </div>

      {mode === 'create' ? (
        <CreateKeyDialog
          onClose={() => setMode('none')}
          onDone={async () => {
            setMode('none')
            await reload()
          }}
        />
      ) : null}

      {mode === 'import' ? (
        <ImportKeyDialog
          onClose={() => setMode('none')}
          onDone={async () => {
            setMode('none')
            await reload()
          }}
        />
      ) : null}

      {confirmDelete ? (
        <div className="modal-mask" onClick={() => setConfirmDelete(null)}>
          <div className="dialog confirm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="dialog-head">{t('delete')}</div>
            <div className="dialog-body">
              <p>{t('keyDeleteConfirm')}</p>
              <p className="mono muted">{confirmDelete.fileName}</p>
            </div>
            <div className="dialog-foot">
              <button className="btn" onClick={() => setConfirmDelete(null)}>
                {t('cancel')}
              </button>
              <button className="btn danger" onClick={() => void doDelete()}>
                {t('delete')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function randomPassword(len = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}

function CreateKeyDialog(props: {
  onClose: () => void
  onDone: () => Promise<void>
}): React.ReactElement {
  const { t } = useI18n()
  const [fileName, setFileName] = React.useState('release-key')
  const [alias, setAlias] = React.useState('release')
  const [storePwd, setStorePwd] = React.useState('')
  const [keyPwd, setKeyPwd] = React.useState('')
  const [validity, setValidity] = React.useState(10000)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const r: KeyResult = await window.api.createKey({
      fileName,
      alias,
      storePassword: storePwd,
      keyPassword: keyPwd,
      validityDays: validity
    })
    setBusy(false)
    if (!r.ok) {
      setError(errText(r.error, t))
      return
    }
    await props.onDone()
  }

  return (
    <div className="modal-mask" onClick={props.onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="dialog-head">
          <span>{t('keyCreateTitle')}</span>
          <button className="icon-btn subtle" aria-label={t('close')} onClick={props.onClose}>
            <Icon.Close size={16} />
          </button>
        </div>
        <div className="dialog-body">
          <label className="form-field">
            <span className="form-label">{t('keyFieldFileName')}</span>
            <div className="input-suffix">
              <input value={fileName} onChange={(e) => setFileName(e.target.value)} />
              <span className="suffix">.jks</span>
            </div>
          </label>
          <label className="form-field">
            <span className="form-label">{t('keyFieldAlias')}</span>
            <input value={alias} onChange={(e) => setAlias(e.target.value)} />
          </label>
          <label className="form-field">
            <span className="form-label">{t('keyFieldStorePwd')}</span>
            <div className="input-with-btn">
              <input value={storePwd} onChange={(e) => setStorePwd(e.target.value)} />
              <button className="btn sm" onClick={() => setStorePwd(randomPassword())}>
                {t('keyGeneratePwd')}
              </button>
            </div>
          </label>
          <label className="form-field">
            <span className="form-label">{t('keyFieldKeyPwd')}</span>
            <div className="input-with-btn">
              <input value={keyPwd} onChange={(e) => setKeyPwd(e.target.value)} />
              <button className="btn sm" onClick={() => setKeyPwd(randomPassword())}>
                {t('keyGeneratePwd')}
              </button>
            </div>
          </label>
          <label className="form-field">
            <span className="form-label">{t('keyFieldValidity')}</span>
            <input
              type="number"
              value={validity}
              onChange={(e) => setValidity(Number(e.target.value))}
            />
          </label>
          {error ? <div className="form-error">{error}</div> : null}
        </div>
        <div className="dialog-foot">
          <button className="btn" onClick={props.onClose} disabled={busy}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={() => void submit()} disabled={busy}>
            {busy ? t('keyCreating') : t('ok')}
          </button>
        </div>
      </div>
    </div>
  )
}

function ImportKeyDialog(props: {
  onClose: () => void
  onDone: () => Promise<void>
}): React.ReactElement {
  const { t } = useI18n()
  const [sourcePath, setSourcePath] = React.useState('')
  const [alias, setAlias] = React.useState('')
  const [storePwd, setStorePwd] = React.useState('')
  const [keyPwd, setKeyPwd] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const pick = async (): Promise<void> => {
    const p = await window.api.pickKeystore()
    if (p) {
      setSourcePath(p)
      if (!alias) {
        const base = p.split(/[/\\]/).pop() ?? ''
        setAlias(base.replace(/\.(jks|keystore|p12)$/i, ''))
      }
    }
  }

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const r = await window.api.importKey({ sourcePath, alias, storePassword: storePwd, keyPassword: keyPwd })
    setBusy(false)
    if (!r.ok) {
      setError(errText(r.error, t))
      return
    }
    await props.onDone()
  }

  return (
    <div className="modal-mask" onClick={props.onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="dialog-head">
          <span>{t('keyImportTitle')}</span>
          <button className="icon-btn subtle" aria-label={t('close')} onClick={props.onClose}>
            <Icon.Close size={16} />
          </button>
        </div>
        <div className="dialog-body">
          <label className="form-field">
            <span className="form-label">{t('keyFieldSource')}</span>
            <div className="input-with-btn">
              <input value={sourcePath} readOnly placeholder="*.jks / *.keystore" />
              <button className="btn sm" onClick={() => void pick()}>
                {t('keyPickFile')}
              </button>
            </div>
          </label>
          <label className="form-field">
            <span className="form-label">{t('keyFieldAlias')}</span>
            <input value={alias} onChange={(e) => setAlias(e.target.value)} />
          </label>
          <label className="form-field">
            <span className="form-label">{t('keyFieldStorePwd')}</span>
            <input value={storePwd} onChange={(e) => setStorePwd(e.target.value)} />
          </label>
          <label className="form-field">
            <span className="form-label">{t('keyFieldKeyPwd')}</span>
            <input value={keyPwd} onChange={(e) => setKeyPwd(e.target.value)} placeholder="—" />
          </label>
          {error ? <div className="form-error">{error}</div> : null}
        </div>
        <div className="dialog-foot">
          <button className="btn" onClick={props.onClose} disabled={busy}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={() => void submit()} disabled={busy}>
            {busy ? t('keyImporting') : t('ok')}
          </button>
        </div>
      </div>
    </div>
  )
}
