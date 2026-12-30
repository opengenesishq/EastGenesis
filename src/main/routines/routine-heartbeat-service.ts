import { currentGoalModeOccurrence, goalModeGeneration, sameGoalMode } from './goal-mode-generation'
import { dirname, resolve } from 'node:path'
import { sameScheduledReceipt, UnsentScheduledInput } from './scheduled-input-gate'
import { restoreUnsentGoalTurn } from './goal-continuation-progress'
import { getTaskHostExecutionGate, taskHostSubject } from '../task-handoff/execution-gate'
import type { SessionGoalModeClearResult } from '../../shared/session-goal-mode'
import { createHash, randomUUID } from 'node:crypto'
import type { SessionInputRecord } from '../../shared/session-input-types'
import type { SessionMeta, TaskRunRecord } from '../../shared/types'
import { listRoutines, updateRoutineFromCurrent, type Routine } from '../routineStore'
import { assertRoutineSessionTarget, sameRoutineSessionTarget } from './routine-heartbeat-target'
import { listRoutineRuns, patchRoutineHeartbeat, reserveRoutineHeartbeat, settleRoutineRun, type RoutineRunRecord } from './routine-runner'
import type { GoalContinuationDecision } from './goal-continuation-policy'

export interface RoutineHeartbeatRuntime {
  ownershipRoot?: string
  language?(): 'zh' | 'en'
  meta(id: string): SessionMeta | undefined
  inputs: {
    cancel?(id: string, requestId: string): Promise<SessionInputRecord>
    list(id: string): Promise<SessionInputRecord[]>
    queue(id: string, requestId: string, payload: { text: string }): Promise<SessionInputRecord>
    apply(id: string, requestId: string, beforeDispatch?: () => Promise<void>): Promise<SessionInputRecord>
  }
  runs(id: string): Promise<TaskRunRecord[]>
  result(sessionId: string, messageId: string): { text: string; isError: boolean; observedAt?: number } | undefined
  persistResult?(record: RoutineRunRecord, run: TaskRunRecord, text: string | undefined): Promise<{ artifactId: string; evidenceId: string }>
  notify?(routine: Routine, record: RoutineRunRecord): void
  goalCheck?(routine: Routine, record: RoutineRunRecord): Promise<GoalContinuationDecision>
  goalReserve?(record: RoutineRunRecord): Promise<void>
  goalSettle?(record: RoutineRunRecord): Promise<void>
}

const queues = new Map<string, Promise<unknown>>()

/** Continues existing Sessions through the durable input outbox. Never creates or closes a Session. */
export class RoutineHeartbeatService {
  constructor(private readonly root: string, private readonly runtime: RoutineHeartbeatRuntime) {}

  /** The generic input queue can request this one occurrence, not a sweep
   * of every outstanding plan or a fresh trigger with a new message ID. */
  resumeInput(input: SessionInputRecord): Promise<SessionInputRecord> {
    const { sessionId, id, messageId } = input
    return this.serial(sessionId, async () => {
      const en = this.runtime.language?.() === 'en'
      const read = async () => {
        const receipt = (await this.runtime.inputs.list(sessionId)).find(row => row.id === id)
        if (!receipt || receipt.messageId !== messageId || receipt.sessionId !== sessionId) {
          throw new Error(en ? 'The receipt for this scheduled input changed.' : '定时补充的原接收记录已变化。')
        }
        return receipt
      }
      const current = await read()
      if (current.phase !== 'queued') return current
      const matches = (await listRoutineRuns(this.root)).filter(row => row.sessionId === sessionId &&
        row.heartbeat?.inputRequestId === id)
      const record = matches[0]
      const heartbeat = record?.heartbeat
      if (matches.length !== 1 || !heartbeat || heartbeat.target.sessionId !== sessionId ||
          heartbeat.messageId !== messageId || heartbeat.prompt !== current.payload.text ||
          !sameScheduledReceipt(current, input) || record.status !== 'queued' || record.workflowRunId ||
          heartbeat.phase !== 'queued') {
        throw new Error(en ? 'The scheduled input could not be verified. Check the original task.' : '定时补充的来源或状态无法核对，请检查原任务。')
      }
      const result = await this.process(record)
      const updated = await read()
      if (updated.phase !== 'queued') return updated
      if (result.heartbeat?.phase === 'needs_reconciliation') return { ...updated, error: en
        ? 'Submission is unconfirmed. Check the original task before proceeding.'
        : '本次补充是否提交尚未确认，请先在原任务中核对。' }
      if (result.inboxStatus === 'waiting_approval') return { ...updated, error: en
        ? 'Waiting for approval in the original task. This input is still queued.'
        : '等待原任务审批，本次补充仍在排队。' }
      return { ...updated, error: en ? 'Check the original task and schedule before proceeding.' : '请先检查原任务和定时计划。' }
    })
  }

  trigger(routine: Routine, nextRunAt: number | null, scheduledAt?: number): Promise<RoutineRunRecord> {
    const target = routine.executionTarget
    if (!target) return Promise.reject(new Error('定时继续缺少原任务。'))
    return this.serial(target.sessionId, async () => {
      const latest = (await listRoutines(this.root)).find((item) => item.id === routine.id)
      if (!latest?.enabled || !latest.executionTarget) throw new Error('该计划已暂停、删除或修改，请刷新后重试。')
      if (!sameRoutineSessionTarget(target, latest.executionTarget)) throw new Error('计划绑定已变化，旧触发已停止，请刷新后重试。')
      if (!sameGoalMode(routine, latest)) throw new Error('目标代次已变化，旧触发已停止，请刷新后重试。')
      const occurrence = scheduledAt === undefined ? randomUUID() : String(scheduledAt)
      const id = `heartbeat-${createHash('sha256').update(`${routine.id}\0${occurrence}`).digest('hex').slice(0, 40)}`
      const record = await reserveRoutineHeartbeat(this.root, latest, id, scheduledAt ?? Date.now(), nextRunAt)
      return this.process(record)
    })
  }

  /** Shares the dispatch queue, persists the exit before touching pending receipts,
   * and never classifies a submitted/unknown request as unsent. */
  retireSessionGoalMode(sessionId: string, originalMeta?: SessionMeta): Promise<Omit<SessionGoalModeClearResult, 'executionPaused'>> {
    return this.serial(sessionId, async () => {
      const result = { sessionId, routineIds: [] as string[], cancelledInputIds: [] as string[], pendingInputIds: [] as string[] }
      const routines = (await listRoutines(this.root)).filter(item => item.executionTarget?.sessionId === sessionId)
      for (const routine of routines) {
        assertRoutineSessionTarget(routine.executionTarget!, this.runtime.meta(sessionId) ?? originalMeta)
        await updateRoutineFromCurrent(this.root,routine.id,current => {
          if (!sameRoutineSessionTarget(current.executionTarget,routine.executionTarget)) throw new Error('计划绑定已改变，请刷新原任务。')
          if (!sameGoalMode(current, routine)) throw new Error('目标代次已改变，请刷新原任务。')
          // An exited generation cannot deliver again. Keep the charged turn
          // count and original run ledger, not a reservation in a future generation.
          return { enabled:false, ...(current.goalContinuation ? {goalContinuationState:{
            ...(current.goalContinuationState ?? {turns:0,repeatedResults:0}), generation:goalModeGeneration(current)+1,
            reservedRunId:undefined, status:'exited', exitedAt:Date.now(), reason:'已清除持续目标模式；任务历史、费用和已用轮数保留。'
          }} : {}) }
        })
        result.routineIds.push(routine.id)
      }
      const runs = await this.runtime.runs(sessionId)
      for (const record of (await listRoutineRuns(this.root)).filter(item => item.heartbeat?.target.sessionId === sessionId &&
        ['queued', 'running'].includes(item.status))) {
        const heartbeat = record.heartbeat!
        const input = (await this.runtime.inputs.list(sessionId)).find(item => item.id === heartbeat.inputRequestId)
        const sent = record.workflowRunId || heartbeat.phase !== 'queued' || runs.some(run =>
          run.messageId === heartbeat.messageId || run.steps?.some(step => step.messageId === heartbeat.messageId)) ||
          (input && !['queued', 'cancelled'].includes(input.phase))
        if (sent) { result.pendingInputIds.push(heartbeat.inputRequestId); continue }
        if (input?.phase === 'queued') {
          try {
            if (!this.runtime.inputs.cancel) throw new Error('无法撤回旧派发回执')
            await this.runtime.inputs.cancel(sessionId, input.id)
          } catch { result.pendingInputIds.push(heartbeat.inputRequestId); continue }
        }
        await settleRoutineRun(this.root, record.id, { status: 'failed', error: '持续目标模式已清除；本次旧排队未发送。' })
        result.cancelledInputIds.push(heartbeat.inputRequestId)
      }
      return result
    })
  }

  async sweep(sessionId?: string): Promise<void> {
    const pending = (await listRoutineRuns(this.root)).filter((run) => run.heartbeat &&
      (run.status === 'queued' || run.status === 'running') && (!sessionId || run.sessionId === sessionId))
    for (const record of pending.sort((left, right) => left.startedAt - right.startedAt)) {
      await this.serial(record.sessionId!, () => this.process(record)).catch((error) => {
        console.error('[caogen] routine continuation reconciliation failed:', record.id, error)
      })
    }
    // Missing/changed tasks pause plans even between occurrences.
    for (const routine of (await listRoutines(this.root)).filter((item) => item.enabled && item.executionTarget &&
      (!sessionId || item.executionTarget.sessionId === sessionId))) {
      try { assertRoutineSessionTarget(routine.executionTarget!, this.runtime.meta(routine.executionTarget!.sessionId)) }
      catch (error) {
        await updateRoutineFromCurrent(this.root, routine.id, current => {
          if (!current.enabled || !sameRoutineSessionTarget(current.executionTarget, routine.executionTarget) || !sameGoalMode(current, routine)) return
          return { enabled: false, lastError: message(error) }
        })
      }
    }
  }

  private async process(snapshot: RoutineRunRecord): Promise<RoutineRunRecord> {
    let record = (await listRoutineRuns(this.root, snapshot.routineId)).find((run) => run.id === snapshot.id) ?? snapshot
    if (!record.heartbeat || record.status === 'succeeded' || record.status === 'failed') return record
    const heartbeat = record.heartbeat
    const sessionId = heartbeat.target.sessionId
    const routine = (await listRoutines(this.root)).find((item) => item.id === record.routineId)
    let reservedFrom: Routine | undefined
    let applying = false
    try {
      const input = (await this.runtime.inputs.list(sessionId)).find((item) => item.id === heartbeat.inputRequestId)
      if (input && (input.messageId !== heartbeat.messageId || input.payload.text !== heartbeat.prompt)) {
        return this.uncertain(record, '定时补充的持久回执内容不一致，已暂停核对。')
      }
      const runs = await this.runtime.runs(sessionId)
      const matches = runs.filter((run) => run.sessionId === sessionId &&
        (run.messageId === heartbeat.messageId || run.steps?.some((step) => step.messageId === heartbeat.messageId)))
      if (matches.length > 1) return this.uncertain(record, '定时补充对应多个运行记录，请核对原任务。')
      const run = matches[0]
      if (run?.steps?.some((step) => step.messageId === heartbeat.messageId && step.requestText !== heartbeat.prompt)) {
        return this.uncertain(record, '定时补充对应运行的请求内容不一致，已暂停核对。')
      }
      if (run && (!record.workflowRunId || record.workflowRunId === run.id)) {
        if (run.status === 'completed' && !this.runtime.result(sessionId, heartbeat.messageId)) {
          record = await patchRoutineHeartbeat(this.root, record.id, { workflowRunId: run.id })
          return this.uncertain(record, '原运行已结束，但本次补充的结果记录尚未核对；不会自动重发。')
        }
        record = await patchRoutineHeartbeat(this.root, record.id, { phase: 'accepted', status: 'running', workflowRunId: run.id,
          inboxStatus: run.status === 'waiting_approval' ? 'waiting_approval' : 'running', error: null })
        if (routine && routine.runState !== 'running') {
          await updateRoutineFromCurrent(this.root, routine.id, current => {
            if (!sameRoutineSessionTarget(current.executionTarget, heartbeat.target) || !currentGoalModeOccurrence(current, record)) return
            return { runState: 'running', lastError: null }
          })
        }
        if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
          const result = this.runtime.result(sessionId, heartbeat.messageId)
          const succeeded = run.status === 'completed' && !result?.isError
          // Keep an already-sent reply in its original run and transcript.
          // It must not add a new unreviewed deliverable after sign-off.
          const latest = await this.owner(record)
          const evidence = succeeded && latest && latest.goalContinuationState?.status !== 'completed' &&
            record.projectId && record.workItemId && this.runtime.persistResult
            ? await this.runtime.persistResult(record, run, result?.text) : undefined
          const settled = await settleRoutineRun(this.root, record.id, { status: succeeded ? 'succeeded' : 'failed',
            workflowRunId: run.id, ...evidence, resultText: result?.text,
            resultObservedAt: result?.observedAt ?? run.finishedAt, error: succeeded ? undefined : run.error || result?.text || '本轮执行已停止。' })
          if (routine?.goalContinuation && settled) await this.runtime.goalSettle?.(settled)
          if (settled) await this.notifyOwner(settled)
          return settled ?? record
        }
        assertRoutineSessionTarget(heartbeat.target, this.runtime.meta(sessionId))
        return record
      }
      if (record.workflowRunId && (!run || run.id !== record.workflowRunId)) {
        return this.uncertain(record, '本次定时执行的原始运行记录不可核对，已暂停计划。')
      }
      if (input?.phase === 'applied' || input?.phase === 'dispatching' || input?.phase === 'needs_reconciliation' ||
          heartbeat.phase !== 'queued') {
        return this.uncertain(record, '定时补充已提交，但接收或运行结果尚未核对；不会自动重发。')
      }
      if (input?.phase === 'cancelled') return this.pauseAndFail(record, '本次定时补充已撤回。')
      assertRoutineSessionTarget(heartbeat.target, this.runtime.meta(sessionId))
      if (!routine) return this.pauseAndFail(record, '计划已删除，尚未发送的定时补充已停止。')
      if (!currentGoalModeOccurrence(routine, record)) return this.retireOccurrence(record)
      if (routine.goalContinuation && routine.goalContinuationState?.status === 'completed' &&
          sameRoutineSessionTarget(routine.executionTarget, heartbeat.target)) {
        if (input?.phase === 'queued') {
          if (!this.runtime.inputs.cancel) throw new Error('已完成目标缺少撤回排队的能力。')
          await this.runtime.inputs.cancel(sessionId, input.id)
        }
        return (await settleRoutineRun(this.root, record.id, { status: 'succeeded',
          resultText: '已有完成记录，本轮未派发。' })) ?? record
      }
      if (!routine.enabled) return record
      if (!sameRoutineSessionTarget(routine.executionTarget, heartbeat.target)) return this.pauseAndFail(record, '计划绑定已变化，旧定时补充不会发送。')
      const meta = this.runtime.meta(sessionId)!
      const hostGate = getTaskHostExecutionGate(this.runtime.ownershipRoot ?? dirname(this.root)), hostClaim = hostGate.claim(taskHostSubject(meta))
      if (routine.goalContinuation) {
        if (!this.runtime.goalCheck || !this.runtime.goalReserve) throw new Error('持续推进的预算与目标检查不可用。')
        const decision = await this.runtime.goalCheck(routine, record)
        if (decision.action !== 'continue') return this.deferGoal(record, decision)
      }
      if (meta.status === 'running' || meta.status === 'starting' || runs.some((candidate) =>
        !['completed', 'failed', 'cancelled'].includes(candidate.status))) return record
      // These calls preserve the original permission, model, budget and canonical ownership gates.
      await this.runtime.inputs.queue(sessionId, heartbeat.inputRequestId, { text: heartbeat.prompt })
      // Recheck the live plan after outbox persistence; pausing must prevent an unsent occurrence.
      const current = (await listRoutines(this.root)).find((item) => item.id === routine.id)
      if (current && !currentGoalModeOccurrence(current, record)) return this.retireOccurrence(record)
      if (!current?.enabled) return record
      if (!sameRoutineSessionTarget(current.executionTarget, heartbeat.target)) return this.pauseAndFail(record, '计划绑定已变化，旧定时补充不会发送。')
      applying = true
      const receipt = await this.runtime.inputs.apply(sessionId, heartbeat.inputRequestId, async () => {
        const plan = (await listRoutines(this.root)).find((item) => item.id === routine.id)
        if (!plan?.enabled || !currentGoalModeOccurrence(plan, record)) throw new RoutinePausedBeforeDispatch()
        if (!sameRoutineSessionTarget(plan.executionTarget, heartbeat.target)) throw new Error('计划绑定已变化，旧定时补充不会发送。')
        assertRoutineSessionTarget(heartbeat.target, this.runtime.meta(sessionId))
        hostGate.assert(taskHostSubject(meta), hostClaim)
        if (plan.goalContinuation) {
          const decision = await this.runtime.goalCheck!(plan, record)
          if (decision.action !== 'continue') throw new GoalContinuationDeferred(decision)
          await this.runtime.goalReserve!(record)
          if (plan.goalContinuationState?.reservedRunId !== record.id) reservedFrom ??= plan
        }
      })
      if (receipt.phase !== 'applied') return this.uncertain(record, receipt.error || '定时补充接收结果待核对。')
      record = await patchRoutineHeartbeat(this.root, record.id, { phase: 'accepted', status: 'running', error: null })
      return this.process(record)
    } catch (error) {
      // Re-read the outbox: even a thrown send may already have reached the model.
      const receipt = await this.runtime.inputs.list(sessionId).then((items) => items.find((item) => item.id === heartbeat.inputRequestId)).catch(() => undefined)
      if (applying && !receipt) return this.uncertain(record, '定时补充的提交回执暂时无法核对，不会自动重发。')
      if (receipt && receipt.phase !== 'queued' && receipt.phase !== 'cancelled') return this.uncertain(record, message(error))
      if (reservedFrom && !(error instanceof UnsentScheduledInput)) {
        return this.uncertain(record, '无法确认本轮预留对应的补充尚未提交，不会自动重发。')
      }
      if (error instanceof UnsentScheduledInput) {
        if (!receipt || receipt.phase !== 'queued' || !sameScheduledReceipt(receipt, error.restored) ||
            receipt.messageId !== heartbeat.messageId || receipt.payload.text !== heartbeat.prompt ||
            (reservedFrom && !await restoreUnsentGoalTurn(this.root, record, reservedFrom))) {
          return this.uncertain(record, '已停止提交，但原轮次预留与接收记录无法核对。')
        }
        error = error.reason
      }
      if (error instanceof RoutinePausedBeforeDispatch) return record
      if (error instanceof GoalContinuationDeferred) return this.deferGoal(record, error.decision)
      const meta = this.runtime.meta(sessionId)
      try { assertRoutineSessionTarget(heartbeat.target, meta) }
      catch (identityError) { return this.pauseAndFail(record, message(identityError)) }
      if (meta && (meta.status === 'running' || meta.status === 'starting')) return record
      return this.pauseAndFail(record, message(error))
    }
  }

  private async retireOccurrence(record: RoutineRunRecord): Promise<RoutineRunRecord> {
    const input = (await this.runtime.inputs.list(record.sessionId!)).find(item => item.id === record.heartbeat!.inputRequestId)
    if (input?.phase === 'queued') {
      if (!this.runtime.inputs.cancel) throw new Error('旧目标派发缺少撤回能力')
      await this.runtime.inputs.cancel(record.sessionId!, input.id)
    }
    return (await settleRoutineRun(this.root, record.id, { status: 'failed', error: '持续目标已退出，旧排队不会再次派发。' })) ?? record
  }

  private async uncertain(record: RoutineRunRecord, error: string): Promise<RoutineRunRecord> {
    const routine = await this.pauseOriginalPlan(record, error)
    const updated = await patchRoutineHeartbeat(this.root, record.id, { phase: 'needs_reconciliation', status: 'running', inboxStatus: 'failed', error })
    if (routine && record.heartbeat?.phase !== 'needs_reconciliation') await this.notifyOwner(updated)
    return updated
  }

  private async deferGoal(record: RoutineRunRecord, decision: GoalContinuationDecision): Promise<RoutineRunRecord> {
    let applied = false
    await updateRoutineFromCurrent(this.root,record.routineId,current => {
      if (!current.enabled || !current.goalContinuation || !currentGoalModeOccurrence(current,record) ||
          !sameRoutineSessionTarget(current.executionTarget,record.heartbeat?.target)) return
      const state = current.goalContinuationState ?? {turns:0,repeatedResults:0}
      applied = true
      return { ...(decision.action === 'stop' ? {enabled:false, lastError:decision.status === 'completed' ? null : decision.reason} : {}),
        goalContinuationState:{ ...state, status:decision.status, reason:decision.reason } }
    })
    if (!applied) return record
    if (decision.action === 'wait') {
      const inboxStatus = decision.awaitingApproval ? 'waiting_approval' : 'running'
      return record.inboxStatus === inboxStatus ? record : patchRoutineHeartbeat(this.root, record.id, { inboxStatus })
    }
    return (await settleRoutineRun(this.root, record.id, { status: decision.status === 'completed' ? 'succeeded' : 'failed',
      resultText: decision.reason, ...(decision.status === 'completed' ? {} : { error: decision.reason }) })) ?? record
  }

  private async pauseAndFail(record: RoutineRunRecord, error: string): Promise<RoutineRunRecord> {
    const routine = await this.pauseOriginalPlan(record, error)
    const settled = await settleRoutineRun(this.root, record.id, { status: 'failed', error }) ?? record
    if (routine) await this.notifyOwner(settled)
    return settled
  }

  private async pauseOriginalPlan(record: RoutineRunRecord, error: string): Promise<Routine | null> {
    let applied = false
    const result = await updateRoutineFromCurrent(this.root,record.routineId,current => {
      if (!sameRoutineSessionTarget(current.executionTarget,record.heartbeat?.target) || !currentGoalModeOccurrence(current, record)) return
      // A pending receipt can still need review after sign-off. Preserve
      // the completion marker so a later reply cannot restart the plan.
      if (current.goalContinuationState?.status === 'completed') return
      applied = true
      return {enabled:false,lastError:error,runState:'failed',
        ...(current.goalContinuation ? {goalContinuationState:{
          ...(current.goalContinuationState ?? {turns:0,repeatedResults:0}),
          status:current.goalContinuationState?.status === 'exited' ? 'exited' : 'paused',reason:error
        }} : {}) }
    })
    return applied ? result : null
  }

  private async owner(record: RoutineRunRecord): Promise<Routine | undefined> {
    return (await listRoutines(this.root)).find(current => current.id === record.routineId &&
      sameRoutineSessionTarget(current.executionTarget, record.heartbeat?.target) && currentGoalModeOccurrence(current, record))
  }

  private async notifyOwner(record: RoutineRunRecord): Promise<void> {
    if (!this.runtime.notify) return
    const recipient = await this.owner(record)
    if (recipient) this.runtime.notify(recipient, record)
  }

  private serial<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const key = resolve(this.root) + '\0' + id
    const previous = queues.get(key) ?? Promise.resolve()
    const next = previous.then(operation, operation)
    queues.set(key, next)
    void next.finally(() => { if (queues.get(key) === next) queues.delete(key) }).catch(() => undefined)
    return next
  }
}
class RoutinePausedBeforeDispatch extends Error { constructor() { super('计划已暂停，本次补充尚未发送。') } }
class GoalContinuationDeferred extends Error { constructor(readonly decision: GoalContinuationDecision) { super(decision.reason) } }
function message(error: unknown): string { return error instanceof Error ? error.message : String(error) }
