import React from 'react'
import { translate, type Dict } from '@shared/i18n'
import type { Lang } from '@shared/types'

interface I18nValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: (key: keyof Dict, vars?: Record<string, string | number>) => string
}

const I18nContext = React.createContext<I18nValue>({
  lang: 'zh',
  setLang: () => undefined,
  t: (key) => String(key)
})

export function I18nProvider(props: { children: React.ReactNode }): React.ReactElement {
  const [lang, setLangState] = React.useState<Lang>('zh')

  React.useEffect(() => {
    void window.api.getLang().then((l) => setLangState(l))
  }, [])

  const setLang = React.useCallback((l: Lang) => {
    setLangState(l)
    void window.api.setLang(l)
  }, [])

  const t = React.useCallback(
    (key: keyof Dict, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang]
  )

  const value = React.useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])
  return <I18nContext.Provider value={value}>{props.children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  return React.useContext(I18nContext)
}
