import type { SessionMeta, WorkflowLedgerRendererSelection } from '../../../../shared/types'
import { resolveRunRecoverySnapshotId } from '../../../../shared/run-detail-projection'
import { useStore } from '../../store'
import { modelAttemptMatchesSnapshot } from '../ModelAttemptRecoveryPanel'
import { pendingDagFinalization } from '../TaskDagFinalizationRecoveryPanel'
import { waitingEffects } from '../TaskRecoveryItem'
import { mergeWorkflowLedgerPages } from './workInboxNavigation'

export type TaskExecutionOwner = Pick<SessionMeta, 'id' | 'workspaceId' | 'goalId' | 'workItemId'>
export type TaskExecutionScope = Omit<TaskExecutionOwner, 'id'> & { id?: string }

/** Scope reads to the current work item, then verify its explicit current Run.
 * An absent or different owner never falls back to an earlier execution. */
export async function readTaskExecution(binding: TaskExecutionScope): Promise<{ ledger?: WorkflowLedgerRendererSelection; runId?: string }> {
  if (!binding.workItemId || !binding.workspaceId) return {}
  const pages: WorkflowLedgerRendererSelection[] = [], seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await window.agentDesk.listWorkflowLedger({ projectId: binding.workspaceId,
      goalId: binding.goalId, workItemId: binding.workItemId, limit: 500, cursor })
    pages.push(page)
    const more = Object.values(page).filter(value => value.hasMore)
    cursor = more[0]?.nextCursor
    if (more.length && (!cursor || seen.has(cursor))) throw new Error('执行记录分页不完整，请刷新重试。 / Incomplete execution records.')
    if (cursor) seen.add(cursor)
  } while (cursor)
  const ledger = mergeWorkflowLedgerPages(pages)
  if (!ledger) throw new Error('执行记录未读取，请刷新。 / Execution records unavailable.')
  const items = ledger.workItems.items.filter(item => item.id === binding.workItemId &&
    item.projectId === binding.workspaceId && item.goalId === binding.goalId)
  if (items.length !== 1) throw new Error('任务归属无法核对，请重新打开任务。 / Task ownership could not be verified.')
  const currentRunId = items[0].currentRunId ?? items[0].runIds.at(-1)
  if (!currentRunId) return { ledger }
  const runs = ledger.runs.items.filter(run => run.id === currentRunId)
  if (!items[0].runIds.includes(currentRunId) || runs.length !== 1 || !runs[0].sessionId || (binding.id !== undefined && runs[0].sessionId !== binding.id) || runs[0].projectId !== binding.workspaceId ||
    runs[0].goalId !== binding.goalId || runs[0].workItemId !== binding.workItemId) {
    throw new Error('当前执行记录缺失或属于另一会话，请重新打开当前任务。 / Reopen the current task from the inbox.')
  }
  return { ledger, runId: currentRunId }
}

export function ownsExecution(meta: SessionMeta | undefined, owner: TaskExecutionOwner): boolean {
  return !!meta && meta.status !== 'closed' && meta.id === owner.id && meta.workspaceId === owner.workspaceId &&
    meta.workItemId === owner.workItemId && meta.goalId === owner.goalId
}

/** A read-only entry can discover a run. Recovery always requires its concrete, still-current session. */
export async function recoverVerifiedRun(owner: TaskExecutionOwner, runId: string, current: () => boolean): Promise<void> {
  const changed = '当前执行已变化，请刷新记录。 / Execution changed. Refresh the records.'
  if (!owner.id || !current()) throw new Error(changed)
  const initial = await readTaskExecution(owner)
  const run = initial.ledger?.runs.items.find(item => item.id === runId)
  if (initial.runId !== runId || !run) throw new Error(changed)
  const snapshots = await window.agentDesk.listTaskSnapshots()
  const snapshotId = resolveRunRecoverySnapshotId(run, snapshots)
  const snapshot = snapshots.find(item => item.id === snapshotId)
  const latest = await readTaskExecution(owner)
  const next = latest.ledger?.runs.items.find(item => item.id === runId)
  if (!snapshot || !ownsExecution(snapshot.meta, owner) || latest.runId !== runId || !next ||
    next.revision !== run.revision || next.status !== run.status || next.taskId !== run.taskId || !current()) throw new Error(changed)
  const state = useStore.getState()
  if (snapshot.run?.operation !== undefined || waitingEffects(snapshot).length || pendingDagFinalization(snapshot) ||
    state.modelAttemptReconciliations.some(item => modelAttemptMatchesSnapshot(item, snapshot))) {
    throw new Error('请先回到恢复中心核对待处理项。 / Review outstanding entries in Recovery first.')
  }
  await state.recoverTaskSnapshot(snapshotId, { activate: false })
  if (!ownsExecution(useStore.getState().sessions[owner.id]?.meta, owner)) throw new Error(changed)
}
