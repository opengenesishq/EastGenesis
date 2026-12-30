import { useEffect, useId, useRef, useState } from 'react'
import type { ProviderView, SessionMeta, TaskPlanDispatchResult, TaskPlanStateView, TaskPlanVersion } from '../../../../shared/types'
import { EGActionIcon, EGButton } from '../../design-system'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { watchTaskReview } from '../../store/task-plan-sync'
import { DisclosureChevron } from '../DisclosureChevron'
import TaskDecisionActions from '../workbench/TaskDecisionActions'
import TaskGoalBar from '../workbench/TaskGoalBar'
import { REQUIREMENTS_CHANGED_EVENT } from './requirement-revision-events'
import { emptyPlanForm, planFormFromVersion, taskPlanDraftFromForm } from './task-plan-form'
import { TASK_PLAN_NAVIGATION_EVENT, takeTaskPlanNavigation } from './task-plan-navigation'
import TaskPlanEditor from './TaskPlanEditor'
import TaskPlanReview from './TaskPlanReview'
import TaskRequirementSummary from './TaskRequirementSummary'
import { useTaskRequirements } from './useTaskRequirements'
import './task-plan-workbench.css'

interface TaskPlanWorkbenchProps {
  sessionId: string
  strategy: SessionMeta['taskStrategy']
  compact?: boolean
  firstPrompt?: string
  running: boolean
  onShowConversation?(): void
}

function ownsPlan(meta: SessionMeta, version: TaskPlanVersion): boolean {
  const binding = version.binding
  return binding?.sessionId === meta.id && binding.workspaceId === meta.workspaceId &&
    binding.goalId === meta.goalId && binding.workItemId === meta.workItemId
}

function approvedFor(state: TaskPlanStateView, plan: TaskPlanVersion): boolean {
  return state.approvalStatus === 'approved' && state.approvedVersion === plan.version && state.approvedDigest === plan.digest
}

// Compare the configured connection and the actual route. Budget and health
// refreshes alone do not change a recipient. Never include tokens or headers.
function planRecipient(meta: SessionMeta, provider?: ProviderView, routed?: ProviderView): string {
  const connection = (p?: ProviderView) => p && [p.id, p.createdAt, p.baseUrl, p.engine, p.openaiProtocol,
    p.authMode, p.activeKeyId, p.configuredKeyId, p.credentialRoutingMode,
    p.authorization?.method, p.authorization?.status, p.authorization?.accountId]
  const route = meta.modelRoutingDecision
  return JSON.stringify([meta.providerId, meta.model, meta.routingScope, meta.routingControl,
    meta.modelChange?.digest, meta.modelChange?.state, meta.modelChange?.firstConnectionDigest,
    route?.providerId, route?.model, route?.decisionDigest, connection(provider), connection(routed)])
}

export default function TaskPlanWorkbench(props: TaskPlanWorkbenchProps): React.JSX.Element | null {
  const meta = useStore(state => state.sessions[props.sessionId]?.meta)
  if (!meta || meta.id !== props.sessionId || meta.taskStrategy !== props.strategy) return null
  return <TaskPlanPanel key={JSON.stringify([meta.id, meta.workspaceId, meta.goalId, meta.workItemId])} {...props} meta={meta} />
}

function TaskPlanPanel({ meta, compact = false, firstPrompt, running, onShowConversation }:
  TaskPlanWorkbenchProps & { meta: SessionMeta }): React.JSX.Element | null {
  const { id, taskStrategy: strategy } = meta
  const t = useT()
  const zh = useStore(store => store.settings.language === 'zh')
  const state = useStore(store => store.taskPlans[id])
  const busy = useStore(store => store.taskPlanBusy[id] === true)
  const failure = useStore(store => store.taskPlanErrors[id])
  const refresh = useStore(store => store.refreshTaskPlan)
  const execution = useStore(store => store.sessions[id]?.taskDagExecution)
  const mismatch = state && ((state.sessionId !== undefined && state.sessionId !== id) ||
    (state.currentVersion && !ownsPlan(meta, state.currentVersion)))
  const current = mismatch ? undefined : state?.currentVersion
  const requirements = useTaskRequirements(meta, current, running, zh)
  const objective = requirements.goal?.objective.trim() || firstPrompt?.trim() || ''
  const pending = !!current && state?.approvalStatus === 'pending'
  // Restoring an older plan can produce a new version with the same digest.
  const versionKey = current ? `${current.version}:${current.digest}` : ''
  const [reviewOpen, setReviewOpen] = useState((pending && !running) || (!onShowConversation && strategy === 'plan'))
  const [inspectedExecution, setInspectedExecution] = useState<string>()
  const [navigation, setNavigation] = useState(0)
  const [draftBase, setDraftBase] = useState<string | null>(compact ? null : versionKey)
  const [form, setForm] = useState(() => !compact && current ? planFormFromVersion(current) : emptyPlanForm())
  const [revising, setRevising] = useState(false)
  const [working, setWorking] = useState(false)
  const [operationError, setOperationError] = useState('')
  const [dispatched, setDispatched] = useState<{ digest: string; version: number; receipt: TaskPlanDispatchResult }>()
  const lock = useRef(false)
  const revision = useRef(0)
  const panel = useRef<HTMLElement>(null)
  const details = useRef<HTMLDivElement>(null)
  const editTrigger = useRef<HTMLButtonElement>(null)
  const region = useId()
  const requested = navigation > 0
  const relevant = requirements.bound || strategy === 'plan' || !!state?.currentVersion || requested
  const editing = draftBase !== null
  const wasEditing = useRef(editing)
  const staleDraft = editing && draftBase !== versionKey
  const approved = !!current && !!state && approvedFor(state, current)
  const unbound = meta.providerId === ''
  const firstLock = meta.modelChange?.firstConnectionDigest ? meta.modelChange : undefined
  const bindingPending = firstLock?.state === 'prepared'
  const review = state?.recipientReview
  const reviewBlocked = !!review && review.status !== 'ready'
  const canRun = !unbound && !bindingPending && !reviewBlocked && (!firstLock || approved)
  const provider = useStore(store => store.providers.find(item => item.id === meta.providerId))
  const routed = useStore(store => store.providers.find(item => item.id === meta.modelRoutingDecision?.providerId))
  const recipient = planRecipient(meta, provider, routed)
  const invalidApproval = state?.approvalStatus === 'approved' && !approved
  const readOnly = strategy === 'view' || !!meta.parentSessionId || meta.status === 'closed'
  const locked = running || working || busy || readOnly
  const error = failure || operationError || (mismatch || invalidApproval ?
    (zh ? '计划或批准回执与当前任务不一致，请刷新核对。' : 'Plan or approval mismatch. Refresh to verify this task.') : '')
  const editable = !locked && !error && !requirements.error && !requirements.loading
  // Permit only a retry of the same failed replan. Other edits, approvals
  // and execution remain disabled until authoritative refresh succeeds.
  const retryableError = !locked && !editing && !mismatch && !invalidApproval && !operationError &&
    !requirements.error && !requirements.loading && requirements.needsPlanUpdate ? failure : undefined
  const canPlan = editable && strategy === 'plan' && !requirements.needsPlanUpdate && !revising
  // A session can retain the last execution while a different version is under review.
  const receipt = current && dispatched?.version === current.version && dispatched.digest === current.digest
    ? dispatched.receipt : undefined
  const expectedId = current && (state?.expectedExecutionId ?? receipt?.executionId)
  const progress = execution && execution.parentSessionId === id && execution.id === expectedId && execution.dag.id === expectedId
    ? execution.status : receipt?.status
  const executionStatus = progress && t(({ waiting: 'taskPlanWaiting', running: 'taskPlanExecuting',
    success: 'taskPlanExecutionComplete', failed: 'taskPlanExecutionFailed' } as const)[progress])
  // Give the conversation back its space once this version starts. Users can
  // still inspect the live plan, including from a link in the execution panel.
  const foldedExecution = compact && approved && progress && progress !== 'failed' &&
    !editing && !revising && !error && !requirements.needsPlanUpdate ? expectedId : undefined
  const expanded = reviewOpen && (!foldedExecution || foldedExecution === inspectedExecution)

  useEffect(() => {
    if (!relevant) return
    const read = (): void => { void refresh(id) }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [id, relevant, refresh, running, recipient])

  useEffect(() => {
    const changed = (event: Event): void => {
      if ((event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === id) revision.current++
    }
    window.addEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
    const unsubscribe = watchTaskReview(id, change => {
      if (change === 'continuation') return
      if (change === 'goal') window.dispatchEvent(new CustomEvent(REQUIREMENTS_CHANGED_EVENT, { detail: { sessionId: id } }))
      else revision.current++
      void refresh(id)
    })
    return () => {
      revision.current++
      unsubscribe()
      window.removeEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
    }
  }, [id, refresh])

  useEffect(() => {
    if (pending && !running) setReviewOpen(true)
  }, [pending, versionKey, running])

  useEffect(() => {
    const open = (): void => {
      if (!takeTaskPlanNavigation(id)) return
      onShowConversation?.()
      setNavigation(value => value + 1)
      setReviewOpen(true)
      setInspectedExecution(foldedExecution)
      if (relevant) void refresh(id)
    }
    open()
    window.addEventListener(TASK_PLAN_NAVIGATION_EVENT, open)
    return () => window.removeEventListener(TASK_PLAN_NAVIGATION_EVENT, open)
  }, [id, onShowConversation, refresh, relevant, foldedExecution])

  useEffect(() => {
    if (!navigation) return
    const frame = window.requestAnimationFrame(() => {
      if (details.current) details.current.scrollTop = 0
      panel.current?.focus({ preventScroll: true })
      panel.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [navigation])

  useEffect(() => {
    if (details.current) details.current.scrollTop = 0
  }, [versionKey, editing])

  useEffect(() => {
    if (busy || working || wasEditing.current === editing) return
    wasEditing.current = editing
    if (editing) {
      details.current?.querySelector<HTMLTextAreaElement>('[data-task-plan-objective]')?.focus()
    } else {
      editTrigger.current?.focus({ preventScroll: true })
    }
  }, [editing, busy, working])

  if (!relevant) return null

  const invoke = async (operation: () => Promise<void>): Promise<void> => {
    if (lock.current || locked || useStore.getState().activeId !== id) return
    lock.current = true
    setWorking(true)
    setOperationError('')
    try { await operation() }
    catch (cause) { setOperationError(cause instanceof Error ? cause.message : String(cause)) }
    finally { lock.current = false; setWorking(false) }
  }
  const edit = (): void => {
    if (!canPlan) return
    setForm(current ? planFormFromVersion(current) : { ...emptyPlanForm(), objective })
    setDraftBase(versionKey)
  }
  const generate = async (): Promise<void> => {
    if (!canPlan || current || !objective || editing) return
    const plan = await useStore.getState().generateTaskPlan(id, { objective })
    if (!plan) return
    if (!plan.currentVersion || !ownsPlan(meta, plan.currentVersion) ||
        plan.currentVersion.objective.replace(/\s+/g, ' ').trim() !== objective.replace(/\s+/g, ' ')) {
      throw new Error(zh ? '生成的计划与当前目标不一致，请刷新核对。' : 'The plan does not match this goal. Refresh to verify.')
    }
    await useStore.getState().syncSession(id)
  }
  const save = async (): Promise<void> => {
    if (!canPlan || staleDraft || !editing) return
    const saved = await useStore.getState().createTaskPlanVersion(id, taskPlanDraftFromForm(form))
    if (!saved) return
    if (!saved.currentVersion || !ownsPlan(meta, saved.currentVersion) || saved.approvalStatus !== 'pending' ||
        saved.currentVersion.version <= (current?.version ?? 0)) {
      throw new Error(zh ? '未能核对新版本，请刷新计划。' : 'Unable to verify the new version. Refresh the plan.')
    }
    setDraftBase(null)
  }
  const approveOrRun = async (execute: boolean): Promise<void> => {
    if (!current || !canPlan || editing || bindingPending || reviewBlocked || (execute && !canRun) || (!pending && !approved)) return
    const input = { version: current.version, digest: current.digest,
      expectedApprovalEventId: state?.approvalEvents?.at(-1)?.id ?? null,
      ...(review?.status === 'ready' ? { expectedRecipientDigest: review.digest } : {}),
      ...(firstLock ? { firstModelDigest: firstLock.digest } : {}) }
    const expectedRevision = revision.current
    const unchanged = (store: ReturnType<typeof useStore.getState>): boolean => {
      const next = store.sessions[id]?.meta
      return !!next && store.activeId === id && !next.parentSessionId && next.taskStrategy === 'plan' &&
        !['closed', 'running', 'starting'].includes(next.status) && ownsPlan(next, current) &&
        planRecipient(next, store.providers.find(p => p.id === next.providerId),
          store.providers.find(p => p.id === next.modelRoutingDecision?.providerId)) === recipient
    }
    const changed = zh ? '任务或执行接收方已变化，已停止执行，请重新核对。' : 'The task or recipient changed. Review again before running.'
    if (!unchanged(useStore.getState())) throw new Error(changed)
    // A press may be valid when released but stale by the time approval
    // returns. A switch away and back also invalidates that execution intent.
    let invalidated = false
    const stop = execute && !approved ? useStore.subscribe((next, previous) => {
      if (next.activeId !== previous.activeId || next.providers !== previous.providers ||
          next.sessions[id]?.meta !== previous.sessions[id]?.meta) invalidated ||= !unchanged(next)
    }) : undefined
    let result: TaskPlanStateView | undefined
    try { result = approved ? state : await useStore.getState().approveTaskPlan(id, input) }
    finally { stop?.() }
    if (!result) return
    const store = useStore.getState()
    if (execute && (invalidated || !unchanged(store))) throw new Error(changed)
    const latest = store.sessions[id]?.meta
    const refreshPending = revision.current !== expectedRevision || store.taskPlanBusy[id] || store.taskPlans[id] !== result
    const event = result.approvalEvents?.at(-1)
    // Two windows can receive the same committed approval in either order.
    // Only reconcile an approval-only action. Never turn a delayed receipt
    // into permission to dispatch after another review invalidated the click.
    if (!execute && refreshPending && event?.kind === 'approved' && event.id &&
        approvedFor(result, current) && unchanged(store)) {
      const confirmed = await store.refreshTaskPlan(id)
      if (confirmed?.sessionId === id && confirmed.currentVersion && ownsPlan(meta, confirmed.currentVersion) &&
          approvedFor(confirmed, current) && confirmed.approvalEvents.at(-1)?.id === event.id &&
          unchanged(useStore.getState())) return
    }
    if (store.activeId !== id || !latest || latest.status === 'closed' || latest.status === 'running' ||
        latest.status === 'starting' || latest.taskStrategy !== 'plan' || !ownsPlan(latest, current) ||
        refreshPending || result.sessionId !== id ||
        !result.currentVersion || !ownsPlan(latest, result.currentVersion) || result.currentVersion.version !== current.version ||
        result.currentVersion.digest !== current.digest || !approvedFor(result, current)) {
      throw new Error(zh ? '目标、计划或批准回执已变化，已停止执行，请重新核对。' : 'Goal, plan or approval changed. Review before executing.')
    }
    if (!execute) return
    if (!latest.providerId || latest.modelChange?.digest !== meta.modelChange?.digest) {
      throw new Error(zh ? '模型选择已变化，请重新核对。' : 'Model selection changed. Review again.')
    }
    const receipt = await store.dispatchApprovedTaskPlan(id, { ...input, expectedApprovalEventId: event?.id ?? null })
    if (receipt) {
      setDispatched({ digest: current.digest, version: current.version, receipt })
      await useStore.getState().syncSession(id)
    }
  }
  const switchToPlan = async (): Promise<void> => {
    await useStore.getState().setTaskStrategy('plan')
    await useStore.getState().syncSession(id)
  }
  const status = state?.approvalStatus ?? 'not_created'
  // Identical background reads keep focus. A changed approval receipt also
  // invalidates a press if the same version was revoked and approved again.
  const decision = JSON.stringify([versionKey, status, state?.approvalEvents?.at(-1)?.id,
    requirements.goal?.revision, requirements.revisionEvent, objective, strategy, recipient, review])
  const statusLabel = error ? (zh ? '需核对' : 'Check plan') : busy && !state ? (zh ? '读取中' : 'Loading') :
    requirements.needsPlanUpdate ? (zh ? '待更新' : 'Outdated') :
    approved ? t('taskPlanApproved') : pending ? t('taskPlanPending') : t('taskPlanNotCreated')
  const toggleLabel = t(expanded ? 'taskPlanCollapse' : 'taskPlanExpand')
  const showProgress = approved && !!executionStatus && !error && !requirements.needsPlanUpdate
  const shortPending = !zh && !expanded && statusLabel === t('taskPlanPending')
  const editLabel = current ? t('taskPlanAdjust') : zh ? '手动创建计划' : 'Create plan'
  return <section ref={panel} className="task-plan-workbench no-drag" tabIndex={-1}
    aria-label={t('taskPlanTitle')} data-task-plan-session={id} data-task-plan-status={status}>
    <div className="task-plan-summary">
      <EGButton variant="text" size="sm" icon={<DisclosureChevron expanded={expanded} />}
        className="task-plan-toggle" aria-expanded={expanded} aria-controls={region}
        aria-label={toggleLabel} title={toggleLabel} onClick={() => {
          setReviewOpen(!expanded)
          setInspectedExecution(expanded ? undefined : foldedExecution)
        }} />
      <strong><span className="task-plan-name">{t('taskPlanTitle')}</span>
        <span className="task-plan-short-name">{zh ? '计划' : 'Plan'}</span>
        {current && <span className="task-plan-version" title={current.digest}> v{current.version}</span>}</strong>
      <span className={`task-plan-status task-plan-status-${status}`} role="status" title={shortPending ? statusLabel : undefined}
        data-task-plan-progress={showProgress ? progress : undefined}>
        {showProgress ? executionStatus : shortPending ? 'Pending' : statusLabel}
      </span>
      {expanded && pending && current && !editing && !revising && <span className="task-plan-count">
        {zh ? `${current.steps.length} 步` : `${current.steps.length} ${current.steps.length === 1 ? 'step' : 'steps'}`}
      </span>}
      <TaskGoalBar meta={meta} goal={requirements.goal} expanded={expanded} reviewing={expanded && !!current && !editing}
        editable={editable && !editing && !revising} />
    </div>
    <div ref={details} id={region} className="task-plan-details" hidden={!expanded}
      role="region" aria-label={zh ? '计划详情' : 'Plan details'} tabIndex={0}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || event.defaultPrevented || event.altKey ||
            event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing ||
            (event.key !== 'Home' && event.key !== 'End')) return
        // A second key can arrive while the browser is still animating the
        // first jump. Keep the focus and both jumps within this review.
        event.preventDefault()
        const panel = event.currentTarget
        panel.scrollTo({ top: event.key === 'Home' ? 0 : panel.scrollHeight, behavior: 'instant' })
      }}>
      {expanded && <>
        {error && <p className="task-plan-error" role="alert">{error}{' '}
          <EGButton variant="secondary" size="sm" disabled={busy || working}
            onClick={() => { setOperationError(''); void refresh(id) }}>{zh ? '刷新计划' : 'Refresh plan'}</EGButton>
        </p>}
        {readOnly && <p role="status">{zh ? '当前仅可查看计划。' : 'This plan is read-only.'}</p>}
        {running && <p role="status">{zh ? '本轮结束后可修改和批准计划。' : 'Review and approve after this turn ends.'}</p>}
        {current && !editing && !readOnly && (unbound || firstLock) &&
          <p role="status" data-task-plan-recipient>{bindingPending
            ? (zh ? '模型选择未保存，请在“模型与路由”中重新应用同一模型。' : 'Open Models & routing and apply the same model again to finish saving.')
            : unbound
              ? (approved
                ? (zh ? '已在本机批准。要执行，请先撤销批准，在输入框下方的“模型与路由”中锁定模型，再审核计划。'
                  : 'Approved locally. To run, revoke approval, lock a model in Models & routing below the message box, then review again.')
                : (zh ? '仅批准不会执行。要执行，请先连接模型，在输入框下方的“模型与路由”中锁定模型后再审核。'
                  : 'Approval alone will not run this plan. Connect a model and lock it in Models & routing below the message box before reviewing.'))
              : (zh ? `执行接收方为 ${provider?.name ?? meta.providerId} / ${meta.model}，请核对外发内容。`
                : `Execution target is ${provider?.name ?? meta.providerId} / ${meta.model}. Review the data to be shared.`)}</p>}
        {current && !editing && !readOnly && reviewBlocked && <p role="status" data-task-plan-connection={review.status}>
          {review.status === 'unavailable'
            ? (zh ? '无法核对模型连接。请检查设置后刷新计划。' : 'Cannot verify the model connection. Check settings and refresh the plan.')
            : review.status === 'legacy'
              ? (zh ? '旧批准未记录接收方。请先撤销旧批准，再核对并批准。' :
                'The earlier approval has no recipient record. Revoke it, review the recipient, then approve again.')
              : (zh ? '接收方已变化。请先撤销旧批准，核对连接后再批准。' :
                'The recipient changed. Revoke the earlier approval and review the connection before approving again.')}
          {review.status === 'unavailable' && <EGButton variant="secondary" size="sm" disabled={locked}
            onClick={() => void refresh(id)}>{zh ? '刷新计划' : 'Refresh plan'}</EGButton>}
        </p>}
        {approved && state?.projection && <p className="task-plan-projection" data-task-plan-projection={state.projection.mode}>
          {state.projection.mode === 'canonical' ? t('taskPlanCanonicalProjection') : t('taskPlanConversationProjection')}
        </p>}
        {current && !editing && <TaskPlanReview plan={current} meta={meta} goal={requirements.goal?.objective} />}
        {!current && !error && !busy && !editing && !requirements.needsPlanUpdate && <p>
          {objective ? (zh ? '生成后可先核对步骤、风险和验收要求。' : 'Review steps, risk and acceptance before approving.') :
            (zh ? '还没有计划。可在规划模式下发送任务，或手动创建。' : 'No plan yet. Send a task in Plan mode or create a plan manually.')}
        </p>}
      </>}
      {expanded && editing && <>
        {staleDraft && <p role="alert">{zh ? '计划已更新，草稿保留供核对。取消后可编辑最新版。' :
          'The plan changed. Your draft is preserved for review. Cancel to edit the latest version.'}</p>}
        <TaskPlanEditor t={t} form={form} setForm={setForm} state={state} busy={working}
          canEdit={canPlan && !staleDraft} onSave={() => void invoke(save)} onCancel={() => setDraftBase(null)} />
      </>}
      {(expanded || revising) && (current || requirements.bound) && <TaskRequirementSummary binding={meta}
        requirements={requirements} canUpdate={editable && !editing} retryableError={retryableError}
        revising={revising} onRevising={setRevising} />}
    </div>
    {expanded && !editing && !revising && !mismatch && !running && <TaskDecisionActions key={decision} className="task-plan-actions">
      {strategy === 'execute' && !requirements.needsPlanUpdate &&
        <EGButton variant="secondary" size="sm" data-task-plan-switch disabled={!editable}
          onClick={() => void invoke(switchToPlan)}>{zh ? '切换至规划' : 'Switch to Plan'}</EGButton>}
      {strategy === 'plan' && !requirements.needsPlanUpdate &&
        <EGButton variant="text" size="sm" icon={<EGActionIcon name="edit" />} data-task-plan-edit ref={editTrigger}
          title={editLabel} aria-label={editLabel} disabled={!canPlan} onClick={edit}>
          {editLabel}
        </EGButton>}
      {strategy === 'plan' && !current && objective && !requirements.needsPlanUpdate &&
        <EGButton variant="secondary" size="sm" data-task-plan-generate disabled={!canPlan} title={objective}
          onClick={() => void invoke(generate)}>{zh ? '按目标生成计划' : 'Generate plan from goal'}</EGButton>}
      {approved && current && <EGButton variant="secondary" size="sm" data-task-plan-revoke="true" disabled={locked || !!error}
        onClick={() => void invoke(async () => {
          await useStore.getState().revokeTaskPlanApproval(id, {
            version: current.version, digest: current.digest, expectedApprovalEventId: state?.approvalEvents?.at(-1)?.id ?? null
          })
        })}>
        {t('taskPlanRevoke')}
      </EGButton>}
      {pending && <EGButton variant="secondary" size="sm" data-task-plan-approve="true" disabled={!canPlan || bindingPending || reviewBlocked}
        title={t('taskPlanApproveHint')} aria-description={t('taskPlanApproveHint')}
        onClick={() => void invoke(() => approveOrRun(false))}>{t('taskPlanApprove')}</EGButton>}
      {unbound && !readOnly && !bindingPending && current && <EGButton variant="secondary" size="sm" data-task-plan-connect
        disabled={locked} onClick={() => useStore.getState().setShowSettings(true, 'providers')}>
        {zh ? '连接模型' : 'Connect model'}
      </EGButton>}
      {canRun && (pending || approved) && !executionStatus && <EGButton variant="approve" size="sm" data-task-plan-approve-execute="true"
        icon={<EGActionIcon name="run" />} title={t('taskPlanExecuteHint')} aria-description={t('taskPlanExecuteHint')}
        disabled={!canPlan} onClick={() => void invoke(() => approveOrRun(true))}>
        {approved ? (zh ? '执行已批准计划' : 'Run approved plan') : t('taskPlanApproveExecute')}
      </EGButton>}
    </TaskDecisionActions>}
  </section>
}
