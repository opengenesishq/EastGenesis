import type { TaskPlanApprovalEvent, TaskPlanVersion } from '../../shared/task-plan-types'
import { digest } from '../project-workspace/codec'

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Call only for the live, approved plan at Run capture. A previous draft is
 * insufficient. Require a confirmed, adjacent change on this same work item,
 * and the same previous objective in both plan history and the goal audit.
 * Missing/legacy/sanitized fields grant no authority to suppress a phrase. */
export function confirmedPriorObjective(plan: TaskPlanVersion, prior: TaskPlanVersion | undefined,
  approvals: TaskPlanApprovalEvent[], event: unknown): string | undefined {
  const { binding: b, requirementSource: source } = plan
  if (!source || !b.sessionId || !b.goalId || !b.workItemId || !b.workspaceId ||
      !prior || prior.version + 1 !== plan.version || prior.steps.length !== 1 || plan.steps.length !== 1 ||
      prior.binding.sessionId !== b.sessionId || prior.binding.workspaceId !== b.workspaceId ||
      prior.binding.goalId !== b.goalId || prior.binding.workItemId !== b.workItemId ||
      prior.objective === plan.objective || !prior.objective.trim()) return
  const approved = (v: TaskPlanVersion) => approvals.some(a => a.kind === 'approved' && a.actor === 'local-user' &&
    a.sessionId === b.sessionId && a.version === v.version && a.digest === v.digest)
  if (!approved(prior) || !approved(plan) || !record(event) || event.id !== source.eventId ||
      event.entityType !== 'goal' || event.entityId !== b.goalId || event.projectId !== b.workspaceId ||
      event.kind !== 'goal.objective_revised' || event.revision !== source.goalRevision || !record(event.payload)) return
  const p = event.payload, old = p.before
  if (p.schemaVersion !== 1 || p.source !== 'confirmed_session_input' || p.requiresReplanning !== true ||
      p.sessionId !== b.sessionId || p.workItemId !== b.workItemId || typeof p.requestId !== 'string' || !p.requestId ||
      p.messageId !== `session-input:${b.sessionId}:${p.requestId}` ||
      event.id !== `goal-objective:${digest({sessionId: b.sessionId, requestId: p.requestId})}` ||
      p.goalRevision !== source.goalRevision || p.objective !== plan.objective || p.text !== plan.objective ||
      !record(p.goalContract) || p.goalContract.objective !== plan.objective || digest(p.goalContract) !== source.contractDigest ||
      !record(old) || !record(old.goalContract) || old.goalContract.objective !== prior.objective ||
      old.goalRevision !== source.goalRevision - 1 || !Number.isSafeInteger(p.workItemRevision) ||
      old.workItemRevision !== Number(p.workItemRevision) - 1 || !Array.isArray(old.workItems)) return
  const items = old.workItems.filter(item => record(item) && item.id === b.workItemId)
  if (items.length !== 1 || items[0].revision !== old.workItemRevision ||
      (prior.requirementSource && (prior.requirementSource.goalRevision !== old.goalRevision ||
        prior.requirementSource.contractDigest !== digest(old.goalContract)))) return
  return prior.objective
}
