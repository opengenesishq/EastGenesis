import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { DisclosureChevron } from './DisclosureChevron'
import './disclosure-summary.css'

/** Keep native summary activation, focus and expanded state. The parent details drives the icon. */
export const DisclosureSummary = forwardRef<HTMLElement, ComponentPropsWithoutRef<'summary'>>(
  function DisclosureSummary({ className, children, ...props }, ref) {
    return (
      <summary {...props} ref={ref} className={className ? `disclosure-summary ${className}` : 'disclosure-summary'}>
        <DisclosureChevron expanded={false} />
        {children}
      </summary>
    )
  }
)
