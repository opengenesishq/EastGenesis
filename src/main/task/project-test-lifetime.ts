import { randomUUID } from 'node:crypto'
import type { ProjectTestActivity } from '../../shared/project-test-types'

/**
 * A session test can be queued before its child process exists. Keep the
 * cancellation handle for that entire interval and include parent approvals
 * on which a projected step depends. No process or renderer dependency here.
 */
export interface ProjectTestAuthority {
  fingerprint: string
  owners: string[]
}

interface PendingProjectTest {
  owners: Set<string>
  controller: AbortController
  commandId: string
  requestId: string
  finalizing: boolean
}

const pending = new Map<string, PendingProjectTest>()

export function projectTestActivity(sessionId: string): ProjectTestActivity | null {
  const task = pending.get(sessionId)
  if (!task) return null
  return { sessionId, commandId: task.commandId, requestId: task.requestId,
    phase: task.controller.signal.aborted ? 'stopping' : task.finalizing ? 'finalizing' : 'running' }
}

export function beginProjectTest(sessionId: string, commandId: string, authority: ProjectTestAuthority, stop: () => void) {
  if (pending.has(sessionId)) throw new Error('A test command is already running for this session')
  const controller = new AbortController()
  const task = { owners: new Set(authority.owners), controller, commandId, requestId: randomUUID(), finalizing: false }
  controller.signal.addEventListener('abort', stop, { once: true })
  pending.set(sessionId, task)
  return {
    requestId: task.requestId,
    signal: controller.signal,
    // Once the child has exited, a user stop cannot undo its result. Still
    // retain the approval chain until the report and review have settled.
    finalize: () => {
      if (pending.get(sessionId) !== task || task.finalizing || controller.signal.aborted) return false
      task.finalizing = true
      return true
    },
    release: () => {
      controller.signal.removeEventListener('abort', stop)
      if (pending.get(sessionId) === task) pending.delete(sessionId)
    }
  }
}

export function cancelPendingProjectTest(sessionId: string, requestId?: string): boolean {
  const task = pending.get(sessionId)
  if (!task || task.finalizing || task.controller.signal.aborted ||
      (requestId !== undefined && requestId !== task.requestId)) return false
  task.controller.abort()
  return true
}

export function cancelDependentProjectTests(ownerId: string): void {
  for (const task of pending.values()) {
    if (task.owners.has(ownerId)) task.controller.abort()
  }
}

export function cancelAllPendingProjectTests(): void {
  for (const task of pending.values()) task.controller.abort()
}
