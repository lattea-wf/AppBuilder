import React from 'react'
import type { Lang } from '@shared/types'
import { Icon } from './Icon'
import { useI18n } from '../i18n-react'

/** 语言选择弹层：锚定在顶栏语言按钮下方 */
export function LanguageMenu(props: {
  anchor: HTMLElement | null
  current: Lang
  onPick: (lang: Lang) => void
  onClose: () => void
}): React.ReactElement {
  const { t } = useI18n()
  const ref = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    const onDocDown = (e: MouseEvent): void => {
      const target = e.target as Node
      if (ref.current && !ref.current.contains(target) && props.anchor && !props.anchor.contains(target)) {
        props.onClose()
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [props])

  const rect = props.anchor?.getBoundingClientRect()
  const style: React.CSSProperties = rect
    ? { top: rect.bottom + 8, left: rect.left }
    : { top: 56, left: 16 }

  const options: Array<{ value: Lang; label: string }> = [
    { value: 'zh', label: t('chineseSimplified') },
    { value: 'en', label: t('english') }
  ]

  return (
    <div className="popover" ref={ref} style={style} role="menu" aria-label={t('language')}>
      {options.map((o) => (
        <button
          key={o.value}
          className={`popover-item${props.current === o.value ? ' selected' : ''}`}
          role="menuitemradio"
          aria-checked={props.current === o.value}
          onClick={() => props.onPick(o.value)}
        >
          <span>{o.label}</span>
          {props.current === o.value ? <Icon.Check size={14} /> : null}
        </button>
      ))}
    </div>
  )
}
