import { useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { EGButton } from '../design-system'
import { HeaderIcon } from './ChatHeaderIcons'
import type { AppSettings } from '../../../shared/types'
import { useT } from '../i18n'
import { normalizeDesktopPersonalization } from '../../../shared/desktop-personalization'
import { formatShortcut, shortcutFor } from '../../../shared/desktop-shortcuts'
import { desktopShortcutPlatform } from '../desktop-keyboard'
import { useKeyLayer } from '../hooks/use-focus-trap'
import { APP_ICON_URL } from '../brand'

type FooterTab = 'general' | 'profile' | 'usage' | 'status'

interface SidebarFooterProps {
  language: 'zh' | 'en'
  settings: AppSettings
  onOpenSettings: (tab: FooterTab) => void
}

export default function SidebarFooter({
  language,
  settings,
  onOpenSettings
}: SidebarFooterProps): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const zh = language === 'zh'
  const profile = normalizeDesktopPersonalization(settings.desktopPersonalization).profile
  const profileName = profile.displayName || (zh ? '个人工作区' : 'Personal workspace')
  const binding = shortcutFor('settings', settings.desktopShortcuts)
  const shortcut = binding ? formatShortcut(binding, desktopShortcutPlatform()) : ''
  const settingsLabel = t('settings')
  const openSettings = (tab: FooterTab): void => {
    setOpen(false)
    onOpenSettings(tab)
  }
  // The application shell always uses the EastGenesis mark. A saved local
  // profile may still customize its name and settings preview, but it must not
  // replace the product identity with an old avatar or person glyph.
  const brandMark = <img className="sidebar-personal-brand-mark" src={APP_ICON_URL} alt="" aria-hidden="true" />
  useKeyLayer({ active: open, onEsc: () => {
    setOpen(false)
    trigger.current?.focus()
  } })
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', dismiss)
    return () => window.removeEventListener('pointerdown', dismiss)
  }, [open])

  return (
    <div className="sidebar-footer sidebar-personal-footer" ref={root}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
      <EGButton bare type="button" className="sidebar-nav-item sidebar-settings" data-sidebar-action="settings"
        aria-label={settingsLabel} title={shortcut ? `${settingsLabel} (${shortcut})` : settingsLabel} onClick={() => openSettings('general')}>
        <HeaderIcon name="settings" /><span>{settingsLabel}</span>
        {shortcut && <kbd>{shortcut}</kbd>}
      </EGButton>
      <EGButton bare
        type="button"
        ref={trigger}
        className="sidebar-personal-trigger"
        data-sidebar-action="personal-menu"
        title={profileName}
        aria-label={zh ? '个人工作区菜单' : 'Personal workspace menu'}
        aria-expanded={open}
        aria-controls={open ? 'sidebar-personal-menu' : undefined}
        onClick={() => setOpen(value => !value)}
      >
        {brandMark}
      </EGButton>
      {open && <section className="sidebar-personal-menu" id="sidebar-personal-menu" aria-label={zh ? '个人工作区' : 'Personal workspace'}>
        <div className="sidebar-personal-identity">{brandMark}<span><strong title={profileName}>{profileName}</strong><small>{zh ? 'EastGenesis · 本地' : 'EastGenesis · Local'}</small></span></div>
        <EGButton bare type="button" className="sidebar-nav-item" data-sidebar-action="local-profile" onClick={() => openSettings('profile')}><HeaderIcon name="profile" /><span>{zh ? '编辑本地个人资料' : 'Edit local profile'}</span></EGButton>
        <EGButton bare type="button" className="sidebar-nav-item" data-sidebar-action="usage" onClick={() => openSettings('usage')}><HeaderIcon name="usage" /><span>{zh ? '使用情况与费用' : 'Usage & costs'}</span></EGButton>
        <EGButton bare type="button" className="sidebar-nav-item" data-sidebar-action="status" onClick={() => openSettings('status')}><HeaderIcon name="status" /><span>{zh ? '状态' : 'Status'}</span></EGButton>
      </section>}
    </div>
  )
}
