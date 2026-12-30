import type { Routine } from '../routineStore'
import { readTaskBudget } from '../budget/task-budget-projection'
import { createProjectWorkspaceReadService } from '../project-workspace/canonical-read-service'
import { listHistory } from '../history'
import { unresolvedChoice } from '../agent/context-source-quotes'
import { readTranscriptEntriesStrict } from '../transcript'
import { getSettings } from '../settings'
import { sessionManager } from '../sessionManager'
import { SupervisorStateStore } from '../task/supervisor-state'
import { listTaskRuns } from '../task/task-snapshot'
import type { RoutineRunRecord } from './routine-runner'
import { goalContinuationDecision, type GoalContinuationDecision } from './goal-continuation-policy'
import { assertRoutineSessionTarget } from './routine-heartbeat-target'

export async function checkGoalContinuation(workspaceRoot: string, routine: Routine, record: RoutineRunRecord): Promise<GoalContinuationDecision> {
  if (!routine.goalContinuation) return { action: 'continue', status: 'active' }
  const target = routine.executionTarget
  if (!target?.workspaceId || !target.goalId || !target.workItemId) throw new Error('持续推进缺少原目标绑定。')
  const meta = sessionManager.get(target.sessionId)?.meta
  assertRoutineSessionTarget(target, meta)
  const reads = createProjectWorkspaceReadService(workspaceRoot, 'canonical')
  const [state, supervisorRuns, taskRuns] = await Promise.all([
    reads.getWorkspaceExecutionState(target.workspaceId),
    new SupervisorStateStore(workspaceRoot).listRuns({ projectId: target.workspaceId }),
    listTaskRuns(target.sessionId, workspaceRoot)
  ])
  const currentRun = sessionManager.getTaskRun(target.sessionId)
  const decision = goalContinuationDecision(routine, record.id, { meta, workspaceActive: state.workspace?.status === 'active',
    goal: state.goals.find(goal => goal.id === target.goalId), workItem: state.workItems.find(item => item.id === target.workItemId),
    budget: readTaskBudget(meta, [...listHistory(), ...sessionManager.list()], workspaceRoot),
    supervisorRuns: supervisorRuns.filter(run => run.workItemId === target.workItemId),
    taskRuns: currentRun ? [...taskRuns.filter(run => run.id !== currentRun.id), currentRun] : taskRuns })
  if (decision.action !== 'continue') return decision
  // A fully local clarification finishes the UI turn successfully. It does
  // not resolve the disagreement. Recheck before queueing and before the
  // reservation so background work cannot bypass a later user restriction.
  const ledger = () => meta.sdkSessionId ? readTranscriptEntriesStrict(meta.sdkSessionId) : sessionManager.getTranscript(target.sessionId)
  if (unresolvedChoice('', ledger, true)) return { action:'stop', status:'paused', reason:getSettings().language==='zh'
    ? '原任务还有分歧等你选择。请先在对话中明确选择，再恢复持续推进。本轮未派发。'
    : 'A choice is still pending. Decide in the original conversation, then resume. No turn was dispatched.' }
  return decision
}

