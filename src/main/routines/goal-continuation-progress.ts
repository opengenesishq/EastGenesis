import { currentGoalModeOccurrence } from './goal-mode-generation'
import { createHash } from 'node:crypto'
import { listRoutines, updateRoutineFromCurrent } from '../routineStore'
import type { RoutineRunRecord } from './routine-runner'
import { sameRoutineSessionTarget } from './routine-heartbeat-target'

/** Stop only the plans bound to a committed completion. A submitted turn
 * keeps its original reservation until its real receipt is observed. */
export async function stopCompletedGoalContinuations(
  root: string,
  scope: { projectId: string; goalId: string; workItemId?: string }
): Promise<void> {
  for (const routine of await listRoutines(root)) {
    const target = routine.executionTarget
    if (!routine.goalContinuation || !target || target.workspaceId !== scope.projectId ||
        target.goalId !== scope.goalId || (scope.workItemId && scope.workItemId !== target.workItemId)) continue
    await updateRoutineFromCurrent(root, routine.id, current => {
      if (!current.goalContinuation || !sameRoutineSessionTarget(current.executionTarget, target)) return
      const state = current.goalContinuationState ?? { turns: 0, repeatedResults: 0, status: 'active' as const }
      if (state.status === 'exited' || (!current.enabled && state.status === 'completed')) return
      return { enabled: false, lastError: null, goalContinuationState: {
        ...state, status: 'completed', reason: scope.workItemId
          ? '当前分工已有完成记录，持续推进已停止。' : '目标已有完成记录，持续推进已停止。'
      } }
    })
  }
}

/** Count before dispatch; uncertainty never gives an already reserved turn back. */
export async function reserveGoalContinuationTurn(root: string, record: RoutineRunRecord): Promise<void> {
  const updated = await updateRoutineFromCurrent(root,record.routineId,current => {
    if (!current.enabled || !sameRoutineSessionTarget(current.executionTarget, record.heartbeat?.target)) {
      throw new Error('持续推进已暂停或任务绑定已变化。')
    }
    if (!current.goalContinuation || !currentGoalModeOccurrence(current,record)) throw new Error('持续目标已退出，旧排队不可恢复')
    const state = current.goalContinuationState ?? { turns:0, repeatedResults:0, status:'active' as const }
    if (state.reservedRunId === record.id && state.resultRunId !== record.id) return
    if (state.reservedRunId && state.reservedRunId !== state.resultRunId) throw new Error('上一轮结果尚未核对，无法预留下一轮。')
    if (state.resultRunId === record.id) throw new Error('本轮已结束，不得重复派发。')
    if (!Number.isSafeInteger(state.turns) || state.turns < 0 || state.turns >= current.goalContinuation.maxTurns) {
      throw new Error('持续推进已达到轮数上限。')
    }
    return {goalContinuationState:{...state,turns:state.turns+1,reservedRunId:record.id,status:'active',reason:undefined}}
  })
  if (!updated) throw new Error('持续推进计划已不存在。')
}

export async function settleGoalContinuationTurn(root: string, record: RoutineRunRecord): Promise<void> {
  await updateRoutineFromCurrent(root,record.routineId,current => {
    if (!current.goalContinuation || !sameRoutineSessionTarget(current.executionTarget,record.heartbeat?.target)) return
    const state = current.goalContinuationState
    if (!state || state.reservedRunId !== record.id || state.resultRunId === record.id || !currentGoalModeOccurrence(current,record)) return
    if (record.status !== 'succeeded' && record.status !== 'failed') return
    const resultDigest = createHash('sha256').update(record.resultText?.trim() ?? '').digest('hex')
    const repeatedResults = state.resultDigest === resultDigest ? state.repeatedResults+1 : 1
    const result = { ...state, resultRunId:record.id, resultDigest, repeatedResults }
    if (!current.enabled && (state.status === 'paused' || state.status === 'completed')) return { goalContinuationState:result }
    const failed = record.status === 'failed', stalled = repeatedResults >= 2, limited = state.turns >= current.goalContinuation.maxTurns
    const reason = failed ? record.error || '本轮执行失败，请处理后再继续。' : stalled ? '连续两轮返回相同结果，已停止自动推进。'
      : limited ? '已达到本次持续推进的轮数上限。' : undefined
    return { ...(reason ? { enabled:false, lastError:reason } : {}), goalContinuationState:{
      ...result, status:failed ? 'paused' : stalled ? 'stalled' : limited ? 'limited' : 'active', reason
    } }
  })
}
