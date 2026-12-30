import type { DesktopAssistMode, DesktopObservation } from './desktop-assist-types'

/** A single allow-list defines both the visible preflight and the first model
 * observation. Filtering the UI by name never changes the selected references.
 * The main process independently checks the native identities and scope. */
export function sharedDesktopControls(view: DesktopObservation, mode: DesktopAssistMode, refs?: readonly string[]) {
  const selected = refs && new Set(refs)
  const visible = selected ? view.controls.filter(c => selected.has(c.ref)) : view.controls
  return {
    partial: view.truncated || visible.length !== view.controls.length,
    controls: visible.map(({ ref, label, role, actions, state }) =>
      ({ ref, label, role, state, ...(mode === 'assist' && actions.length ? { actions } : {}) }))
  }
}
