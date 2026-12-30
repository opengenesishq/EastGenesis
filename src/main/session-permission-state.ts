import { randomUUID } from 'node:crypto'
import type { PermissionSubmissionReceipt, SessionPermissionSnapshot } from '../shared/types'
import type { Engine } from './engine'
import { redactSensitiveValue } from './security/secret-redaction'

const positions = new WeakMap<Engine, { instanceId: string; seq: number }>()

function position(engine: Engine) {
  let current = positions.get(engine)
  if (!current) {
    current = { instanceId: randomUUID(), seq: 0 }
    positions.set(engine, current)
  }
  return current
}

export function recordSessionPosition(engine: Engine, seq: number): string {
  const current = position(engine)
  current.seq = Math.max(current.seq, seq)
  return current.instanceId
}

/** Queue updates, event numbering, reads and choices run on the main thread.
 * Keep these reads synchronous so no other decision can slip into a snapshot. */
export function sessionPermissionSnapshot(engine?: Engine): SessionPermissionSnapshot {
  if (!engine || engine.meta.status === 'closed') throw new Error('当前任务不可核对审批')
  return {
    sessionId: engine.meta.id,
    ...position(engine),
    pending: redactSensitiveValue(engine.pendingPermissions())
  }
}

export function submitSessionPermission(
  engine: Engine | undefined, requestId: string, allow: boolean, message?: string, instanceId?: string
): PermissionSubmissionReceipt {
  if (!engine || engine.meta.status === 'closed' ||
    (instanceId !== undefined && instanceId !== position(engine).instanceId)) {
    return { status: 'session-changed' }
  }
  if (typeof requestId !== 'string' || !requestId || typeof allow !== 'boolean' ||
    (message !== undefined && typeof message !== 'string')) throw new Error('审批决定无效')
  if (!engine.pendingPermissions().some(item => item.requestId === requestId)) {
    return { status: 'already-processed' }
  }
  // NativeToolRuntime claims the request synchronously. The receipt only
  // confirms submission, never the effect or even the final authorization.
  engine.respondPermission(requestId, allow, message)
  return { status: 'submitted' }
}
