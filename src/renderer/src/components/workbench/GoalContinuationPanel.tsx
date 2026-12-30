import { DisclosureSummary } from '../DisclosureSummary'
import { EGButton, EGInput } from '../../design-system'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { Routine } from '../../../../main/routineStore'
import type { Goal } from '../../../../shared/project-workspace-types'
import type { SessionMeta } from '../../../../shared/types'
import { useStore } from '../../store'
import { billingDeadlineHint, goalAmountHint, invalidBillingDeadlineMessage, localBillingDeadline, parseBillingDeadline } from '../../lib/goal-billing-deadline'
import { useGoalControlNavigation } from '../../store/goal-control-navigation'
import { notifyTaskReview, watchTaskReview } from '../../store/task-plan-sync'
import { controlGoalExecution, ownsContinuation, readContinuation, requireContinuationBudget, requireCurrentGoal } from './goal-continuation-controls'
import GoalObjectiveRevision from './GoalObjectiveRevision'
import TaskDecisionActions from './TaskDecisionActions'
import TaskBudgetSummary from './TaskBudgetSummary'
import './goal-continuation-panel.css'

const PROMPT = '继续推进当前任务关联的目标。先核对已有成果、验收标准、审批和未解决的执行结果，再完成下一个有实际进展的步骤。沿用当前授权和预算；不重复已经确认完成的操作。需要用户决定或没有可继续的步骤时明确说明。目标完成以任务系统的验收和完成记录为准。'

export default function GoalContinuationPanel({ meta, runId }: { meta: SessionMeta; runId?: string }): React.JSX.Element {
  const zh = useStore(state => state.settings.language === 'zh')
  if (!meta.goalId || !meta.workItemId || !meta.workspaceId) return <p className="goal-continuation-note" data-goal-mode-unbound>
    {zh ? '当前对话未绑定项目目标。打开项目中的目标任务后，可设置持续推进和预算。' :
      'Open a project task with a linked goal to set up continuation and budget.'}
  </p>
  return <BoundGoalPanel key={JSON.stringify([meta.id, meta.createdAt, meta.goalId, meta.workItemId, meta.workspaceId])} meta={meta} runId={runId} />
}

function BoundGoalPanel({ meta, runId }: { meta: SessionMeta; runId?: string }): React.JSX.Element {
  const zh = useStore(state => state.settings.language === 'zh')
  const [goal, setGoal] = useState<Goal>()
  const [routine, setRoutine] = useState<Routine>()
  const [unresolved, setUnresolved] = useState(false)
  const [maxTurns, setMaxTurns] = useState(5)
  const [amount, setAmount] = useState('')
  const amountInput = useRef<HTMLInputElement>(null)
  const [deadline, setDeadline] = useState('')
  const deadlineInput = useRef<HTMLInputElement>(null)
  const deadlineHintId = useId()
  const amountHintId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [readError, setReadError] = useState('')
  const [editingObjective, setEditingObjective] = useState(false)
  const [clearFor, setClearFor] = useState<string>()
  const decision = JSON.stringify([goal?.revision, runId, routine?.id, routine?.enabled,
    routine?.goalContinuationState?.generation, meta.providerId, meta.model, meta.modelChange?.digest])
  const clearing = clearFor === decision
  const [notice, setNotice] = useState('')
  const [expanded, setExpanded] = useState(false)
  const lock = useRef(false)
  const generation = useRef(0)
  // A poll that refreshes the Goal must not authorize overwriting newer limits with an older draft.
  const editRevision = useRef<number | undefined>(undefined)
  const markEdited = (): void => { editRevision.current ??= goal?.revision }
  const navigation = useGoalControlNavigation(state => state.request)
  const readOnly = meta.taskStrategy === 'view' || !!meta.parentSessionId || meta.status === 'closed'
  useEffect(() => {
    if (navigation?.sessionId !== meta.id) return
    setExpanded(true)
    if (navigation.action === 'edit' && !readOnly) { setEditingObjective(true); setClearFor(undefined) }
    if (navigation.action === 'clear') {
      if (!goal && !readError) return
      setClearFor(decision)
      setEditingObjective(false)
    }
    useGoalControlNavigation.getState().consume(navigation.nonce)
  }, [navigation, meta.id, readOnly, decision, goal, readError])
  useEffect(() => { if (routine && routine.goalContinuationState?.status !== 'exited') setExpanded(true) }, [routine?.id, routine?.goalContinuationState?.status])
  const refresh = useCallback(async (): Promise<void> => {
    const request = ++generation.current
    try {
      const next = await readContinuation(meta, zh)
      if (request !== generation.current) return
      setGoal(next.goal)
      setRoutine(next.routine)
      setUnresolved(next.unresolved)
      setReadError('')
      if (editRevision.current === undefined || next.routine?.enabled) {
        editRevision.current = undefined
        setMaxTurns(next.routine?.goalContinuation?.maxTurns ?? 5)
        setAmount(next.goal.budget?.amount ? String(next.goal.budget.amount) : '')
        setDeadline(localBillingDeadline(next.goal.budget?.billingDeadlineAt))
      }
    } catch (cause) {
      if (request === generation.current) setReadError(message(cause))
    }
  }, [meta.id, meta.createdAt, meta.cwd, meta.goalId, meta.workItemId, meta.workspaceId, zh])
  useEffect(() => {
    const read = (): void => { if (!lock.current) void refresh() }
    const stop = watchTaskReview(meta.id, change => { if (change !== 'plan') read() })
    const timer = window.setInterval(() => { if (!document.hidden) read() }, 10000)
    window.addEventListener('focus', read)
    read()
    return () => {
      generation.current++
      stop()
      window.clearInterval(timer)
      window.removeEventListener('focus', read)
    }
  }, [refresh, meta.id])
  const invoke = async (operation: () => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    generation.current++
    setBusy(true)
    setNotice('')
    setError('')
    try {
      requireCurrentGoal(meta, zh)
      await operation()
      editRevision.current = undefined
    } catch (cause) { setError(message(cause)) }
    finally {
      await refresh()
      notifyTaskReview(meta.id, 'continuation')
      lock.current = false
      setBusy(false)
    }
  }
  const enable = async (): Promise<void> => {
    const changed = zh ? '任务或持续推进设置已变化，请重新核对。' : 'Task or continuation settings changed. Check the current values.'
    const checkStrategy = (): void => {
      requireCurrentGoal(meta, zh)
      const current = useStore.getState().sessions[meta.id]?.meta
      if (current?.taskStrategy !== 'execute' || current.status === 'error') throw new Error(changed)
    }
    checkStrategy()
    if (!goal || routine?.enabled || editingObjective || clearing || (editRevision.current !== undefined && editRevision.current !== goal.revision)) throw new Error(changed)
    if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 100) throw new Error(zh ? '总轮数必须为 1–100。' : 'Set a total of 1–100 turns.')
    if (goal.budget?.currency && goal.budget.currency.toUpperCase() !== 'USD') throw new Error(zh ? '请先在项目中核对预算币种。' : 'Review the goal budget currency first.')
    const limit = amount.trim() ? Number(amount) : 0
    if (amountInput.current?.validity.badInput || !Number.isFinite(limit) || limit < 0) {
      throw new Error(zh ? '预算必须是非负金额。' : 'Budget must be a non-negative amount.')
    }
    let billingDeadlineAt: number | undefined
    try {
      if (deadlineInput.current && !deadlineInput.current.validity.valid) throw new Error()
      billingDeadlineAt = parseBillingDeadline(deadline, goal.budget?.billingDeadlineAt)
    } catch { throw new Error(invalidBillingDeadlineMessage(zh)) }
    if (billingDeadlineAt !== undefined && billingDeadlineAt <= Date.now()) {
      throw new Error(zh ? '收费截止时间已过，请选择未来的时间后再开启持续推进。' : 'The billing deadline has passed. Choose a future time to continue.')
    }
    const baseline = await readContinuation(meta, zh)
    if (baseline.unresolved || baseline.goal.revision !== goal.revision || baseline.routine?.id !== routine?.id || baseline.routine?.enabled ||
        baseline.routine?.goalContinuationState?.generation !== routine?.goalContinuationState?.generation) throw new Error(changed)
    if ((baseline.routine?.goalContinuationState?.turns ?? 0) >= maxTurns) {
      throw new Error(zh ? '已用轮数达到上限，请先提高总轮数。' : 'Turn cap reached. Increase the total turn limit first.')
    }
    checkStrategy()
    const changedAmount = limit !== (goal.budget?.amount ?? 0)
    if (changedAmount || billingDeadlineAt !== goal.budget?.billingDeadlineAt) {
      const budget = { ...goal.budget, ...(changedAmount ? { amount: limit, currency: 'USD' } : {}), billingDeadlineAt }
      const updated = await window.agentDesk.updateProjectGoal(goal.id, { budget }, { expectedRevision: goal.revision })
      if (updated?.id !== goal.id || updated.projectId !== goal.projectId || (updated.budget?.amount ?? 0) !== limit ||
          updated.budget?.billingDeadlineAt !== billingDeadlineAt) throw new Error(changed)
      editRevision.current = updated.revision
      setNotice(zh ? '预算已保存。' : 'Budget saved.')
      notifyTaskReview(meta.id, 'goal')
    }
    await requireContinuationBudget(meta, zh)
    checkStrategy()
    const definition = { executionTarget: { kind: 'existing_session' as const, sessionId: meta.id },
      goalContinuation: { maxTurns }, enabled: true, schedule: 'every 1m', prompt: PROMPT }
    const saved = routine ? await window.agentDesk.updateRoutine(routine.id, definition) : await window.agentDesk.createRoutine({
      ...definition, name: `${zh ? '持续目标' : 'Continue goal'} · ${goal.title}`, notification: { enabled: true, onFailure: true, onSuccess: false } })
    if (!saved || !ownsContinuation(meta, saved) || !saved.enabled || (routine && saved.id !== routine.id) ||
        saved.goalContinuation?.maxTurns !== maxTurns) throw new Error(changed)
    setRoutine(saved)
    try {
      checkStrategy()
      await controlGoalExecution(meta, runId, 'resume', zh)
      checkStrategy()
      const run = await window.agentDesk.runRoutineNow(saved.id)
      if (!run || run.routineId !== saved.id || run.sessionId !== meta.id || run.heartbeat?.target.sessionId !== meta.id) {
        throw new Error(zh ? '未收到本轮执行回执，请核对运行记录。' : 'Missing run receipt. Check execution history.')
      }
      // Policy stops use the failed receipt shape for compatibility. Only
      // suppress the duplicate error after matching a saved, unsent pause.
      if (run.status === 'failed' && run.heartbeat.phase === 'queued' && run.error && run.error === run.resultText) {
        const stopped = await readContinuation(meta, zh)
        const progress = stopped.routine?.goalContinuationState
        if (!stopped.unresolved && stopped.routine?.id === saved.id && !stopped.routine.enabled &&
            progress?.status === 'paused' && progress.reason === run.error &&
            progress.generation === saved.goalContinuationState?.generation &&
            (progress.turns ?? 0) === (saved.goalContinuationState?.turns ?? 0)) {
          setRoutine(stopped.routine)
          return
        }
      }
      if (run.heartbeat.phase === 'needs_reconciliation' || run.status === 'failed') {
        throw new Error(run.error || (zh ? '本轮执行结果待核对。' : 'Reconcile the latest run.'))
      }
      setNotice(run.status === 'queued' ? (zh ? '正在等待原任务满足执行条件。' : 'Waiting for the original task to be ready.') : '')
    } catch (cause) {
      // A missing reply may follow a successful send. Pause future turns and retain the request for reconciliation.
      try {
        const stopped = await window.agentDesk.updateRoutine(saved.id, { enabled: false })
        if (!stopped || stopped.enabled || stopped.id !== saved.id) throw new Error(changed)
      } catch {
        throw new Error(message(cause) + (zh ? ' 后续轮次暂停结果也待核对。' : ' Could not confirm pause of future turns.'))
      }
      throw new Error(message(cause) + (zh ? ' 后续轮次已暂停。' : ' Future turns paused.'))
    }
  }
  const pause = async (): Promise<void> => {
    if (!routine || !ownsContinuation(meta, routine)) return
    const paused = await window.agentDesk.updateRoutine(routine.id, { enabled: false })
    if (!paused || paused.id !== routine.id || paused.enabled || !ownsContinuation(meta, paused)) {
      throw new Error(zh ? '尚未确认持续推进已暂停，请刷新执行记录。' : 'Pause unconfirmed. Refresh the run history.')
    }
    await controlGoalExecution(meta, runId, 'pause', zh)
    setNotice(zh ? '持续推进已暂停。' : 'Continuation paused.')
  }
  const clear = async (): Promise<void> => {
    const result = await window.agentDesk.clearSessionGoalMode(meta.id)
    if (result?.sessionId !== meta.id || !Array.isArray(result.pendingInputIds)) throw new Error(zh ? '退出回执与当前任务不一致。' : 'Mismatched exit receipt.')
    setClearFor(undefined)
    if (!result.executionPaused || result.pendingInputIds.length) {
      setError(result.reason ?? (zh ? '已退出持续目标，原执行有待核对结果。请查看执行记录。' : 'Goal mode exited. Review unresolved runs.'))
    } else setNotice(result.reason ?? (zh ? '已退出持续目标，任务历史、费用和已用轮数均保留。' : 'Goal mode exited. History, costs and used turns were retained.'))
    await useStore.getState().syncSession(meta.id)
  }
  const state = routine?.goalContinuationState
  const terminal = goal && ['completed', 'failed', 'cancelled', 'archived', 'blocked'].includes(goal.status)
  const staleDraft = editRevision.current !== undefined && goal?.revision !== editRevision.current
  const fieldsDisabled = busy || !goal || readOnly || !!readError || staleDraft || !!routine?.enabled
  const canStart = !busy && !readOnly && !readError && !!goal && !terminal && meta.taskStrategy === 'execute' &&
    meta.status !== 'error' && !editingObjective && !clearing && !unresolved && !staleDraft
  const continuation = <details className="goal-continuation-panel" data-goal-status={goal?.status} open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <DisclosureSummary data-goal-mode-summary><strong>{zh ? '持续推进目标' : 'Continue toward the goal'}</strong><span>{routine?.enabled ? (zh ? '已开启' : 'Enabled') : (state?.status === 'exited' ? (zh ? '已退出' : 'Exited') : (zh ? '未运行' : 'Not running'))}</span></DisclosureSummary>
    <p>{goal?.objective ?? (zh ? '正在读取当前目标…' : 'Reading the current goal…')}</p>
    <p className="goal-continuation-note">{zh ? '沿用当前任务，每轮结束后继续。电脑与应用保持运行；审批、预算不足或结果待核对时停止派发。' : 'Continues in this task after each turn while the app is running. Approval, budget and unresolved-result gates still apply.'}</p>
    {!routine?.enabled && meta.taskStrategy !== 'execute' && <p role="status">{zh ? '确认计划并切换到执行后，可开启持续推进。' : 'Approve the plan and switch to Execute before starting.'}</p>}
    {goal?.status === 'waiting_approval' && <p role="status" data-goal-waiting-approval>
      {zh ? '目标正在等待审批。审批通过前不会派发下一轮，也不占用新轮数。' :
        'The goal is awaiting approval. No new turn will be sent or reserved until it is approved.'}
    </p>}
    {terminal && <p role="status" data-goal-terminal>{goal.status === 'completed'
      ? (zh ? '目标已有完成记录，无法再开启持续推进。' : 'This goal is complete. No further turns can be started.')
      : goal.status === 'blocked' ? (zh ? '目标受阻，请先在项目中处理阻塞。' : 'Resolve the block in the project before continuing.')
        : (zh ? '目标已停止，无法开启持续推进。' : 'The goal has stopped. Continuation is unavailable.')}</p>}
    <div className="goal-continuation-fields">
      <label>{zh ? '总轮数上限' : 'Total turn limit'}<EGInput bare type="number" min={1} max={100} value={maxTurns} disabled={fieldsDisabled} onChange={event => { markEdited(); setMaxTurns(Number(event.target.value)) }} /></label>
      <label>{zh ? '目标金额上限（USD）' : 'Goal spending cap (USD)'}<EGInput bare type="number" ref={amountInput} aria-describedby={amountHintId} min={0} step="any" value={amount} disabled={fieldsDisabled} onChange={event => { markEdited(); setAmount(event.target.value) }} /></label>
      <label className="goal-continuation-deadline">{zh ? '收费截止时间（可选）' : 'Billing deadline (optional)'}
        <EGInput bare type="datetime-local" ref={deadlineInput} data-goal-mode-deadline aria-describedby={deadlineHintId}
          value={deadline} disabled={fieldsDisabled} onChange={event => { markEdited(); setDeadline(event.target.value) }} />
      </label>
    </div>
    <p className="goal-continuation-note"><span id={amountHintId}>{goalAmountHint(zh)}</span>{' '}<span id={deadlineHintId}>{billingDeadlineHint(zh)}</span></p>
    {staleDraft && !busy && <p role="alert" data-goal-mode-stale>{zh ? '编辑期间目标已更新，请重新核对预算。' : 'The goal changed while editing. Review the latest budget.'}{' '}
      <EGButton type="button" size="sm" variant="ghost" onClick={() => { editRevision.current = undefined; setError(''); void refresh() }}>
        {zh ? '放弃修改并刷新' : 'Discard edits and refresh'}
      </EGButton></p>}
    <p>{zh ? `已预留 ${state?.turns ?? 0} / ${routine?.goalContinuation?.maxTurns ?? maxTurns} 轮；失败或结果未知的轮次计入上限。` : `${state?.turns ?? 0} / ${routine?.goalContinuation?.maxTurns ?? maxTurns} turns reserved; failures and unknown outcomes count.`}</p>
    {Boolean(state?.reason || routine?.lastError) && !(goal?.status === 'waiting_approval' && state?.status === 'waiting') && <p role="status">{state?.reason || String(routine?.lastError)}</p>}
    {unresolved && <p role="status" data-goal-mode-unresolved>{zh ? '上一次派发尚待核对，已保留轮数。请先检查执行记录。' : 'The previous dispatch needs reconciliation. Its turn is retained. Check execution history first.'}</p>}
    <TaskDecisionActions key={decision} className="goal-continuation-actions" style={{ flexWrap: 'wrap' }}>
      <EGButton variant="secondary" size="sm" data-goal-mode-edit type="button" disabled={busy || !goal || readOnly || !!readError} onClick={() => { setClearFor(undefined); setEditingObjective(true) }}>{zh ? '编辑目标' : 'Edit goal'}</EGButton>
      <EGButton variant="ghost" size="sm" data-goal-mode-clear type="button" disabled={busy || Boolean(meta.parentSessionId)} onClick={() => { setEditingObjective(false); setClearFor(decision) }}>{zh ? '清除持续目标' : 'Clear goal mode'}</EGButton>
      {routine?.enabled ? <EGButton variant="secondary" size="sm" type="button" data-goal-mode-pause disabled={busy} onClick={() => void invoke(pause)}>{zh ? '暂停推进与执行' : 'Pause continuation and execution'}</EGButton>
        : <EGButton variant="approve" size="sm" type="button" data-goal-mode-enable disabled={!canStart} onClick={() => void invoke(enable)}>{zh ? (routine ? '保存并恢复推进' : '保存并开启推进') : (routine ? 'Save and resume' : 'Save and enable')}</EGButton>}
    </TaskDecisionActions>
    {clearing && <TaskDecisionActions className="goal-mode-clear-confirm" role="group" aria-label={zh ? '确认退出持续目标' : 'Confirm exit goal mode'}>
      <p>{zh ? '退出持续目标模式并暂停当前执行，撤回尚未发送的自动继续。原任务、历史、费用及已用轮数仍然保留。' : 'Exit goal mode, pause execution and withdraw unsent automatic continuations. Task history, cost and used turns are retained.'}</p>
      <EGButton variant="secondary" size="sm" data-goal-mode-clear-confirm type="button" disabled={busy} onClick={() => void invoke(clear)}>{zh ? '退出并暂停' : 'Exit and pause'}</EGButton>
      <EGButton variant="ghost" size="sm" type="button" disabled={busy} onClick={() => setClearFor(undefined)}>{zh ? '取消' : 'Cancel'}</EGButton>
    </TaskDecisionActions>}
    {editingObjective && <GoalObjectiveRevision key={meta.id} meta={meta} onClose={() => setEditingObjective(false)} onSaved={() => { void refresh() }} />}
    {notice && !(goal?.status === 'waiting_approval' && state?.status === 'waiting') && <p role="status">{notice}</p>}
    {readError && <p role="alert">{readError}{' '}<EGButton size="sm" variant="ghost" onClick={() => void refresh()}>{zh ? '刷新' : 'Refresh'}</EGButton></p>}
    {error && <p role="alert">{error}</p>}
  </details>
  return <>
    <TaskBudgetSummary meta={meta} goalRevision={goal?.revision} language={zh ? 'zh' : 'en'} />
    {continuation}
  </>
}

function message(cause: unknown): string { return cause instanceof Error ? cause.message : String(cause) }
