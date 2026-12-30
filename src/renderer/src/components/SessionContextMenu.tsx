import { moveMenuFocus } from './menu-navigation'
import { useEffect, useLayoutEffect, useRef } from 'react'
import type * as React from 'react'
import { Archive, GitBranch, Mail, Pin, TriangleAlert, type LucideIcon } from 'lucide-react'
import { EGActionIcon, EGButton } from '../design-system'
import { useKeyLayer } from '../hooks/use-focus-trap'
import './desktop-menus.css'
import './desktop-action-surfaces.css'

export interface SessionMenuItem {
  key: string
  label: string
  danger?: boolean
  onClick: () => void
}

const menuIcons: Partial<Record<string, LucideIcon>> = {
  'activity-read': Mail,
  'fork-conversation': GitBranch,
  pin: Pin,
  archive: Archive
}

function itemIcon(item: SessionMenuItem): React.ReactNode {
  if (item.key === 'rename') return <EGActionIcon name="edit" />
  if (item.key === 'copy-path') return <EGActionIcon name="copy" />
  // The last item can close an active task or delete a saved one.
  const Icon = item.danger ? TriangleAlert : menuIcons[item.key]
  return Icon ? <Icon size={14} aria-hidden="true" /> : undefined
}

interface SessionContextMenuProps {
  x: number
  y: number
  label: string
  trigger: HTMLElement
  items: SessionMenuItem[]
  onClose: () => void
}

export default function SessionContextMenu({
  x,
  y,
  label,
  trigger,
  items,
  onClose
}: SessionContextMenuProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const closeToTrigger = (): void => {
    onClose()
    trigger.focus({ preventScroll: true })
  }
  // Tab follows the normal sequence from the originating row, even in a drawer.
  useKeyLayer({ active: true, onEsc: closeToTrigger, onTab: closeToTrigger })
  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`
    menu.querySelector('button')?.focus({ preventScroll: true })
  }, [trigger, x, y, items.length])

  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      if (ref.current?.contains(event.target as Node)) return
      onClose()
    }
    document.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  return (
    <div ref={ref} className="ctx-menu" role="menu" aria-label={label} onKeyDown={moveMenuFocus}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onClose() }}>
      {items.map((item) => (
        <EGButton
          key={item.key}
          variant="ghost"
          icon={itemIcon(item)}
          title={item.label}
          className={`ctx-menu-item ${item.danger ? 'ctx-menu-danger' : ''}`}
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            closeToTrigger()
            item.onClick()
          }}
        >
          {item.label}
        </EGButton>
      ))}
    </div>
  )
}
