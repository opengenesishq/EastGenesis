import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'

/** Key this row by the decision it acts on. Replacing it cancels a pending
 * native click or Space activation without discarding inputs outside the row. */
export default function TaskDecisionActions(props: HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = ref.current
    return () => {
      if (!row?.contains(document.activeElement)) return
      const owner = row.closest<HTMLElement>('[data-task-plan-session]') ??
        row.closest('details')?.querySelector('summary')
      owner?.focus({ preventScroll: true })
    }
  }, [])
  return <div {...props} ref={ref}
    onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault() }} />
}
