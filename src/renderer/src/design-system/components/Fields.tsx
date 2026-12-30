import React, { type ChangeEvent, useState } from 'react'
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'

/* ================================ 输入框（DS-05）================================ */
export interface EGInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix' | 'suffix'> {
  /** 外层已有网格或标签且不需要前后缀时，保留单个原生节点。 */
  bare?: boolean
  /** 错误态：框体标红 + focus-within 整壳高亮。 */
  error?: boolean
  ok?: boolean
  /** 前缀（图标/文字），在壳内、不超出。 */
  prefix?: ReactNode
  /** 后缀（图标/文字），在壳内、不超出。 */
  suffix?: ReactNode
  /** 为保留原生输入框的选择器，className 仍只作用于外壳。 */
  inputClassName?: string
}

/**
 * EGInput — 单行输入，外壳为可控交互整体（DS-05）：
 * 输入填满外壳、前后缀在壳内；点外壳/空白均可聚焦；错误/禁用/只读随真实 input。
 * className 归外壳，原生输入只继承其余 HTML 属性（required/id/aria-* 等原样透传）。
 */
export const EGInput = React.forwardRef<HTMLInputElement, EGInputProps>(function EGInput(
  { bare, error, ok, prefix, suffix, className, inputClassName, type = 'text', style, disabled, readOnly, ...rest },
  ref
) {
  if (type === 'hidden' || (bare && prefix == null && suffix == null)) {
    return <input ref={ref} type={type} disabled={disabled} readOnly={readOnly} style={style}
      className={['eg-input-native', error && 'eg-error', ok && !error && 'eg-ok', className, inputClassName].filter(Boolean).join(' ')}
      {...rest} aria-invalid={error || rest['aria-invalid']} />
  }
  return (
    <span
      className={['eg-input', error && 'eg-error', ok && !error && 'eg-ok', disabled && 'eg-disabled', readOnly && 'eg-readonly',
        prefix != null && 'has-prefix', suffix != null && 'has-suffix', className]
        .filter(Boolean)
        .join(' ')}
      style={style}
      onClick={(event) => {
        // 只代理壳内留白。操作后缀按钮时不抢回焦点，也不打断输入框选区。
        if (event.target === event.currentTarget && !event.defaultPrevented) {
          event.currentTarget.querySelector<HTMLInputElement>('input')?.focus()
        }
      }}
    >
      <input ref={ref} className={inputClassName} type={type} disabled={disabled} readOnly={readOnly}
        {...rest} aria-invalid={error || rest['aria-invalid']} />
      {prefix != null && <span className="affix affix--prefix" aria-hidden="true">{prefix}</span>}
      {suffix != null && <span className="affix affix--suffix">{suffix}</span>}
    </span>
  )
})

export interface EGTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean
  /** 代码或命令使用用户的等宽字体，普通消息使用界面字体。 */
  code?: boolean
}

export const EGTextarea = React.forwardRef<HTMLTextAreaElement, EGTextareaProps>(
  function EGTextarea({ className, disabled, readOnly, code, error, ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        className={['eg-textarea', code && 'eg-textarea--code', error && 'eg-error', disabled && 'eg-disabled',
          readOnly && 'eg-readonly', className].filter(Boolean).join(' ')}
        disabled={disabled}
        readOnly={readOnly}
        {...rest}
        aria-invalid={error || rest['aria-invalid']}
      />
    )
  }
)

/* ================================ 选择（DS-04）================================ */
export interface EGSelectProps<T = string>
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value' | 'defaultValue' | 'multiple'> {
  native?: false
  value?: T
  defaultValue?: T
  error?: boolean
  selectRef?: React.Ref<HTMLSelectElement>
  options: { value: T; label: string; disabled?: boolean }[]
  /** DS-04：回调保留选项原始类型（数字 2 不静默变字符串）。 */
  onChange?: (value: T) => void
  placeholder?: string
}

/** 动态子选项、optgroup、禁用选项及表单原生事件。选项值转换由调用方负责。 */
interface NativeSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  native: true
  selectRef?: React.Ref<HTMLSelectElement>
  error?: boolean
}

export function EGSelect(props: NativeSelectProps): React.JSX.Element
export function EGSelect<T = string>(props: EGSelectProps<T>): React.JSX.Element
export function EGSelect<T = string>(props: EGSelectProps<T> | NativeSelectProps) {
  if (props.native) {
    const { native, selectRef, className, error, ...attrs } = props
    return <select {...attrs} ref={selectRef} aria-invalid={error || attrs['aria-invalid']}
      className={['eg-select', 'eg-select-native', error && 'eg-error', className].filter(Boolean).join(' ')} />
  }
  const { native, value, defaultValue, options, onChange, error, placeholder, className, selectRef, ...rest } = props
  // 空字符串也可以是业务选项。提示项没有可回传的 T，不能让它与真实值重名或再次被选中。
  const showPlaceholder = !!placeholder && !options.some(option => String(option.value) === '')
  return (
    <span className={['eg-select-wrap', className].filter(Boolean).join(' ')}>
      <select
        ref={selectRef}
        className={['eg-select', error && 'eg-error'].filter(Boolean).join(' ')}
        {...rest}
        aria-invalid={error || rest['aria-invalid']}
        value={value == null ? undefined : String(value)}
        defaultValue={value != null ? undefined : defaultValue != null ? String(defaultValue) : showPlaceholder ? '' : undefined}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => {
          const match = options[e.currentTarget.selectedIndex - (showPlaceholder ? 1 : 0)]
          if (match && !match.disabled) onChange?.(match.value)
        }}
      >
        {showPlaceholder && <option value="" disabled>{placeholder}</option>}
        {options.map((o) => (
          <option key={`${typeof o.value}-${String(o.value)}`} value={String(o.value)} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  )
}

/* ================================ 复选 / 单选（DS-04）======================== */
/** 已由父级 label 命名的控件使用 bare，避免标签嵌套及二次触发。 */
export type EGCheckProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & (
  | { bare: true; label?: never }
  | { bare?: false; label: ReactNode }
)

// 兼容只提供 checked 与 onClick 的旧调用方。选择值仍由调用方更新，不额外派发 change。
function choiceReadOnly({ readOnly, checked, onChange }: InputHTMLAttributes<HTMLInputElement>): boolean {
  return readOnly ?? (checked != null && !onChange)
}

/** EGCheck — 复选，固定原生 type=checkbox（调用方不可改成其它类型），点击标签可用。 */
export const EGCheck = React.forwardRef<HTMLInputElement, EGCheckProps>(function EGCheck({ bare, label, className, disabled, ...rest }, ref) {
  if (bare) return <input ref={ref} {...rest} type="checkbox" className={['eg-check-native', className].filter(Boolean).join(' ')}
    disabled={disabled} readOnly={choiceReadOnly(rest)} />
  return (
    <label className={['eg-check', className].filter(Boolean).join(' ')}>
      <input ref={ref} {...rest} type="checkbox" disabled={disabled} readOnly={choiceReadOnly(rest)} />
      <span>{label}</span>
    </label>
  )
})

/** EGRadio — 单选，固定原生 type=radio（调用方不可改成其它类型），同名单选互斥，点击标签可用。 */
export const EGRadio = React.forwardRef<HTMLInputElement, EGCheckProps>(function EGRadio({ bare, label, className, disabled, ...rest }, ref) {
  if (bare) return <input ref={ref} {...rest} type="radio" className={['eg-radio-native', className].filter(Boolean).join(' ')}
    disabled={disabled} readOnly={choiceReadOnly(rest)} />
  return (
    <label className={['eg-radio', className].filter(Boolean).join(' ')}>
      <input ref={ref} {...rest} type="radio" disabled={disabled} readOnly={choiceReadOnly(rest)} />
      <span>{label}</span>
    </label>
  )
})

/* ================================ 开关（DS-04）============================== */
export interface EGSwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role' | 'onChange'> {
  inputClassName?: string
  checked?: boolean
  /** DS-04：受控（传 checked）或非受控（传 defaultChecked）均支持。 */
  onChange?: (checked: boolean) => void
}

/**
 * EGSwitch — 统一开关，整轨可点（点击中心/轨道均生效）；className 透传。
 * DS-04：
 *   - 受控：传 checked（建议配 onChange），外观随外部值。
 *   - 非受控：传 defaultChecked，轨道/滑块跟随真实 checked 变化。
 *   - 纯展示态：传 disabled（明确不可操作，不产生 checked 缺 onChange 警告）。
 */
export const EGSwitch = React.forwardRef<HTMLInputElement, EGSwitchProps>(function EGSwitch(
  { checked, disabled, onChange, defaultChecked, className, inputClassName, ...rest },
  ref
) {
  const controlled = checked !== undefined
  // 非受控：以真实 checked 驱动视觉；受控：以外部 checked 为准。
  const [internalOn, setInternalOn] = useState(!!defaultChecked)
  const input = React.useRef<HTMLInputElement>(null)
  React.useImperativeHandle(ref, () => input.current!, [])
  // 原生 reset 不派发 change。受控值由外部决定，非受控值在浏览器重置后同步外观。
  React.useLayoutEffect(() => {
    const node = input.current
    const form = node?.form
    if (!node || !form) return
    if (checked !== undefined) {
      node.defaultChecked = checked
      return
    }
    let frame = 0
    const reset = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setInternalOn(node.checked))
    }
    form.addEventListener('reset', reset)
    return () => {
      form.removeEventListener('reset', reset)
      cancelAnimationFrame(frame)
    }
  }, [checked, rest.form])
  const on = checked ?? internalOn
  return (
    <span
      className={['eg-switch', on && 'eg-on', disabled && 'eg-disabled', className].filter(Boolean).join(' ')}
      aria-disabled={disabled || undefined}
    >
      <input
        ref={input}
        {...rest}
        type="checkbox"
        role="switch"
        className={inputClassName}
        checked={checked}
        defaultChecked={controlled ? undefined : defaultChecked}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.checked
          if (!controlled) setInternalOn(next)
          onChange?.(next)
        }}
      />
      <i aria-hidden="true" />
    </span>
  )
})
