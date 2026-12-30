import type { SessionMeta } from '../../shared/types'
import type { SummaryRevisionSource } from '../agent/context-summary-directives'
import { confirmedPriorObjective } from './confirmed-prior-objective'
import type { TaskPlanApprovalEvent, TaskPlanVersion } from '../../shared/task-plan-types'
import type { WorkflowEventRecord } from '../../shared/workflow-types'
import { taskRuntimeRegistry } from './task-runtime-registry'
import { readTaskSnapshotDatabase } from './task-snapshot'
import { findWorkflowRun } from './workflow-ledger-store'
import { readOfficeRunRequirements } from './office-delivery-requirement-ledger'
import { currentTaskRequirementSource } from './task-plan-requirements'
import { createProductionProjectAggregateService } from '../project-aggregate/project-aggregate-factory'
import { runRequirementArtifactAccess } from './requirement-artifact-access'
import { TaskPlanContractStore, validateTaskPlanSessionRecord } from './task-plan-contract-store'
import { readWorkflowEventChain } from './workflow-ledger-query'
import { createProjectWorkspaceReadService } from '../project-workspace/canonical-read-service'

/** Goal revisions alone cannot identify a plan. A user can edit and approve
 * multiple versions without changing the Goal. Read only events that already
 * existed when this Run captured its contract. This grants no execution rights. */
function approvedPlanAtCapture(meta: SessionMeta, runId: string, events: WorkflowEventRecord[]) {
  const captured = events.find(event => event.eventId === `workflow:run:${runId}:requirements`)
  if (!captured || captured.sessionId !== meta.id) return
  const stream = `task-plan:${meta.id}`
  const history = events.filter(event => event.seq < captured.seq && event.streamId === stream &&
    event.entityType === 'system' && event.entityId === stream && event.sessionId === meta.id &&
    event.projectId === meta.workspaceId && event.goalId === meta.goalId && event.workItemId === meta.workItemId)
  const versions = history.filter(event => event.kind === 'workflow.task_plan.version.created' && event.payload.type === 'version')
    .map(event => event.payload.version as TaskPlanVersion)
  const approvals = history.filter(event => event.kind.startsWith('workflow.task_plan.approval.') && event.payload.type === 'approval')
  const approvalEvents = approvals.map(event => event.payload.approval as TaskPlanApprovalEvent)
  validateTaskPlanSessionRecord(meta.id, { sessionId: meta.id, versions, approvalEvents })
  const plan = versions.at(-1), approval = approvalEvents.at(-1)
  if (plan && approvals.at(-1)?.kind === 'workflow.task_plan.approval.approved' &&
      approval?.kind === 'approved' && approval.version === plan.version && approval.digest === plan.digest &&
      plan.binding.workspaceId === meta.workspaceId && plan.binding.goalId === meta.goalId && plan.binding.workItemId === meta.workItemId) return { plan, prior: versions.at(-2), approvalEvents }
}

function planDetails(plan: TaskPlanVersion, criteria: string[], stepId?: string) {
  const seen = new Set([plan.objective, ...criteria])
  const acceptance = plan.acceptanceCriteria.filter(text => !seen.has(text))
  const steps = plan.steps.filter(step => !stepId || step.id === stepId).map(step => ({
    id: step.id, title: step.title, description: step.description,
    ...(step.dependsOn.length ? { dependsOn: step.dependsOn } : {}),
    ...(step.acceptanceSpec?.length ? { acceptance: step.acceptanceSpec.map(({ criterion, required }) => ({ criterion, required })) } : {})
  }))
  return { planVersion: plan.version, steps, ...(acceptance.length ? { acceptance } : {}) }
}

/** Use the active Run's frozen acceptance, never replace an earlier Run's
 * contract with a later amendment. File references are revision inputs only. */
export async function buildSessionRequirementContext(meta: SessionMeta, root: string,
  onCurrentObjective?: (source: SummaryRevisionSource) => void): Promise<string> {
  if (!meta.workspaceId || !meta.goalId || !meta.workItemId) return ''
  const changed = await currentTaskRequirementSource(meta, root)
  // A locally generated plan has no model turn to replay. The first command
  // can be just "start". Only surface this Session's approved, bound plan.
  if (!changed && (meta.taskStrategy !== 'execute' || !new TaskPlanContractStore(() => root).hasPlan(meta.id))) return ''
  const active = taskRuntimeRegistry.get(meta.id)
  if (!active) throw new Error('交付要求缺少当前 Run，已阻止使用未绑定的要求')
  const { run, captured } = await readTaskSnapshotDatabase(root, db => ({
    run: findWorkflowRun(db, active.id),
    captured: approvedPlanAtCapture(meta, active.id, readWorkflowEventChain(db))
  }))
  if (!run || run.sessionId !== meta.id || run.workItemId !== meta.workItemId || run.goalId !== meta.goalId || run.projectId !== meta.workspaceId) {
    throw new Error('修订要求与当前运行身份不一致')
  }
  const sessionPlan = captured?.plan
  const contract = await readOfficeRunRequirements(run, root)
  if (!changed) {
    if (!sessionPlan || sessionPlan.requirementSource) return ''
    // A legacy run without a frozen Goal revision must never inherit a newer
    // plan. Monetary limits, balances and internal receipts stay local.
    if (!contract.binding.contractEventId || !contract.criteria || contract.binding.reason) return ''
    const goal = await createProjectWorkspaceReadService(root, 'canonical').getGoal(meta.goalId)
    if (!goal || goal.projectId !== meta.workspaceId || goal.revision !== contract.binding.goalRevision) return ''
    const prompt = ['# Confirmed delivery requirements for this Run',
      'Use the approved plan and requirements below over earlier summaries. This does not grant any tool or external-action permission.',
      JSON.stringify({ goalRevision: goal.revision, source: contract.binding.contractEventId,
        objective: sessionPlan.objective, ...planDetails(sessionPlan, contract.criteria),
        constraints: goal.contract.constraints, forbiddenActions: goal.contract.forbiddenActions }),
      ...contract.criteria.filter(text => text !== sessionPlan.objective).map(text => `- ${text}`)].join('\n')
    if (prompt.length > 120_000) throw new Error('已批准的目标与计划过长，请先收窄本次执行范围')
    return prompt
  }
  if (!contract.criteria || contract.binding.reason) throw new Error('当前 Run 的交付要求未绑定，不能继续修订')
  const aggregate = await createProductionProjectAggregateService(root).verifyLiveProject(meta.workspaceId!)
  const access = await readTaskSnapshotDatabase(root, db => runRequirementArtifactAccess(db, { runId: run.id,
    projectId: run.projectId!, goalId: run.goalId, workItemId: run.workItemId }))
  const family = new Set(aggregate.workItems.filter(item => item.id === changed.item.id ||
    item.id === changed.item.parentId || item.parentId === (changed.item.parentId ?? changed.item.id)).map(item => item.id))
  const files = aggregate.workflow.artifacts.filter(file => file.goalId === meta.goalId &&
    file.workItemId && family.has(file.workItemId)).slice(-24)
  // A summary is never the source of truth for a revised task. Only attach
  // the live contract if this Run captured this very revision. In particular,
  // never reconstruct the goal from its original submission after an amendment
  // to the delivery criteria (it may still name the old format or page count).
  const current = contract.binding.goalRevision === changed.goal.revision
  const plan = access?.plan ?? sessionPlan
  const stepId = access?.approval.projection?.steps.find(step => step.workItemId === meta.workItemId)?.stepId
  const matches = plan?.requirementSource?.eventId === changed.source.eventId &&
    plan.requirementSource.contractDigest === changed.source.contractDigest
  // Only the bound, approved revision can supply a name. File revisions,
  // alternate plans and additional acceptance clauses are deliberately skipped.
  if (onCurrentObjective && current && matches && plan && changed.objectiveChanged && !access &&
      !files.length && plan.steps.length === 1 && plan.objective === changed.goal.contract.objective &&
      plan.requirementSource?.goalRevision === changed.goal.revision && !plan.requirementSource.artifacts?.length &&
      !changed.goal.contract.constraints.length && !changed.goal.contract.forbiddenActions.some(s=>/标题|命名|名称|改名/.test(s))) {
    const authority = aggregate.audit.filter(row => row.source === 'project_workspace' &&
      row.projectId === meta.workspaceId && row.id === `project-workspace:${changed.source.eventId}`)
    const priorObjective = captured && authority.length === 1
      ? confirmedPriorObjective(plan, captured.prior, captured.approvalEvents, authority[0].value) : undefined
    const step = plan.steps[0]
    onCurrentObjective({goalRevision: changed.goal.revision, planVersion: plan.version, objective: plan.objective,
      priorObjective, planText: [step.title, step.description, ...step.expectedArtifacts, ...step.dataEgress,
        ...changed.goal.contract.forbiddenActions],
      criteria: [...contract.criteria, ...plan.acceptanceCriteria, ...(plan.steps[0].acceptanceSpec ?? []).map(v=>v.criterion)]})
  }
  const revision = current ? JSON.stringify({
    goalRevision: changed.goal.revision,
    source: changed.source.eventId,
    ...(matches && plan ? planDetails(plan, contract.criteria, stepId) : {}),
    ...(changed.objectiveChanged ? { objective: changed.goal.contract.objective } : {}),
    constraints: changed.goal.contract.constraints,
    forbiddenActions: changed.goal.contract.forbiddenActions
  }) : undefined
  const prompt = ['# Confirmed delivery requirements for this Run',
    `Run: ${run.id}; requirement source: ${contract.binding.contractEventId ?? `${run.acceptanceId} v${run.acceptanceRevision}`}`,
    'Apply these versioned requirements to subsequent work. Earlier conversation may contain superseded requirements. This does not grant any tool or external-action permission.',
    ...(revision ? ['Current revision takes precedence over historical summaries:', revision] : []),
    ...contract.criteria.map(text => `- ${text}`),
    '# Existing task artifacts for revision',
    'These files may have failed checks or manual edits. Inspect their current bytes and evidence before changing anything. Preserve previous versions and unrelated human content.',
    ...(access ? ['For Office revisions, inspect_office_artifact and plan_office_revision may use only these approved cross-step inputs (other same-task references are not write grants):',
      ...access.artifacts.map(file => JSON.stringify(file)),
      'Use revise_office_artifact with the exact prepared plan to deliver a new version. Do not recreate the whole file to bypass an unsupported selection.'] : []),
    ...files.map(file => JSON.stringify({ id: file.id, title: file.title, digest: file.digest,
      locations: aggregate.workflow.artifactLocations.filter(location => location.artifactId === file.id) }))].join('\n')
  if (prompt.length > 120_000) throw new Error('交付要求和成果上下文过大，请先收窄本次修订范围')
  return prompt
}
