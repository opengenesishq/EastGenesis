import { useStore } from '../../store'
import type { RequirementBinding } from './task-requirement-summary'
import { requestTaskPlanNavigation } from './task-plan-navigation'

/** Keep the original receipt visible until the same task owns a reviewable plan. */
export async function replanAfterRevision(binding: RequirementBinding, expectedRevision: number, expectedEvent?: string): Promise<void> {
  const { id, workspaceId, goalId, workItemId } = binding
  const zh = useStore.getState().settings.language === 'zh'
  const checkOwner = (): void => {
    const store = useStore.getState()
    const meta = store.sessions[id]?.meta
    if (store.activeId !== id || !meta || !workspaceId || !goalId || !workItemId || meta.workspaceId !== workspaceId ||
        meta.goalId !== goalId || meta.workItemId !== workItemId || meta.parentSessionId || meta.status === 'closed') {
      throw new Error(zh ? '当前任务已变化，请重新打开原任务。' : 'The task has changed. Reopen the original task.')
    }
    if (meta.taskStrategy === 'view') throw new Error(zh ? '查看模式下无法更新计划。' : 'Cannot update a plan in view mode.')
    if (meta.status === 'running' || meta.status === 'starting') throw new Error(zh ? '本轮结束后再更新计划。' : 'Wait for the current turn to finish.')
  }
  checkOwner()
  const goal = await window.agentDesk.getProjectGoal(goalId!)
  checkOwner()
  if (!goal || goal.id !== goalId || goal.projectId !== workspaceId || goal.revision !== expectedRevision) {
    throw new Error(zh ? '目标已变化，请刷新并核对最新要求。' : 'The goal has changed. Review the latest requirements.')
  }
  await window.agentDesk.setTaskStrategy(id, 'plan')
  checkOwner()
  const plan = await useStore.getState().generateTaskPlan(id, { objective: goal.objective, expectedGoalRevision: expectedRevision })
  checkOwner()
  const current = plan?.currentVersion
  if (!current || current.binding.sessionId !== id || current.binding.workspaceId !== workspaceId ||
      current.binding.goalId !== goalId || current.binding.workItemId !== workItemId ||
      (expectedEvent && current.requirementSource?.eventId !== expectedEvent) ||
      (current.requirementSource ? current.requirementSource.goalRevision !== expectedRevision : current.objective !== goal.objective)) {
    throw new Error(useStore.getState().taskPlanErrors[id] || (zh ? '未取得新版计划，请保留修订记录并重新核对。' : 'No matching plan received. Keep the revision and check again.'))
  }
  await useStore.getState().syncSession(id)
  checkOwner()
  requestTaskPlanNavigation(id)
}
