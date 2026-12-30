import { ChevronRight } from 'lucide-react'

interface DisclosureChevronProps {
  expanded: boolean
  className?: string
}

export function DisclosureChevron({
  expanded,
  className = ''
}: DisclosureChevronProps): React.JSX.Element {
  return (
    <ChevronRight
      className={`disclosure-chevron ${expanded ? 'is-expanded' : ''} ${className}`.trim()}
      size={14}
      strokeWidth={1.9}
      aria-hidden="true"
    />
  )
}
