import type { PermissionRequestInfo, SessionPermissionSnapshot } from '../../../shared/types'

export type PermissionSync = 'syncing' | 'empty' | 'pending' | 'error'
export type PermissionObservation = SessionPermissionSnapshot | {
  sessionId: string
  instanceId?: undefined
  seq?: undefined
  pending: PermissionRequestInfo[]
}
export interface PermissionProjection {
  pendingPermissions: PermissionRequestInfo[]
  permissionSync?: PermissionSync
  permissionInstanceId?: string
  permissionSnapshotSeq?: number
  permissionEventSeq?: number
  // A resolution can arrive before the original request or another window's
  // list. An atomic snapshot retires the covered event IDs.
  permissionSettled?: string[]
}
export type PermissionUpdates = Map<string, {
  seq: number
  instanceId?: string
  request?: PermissionRequestInfo
}> & { baseInstance?: string; baseSeq?: number }

/** The legacy endpoint has no cursor. Its queue must be checked again before
 * any decision. A failed or hanging read is not evidence of an empty list. */
export async function readSessionPermissions(sessionId: string): Promise<PermissionObservation> {
  const api = window.agentDesk
  const read: Promise<PermissionObservation> = api.getPermissionSnapshot
    ? api.getPermissionSnapshot(sessionId)
    : api.listPendingPermissions(sessionId).then<PermissionObservation>(pending => ({ sessionId, pending }))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result: PermissionObservation = await Promise.race([read, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('审批状态同步超时')), 5000)
    })])
    if (!result || result.sessionId !== sessionId || !Array.isArray(result.pending) ||
      result.pending.some(item => !item || typeof item.requestId !== 'string' || !item.requestId.trim()) ||
      new Set(result.pending.map(item => item.requestId)).size !== result.pending.length ||
      (api.getPermissionSnapshot && (typeof result.instanceId !== 'string' || !result.instanceId.trim() ||
        !Number.isSafeInteger(result.seq) || result.seq < 0))) {
      throw new Error('审批状态无效')
    }
    return result
  } finally {
    clearTimeout(timer)
  }
}

export function reconcilePermissions(
  current: PermissionProjection,
  changes: PermissionUpdates,
  observation?: PermissionObservation
): PermissionProjection {
  const changedDuringRead = current.permissionInstanceId !== changes.baseInstance
  const stale = observation?.instanceId && (
    (changedDuringRead && current.permissionInstanceId !== observation.instanceId) ||
    (changes.baseInstance === observation.instanceId && (changes.baseSeq ?? 0) > observation.seq))
  if (!observation || stale) {
    // Keep the live, read-only view. A query failure cannot establish that
    // the engine still owns these requests, or that its queue is empty.
    return { pendingPermissions: current.pendingPermissions, permissionSync: 'error' }
  }
  const pending = new Map(observation.pending.map(item => [item.requestId, item]))
  const settled = new Set(observation.instanceId ? [] : current.permissionSettled)
  let latest = observation.seq
  for (const [key, update] of changes) {
    if (observation.instanceId) {
      if (observation.instanceId !== update.instanceId || update.seq <= observation.seq) continue
      latest = Math.max(latest ?? 0, update.seq)
    }
    if (!update.request) settled.add(key)
    else pending.set(key, update.request)
  }
  for (const key of settled) pending.delete(key)
  return {
    pendingPermissions: [...pending.values()],
    permissionSync: pending.size ? 'pending' : 'empty',
    permissionInstanceId: observation.instanceId ?? current.permissionInstanceId,
    permissionSnapshotSeq: observation.seq ?? current.permissionSnapshotSeq,
    permissionEventSeq: latest ?? current.permissionEventSeq,
    permissionSettled: [...settled]
  }
}
