import { ArrowUp, Square } from 'lucide-react'
import { EGButton } from '../../design-system'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { desktopShortcutPlatform } from '../../desktop-keyboard'
import { formatShortcut, shortcutFor } from '../../../../shared/desktop-shortcuts'

interface ActionProps {
  surface: 'welcome' | 'composer'
  action: 'send' | 'connect' | 'save' | 'stop' | 'local-plan'
  labelOverride?: string
  disabled?: boolean
  busy?: boolean
  onClick: () => void
}

/** Presentation only. Each entry point retains its own send, queue and authorization checks. */
export default function ComposerAction({ surface, action, disabled, busy, onClick, labelOverride }: ActionProps): React.JSX.Element {
  const t = useT()
  const label = labelOverride ?? (action === 'connect' ? t('composerConnect')
    : action === 'save' ? t('composerSaveAddition')
      : action === 'stop' ? t('stop') : busy && surface === 'composer' ? t('composerAdding') : t('send'))
  const binding = useStore(state => shortcutFor('sendMessage', state.settings.desktopShortcuts))
  const shortcut = !busy && action !== 'stop' && binding ? formatShortcut(binding, desktopShortcutPlatform()) : null
  const stop = action === 'stop'
  const text = action === 'connect' || action === 'save' || action === 'local-plan'
  return <EGButton
    className={`composer-action ${surface}-${stop ? 'stop' : 'send'}${action === 'connect' ? ' welcome-send-connect' : ''}`}
    variant={stop ? 'secondary' : 'primary'}
    data-composer-action={action}
    data-welcome-local-plan={action === 'local-plan' || undefined}
    aria-describedby={action === 'local-plan' ? 'welcome-local-note' : undefined}
    title={shortcut ? `${label} (${shortcut})` : label}
    aria-label={label}
    aria-busy={busy || undefined}
    loading={busy}
    disabled={disabled}
    icon={text ? undefined : stop ? <Square size={13} fill="currentColor" /> : <ArrowUp size={18} strokeWidth={2.2} />}
    onClick={onClick}
  >{text ? label : null}</EGButton>
}
