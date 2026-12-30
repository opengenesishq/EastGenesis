import type { TaskSnapshotRecord } from '../../shared/types'

/** Identity captured before stopping the parent, plus one actual child result. */
export interface StoppedDagReceipt {
  parentSessionId: string
  parentCreatedAt: number
  parentRunId?: string
  executionId: string
  executionStartedAt: number
  sessionId: string
  taskId: string
  attempts: number
  startedAt?: number
  completedAt: number
  ok: boolean
  resultText?: string
  error?: string
  retryBlocked?: 'stopped' | 'reconcile'
}

/** Only project into an existing, explicitly stopped graph. Never update the
 * parent Run, approvals, tool effects, transcript or finalization controls. */
export function applyStoppedDagReceipt(snapshot: TaskSnapshotRecord, receipt: StoppedDagReceipt): TaskSnapshotRecord | undefined {
  const { parentSessionId, executionId, taskId, sessionId } = receipt
  if (snapshot.sessionId !== parentSessionId || snapshot.meta.id !== parentSessionId ||
      snapshot.meta.createdAt !== receipt.parentCreatedAt || snapshot.run?.id !== receipt.parentRunId ||
      !Number.isFinite(receipt.completedAt) || !Number.isSafeInteger(receipt.attempts) || receipt.attempts < 1) return
  const executions = snapshot.dagExecutions.filter(item => item.id === executionId)
  const runtimes = snapshot.dagRuntimes?.filter(item => item.executionId === executionId)
  if (executions.length !== 1 || runtimes?.length !== 1) return
  const execution = executions[0], runtime = runtimes[0]
  if (execution.parentSessionId !== parentSessionId || runtime.parentSessionId !== parentSessionId ||
      runtime.council || runtime.parentStopped !== true || execution.status !== 'failed' ||
      execution.completedAt !== undefined || execution.finalization || execution.dag.id !== executionId ||
      execution.startedAt !== receipt.executionStartedAt) return
  const matches = runtime.runningTasks.filter(item => item.taskId === taskId || item.sessionId === sessionId)
  if (matches.length !== 1 || matches[0].taskId !== taskId || matches[0].sessionId !== sessionId) return
  const tasks = execution.tasks.filter(item => item.task.id === taskId || item.sessionIds.includes(sessionId))
  if (tasks.length !== 1) return
  const task = tasks[0]
  if (task.task.id !== taskId || task.status !== 'running' || task.attempts !== receipt.attempts ||
      task.startedAt !== receipt.startedAt || task.sessionIds.at(-1) !== sessionId) return
  task.status = receipt.ok ? 'success' : 'failed'
  task.recoveryHint = receipt.ok ? undefined : receipt.retryBlocked ?? 'stopped'
  task.resultText = receipt.resultText
  task.error = receipt.ok ? undefined : receipt.error ?? receipt.resultText ?? '子任务失败'
  task.completedAt = receipt.completedAt
  runtime.runningTasks = runtime.runningTasks.filter(item => item !== matches[0])
  runtime.capturedAt = Math.max(runtime.capturedAt, receipt.completedAt)
  for (const child of snapshot.subtasks) {
    if (child.sessionId !== sessionId || child.taskId !== taskId) continue
    child.status = task.status
    child.resultText = task.resultText
  }
  snapshot.updatedAt = Math.max(snapshot.updatedAt + 1, receipt.completedAt)
  return snapshot
}
