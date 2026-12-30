import { forwardRef } from 'react'
import { PanelBottomClose, PanelBottomOpen, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { EGButton } from '../design-system'
import './panel-toggle.css'

const panels = {
  left: { id: 'desktop-sidebar', open: PanelLeftOpen, close: PanelLeftClose },
  right: { id: 'workbench-side', open: PanelRightOpen, close: PanelRightClose },
  bottom: { id: 'workbench-terminal', open: PanelBottomOpen, close: PanelBottomClose }
}

interface PanelToggleProps {
  edge: keyof typeof panels
  expanded: boolean
  label: string
  title?: string
  className?: string
  'aria-pressed'?: boolean
  onClick: () => void
}

/** The arrow always points in the direction the panel will move on activation. */
export const PanelToggle = forwardRef<HTMLButtonElement, PanelToggleProps>(function PanelToggle(
  { edge, expanded, label, title = label, className, onClick, ...attributes }, ref
) {
  const panel = panels[edge]
  const Icon = expanded ? panel.close : panel.open
  return (
    <EGButton {...attributes} ref={ref} type="button" variant="text"
      className={`panel-toggle icon-btn no-drag ${className ?? ''}`.trim()}
      data-panel-edge={edge} aria-label={label} title={title}
      aria-controls={panel.id} aria-expanded={expanded} onClick={onClick}
      icon={<Icon size={16} strokeWidth={1.8} aria-hidden="true" />}
    />
  )
})
