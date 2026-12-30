import { EGButton } from '../../design-system'
import type { KeyboardEvent } from 'react'

interface PanelTabsProps<Id extends string> {
  idPrefix: string
  label: string
  className?: string
  tabs: ReadonlyArray<{ id: Id; label: string }>
  selected: Id | null
  onSelect: (id: Id) => void
  tabAttribute?: `data-${string}`
}

/** Both levels of the workbench use a single tab stop and automatic activation. */
export function PanelTabs<Id extends string>({
  idPrefix, label, className, tabs, selected, onSelect, tabAttribute
}: PanelTabsProps<Id>): React.JSX.Element {
  const selectedIndex = tabs.findIndex((tab) => tab.id === selected)
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
    let next: number
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % tabs.length; break
      case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break
      case 'Home': next = 0; break
      case 'End': next = tabs.length - 1; break
      default: return
    }
    event.preventDefault()
    const target = tabs[next].id
    event.currentTarget.ownerDocument.getElementById(`${idPrefix}-tab-${target}`)?.focus()
    if (target !== selected) onSelect(target)
  }
  return (
    <div className={className} role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <EGButton bare key={tab.id} type="button" role="tab"
          id={`${idPrefix}-tab-${tab.id}`}
          aria-controls={`${idPrefix}-panel`}
          aria-selected={index === selectedIndex}
          aria-label={tab.label}
          title={tab.label}
          tabIndex={index === Math.max(0, selectedIndex) ? 0 : -1}
          className={index === selectedIndex ? 'active' : undefined}
          onClick={() => onSelect(tab.id)}
          onKeyDown={(event) => move(event, index)}
          {...(tabAttribute ? { [tabAttribute]: tab.id } : {})}
        >
          {tab.label}
        </EGButton>
      ))}
    </div>
  )
}
