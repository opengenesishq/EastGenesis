import React from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

export type EGButtonVariant = 'primary' | 'secondary' | 'ghost' | 'text' | 'danger' | 'approve' | 'warn' | 'gold'
export type EGButtonSize = 'sm' | 'md' | 'lg'

export interface EGButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 视觉变体。危险/授权用 danger/approve/warn，不与主红同一诱导色。 */
  variant?: EGButtonVariant
  size?: EGButtonSize
  /** 加载中：显示 spinner、置交互为 progress，文案保留以显示状态。 */
  loading?: boolean
  block?: boolean
  /** 列表行、页签等复合按钮保留直接子元素，由宿主负责布局和选中态。 */
  bare?: boolean
  /** 仅图标按钮（方形等宽），仅当没有文案时使用。 */
  icon?: ReactNode
  /** 显式无障碍 labelledby。 */
  'aria-labelledby'?: string
}

/** 根据是否有文案判断是否按“仅图标”排版（DS-06）。 */
function isIconOnly(icon?: ReactNode, children?: ReactNode): boolean {
  return Boolean(icon) && !children
}

/**
 * EGButton — EastGenesis 统一按钮。
 * DS-06：带文字图标按内容排版（不强制等宽）；hover/loading 修正；
 * className / ref / type / 无障碍属性全部原样透传；纯图标按尺寸等宽；
 * 长字串以省略号截断，不溢出、不遮住相邻操作。
 */
export const EGButton = React.forwardRef<HTMLButtonElement, EGButtonProps>(function EGButton(
  {
    variant,
    size,
    loading,
    block,
    bare,
    icon,
    children,
    disabled,
    'aria-disabled': ariaDisabledProp,
    className,
    type = 'button',
    style,
    ...rest
  },
  ref
) {
  // ARIA 的布尔值也允许字符串。原生禁用同时阻断鼠标、键盘和表单激活。
  const isDisabled = disabled || loading || ariaDisabledProp === true || ariaDisabledProp === 'true'
  const iconOnly = isIconOnly(icon, children)

  const parts = [bare ? 'eg-btn-native' : 'eg-btn']
  if (!bare) {
    if (variant) parts.push(`eg-btn--${variant}`)
    if (size) parts.push(`eg-btn--${size}`)
    if (block) parts.push('eg-btn--block')
    if (iconOnly) parts.push('eg-btn--icon')
  }
  if (loading) parts.push('eg-btn--loading')
  if (isDisabled) parts.push('eg-disabled')
  if (className) parts.push(className)

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      className={[...new Set(parts)].join(' ')}
      style={style}
      aria-disabled={isDisabled || ariaDisabledProp}
      {...rest}
    >
      {loading && (
        <span className="eg-btn__spinner" aria-hidden="true">
          <span className="eg-spinner" />
        </span>
      )}
      {!loading && icon && <span className="eg-btn__icon" aria-hidden="true">{icon}</span>}
      {bare ? children : children != null && <span className="eg-btn__label">{children}</span>}
    </button>
  )
})
