import { useCallback, useLayoutEffect, useRef, type KeyboardEvent } from 'react'

/** Moving focus must not start a browser request, change a file or discard a draft.
 * Enter and Space activate the focused tab through its native button handler.
 */
export function moveViewTabFocus(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.defaultPrevented) return
  const { key, currentTarget: list, target } = event
  if (!(target instanceof HTMLButtonElement) || target.closest('[role="tablist"]') !== list) return
  const composing = event.nativeEvent.isComposing || event.keyCode === 229
  if (key === 'Enter' || key === ' ') {
    if (event.repeat || composing) event.preventDefault()
    return
  }
  if (composing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
      target.getAttribute('role') !== 'tab' || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
  const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="tab"]:enabled'))
    .filter(tab => tab.closest('[role="tablist"]') === list &&
      tab.getAttribute('aria-disabled') !== 'true' && tab.getClientRects().length > 0)
  const index = tabs.indexOf(target)
  if (index < 0) return
  event.preventDefault()
  const next = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1 :
    (index + (key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
  tabs[next].focus()
}

/** A tab strip can disappear on close, or become disabled until IPC returns.
 * Restore within the same panel only if the user hasn't focused another control. */
export function useViewTabFocusRestore(scope: string | undefined, busy: boolean, selected: string, fallback: string) {
  const container = useRef<HTMLDivElement>(null)
  const pending = useRef<{ scope?: string; origin: Element | null }>()
  useLayoutEffect(() => {
    const request = pending.current
    if (!request || busy) return
    pending.current = undefined
    if (scope !== request.scope || !container.current ||
        (document.activeElement !== document.body && document.activeElement !== request.origin)) return
    const next = container.current.querySelector<HTMLButtonElement>(selected) ??
      container.current.querySelector<HTMLButtonElement>(fallback)
    next?.focus()
  })
  const rememberFocus = useCallback(() => {
    if (container.current?.contains(document.activeElement)) pending.current = { scope, origin: document.activeElement }
  }, [scope])
  return { container, rememberFocus }
}
