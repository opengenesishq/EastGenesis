import type { AppStore, SessionState } from '../store'

type SidebarSession = Pick<SessionState, 'meta' | 'items'> & { pendingCount: number }
type SidebarSessions = Record<string, SidebarSession>

/** One snapshot per sidebar. Stream buffers and event cursors change every
 * frame, while the metadata, messages and approval badge usually stay put.
 * Include sessions outside the visible order for the recovery badge. */
export function createSidebarSessionsSelector(): (state: Pick<AppStore, 'sessions'>) => SidebarSessions {
  let source: AppStore['sessions'] | undefined
  let snapshot: SidebarSessions = Object.create(null)
  let size = 0
  return ({ sessions }) => {
    if (sessions === source) return snapshot
    source = sessions
    const ids = Object.keys(sessions)
    if (ids.length === size && ids.every(id => {
      const previous = snapshot[id]
      const next = sessions[id]
      return previous && previous.meta === next.meta && previous.items === next.items &&
        previous.pendingCount === next.pendingPermissions.length
    })) return snapshot

    const next: SidebarSessions = Object.create(null)
    for (const id of ids) {
      const { meta, items, pendingPermissions } = sessions[id]
      next[id] = { meta, items, pendingCount: pendingPermissions.length }
    }
    size = ids.length
    snapshot = next
    return snapshot
  }
}
