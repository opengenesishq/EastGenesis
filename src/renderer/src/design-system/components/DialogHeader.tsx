import type { ReactNode, Ref } from 'react'
import { EGActionIcon } from './ActionIcon'
import { EGButton } from './Button'

interface DialogHeaderProps {
  title: ReactNode
  titleId: string
  closeLabel: string
  onClose: () => void
  disabled?: boolean
  closeRef?: Ref<HTMLButtonElement>
  className?: string
  closeClassName?: string
}

/** 只统一标题和关闭操作。各宿主仍决定关闭条件、焦点和遮罩行为。 */
export function EGDialogHeader({
  title, titleId, closeLabel, onClose, disabled, closeRef, className, closeClassName
}: DialogHeaderProps): React.JSX.Element {
  return (
    <header className={['eg-dialog__head', className].filter(Boolean).join(' ')}>
      <h2 id={titleId} className="eg-dialog__title modal-title">{title}</h2>
      <EGButton
        ref={closeRef}
        type="button"
        variant="text"
        size="sm"
        icon={<EGActionIcon name="close" />}
        className={['eg-btn--utility eg-dialog__close', closeClassName].filter(Boolean).join(' ')}
        aria-label={closeLabel}
        title={closeLabel}
        disabled={disabled}
        onClick={onClose}
      />
    </header>
  )
}
