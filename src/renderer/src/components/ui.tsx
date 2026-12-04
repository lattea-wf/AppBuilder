import React from 'react'

/** 折叠卡片，对应方案 3.1 - 3.5 的分组布局 */
export function Section(props: {
  idx: string
  title: string
  hint?: string
  defaultOpen?: boolean
  children: React.ReactNode
}): React.ReactElement {
  const [open, setOpen] = React.useState(props.defaultOpen !== false)
  return (
    <div className={`section${open ? '' : ' collapsed'}`}>
      <div className="section-head" onClick={() => setOpen((v) => !v)}>
        <span className="idx">{props.idx}</span>
        <h2>{props.title}</h2>
        {props.hint ? <span className="hint">{props.hint}</span> : null}
        <span className="chev">▼</span>
      </div>
      <div className="section-body">{props.children}</div>
    </div>
  )
}

/** 表单行：左标签右控件，错误与帮助文案紧随控件 */
export function Field(props: {
  label: string
  required?: boolean
  error?: string | null
  help?: string
  children: React.ReactNode
}): React.ReactElement {
  return (
    <div className="field">
      <label>
        {props.label}
        {props.required ? <span className="req">*</span> : null}
      </label>
      <div>
        <div className="control">{props.children}</div>
        {props.error ? <div className="field-err">{props.error}</div> : null}
        {props.help ? <div className="field-help">{props.help}</div> : null}
      </div>
    </div>
  )
}

/** 开关行 */
export function Toggle(props: {
  checked: boolean
  onChange: (v: boolean) => void
  title: string
  desc?: string
  disabled?: boolean
}): React.ReactElement {
  return (
    <div className="toggle-row" style={props.disabled ? { opacity: 0.5 } : undefined}>
      <div
        className={`toggle${props.checked ? ' on' : ''}`}
        role="switch"
        aria-checked={props.checked}
        onClick={() => {
          if (!props.disabled) props.onChange(!props.checked)
        }}
      />
      <div className="toggle-text">
        <div className="t">{props.title}</div>
        {props.desc ? <div className="d">{props.desc}</div> : null}
      </div>
    </div>
  )
}

/** 单选项组 */
export function RadioGroup<T extends string>(props: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (v: T) => void
}): React.ReactElement {
  return (
    <div className="radio-group">
      {props.options.map((o) => (
        <label key={o.value}>
          <input
            type="radio"
            checked={props.value === o.value}
            onChange={() => props.onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  )
}

/** 分段选择器 */
export function Segmented<T extends string>(props: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (v: T) => void
}): React.ReactElement {
  return (
    <div className="seg">
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={props.value === o.value ? 'active' : ''}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
