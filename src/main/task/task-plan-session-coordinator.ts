import type { Engine } from '../engine'
import type {
  SessionMeta,
  TaskPlanApprovalEvent,
  TaskPlanApprovalInput,
  TaskPlanDraftInput,
  TaskPlanMissionCompileInput,
  TaskPlanStateView,
  TaskPlanVersion
} from '../../shared/types'
import { requireExecuteTaskStrategy, requireTaskStrategy } from './task-strategy'
import { assertBusinessLineTaskStrategy } from '../business-line-execution-policy'
import { sessionRoutingControl } from '../../shared/session-routing-control-types'
import { isUnroutedLocalPlan } from '../session-local-plan'
import { validateSessionRoutingControl } from '../session-routing-control'
import { assertSessionModelChangeReady } from '../session-model-change'
import { TaskPlanContractStore } from './task-plan-contract-store'
import { cancelDependentProjectTests, type ProjectTestAuthority } from './project-test-lifetime'
import { TaskPlanCanonicalProjector } from './task-plan-canonical-projection'
import { approvedTaskPlanToDag } from './task-plan-dag'
import { reconcileTaskPlanLedger, syncTaskPlanLedger } from './task-plan-ledger'
import { buildCanonicalMissionTaskPlan, enrichCanonicalTaskPlanInstitutions } from './mission-task-plan'
import { readGoalInstitutionContext } from '../project-workspace/institution-goal-binding'
import { bindTaskPlanInstitutions } from './task-plan-institutions'
import { currentTaskRequirementSource, assertTaskPlanRequirementsCurrent, requirementContinuationDraft } from './task-plan-requirements'

type ExecutionAuthority = { meta: SessionMeta; version?: TaskPlanVersion; approval?: TaskPlanApprovalEvent }

function localPlanBlocker(meta: SessionMeta): string | undefined {
  if (meta.modelChange?.firstConnectionDigest && meta.modelChange.state === 'prepared') {
    return '本地计划的模型选择尚未保存。请在“模型与路由”中重新应用同一模型。'
  }
  if (meta.providerId === '') return '本地计划尚未绑定模型。请先在“模型与路由”中锁定可用模型，然后重新核对计划。'
}

function assertPlanRecipient(meta: SessionMeta, input: TaskPlanApprovalInput): void {
  const first = meta.modelChange?.firstConnectionDigest ? meta.modelChange : undefined
  if (input.firstModelDigest !== first?.digest) throw new Error('模型选择已变化，请重新核对接收方。')
  if (!first) return
  assertSessionModelChangeReady(meta)
  validateSessionRoutingControl(meta, meta)
}

/** A DAG child has its own Run and no copy of its parent's model handoff.
 * Compare its actual route with the reviewed ancestor before freezing or sending. */
function assertExecutionRecipient(owner: SessionMeta, sender: SessionMeta): void {
  const blocked = localPlanBlocker(owner)
  if (blocked) throw new Error(blocked)
  if (!owner.modelChange?.firstConnectionDigest) return
  assertSessionModelChangeReady(owner)
  if (owner.id === sender.id) return
  requireExecuteTaskStrategy(owner, '继续执行本地计划子任务')
  const route = sessionRoutingControl(sender)
  if (sender.routingScope !== 'fixed' || sender.providerId !== owner.providerId || sender.model !== owner.model ||
      route.kind !== 'locked' || route.target.providerId !== owner.providerId || route.target.model !== owner.model) {
    throw new Error('子任务接收方与已审核的本地计划不一致，已阻止发送。')
  }
}

export class TaskPlanSessionCoordinator {
  private readonly store: TaskPlanContractStore
  private readonly projector: TaskPlanCanonicalProjector
  private readonly approvalsInFlight = new Set<string>()

  constructor(
    private readonly findSession: (id: string) => Engine | undefined,
    private readonly userDataRoot: () => string
  ) {
    this.store = new TaskPlanContractStore(userDataRoot)
    this.projector = new TaskPlanCanonicalProjector(userDataRoot)
  }

  async setStrategy(id: string, value: unknown): Promise<void> {
    this.assertApprovalIdle(id)
    const session = this.requireSession(id)
    const strategy = requireTaskStrategy(value)
    assertBusinessLineTaskStrategy(session.meta, strategy)
    if (session.meta.taskStrategy === strategy) {
      if (strategy === 'execute') await this.assertExecution(session.meta, '继续执行')
      return
    }
    this.assertIdle(session.meta, '切换任务策略')
    // An unbound transcript can only be archived in plan mode. Reject before
    // a strategy mutation could turn it into an invalid active/history record.
    const blocked = localPlanBlocker(session.meta)
    if (blocked) throw new Error(blocked)
    if (strategy === 'execute') {
      await this.assertPlanExecutionCurrent(session.meta, session.meta.taskStrategy === 'plan')
      this.assertIdle(session.meta, '切换任务策略')
      if (session.meta.modelChange?.firstConnectionDigest) {
        assertSessionModelChangeReady(session.meta)
        validateSessionRoutingControl(session.meta, session.meta)
      }
    }
    if (strategy !== 'execute') cancelDependentProjectTests(id)
    await session.setTaskStrategy(strategy)
  }

  /** Do not carry an approval granted without a recipient into the first binding. */
  async withFirstModelBinding(id: string, change: () => Promise<void>): Promise<void> {
    const session = this.requireSession(id)
    const firstLock = session.meta.modelChange?.firstConnectionDigest !== undefined
    if (!localPlanBlocker(session.meta) && !firstLock) return change()
    this.assertApprovalIdle(id)
    if (!isUnroutedLocalPlan(session.meta) && !firstLock) {
      throw new Error('无法确认本地计划的原始身份。')
    }
    if (this.store.get(id).approvalStatus === 'approved') {
      throw new Error('请先撤销本地计划的批准，再锁定模型并重新审核。')
    }
    this.approvalsInFlight.add(id)
    try { await change() }
    finally { this.approvalsInFlight.delete(id) }
  }

  async reconcileLedger(): Promise<void> {
    await reconcileTaskPlanLedger(this.userDataRoot(), this.store.listAll())
  }

  get(id: string): TaskPlanStateView {
    this.requireSession(id)
    return this.store.get(id)
  }

  async createManualVersion(id: string, draft: TaskPlanDraftInput): Promise<TaskPlanStateView> {
    this.assertApprovalIdle(id)
    const session = this.requireSession(id)
    this.assertIdle(session.meta, '修改计划')
    if (session.meta.taskStrategy !== 'plan') throw new Error('请先切换到规划，再创建计划版本。')
    return this.persistEnrichedVersion(id, session, {
      ...draft, source: 'manual', missionSource: this.store.get(id).currentVersion?.missionSource,
      requirementSource: this.store.get(id).currentVersion?.requirementSource
    }, 'local-user', true)
  }

  async createAgentVersion(id: string, draft: TaskPlanDraftInput): Promise<TaskPlanStateView> {
    this.assertApprovalIdle(id)
    const session = this.requireSession(id)
    if (session.meta.taskStrategy !== 'plan') throw new Error('Genesis 只能在规划策略中生成计划版本。')
    const current = this.store.get(id).currentVersion
    return this.persistEnrichedVersion(id, session, {
      ...draft,
      changeReason: current ? (draft.changeReason?.trim() || 'Genesis 重新生成结构化计划') : draft.changeReason,
      source: 'genesis',
      missionSource: current?.missionSource,
      requirementSource: current?.requirementSource
    }, 'agent', false)
  }

  async refreshRequirements(id: string, expectedGoalRevision: number): Promise<TaskPlanStateView> {
    this.assertApprovalIdle(id)
    const session = this.requireSession(id)
    this.assertIdle(session.meta, '更新要求计划')
    const draft = await requirementContinuationDraft(session.meta, expectedGoalRevision, this.userDataRoot())
    const current = this.store.get(id)
    if (JSON.stringify(current.currentVersion?.requirementSource) === JSON.stringify(draft.requirementSource)) return current
    return this.persistEnrichedVersion(id, session, draft, 'local-user', true)
  }

  async createGeneratedVersion(id: string, draft: TaskPlanDraftInput): Promise<TaskPlanStateView> {
    this.assertApprovalIdle(id)
    const session = this.requireSession(id)
    this.assertIdle(session.meta, '生成计划')
    if (session.meta.taskStrategy !== 'plan') throw new Error('只能在规划策略中生成工作流草案。')
    const state = this.store.get(id)
    if (state.currentVersion) {
      if (state.currentVersion.objective !== draft.objective.trim()) {
        throw new Error('当前会话已有另一个目标的计划，已阻止覆盖')
      }
      await syncTaskPlanLedger(this.userDataRoot(), state)
      return state
    }
    return this.persistEnrichedVersion(id, session, { ...draft, source: 'genesis', missionSource: undefined }, 'agent', true)
  }

  private async persistEnrichedVersion(id: string, session: Engine, draft: TaskPlanDraftInput,
    actor: 'local-user' | 'agent', requireIdle: boolean): Promise<TaskPlanStateView> {
    this.approvalsInFlight.add(id)
    const originalBinding = binding(session.meta)
    try {
      const previous = this.store.get(id).currentVersion
      const enriched = previous && previous.institutionTemplate === undefined
        ? bindTaskPlanInstitutions(draft)
        : await enrichCanonicalTaskPlanInstitutions(session.meta, draft, this.userDataRoot())
      if (JSON.stringify(originalBinding) !== JSON.stringify(binding(session.meta))) throw new Error('计划所属任务在保存时变化')
      if (requireIdle) this.assertIdle(session.meta, '保存计划')
      if (session.meta.taskStrategy !== 'plan') throw new Error('保存计划前请保持规划策略')
      const next = this.store.createVersion(originalBinding, enriched, actor)
      cancelDependentProjectTests(id)
      await syncTaskPlanLedger(this.userDataRoot(), next)
      return next
    } finally { this.approvalsInFlight.delete(id) }
  }

  async compileMission(id: string, input: TaskPlanMissionCompileInput): Promise<TaskPlanStateView> {
    this.assertApprovalIdle(id)
    const session = this.requireSession(id)
    this.assertIdle(session.meta, '编译 Mission 计划')
    if (session.meta.taskStrategy !== 'plan') throw new Error('Mission 只能在规划策略中生成待确认计划')
    this.approvalsInFlight.add(id)
    try {
      const draft = await buildCanonicalMissionTaskPlan(session.meta, input, this.userDataRoot())
      const state = this.store.get(id)
      const current = state.currentVersion
      if (current && !current.missionSource) throw new Error('当前会话已有其他计划，请保留该计划或创建新的规划会话')
      if (current?.missionSource?.inputDigest === draft.missionSource?.inputDigest) {
        await syncTaskPlanLedger(this.userDataRoot(), state)
        return state
      }
      // A revision/resource change while reading cannot silently enter a new plan.
      const confirmed = await buildCanonicalMissionTaskPlan(session.meta, input, this.userDataRoot())
      if (draft.missionSource?.inputDigest !== confirmed.missionSource?.inputDigest) {
        throw new Error('Mission 输入在编译过程中变化，请刷新后重试')
      }
      this.assertIdle(session.meta, '保存 Mission 计划')
      if (session.meta.taskStrategy !== 'plan') throw new Error('Mission 会话已离开规划策略')
      const next = this.store.createVersion(binding(session.meta), draft, 'agent')
      cancelDependentProjectTests(id)
      await syncTaskPlanLedger(this.userDataRoot(), next)
      return next
    } finally {
      this.approvalsInFlight.delete(id)
    }
  }

  async requireApprovedVersion(
    id: string,
    input: TaskPlanApprovalInput
  ): Promise<{ version: TaskPlanVersion; projection: TaskPlanStateView['projection'] }> {
    const session = this.requireSession(id)
    this.assertIdle(session.meta, '执行计划')
    const blocked = localPlanBlocker(session.meta)
    if (blocked) throw new Error(blocked)
    assertPlanRecipient(session.meta, input)
    const state = this.store.get(id)
    const current = state.currentVersion
    if (!current || current.version !== input.version || current.digest !== input.digest) {
      throw new Error('计划执行目标已变化，请重新审查当前版本')
    }
    if (state.approvalStatus !== 'approved' || state.approvedVersion !== input.version ||
      state.approvedDigest !== input.digest) {
      throw new Error(`计划 v${input.version} 尚未批准或已被后续版本取代`)
    }
    await this.assertMissionSourceCurrent(session.meta, current)
    assertPlanRecipient(session.meta, input)
    this.store.assertExecutionAuthorized(id, true)
    const latest = this.store.get(id)
    if (latest.currentVersion?.digest !== current.digest || latest.approvedDigest !== current.digest) {
      throw new Error('计划执行目标已变化，请重新审查当前版本')
    }
    return { version: current, projection: state.projection }
  }

  async approve(id: string, input: TaskPlanApprovalInput, actorId = 'local-user'): Promise<TaskPlanStateView> {
    const session = this.requireSession(id)
    this.assertIdle(session.meta, '审批计划')
    this.assertApprovalIdle(id)
    assertPlanRecipient(session.meta, input)
    this.approvalsInFlight.add(id)
    try {
      const state = this.store.get(id)
      const current = state.currentVersion
      if (!current) throw new Error('当前会话还没有可审批的计划版本')
      if (current.version !== input.version || current.digest !== input.digest) {
        throw new Error('计划审批目标已变化，请刷新后重试')
      }
      await this.assertMissionSourceCurrent(session.meta, current)
      const previousApproval = [...state.approvalEvents].reverse().find((event) => event.kind === 'approved')
      const reusePreviousReceipt = previousApproval?.version === current.version &&
        previousApproval.digest === current.digest
      const projection = await this.projector.project(
        current,
        previousApproval?.projection,
        reusePreviousReceipt
      )
      await this.assertMissionSourceCurrent(session.meta, current)
      assertPlanRecipient(session.meta, input)
      const next = this.store.approve(id, input, projection, actorId)
      if (next.approvalEvents.at(-1)?.id !== state.approvalEvents.at(-1)?.id) cancelDependentProjectTests(id)
      await syncTaskPlanLedger(this.userDataRoot(), next)
      return next
    } finally {
      this.approvalsInFlight.delete(id)
    }
  }

  async revoke(id: string, input: TaskPlanApprovalInput, actorId = 'local-user'): Promise<TaskPlanStateView> {
    const session = this.requireSession(id)
    this.assertIdle(session.meta, '撤销计划审批')
    const next = this.store.revoke(id, input, actorId)
    cancelDependentProjectTests(id)
    await syncTaskPlanLedger(this.userDataRoot(), next)
    return next
  }

  async assertInteractiveExecution(id: string, action: string): Promise<void> {
    await this.assertExecution(this.requireSession(id).meta, action)
  }

  projectTestAuthority(id: string): ProjectTestAuthority {
    const meta = this.requireSession(id).meta
    requireExecuteTaskStrategy(meta, '运行项目测试')
    const chain = this.executionAuthorities(meta)
    return { fingerprint: executionAuthorityFingerprint(chain), owners: chain.map(entry => entry.meta.id) }
  }

  async assertExecution(meta: SessionMeta, action: string): Promise<void> {
    requireExecuteTaskStrategy(meta, action)
    await this.assertPlanExecutionCurrent(meta)
    requireExecuteTaskStrategy(this.requireSession(meta.id).meta, action)
  }

  async authorizeSend(session: Engine): Promise<boolean> {
    try {
      const { meta } = session
      if (meta.taskStrategy === 'execute') await this.assertExecution(meta, '发送执行请求')
      else if (meta.parentSessionId && meta.orchestrationId) this.executionAuthorities(meta)
      else assertExecutionRecipient(meta, meta)
      return true
    } catch (error) {
      session.meta.lastError = error instanceof Error ? error.message : String(error)
      return false
    }
  }

  private async assertPlanExecutionCurrent(meta: SessionMeta, requireOwnPlan = false): Promise<void> {
    if (requireOwnPlan) this.store.assertExecutionAuthorized(meta.id, true)
    const authorities = this.executionAuthorities(meta)
    const fingerprint = executionAuthorityFingerprint(authorities)
    for (const [index, authority] of authorities.entries()) {
      // A child WorkItem is not the Mission source. Validate the exact ancestor
      // that owns the approved plan, including when the child has its own plan.
      if (authority.version) await this.assertMissionSourceCurrent(authority.meta, authority.version)
      else {
        const parent = authorities[index + 1]
        const current = await currentTaskRequirementSource(authority.meta, this.userDataRoot())
        if ((current || parent?.version?.requirementSource) && !isApprovedRevisionStep(authority.meta, parent, current)) {
          throw new Error('目标或交付要求已更新，请先生成并确认新计划')
        }
      }
    }
    const latest = this.executionAuthorities(this.requireSession(meta.id).meta)
    if (executionAuthorityFingerprint(latest) !== fingerprint) {
      throw new Error('任务计划或父会话归属在授权过程中变化，已阻止执行')
    }
  }

  private executionAuthorities(meta: SessionMeta): ExecutionAuthority[] {
    const visited = new Set<string>()
    const authorities: ExecutionAuthority[] = []
    let current = meta
    while (true) {
      if (visited.has(current.id)) throw new Error('任务计划父会话链形成循环，已阻止执行')
      visited.add(current.id)
      this.assertApprovalIdle(current.id)
      assertExecutionRecipient(current, meta)
      const { currentVersion: version, approvalEvents } = this.store.get(current.id)
      if (current.id !== meta.id && version?.missionSource) {
        requireExecuteTaskStrategy(current, '继续执行 Mission 子任务')
      }
      this.store.assertExecutionAuthorized(current.id, false)
      authorities.push({ meta: { ...current }, version, approval: approvalEvents.at(-1) })
      if (!current.parentSessionId) return authorities
      const parent = this.findSession(current.parentSessionId)
      if (!parent) throw new Error('任务计划父会话不可用，已阻止子任务执行')
      current = parent.meta
    }
  }

  private requireSession(id: string): Engine {
    const session = this.findSession(id)
    if (!session) throw new Error('会话不存在')
    return session
  }

  private async assertMissionSourceCurrent(meta: SessionMeta, version: TaskPlanVersion): Promise<void> {
    await assertTaskPlanRequirementsCurrent(meta, version, this.userDataRoot())
    if (version.institutionTemplate) {
      if (!meta.workspaceId || (!meta.goalId && !meta.workItemId)) throw new Error('计划机构职责缺少原项目或任务身份')
      const { template } = await readGoalInstitutionContext(this.userDataRoot(), meta.workspaceId, meta.goalId, meta.workItemId)
      if (template.templateId !== version.institutionTemplate.templateId ||
          template.templateVersion !== version.institutionTemplate.templateVersion) {
        throw new Error('计划机构模板与原目标的职责版本不一致，请核对原计划')
      }
    }
    if (!version.missionSource) return
    const current = await buildCanonicalMissionTaskPlan(meta, {
      expectedGoalRevision: version.missionSource.goalRevision
    }, this.userDataRoot(), { legacyInstitutions: version.institutionTemplate === undefined })
    if (current.missionSource?.inputDigest !== version.missionSource.inputDigest) {
      throw new Error('Mission 的目标、资料或策略已变化，请重新生成并确认计划')
    }
  }

  private assertIdle(meta: SessionMeta, action: string): void {
    if (meta.status === 'running' || meta.status === 'starting') {
      throw new Error(`任务正在运行，已阻止${action}；请先等待完成或中断任务。`)
    }
  }

  private assertApprovalIdle(id: string): void {
    if (this.approvalsInFlight.has(id)) throw new Error('计划审批正在投影 WorkItem，请稍后重试')
  }
}

function binding(meta: SessionMeta) {
  return {
    sessionId: meta.id,
    workspaceId: meta.workspaceId,
    goalId: meta.goalId,
    workItemId: meta.workItemId
  }
}

/** A projected step has no plan of its own. Only its direct parent's exact
 * approved DAG can cover it. The parent still goes through all current-source checks. */
function isApprovedRevisionStep(child: SessionMeta, parent: ExecutionAuthority | undefined,
  current: Awaited<ReturnType<typeof currentTaskRequirementSource>>): boolean {
  if (!parent || !current || parent.meta.taskStrategy !== 'execute' || child.parentSessionId !== parent.meta.id) return false
  const { meta, version, approval } = parent
  const projection = approval?.projection
  if (!version?.requirementSource || approval?.kind !== 'approved' || approval.sessionId !== meta.id ||
      approval.version !== version.version || approval.digest !== version.digest ||
      version.requirementSource.eventId !== current.source.eventId ||
      version.requirementSource.contractDigest !== current.source.contractDigest ||
      projection?.mode !== 'canonical' || version.binding.sessionId !== meta.id ||
      meta.workspaceId !== child.workspaceId || projection.workspaceId !== meta.workspaceId ||
      meta.goalId !== child.goalId || projection.goalId !== meta.goalId ||
      meta.workItemId !== current.item.parentId || projection.parentWorkItemId !== meta.workItemId) return false
  const dag = approvedTaskPlanToDag(meta.id, version, projection)
  return dag.id === child.orchestrationId && dag.tasks.some(task =>
    task.id === child.childTaskId && task.workItemId === child.workItemId && task.role === child.childRole)
}

function executionAuthorityFingerprint(authorities: ExecutionAuthority[]): string {
  return JSON.stringify(authorities.map(({ meta, version, approval }) => ({
    binding: binding(meta), parentSessionId: meta.parentSessionId, businessLineId: meta.businessLineId,
    orchestrationId: meta.orchestrationId, childTaskId: meta.childTaskId, childRole: meta.childRole, approvalId: approval?.id,
    taskStrategy: meta.taskStrategy, version: version?.version, digest: version?.digest
  })))
}
