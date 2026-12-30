import { join } from 'node:path'
import { listRoutines } from '../routineStore'
import { listRoutineRuns } from './routine-runner'
import { currentGoalModeOccurrence } from './goal-mode-generation'
import type { SessionInputRecord } from '../../shared/session-input-types'

export const isScheduledInput = (requestId: string): boolean => requestId.startsWith('routine-heartbeat-')

/** Compare the complete serialized receipt, including the original owner.
 * Optional undefined values vanish on disk. A revision match alone is not proof. */
export function sameScheduledReceipt(left: SessionInputRecord, right: SessionInputRecord): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** Raised only after the final check vetoed this call and its own durable
 * dispatching receipt was conditionally restored, before entering send. */
export class UnsentScheduledInput extends Error {
  constructor(readonly restored: SessionInputRecord, readonly reason: unknown) {
    super('定时补充已在最终检查时停止，尚未提交。')
  }
}

export async function assertScheduledInputCurrent(workspaceRoot: string, sessionId: string, requestId: string): Promise<void> {
  if (!isScheduledInput(requestId)) return
  const root = join(workspaceRoot, 'routines')
  const record = (await listRoutineRuns(root)).find(run => run.sessionId === sessionId && run.heartbeat?.inputRequestId === requestId)
  if (!record || record.status === 'succeeded' || record.status === 'failed') throw new Error('自动继续已结束或退出，旧请求不可重新派发')
  const routine = (await listRoutines(root)).find(item => item.id === record.routineId)
  if (!routine?.enabled || !currentGoalModeOccurrence(routine, record)) throw new Error('持续目标已暂停或退出，旧请求不可派发')
}
export async function assertScheduledMessageCurrent(workspaceRoot: string, sessionId: string, messageId?: string): Promise<void> {
  const prefix = `session-input:${sessionId}:`
  if (messageId?.startsWith(prefix)) await assertScheduledInputCurrent(workspaceRoot, sessionId, messageId.slice(prefix.length))
}
