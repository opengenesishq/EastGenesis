import {
  executeTaskDagAutoMergePatchEffect,
  replayTaskDagAutoMergePatchEffect,
  taskDagAutoMergePatchOperationId
} from '../ipc/worktree-operation-handlers'
import { executeInteractiveOperationEffect } from '../task/operation-effect-gateway'
import { effectRecordIntegrityMatches } from '../task/effect-record-integrity'
import { transitionTaskDagFinalization } from '../agent/dag-finalization'
import { summarizeDagRollback } from './auto-merge-receipts'
import {
  runTaskDagAutoMerge,
  type TaskDagAutoMergeProgress
} from './auto-merger'
import type {
  EffectRecord,
  EffectStatus,
  TaskDagAutoMergeRollbackEntry,
  TaskDagAutoMergeView,
  TaskDagExecutionView,
  TaskDagFinalizationRecord
} from '../../shared/types'

export interface DagFinalizationAutoMergeAdapter {
  current(record: TaskDagFinalizationRecord): TaskDagFinalizationRecord
  persist(record: TaskDagFinalizationRecord, expectedRevision: number): Promise<TaskDagFinalizationRecord>
  emitRecoveryBlock(record: TaskDagFinalizationRecord): void
  projectIdForSession(sessionId: string): string | undefined
}

interface AutoMergeAttempt {
  record: TaskDagFinalizationRecord
  autoMerge?: TaskDagAutoMergeView
  waiting: boolean
}

interface RollbackPlanAttempt {
  entry: TaskDagAutoMergeRollbackEntry
  confirmed: boolean
  needsReconciliation: boolean
}

/** A notification identifies a possible resolution. It cannot override a later
 * reconciliation conflict or grant a fresh attempt for an abandoned effect. */
export async function canResumeDagPatchOperation(
  record: TaskDagFinalizationRecord, operationId: string, effect: EffectRecord
): Promise<boolean> {
  const target = effect.target
  if (effect.runId !== 'operation:' + operationId || effect.sessionId !== effect.runId ||
      target.kind !== 'worktree_patch_apply' || !effectRecordIntegrityMatches(effect)) return false
  const retry = effect.status === 'abandoned' && effect.evidence.some(item =>
    item.kind === 'retry_authorized' && item.generation === effect.generation)
  if (!retry && effect.status !== 'confirmed') return false
  if (!record.rollbackOperationIds.includes(operationId)) {
    // Forward execution already replays the exact receipt through the normal merge path.
    const entry = record.autoMergeResult?.entries.find(row => row.operationId === operationId)
    const session = record.mergeSessions.find(row => row.sessionId === entry?.sessionId)
    return (target.mode ?? 'apply') === 'apply' && target.patchSha256 === entry?.patchSha256 &&
      target.repoRoot === session?.repoRoot && target.worktreePath === session.worktreePath &&
      target.baseSha === session.baseSha
  }
  const plan = record.rollbackPatches?.find(row =>
    taskDagAutoMergePatchOperationId({ ...row, direction: 'reverse' }) === operationId)
  if (!plan || plan.executionId !== record.executionId || target.mode !== 'reverse') return false
  const replay = await replayTaskDagAutoMergePatchEffect({ ...plan, direction: 'reverse' })
  if (!replay) return retry
  return replay.ok && replay.applied && replay.effectStatus === 'confirmed' &&
    replay.operationId === operationId && !replay.reconciliationRequired
}

export async function applyTaskDagAutoMerge(
  record: TaskDagFinalizationRecord,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<TaskDagFinalizationRecord> {
  const execution = record.terminalExecution
  if (!record.autoMergeOptions?.enabled) return settleDisabledAutoMerge(record, adapter)

  const attempt = execution.status === 'success'
    ? await runAutoMergeAttempt(record, adapter)
    : {
        record,
        autoMerge: skippedTaskDagAutoMerge('DAG 存在失败任务,自动合并已跳过。'),
        waiting: false
      }
  if (attempt.waiting) return attempt.record
  return settleAutoMergeResult(attempt.record, execution, attempt.autoMerge!, adapter)
}

export async function resumeTaskDagRollback(
  initial: TaskDagFinalizationRecord,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<TaskDagFinalizationRecord> {
  let record = adapter.current(initial)
  const plans = record.rollbackPatches ?? []
  if (plans.length === 0 || !record.autoMergeResult) {
    return waitForReconciliation(
      record,
      'DAG autoMerge 回滚已启动，但缺少冻结的反向 patch 计划；已禁止自动重跑。',
      adapter
    )
  }

  const initialAutoMerge = record.autoMergeResult
  let entries = [...(initialAutoMerge.rollback?.entries ?? [])]
  for (const plan of plans) {
    const operationId = taskDagAutoMergePatchOperationId({ ...plan, direction: 'reverse' })
    const prior = entries.find(entry => entry.operationId === operationId || entry.taskId === plan.taskId)
    // A crash can leave the progress record just before the waiting barrier. Its
    // conflict still needs resolution even if the original effect can no longer be read.
    if (prior && (prior.taskId !== plan.taskId || prior.operationId !== operationId ||
      prior.reconciliationRequired || (prior.effectStatus === 'confirmed' && !isConfirmedRollback(prior)))) {
      return waitForReconciliation(record, prior.error ?? '反向补丁与已保存的回执不一致，请先核对。', adapter)
    }
    const settled = settledRollbackEntry(entries, operationId)
    if (isConfirmedRollback(settled)) continue
    if (settled && settled.effectStatus !== 'confirmed') {
      return settleRollback(record, entries, false, adapter, settled.error)
    }

    const attempt = await executeRollbackPlan(plan, operationId, adapter)
    const entry = attempt.entry
    entries = replaceRollbackEntry(entries, operationId, entry)
    record = await persistRollbackProgress(record, initialAutoMerge, entries, plans, adapter)
    if (attempt.needsReconciliation) {
      return waitForReconciliation(
        record,
        entry.error ?? `Rollback Effect ${operationId} 尚未唯一收敛。`,
        adapter
      )
    }
    if (!attempt.confirmed) return settleRollback(record, entries, false, adapter, entry.error)
  }
  return settleRollback(record, entries, true, adapter)
}

export function projectUserConfirmedVerification(
  record: TaskDagFinalizationRecord,
  passed: boolean
): TaskDagAutoMergeView {
  const base = record.autoMergeResult
  if (!base) throw new Error('DAG verification 处置缺少已持久化的 forward merge receipts')
  const verification = {
    status: passed ? 'passed' as const : 'failed' as const,
    ...(record.verification.command ? { command: record.verification.command } : {}),
    ...(base.repoRoot ? { cwd: base.repoRoot } : {}),
    output: passed ? '用户确认验收命令已通过' : '用户确认验收命令已失败'
  }
  return {
    ...base,
    status: passed ? 'success' : 'running',
    ...(passed ? { completedAt: Date.now() } : {}),
    verification,
    summary: passed
      ? `自动合并: ${base.mergedCount} 已合并 / 验收: passed (manual)`
      : `自动合并: ${base.mergedCount} 已合并 / 验收: failed (manual)`
  }
}

export function skippedTaskDagAutoMerge(error: string): TaskDagAutoMergeView {
  const now = Date.now()
  return {
    enabled: true,
    status: 'failed',
    startedAt: now,
    completedAt: now,
    entries: [],
    mergedCount: 0,
    blockedCount: 0,
    skippedCount: 0,
    verification: { status: 'not-run', error },
    summary: error,
    error
  }
}

export function taskDagAutoMergeReconciliationError(
  autoMerge: TaskDagAutoMergeView
): string | undefined {
  return patchReceiptError(autoMerge) ?? rollbackReceiptError(autoMerge)
}

function settleDisabledAutoMerge(
  record: TaskDagFinalizationRecord,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<TaskDagFinalizationRecord> {
  const settled = transitionTaskDagFinalization(record, 'merge_settled', {
    terminalExecution: record.terminalExecution,
    verification: { status: 'settled', result: { status: 'not-run', error: 'DAG autoMerge 未启用' } },
    error: undefined
  })
  return adapter.persist(settled, settled.revision - 1)
}

async function runAutoMergeAttempt(
  initial: TaskDagFinalizationRecord,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<AutoMergeAttempt> {
  const execution = initial.terminalExecution
  let record = initial
  try {
    const autoMerge = await runTaskDagAutoMerge({
      execution,
      sessions: initial.mergeSessions,
      previous: initial.autoMergeResult,
      verificationCommand: initial.autoMergeOptions?.verificationCommand,
      replayPatch: async (input) => {
        const prior = initial.autoMergeResult?.entries.find(row => row.taskId === input.taskId)
        if (prior?.operationId && prior.operationId !== taskDagAutoMergePatchOperationId(input)) {
          return { ok: false, operationId: prior.operationId, reconciliationRequired: true, error: '补丁操作身份不一致，未自动重试。' }
        }
        return replayTaskDagAutoMergePatchEffect({
          ...input,
          projectId: adapter.projectIdForSession(input.sourceSessionId)
        })
      },
      applyPatch: (input) => executeTaskDagAutoMergePatchEffect(
        { ...input, projectId: adapter.projectIdForSession(input.sourceSessionId) },
        executeInteractiveOperationEffect
      ),
      rollbackPatch: (input) => executeTaskDagAutoMergePatchEffect(
        {
          ...input,
          direction: 'reverse',
          projectId: adapter.projectIdForSession(input.sourceSessionId)
        },
        executeInteractiveOperationEffect
      ),
      onVerificationStart: async (command, startedAt, progress) => {
        record = await persistAutoMergeProgress(
          record,
          execution,
          progress,
          'verifying',
          { status: 'started', ...(command ? { command } : {}), startedAt },
          adapter
        )
      },
      onRollbackStart: async (progress) => {
        record = await persistAutoMergeProgress(
          record,
          execution,
          progress,
          'rollback_pending',
          { status: 'settled', result: progress.autoMerge.verification },
          adapter
        )
      }
    })
    return { record, autoMerge, waiting: false }
  } catch (error) {
    return handleAutoMergeInterruption(record, error, adapter)
  }
}

async function persistAutoMergeProgress(
  fallback: TaskDagFinalizationRecord,
  execution: TaskDagExecutionView,
  progress: TaskDagAutoMergeProgress,
  phase: 'verifying' | 'rollback_pending',
  verification: TaskDagFinalizationRecord['verification'],
  adapter: DagFinalizationAutoMergeAdapter
): Promise<TaskDagFinalizationRecord> {
  const current = adapter.current(fallback)
  const rollbackPatches = [...progress.appliedPatches].reverse()
  const transitioned = transitionTaskDagFinalization(current, phase, {
    autoMergeResult: progress.autoMerge,
    terminalExecution: { ...execution, autoMerge: progress.autoMerge },
    patchOperationIds: operationIds(progress.autoMerge.entries),
    rollbackOperationIds: rollbackPatches.map((input) =>
      taskDagAutoMergePatchOperationId({ ...input, direction: 'reverse' })
    ),
    rollbackPatches,
    verification,
    error: undefined
  })
  return adapter.persist(transitioned, transitioned.revision - 1)
}

async function handleAutoMergeInterruption(
  fallback: TaskDagFinalizationRecord,
  error: unknown,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<AutoMergeAttempt> {
  const current = adapter.current(fallback)
  const message = error instanceof Error ? error.message : String(error)
  if (current.phase === 'verifying' || current.phase === 'rollback_pending') {
    const record = await waitForReconciliation(
      current,
      `DAG autoMerge ${current.phase} 阶段中断:${message}`,
      adapter
    )
    return { record, waiting: true }
  }
  if (current.phase === 'merging') throw error
  return {
    record: current,
    autoMerge: skippedTaskDagAutoMerge(`DAG 自动合并异常:${message}`),
    waiting: false
  }
}

async function settleAutoMergeResult(
  fallback: TaskDagFinalizationRecord,
  execution: TaskDagExecutionView,
  autoMerge: TaskDagAutoMergeView,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<TaskDagFinalizationRecord> {
  const current = adapter.current(fallback)
  const patchOperationIds = operationIds(autoMerge.entries)
  const rollbackOperationIds = operationIds(autoMerge.rollback?.entries ?? [])
  const reconciliationError = taskDagAutoMergeReconciliationError(autoMerge)
  const phase = reconciliationError ? 'waiting_reconciliation' : 'merge_settled'
  const next = transitionTaskDagFinalization(current, phase, {
    autoMergeResult: autoMerge,
    terminalExecution: { ...execution, autoMerge },
    patchOperationIds,
    rollbackOperationIds,
    verification: { status: 'settled', result: autoMerge.verification },
    error: reconciliationError
  })
  const persisted = await adapter.persist(next, next.revision - 1)
  if (reconciliationError) adapter.emitRecoveryBlock(persisted)
  return persisted
}

async function executeRollbackPlan(
  plan: NonNullable<TaskDagFinalizationRecord['rollbackPatches']>[number],
  operationId: string,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<RollbackPlanAttempt> {
  const result = await executeTaskDagAutoMergePatchEffect(
    {
      ...plan,
      direction: 'reverse',
      projectId: adapter.projectIdForSession(plan.sourceSessionId)
    },
    executeInteractiveOperationEffect
  )
  const confirmed = result.ok && result.applied && result.effectStatus === 'confirmed' &&
    result.operationId === operationId && !result.reconciliationRequired
  const needsReconciliation = Boolean(result.reconciliationRequired) ||
    result.operationId !== operationId || isUnresolvedEffectStatus(result.effectStatus) ||
    (result.effectStatus === 'confirmed' && !confirmed)
  const error = 'error' in result
    ? result.error
    : `Rollback Effect 未确认:${result.effectStatus ?? 'missing'}`
  return {
    confirmed,
    needsReconciliation,
    entry: {
      taskId: plan.taskId,
      status: confirmed ? 'rolled-back' : 'failed',
      effectStatus: result.effectStatus,
      operationId: result.operationId ?? operationId,
      reconciliationRequired: needsReconciliation || undefined,
      ...(!confirmed ? { error } : {})
    }
  }
}

function persistRollbackProgress(
  record: TaskDagFinalizationRecord,
  base: TaskDagAutoMergeView,
  entries: TaskDagAutoMergeRollbackEntry[],
  plans: NonNullable<TaskDagFinalizationRecord['rollbackPatches']>,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<TaskDagFinalizationRecord> {
  const progress = projectDagRollbackAutoMerge(base, entries, 'running')
  const progressed = transitionTaskDagFinalization(record, 'rollback_pending', {
    autoMergeResult: progress,
    terminalExecution: { ...record.terminalExecution, autoMerge: progress },
    rollbackOperationIds: plans.map((plan) =>
      taskDagAutoMergePatchOperationId({ ...plan, direction: 'reverse' })
    ),
    rollbackPatches: plans,
    error: undefined
  })
  return adapter.persist(progressed, progressed.revision - 1)
}

function settleRollback(
  record: TaskDagFinalizationRecord,
  entries: TaskDagAutoMergeRollbackEntry[],
  ok: boolean,
  adapter: DagFinalizationAutoMergeAdapter,
  error?: string
): Promise<TaskDagFinalizationRecord> {
  const base = record.autoMergeResult
  if (!base) throw new Error('DAG rollback settlement 缺少 autoMergeResult')
  const autoMerge = projectDagRollbackAutoMerge(base, entries, ok ? 'settled' : 'failed', error)
  const settled = transitionTaskDagFinalization(record, 'merge_settled', {
    autoMergeResult: autoMerge,
    terminalExecution: { ...record.terminalExecution, autoMerge },
    verification: { status: 'settled', result: autoMerge.verification },
    error: undefined
  })
  return adapter.persist(settled, settled.revision - 1)
}

function projectDagRollbackAutoMerge(
  base: TaskDagAutoMergeView,
  rollbackEntries: TaskDagAutoMergeRollbackEntry[],
  state: 'running' | 'settled' | 'failed',
  error?: string
): TaskDagAutoMergeView {
  const rolledBackTaskIds = new Set(
    rollbackEntries.filter(isConfirmedRollback).map((entry) => entry.taskId)
  )
  const entries = base.entries.map((entry) =>
    entry.status === 'merged' && rolledBackTaskIds.has(entry.taskId)
      ? { ...entry, status: 'rolled-back' as const }
      : entry
  )
  const rollbackOk = state === 'settled' && rollbackEntries.every(isConfirmedRollback)
  return {
    ...base,
    status: state === 'running' ? 'running' : rollbackOk ? 'rolled-back' : 'failed',
    ...(state === 'running' ? {} : { completedAt: Date.now() }),
    entries,
    mergedCount: entries.filter((entry) => entry.status === 'merged').length,
    blockedCount: entries.filter((entry) => entry.status === 'blocked').length,
    skippedCount: entries.filter((entry) => entry.status === 'skipped').length,
    rollback: {
      attempted: true,
      ok: rollbackOk,
      entries: rollbackEntries.map((entry) => ({ ...entry })),
      ...(rollbackOk ? {} : { error: error ?? 'DAG autoMerge 回滚未完全成功' })
    },
    summary: summarizeDagRollback(entries, rollbackEntries),
    ...(rollbackOk
      ? { error: undefined }
      : state === 'running'
        ? {}
        : { error: error ?? 'DAG autoMerge 回滚未完全成功' })
  }
}

async function waitForReconciliation(
  record: TaskDagFinalizationRecord,
  error: string,
  adapter: DagFinalizationAutoMergeAdapter
): Promise<TaskDagFinalizationRecord> {
  const waiting = transitionTaskDagFinalization(record, 'waiting_reconciliation', { error })
  const persisted = await adapter.persist(waiting, waiting.revision - 1)
  adapter.emitRecoveryBlock(persisted)
  return persisted
}

function settledRollbackEntry(
  entries: TaskDagAutoMergeRollbackEntry[],
  operationId: string
): TaskDagAutoMergeRollbackEntry | undefined {
  return entries.find((entry) =>
    entry.operationId === operationId && isSettledEffectStatus(entry.effectStatus)
  )
}

function isSettledEffectStatus(status: EffectStatus | undefined): boolean {
  return status === 'confirmed' || status === 'failed' || status === 'abandoned'
}

function isConfirmedRollback(entry: TaskDagAutoMergeRollbackEntry | undefined): boolean {
  return Boolean(
    entry?.status === 'rolled-back' &&
    entry.effectStatus === 'confirmed' &&
    !entry.reconciliationRequired
  )
}

function replaceRollbackEntry(
  entries: TaskDagAutoMergeRollbackEntry[],
  operationId: string,
  entry: TaskDagAutoMergeRollbackEntry
): TaskDagAutoMergeRollbackEntry[] {
  return [...entries.filter((candidate) => candidate.operationId !== operationId), entry]
}

function operationIds(entries: ReadonlyArray<{ operationId?: string }>): string[] {
  return entries.map((entry) => entry.operationId).filter((id): id is string => Boolean(id))
}

function isUnresolvedEffectStatus(status: EffectStatus | undefined): boolean {
  return status === undefined ||
    status === 'prepared' ||
    status === 'executing' ||
    status === 'waiting_reconciliation'
}

function patchReceiptError(autoMerge: TaskDagAutoMergeView): string | undefined {
  const missing = autoMerge.entries.find((entry) =>
    (entry.status === 'merged' || entry.status === 'rolled-back') &&
    (!entry.operationId || entry.effectStatus !== 'confirmed')
  )
  if (missing) return `DAG patch 缺少 confirmed operation receipt:${missing.taskId}`
  const inconsistent = autoMerge.entries.find((entry) => entry.reconciliationRequired)
  if (inconsistent) return `DAG 任务 ${inconsistent.taskId} 的工作树或补丁回执与原操作不一致，已暂停自动写入。`
  const unresolved = autoMerge.entries.find((entry) =>
    entry.status === 'failed' && Boolean(entry.patchSha256) && isUnresolvedEffectStatus(entry.effectStatus)
  )
  return unresolved
    ? `DAG patch Effect 尚未唯一收敛:${unresolved.taskId}/${unresolved.effectStatus ?? 'missing'}`
    : undefined
}

function rollbackReceiptError(autoMerge: TaskDagAutoMergeView): string | undefined {
  const entries = autoMerge.rollback?.entries ?? []
  const unresolved = entries.find((entry) =>
    entry.status === 'failed' && isUnresolvedEffectStatus(entry.effectStatus)
  )
  if (unresolved) {
    return `DAG rollback Effect 尚未唯一收敛:${unresolved.taskId}/${unresolved.effectStatus ?? 'missing'}`
  }
  const inconsistent = entries.find((entry) => entry.reconciliationRequired)
  if (inconsistent) return `DAG rollback receipt 与当前目标对账不一致:${inconsistent.taskId}`
  const missing = entries.find((entry) =>
    entry.status === 'rolled-back' && (!entry.operationId || entry.effectStatus !== 'confirmed')
  )
  if (missing) return `DAG rollback 缺少 confirmed operation receipt:${missing.taskId}`
  return autoMerge.rollback?.attempted && !autoMerge.rollback.ok && entries.length === 0
    ? 'DAG rollback 已启动但没有可验证的逐项 receipt。'
    : undefined
}
