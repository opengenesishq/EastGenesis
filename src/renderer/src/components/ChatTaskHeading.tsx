import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { SessionStatus } from '../../../shared/types'
import { EGButton, EGModal } from '../design-system'
import { useT } from '../i18n'
import './chat-task-heading.css'

interface ChatTaskHeadingProps {
  title: string
  status: SessionStatus
  approval?: 'pending' | 'error'
  zh: boolean
}

export default function ChatTaskHeading({ title, status, approval, zh }: ChatTaskHeadingProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const t = useT()
  const name = title.trim() ? title : (zh ? '未命名任务' : 'Untitled task')
  // Approval may outlive a running turn. Never hide it with the idle indicator.
  const state = approval === 'error' ? 'error' : approval === 'pending' ? 'approval' : status
  const label = approval === 'error' ? (zh ? '审批待核对' : 'Check approvals')
    : approval === 'pending' ? t('awaitingApproval')
    : t(status === 'running' ? 'statusRunning' : status === 'starting' ? 'statusStarting'
      : status === 'error' ? 'statusError' : status === 'closed' ? 'statusClosed' : 'statusIdle')

  return (
    <div className="chat-heading">
      <div className="workbench-task-title-row">
        <EGButton variant="text" size="sm" className="chat-title no-drag" title={name}
          aria-label={zh ? `查看完整任务名，${name}` : `View full task name, ${name}`}
          aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {name}
        </EGButton>
        <span className={`workbench-task-status status-${state}`} title={label} role="status">
          <span className={`status-dot status-${state}`} aria-hidden="true" />
          <span>{label}</span>
        </span>
      </div>
      {open && createPortal(
        <EGModal open title={zh ? '任务名称' : 'Task name'} lang={zh ? 'zh' : 'en'} onClose={() => setOpen(false)}>
          <p className="chat-full-title" dir="auto" tabIndex={0}>{name}</p>
        </EGModal>, document.body
      )}
    </div>
  )
}
