import { useStore } from '../../store'
import type { TaskPlanVersion } from '../../../../shared/types'
import { notifyTaskReview } from '../../store/task-plan-sync'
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
  const matches = (version?: TaskPlanVersion): version is TaskPlanVersion => !!version &&
    version.binding.sessionId === id && version.binding.workspaceId === workspaceId &&
    version.binding.goalId === goalId && version.binding.workItemId === workItemId &&
    (!expectedEvent || version.requirementSource?.eventId === expectedEvent) &&
    (version.requirementSource ? version.requirementSource.goalRevision === expectedRevision : version.objective === goal.objective)
  const unavailable = (): Error => new Error(useStore.getState().taskPlanErrors[id] ||
    (zh ? '未取得新版计划，请保留修订记录并重新核对。' : 'No matching plan received. Keep the revision and check again.'))
  // Generation may have committed before the previous reply or sync failed.
  // Reuse only a version tied to this exact saved event, never just its title.
  const existing = expectedEvent ? await useStore.getState().refreshTaskPlan(id) : undefined
  checkOwner()
  if (expectedEvent && !existing) throw unavailable()
  const plan = matches(existing?.currentVersion) ? existing :
    await useStore.getState().generateTaskPlan(id, { objective: goal.objective, expectedGoalRevision: expectedRevision })
  checkOwner()
  const current = plan?.currentVersion
  if (!matches(current)) throw unavailable()
  // A closed or missing session returns false and leaves its cached metadata
  // intact. That cached task cannot acknowledge a successful handoff.
  const synced = await useStore.getState().syncSession(id)
  checkOwner()
  if (!synced || useStore.getState().sessions[id]?.meta.taskStrategy !== 'plan') {
    throw new Error(zh ? '原任务未能同步到规划模式，请重新核对后再试。' :
      'The original task could not be synchronized in Plan mode. Check the task and retry.')
  }
  // A peer can save another revision while this window is synchronizing.
  const [latest, snapshot] = await Promise.all([
    window.agentDesk.getProjectGoal(goalId!), useStore.getState().refreshTaskPlan(id)
  ])
  checkOwner()
  if (!snapshot) throw unavailable()
  const after = snapshot.currentVersion
  if (useStore.getState().sessions[id]?.meta.taskStrategy !== 'plan' ||
      !latest || latest.id !== goalId || latest.projectId !== workspaceId || latest.revision !== expectedRevision ||
      !matches(after) || after.version !== current.version || after.digest !== current.digest) {
    throw new Error(zh ? '目标或计划已变化，请核对最新修订。' : 'The goal or plan changed. Review the latest revision.')
  }
  // A lost write response bypasses the store's normal change notification.
  // Peers only receive an invalidation and read the authoritative plan.
  if (plan === existing) notifyTaskReview(id, 'plan')
  requestTaskPlanNavigation(id)
}
