import { EGButton } from '../design-system'
import { useMemo } from 'react'
import type {
  ModelAttemptReconciliationResolution,
  ModelAttemptReconciliationView
} from '../../../shared/model-attempt-types'
import type { TaskSnapshotRecord } from '../../../shared/types'
import { useStore } from '../store'
import { recoveryTime } from './task-recovery-labels'

type ModelAttemptResolver = (view: ModelAttemptReconciliationView, resolution: ModelAttemptReconciliationResolution) => void | Promise<void>

interface ModelAttemptRecoveryPanelProps {
  zh: boolean
  reconciliations: ModelAttemptReconciliationView[]
  snapshots: TaskSnapshotRecord[]
  busyId: string | null
  setBusyId(value: string | null): void
}

export function ModelAttemptRecoveryPanel({
  zh,
  reconciliations,
  snapshots,
  busyId,
  setBusyId
}: ModelAttemptRecoveryPanelProps): React.JSX.Element | null {
  const resolveModelAttemptReconciliation = useStore(
    (state) => state.resolveModelAttemptReconciliation
  )
  const retryableAttemptIds = useMemo(
    () => new Set(
      reconciliations
        .filter((reconciliation) =>
          snapshots.some((snapshot) => modelAttemptMatchesSnapshot(reconciliation, snapshot))
        )
        .map((reconciliation) => reconciliation.attempt.id)
    ),
    [reconciliations, snapshots]
  )
  if (reconciliations.length === 0) return null
  const disabled = busyId !== null

  const resolve = async (
    reconciliation: ModelAttemptReconciliationView,
    resolution: ModelAttemptReconciliationResolution
  ): Promise<void> => {
    setBusyId(reconciliation.attempt.id)
    try {
      await resolveModelAttemptReconciliation(
        reconciliation.attempt.id,
        reconciliation.attempt.revision,
        resolution
      )
    } catch {
      // Store refreshes both recovery lists and keeps the original CAS/IPC error visible.
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="model-attempt-recovery-panel" aria-label={zh ? '模型请求恢复' : 'Model request recovery'}>
      <div className="model-attempt-recovery-heading">
        {zh ? '模型请求结果未知' : 'Model requests with unknown outcomes'} ({reconciliations.length})
      </div>
      <div className="task-recovery-meta model-attempt-recovery-warning">
        {zh ? '应用退出前未收到可验证的服务商结果，已禁止自动重放。' :
          'The app closed without a verified provider response. Automatic replay is blocked.'}
      </div>
      {reconciliations.map((reconciliation) => (
        <ModelAttemptRecoveryItem
          zh={zh}
          key={reconciliation.attempt.id}
          reconciliation={reconciliation}
          retryAvailable={!reconciliation.interruptedRevision && retryableAttemptIds.has(reconciliation.attempt.id)}
          disabled={disabled}
          onResolve={resolve}
        />
      ))}
    </section>
  )
}

function ModelAttemptRecoveryItem({
  zh,
  reconciliation,
  retryAvailable,
  disabled,
  onResolve
}: {
  zh: boolean
  reconciliation: ModelAttemptReconciliationView
  retryAvailable: boolean
  disabled: boolean
  onResolve: ModelAttemptResolver
}): React.JSX.Element {
  const { attempt, requestId, runId, sessionId } = reconciliation
  return (
    <div className="task-recovery-row model-attempt-recovery-row">
      <div className="task-recovery-main">
        <div className="task-recovery-title">{attempt.providerId} / {attempt.model}</div>
        <div className="task-recovery-meta">
          {zh ? '会话' : 'Session'} {sessionId} · {zh ? '请求' : 'Request'} {requestId} · {zh ? '运行' : 'Run'} {runId}
        </div>
        <div className="task-recovery-meta">
          {attempt.routeReason} · {recoveryTime(attempt.startedAt, zh)} · {zh ? '修订' : 'revision'} {attempt.revision}
        </div>
        {reconciliation.interruptedRevision && (
          <div className="task-recovery-meta model-attempt-recovery-unavailable">
            {zh ? '已恢复原对话。取消后可继续提问，改稿仍可取回。取消不会撤销服务商可能已收取的费用。' :
              'The original conversation is restored. Cancel to continue with your draft available. Any fees already charged will remain.'}
          </div>
        )}
        {!retryAvailable && !reconciliation.interruptedRevision && (
          <div className="task-recovery-meta model-attempt-recovery-unavailable">
            {zh ? '缺少可恢复任务快照，无法安全重放。只能取消本次请求。' :
              'No recoverable task snapshot is available. You can only cancel this request.'}
          </div>
        )}
      </div>
      <div className="task-recovery-actions">
        <EGButton variant="approve" size="sm"
          disabled={disabled || !retryAvailable}
          onClick={() => void onResolve(reconciliation, 'retry_authorized')}
        >
          {zh ? '授权重试' : 'Authorize retry'}
        </EGButton>
        <EGButton variant="ghost" size="sm"
          disabled={disabled}
          onClick={() => void onResolve(reconciliation, 'cancelled_by_user')}
        >
          {zh ? '取消本次请求' : 'Cancel this request'}
        </EGButton>
      </div>
    </div>
  )
}

export function modelAttemptMatchesSnapshot(
  reconciliation: ModelAttemptReconciliationView,
  snapshot: TaskSnapshotRecord
): boolean {
  return snapshot.run
    ? snapshot.run.id === reconciliation.runId
    : snapshot.sessionId === reconciliation.sessionId
}
