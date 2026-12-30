import { Children, Fragment, cloneElement, isValidElement, useId } from 'react'
import type { HTMLAttributes, ReactElement, ReactNode } from 'react'
import { EGCheck, EGInput, EGRadio, EGSelect, EGSwitch, EGTextarea } from './Fields'

/* ================================ 字段容器（DS-05）======================== */
export interface EGFieldProps extends HTMLAttributes<HTMLDivElement> {
  label?: ReactNode
  hint?: ReactNode
  error?: boolean
  required?: boolean
  /** 单项时指向真实控件，分组时作为 fieldset 的 id。未指定时自动生成。 */
  controlId?: string
}

type FieldControl = ReactElement<HTMLAttributes<HTMLElement> & {
  required?: boolean
  disabled?: boolean
  type?: string
  ok?: boolean
  error?: boolean
}>
const fieldControls = new Set<unknown>(['input', 'select', 'textarea', EGInput, EGTextarea, EGSelect, EGSwitch, EGCheck, EGRadio])

// 只穿过布局节点。嵌套字段、自定义组件和输入内部的前后缀保留自己的语义。
function mapFieldControls(children: ReactNode, bind: (control: FieldControl) => FieldControl): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement<FieldControl['props']>(child)) return child
    if (fieldControls.has(child.type)) {
      if ((child.type === 'input' || child.type === EGInput) && child.props.type === 'hidden') return child
      return bind(child)
    }
    if (child.type === Fragment || child.type === 'div' || child.type === 'span' || child.type === 'label') {
      return cloneElement(child, {}, mapFieldControls(child.props.children, bind))
    }
    return child
  })
}

function descriptions(...values: (string | undefined)[]): string | undefined {
  return [...new Set(values.join(' ').split(/\s+/).filter(Boolean))].join(' ') || undefined
}

/** EGField — 单控件使用原生标签，相关的多项选择使用 fieldset 和 legend。 */
export function EGField({ label, hint, error, required, controlId, className, children, ...rest }: EGFieldProps) {
  const generatedId = `eg-field-${useId()}`
  const controls: FieldControl[] = []
  mapFieldControls(children, (child) => {
    controls.push(child)
    return child
  })
  const grouped = controls.length !== 1
  const preferred = controlId || (!grouped && controls[0].props.id)
  const id = preferred && preferred !== rest.id && !(grouped && controls.some((c) => c.props.id === preferred))
    ? preferred : generatedId
  const hintId = hint != null && typeof hint !== 'boolean' && hint !== '' ? `${generatedId}-desc` : undefined
  const describedBy = descriptions(rest['aria-describedby'], hintId)
  const invalid = error || (!grouped && controls[0].props.error)
  const ok = !grouped && controls[0].props.ok
  const firstEnabled = controls.find((child) => !child.props.disabled)
  const showRequired = required || controls.some((child) => child.props.required)
  const star = showRequired && <span className="eg-req" aria-hidden="true">*</span>
  const fields = mapFieldControls(children, (child) => {
    const radio = child.type === EGRadio || (child.type === 'input' && child.props.type === 'radio')
    return cloneElement(child, {
      ...(!grouped && { id }),
      // 同名单选共享必填；复选项各自校验，不能把整组变成必须全选。
      required: child.props.required || (required && (!grouped || radio || child === firstEnabled)),
      ...(invalid && { 'aria-invalid': true }),
      'aria-describedby': descriptions(child.props['aria-describedby'], describedBy)
    })
  })
  const description = hintId && (
    <span className={['eg-field__hint', invalid ? 'eg-err' : ok && 'eg-ok'].filter(Boolean).join(' ')}
      id={hintId} role={invalid ? 'alert' : undefined}>
      {hint}
    </span>
  )
  return (
    <div className={['eg-field', invalid && 'eg-field--error', className].filter(Boolean).join(' ')} {...rest}>
      {grouped ? (
        <fieldset className="eg-field__group" id={id} aria-describedby={describedBy}>
          {label != null && <legend className="eg-field__label">{label}{star}</legend>}
          {fields}
          {description}
        </fieldset>
      ) : (
        <>
          {label != null && <span className="eg-field__label"><label htmlFor={id}>{label}</label>{star}</span>}
          {fields}
          {description}
        </>
      )}
    </div>
  )
}

/* ================================ 卡片（DS-06）============================ */
export interface EGCardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode
  elevated?: boolean
  paddingless?: boolean
}

/** EGCard — 统一卡片容器；className 透传。 */
export const EGCard = ({ title, elevated, paddingless, className, children, ...rest }: EGCardProps) => (
  <div
    className={['eg-card', elevated && 'eg-card--elevated', paddingless && 'eg-card--paddingless', className].filter(Boolean).join(' ')}
    {...rest}
  >
    {title != null && <div className="eg-card__head">{title}</div>}
    <div className="eg-card__body">{children}</div>
  </div>
)

/* ================================ 徽标 / 标签（DS-06）===================== */
export interface EGBadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'brand' | 'gold' | 'default'
}
export const EGBadge = ({ variant = 'default', className, children, ...rest }: EGBadgeProps) => (
  <span className={['eg-badge', `eg-badge--${variant}`, className].filter(Boolean).join(' ')} {...rest}>
    {children}
  </span>
)

export interface EGTagProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'ok' | 'warn' | 'err' | 'info' | 'brand'
}
export const EGTag = ({ variant = 'default', className, children, ...rest }: EGTagProps) => (
  <span className={['eg-tag', `eg-tag--${variant}`, className].filter(Boolean).join(' ')} {...rest}>
    {children}
  </span>
)

/* ================================ 通知（DS-08 四种）======================= */
export interface EGNoticeProps extends HTMLAttributes<HTMLDivElement> {
  variant: 'success' | 'warning' | 'error' | 'info'
  icon?: ReactNode
}
export const EGNotice = ({ variant, icon, className, children, ...rest }: EGNoticeProps) => {
  const icons: Record<string, string> = { success: '✅', warning: '⚠️', error: '❌', info: 'ℹ️' }
  return (
    <div className={['eg-notice', `eg-notice--${variant}`, className].filter(Boolean).join(' ')} {...rest}>
      <span className="eg-notice__icon" aria-hidden="true">{icon ?? icons[variant]}</span>
      <div className="eg-notice__text">{children}</div>
    </div>
  )
}
