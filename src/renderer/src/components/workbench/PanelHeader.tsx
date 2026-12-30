import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { EGActionIcon, EGButton } from '../../design-system'
import './panel-header.css'

interface PanelHeaderProps {
  title: string
  subtitle?: string
  notice?: string
  leading?: ReactNode
  icon?: ReactNode
  children: ReactNode
}

/** Only text may shrink. Keep the status and the actual actions outside the ellipsis. */
export function PanelHeader({ title, subtitle, notice, icon, leading, children }: PanelHeaderProps): React.JSX.Element {
  return (
    <header className="workspace-diff-top wb-panel-head">
      {leading}
      <div className="wb-panel-heading">
        <h2 className="workspace-diff-title wb-panel-title" title={title}>
          {icon}<span>{title}</span>
        </h2>
        {(subtitle || notice) && (
          <div className="workspace-diff-sub wb-panel-sub">
            {subtitle && <span title={subtitle}>{subtitle}</span>}
            {notice && <strong title={notice}>{notice}</strong>}
          </div>
        )}
      </div>
      <div className="workspace-diff-actions wb-panel-actions">{children}</div>
    </header>
  )
}

interface PanelActionProps {
  label: string
  onClick: () => void
}

export function PanelRefresh({ label, loading, loadingLabel, disabled, onClick }: PanelActionProps & {
  loading?: boolean
  loadingLabel?: string
  disabled?: boolean
}): React.JSX.Element {
  return <EGButton type="button" variant="ghost" size="sm" icon={<EGActionIcon name={loading ? 'loading' : 'refresh'} />}
    aria-label={label} title={loading && loadingLabel ? loadingLabel : label} aria-busy={Boolean(loading)}
    disabled={loading || disabled} onClick={onClick} />
}

export function PanelClose({ label, onClick }: PanelActionProps): React.JSX.Element {
  return <EGButton type="button" variant="text" size="sm" className="eg-btn--utility" icon={<EGActionIcon name="closePanel" />}
    aria-label={label} title={label} onClick={onClick} />
}

export function PanelBack({ zh, onClick }: { zh: boolean; onClick: () => void }): React.JSX.Element {
  const label = zh ? '返回任务' : 'Back to task'
  return <EGButton type="button" variant="text" size="sm" className="workbench-panel-close"
    icon={<ArrowLeft size={16} aria-hidden="true" />} aria-label={label} title={label} onClick={onClick}>
    {zh ? '返回' : 'Back'}
  </EGButton>
}
