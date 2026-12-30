import type {
  TaskDagAutoMergeEntry,
  TaskDagAutoMergeRollback,
  TaskDagAutoMergeRollbackEntry,
  TaskDagAutoMergeVerification,
  TaskDagAutoMergeView
} from '../../shared/types'

export function summarizeDagMerge(
  entries: TaskDagAutoMergeEntry[],
  verification: TaskDagAutoMergeVerification,
  rollback: TaskDagAutoMergeRollback | undefined
): Pick<TaskDagAutoMergeView, 'status' | 'mergedCount' | 'blockedCount' | 'skippedCount' | 'summary' | 'error'> {
  const mergedCount = entries.filter((entry) => entry.status === 'merged').length
  const blockedCount = entries.filter((entry) => entry.status === 'blocked').length
  const skippedCount = entries.filter((entry) => entry.status === 'skipped').length
  const failedCount = entries.filter((entry) => entry.status === 'failed').length
  const rolledBackCount = entries.filter((entry) => entry.status === 'rolled-back').length
  const status = summarizeStatus({
    mergedCount,
    blockedCount,
    failedCount,
    rolledBackCount,
    verification,
    rollback
  })
  return {
    status, mergedCount, blockedCount, skippedCount,
    summary: rollback?.attempted
      ? summarizeDagRollback(entries, rollback.entries ?? [])
      : buildSummary(mergedCount, blockedCount, skippedCount, failedCount, verification),
    error: status === 'failed' ? firstError(entries, verification, rollback) : undefined
  }
}

/** The same task-level facts are used for immediate settlement and restart. */
export function summarizeDagRollback(
  entries: TaskDagAutoMergeEntry[],
  receipts: TaskDagAutoMergeRollbackEntry[]
): string {
  const attempted = new Set(receipts.map(receipt => receipt.taskId))
  const pending = (receipt: TaskDagAutoMergeRollbackEntry) => receipt.reconciliationRequired ||
    ['prepared', 'executing', 'waiting_reconciliation'].includes(receipt.effectStatus ?? '')
  const group = (label: string, rows: Array<{ taskId: string }>) => rows.length
    ? label + ' ' + rows.length + ' 项（' + rows.map(row => row.taskId.replace(/\s+/g, ' ').slice(0, 120)).join('、') + '）'
    : ''
  return [
    '自动合并验收失败',
    group('已回滚', entries.filter(entry => entry.status === 'rolled-back')),
    group('回滚待核对', receipts.filter(pending)),
    group('回滚失败', receipts.filter(receipt => receipt.status === 'failed' && !pending(receipt))),
    group('未尝试回滚', entries.filter(entry => entry.status === 'merged' && !attempted.has(entry.taskId))),
    group('跳过合并', entries.filter(entry => entry.status === 'skipped'))
  ].filter(Boolean).join(' / ')
}

function summarizeStatus(input: {
  mergedCount: number
  blockedCount: number
  failedCount: number
  rolledBackCount: number
  verification: TaskDagAutoMergeVerification
  rollback?: TaskDagAutoMergeView['rollback']
}): TaskDagAutoMergeView['status'] {
  if (input.rollback && !input.rollback.ok) return 'failed'
  if (input.rolledBackCount > 0) return 'rolled-back'
  if (input.failedCount > 0) return 'failed'
  if (input.blockedCount > 0) return input.mergedCount > 0 ? 'partial' : 'failed'
  if (input.verification.status === 'failed') return 'failed'
  return 'success'
}

function buildSummary(
  mergedCount: number,
  blockedCount: number,
  skippedCount: number,
  failedCount: number,
  verification: TaskDagAutoMergeVerification
): string {
  return [
    `自动合并: ${mergedCount} 已合并`,
    blockedCount > 0 ? `${blockedCount} 阻塞` : '',
    failedCount > 0 ? `${failedCount} 失败` : '',
    skippedCount > 0 ? `${skippedCount} 跳过` : '',
    `验收: ${verification.status}`
  ]
    .filter(Boolean)
    .join(' / ')
}

function firstError(
  entries: TaskDagAutoMergeEntry[],
  verification: TaskDagAutoMergeVerification,
  rollback?: TaskDagAutoMergeView['rollback']
): string | undefined {
  return entries.find((entry) => entry.error)?.error ?? verification.error ?? rollback?.error
}
