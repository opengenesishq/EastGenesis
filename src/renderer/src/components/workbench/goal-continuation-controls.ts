import type { Routine } from '../../../../main/routineStore'
import type { SessionMeta, SupervisorRunRecord } from '../../../../shared/types'
import { goalContinuationBudget } from '../../../../shared/goal-continuation-budget'
import { useStore } from '../../store'

export function ownsContinuation(meta: SessionMeta, routine: Routine): boolean {
  const target = routine.executionTarget
  return !!routine.goalContinuation && !!target && target.sessionId === meta.id && target.sessionCreatedAt === meta.createdAt &&
    target.cwd === meta.cwd && target.goalId === meta.goalId && target.workItemId === meta.workItemId && target.workspaceId === meta.workspaceId
}

export async function readContinuation(meta: SessionMeta, zh: boolean) {
  if (!meta.goalId || !meta.workItemId || !meta.workspaceId) throw new Error(zh ? '请先恢复原目标任务。' : 'Restore the original goal task.')
  const [goal, routines] = await Promise.all([window.agentDesk.getProjectGoal(meta.goalId), window.agentDesk.listRoutines()])
  if (!goal || goal.id !== meta.goalId || goal.projectId !== meta.workspaceId) {
    throw new Error(zh ? '目标归属无法核对。' : 'Goal ownership could not be verified.')
  }
  const selected = routines.filter(item => item.goalContinuation && item.executionTarget?.sessionId === meta.id)
  if (selected.length > 1) throw new Error(zh ? '此任务存在多个持续推进计划，请在计划任务中处理。' : 'Manage duplicate continuation plans in Schedules.')
  if (selected[0] && !ownsContinuation(meta, selected[0])) {
    throw new Error(zh ? '持续推进记录与当前任务不一致，请核对原任务。' : 'The continuation belongs to a different task.')
  }
  const routine = selected[0]
  const runs = routine ? await window.agentDesk.listRoutineRuns(routine.id) : []
  const unresolved = runs.some(row => row.routineId === routine?.id && row.sessionId === meta.id &&
    (row.status === 'queued' || row.status === 'running') && row.heartbeat?.phase === 'needs_reconciliation')
  return { goal, routine, unresolved }
}

export function requireCurrentGoal(meta: SessionMeta, zh: boolean): void {
  const { activeId, sessions } = useStore.getState()
  const current = sessions[meta.id]?.meta
  if (activeId !== meta.id || !current || current.parentSessionId || current.status === 'closed' ||
      current.createdAt !== meta.createdAt || current.workspaceId !== meta.workspaceId ||
      current.goalId !== meta.goalId || current.workItemId !== meta.workItemId) {
    throw new Error(zh ? '当前任务已变化，请重新打开原任务。' : 'Task changed. Reopen the original task.')
  }
}

export async function requireContinuationBudget(meta: SessionMeta, zh: boolean): Promise<void> {
  const budget = await window.agentDesk.getTaskBudget(meta.id)
  const status = goalContinuationBudget(budget, meta)
  if (status === 'expired') throw new Error(zh ? '已到目标或本次运行的收费截止时间，请核对预算。' : 'The goal or run billing deadline has passed. Check the budget.')
  if (status === 'unknown') throw new Error(zh ? '费用或预算归属待核对，暂不开启持续推进。' : 'Reconcile costs and budget ownership before continuing.')
  if (status === 'exhausted') throw new Error(zh ? '目标预算已用完，请核对预算上限。' : 'Goal budget exhausted. Review the spending limit.')
}

export async function controlGoalExecution(meta: SessionMeta, runId: string | undefined, action: 'pause' | 'resume', zh: boolean): Promise<void> {
  const pausing = action === 'pause'
  const missingRun = (): void => {
    const status = useStore.getState().sessions[meta.id]?.meta.status
    if (pausing && (status === 'running' || status === 'starting')) {
      throw new Error(zh ? '持续推进已暂停，当前执行尚未确认停止。请用输入框旁的停止按钮暂停本轮。' :
        'Continuation paused. Use the composer stop button to stop the current turn.')
    }
  }
  if (!runId) return missingRun()
  const runs = await window.agentDesk.listSupervisorRuns({ projectId: meta.workspaceId })
  const matches = (run: SupervisorRunRecord): boolean => run.id === runId && run.origin === 'task_run' &&
    run.projectId === meta.workspaceId && run.workItemId === meta.workItemId && (!run.goalId || run.goalId === meta.goalId)
  const run = runs.find(matches)
  if (!run) return missingRun()
  if (run.status === 'waiting_reconciliation') throw new Error(zh ? '原执行结果待核对，请查看执行记录。' : 'Reconcile the original run first.')
  if (pausing ? !['running', 'waiting_approval'].includes(run.status) : !['paused', 'blocked'].includes(run.status)) return
  const leased = await window.agentDesk.claimSupervisorControlLease(run.id, run.revision)
  const lease = leased?.lease
  if (!lease || !matches(leased)) throw new Error(zh ? '当前执行控制权已变化，请刷新。' : 'The run lease changed. Refresh this task.')
  const options = { expectedRevision: leased.revision, ownerId: lease.ownerId, leaseId: lease.id, fencingToken: lease.fencingToken }
  const receipt = pausing ? await window.agentDesk.pauseSupervisorRun(run.id, options) : await window.agentDesk.resumeSupervisorRun(run.id, options)
  if (!receipt || !matches(receipt) || (pausing ? receipt.status !== 'paused' : receipt.status !== 'running')) {
    throw new Error(zh ? '执行状态未确认，请检查原任务运行记录。' : 'Run state is unconfirmed. Check its history.')
  }
}
