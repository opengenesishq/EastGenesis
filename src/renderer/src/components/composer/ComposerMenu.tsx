import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useKeyLayer } from '../../hooks/use-focus-trap'
import '../desktop-menus.css'

interface ComposerMenuProps {
  className: string
  label: string
  trigger: ReactNode
  children: ReactNode
}

/** Keep the form mounted so opening/closing a disclosure cannot reset a selection. */
export default function ComposerMenu({ className, label, trigger, children }: ComposerMenuProps): React.JSX.Element {
  const ref = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  useKeyLayer({ active: open, onEsc: () => {
    if (!ref.current) return
    ref.current.open = false
    setOpen(false)
    ref.current.querySelector('summary')?.focus()
  } })
  useEffect(() => {
    if (!open) return
    const dismiss = (event: Event): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open = false
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  return (
    <details className={className} ref={ref} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary title={label} aria-label={label} onClick={event => {
        // Native toggle fires in a later task. Register the keyboard layer before the next key.
        if (!event.defaultPrevented && ref.current) setOpen(!ref.current.open)
      }} onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'ArrowDown') return
        const menu = ref.current
        if (!menu) return
        event.preventDefault()
        menu.open = true
        setOpen(true)
        // Let native Enter/Space and Tab handle this disclosure and its form controls.
        const controls = menu.querySelectorAll<HTMLElement>('button:enabled, select:enabled, input:enabled, textarea:enabled, a[href]')
        Array.from(controls).find(el => el.tabIndex >= 0 && el.getClientRects().length > 0)?.focus()
      }}>{trigger}</summary>
      {children}
    </details>
  )
}
