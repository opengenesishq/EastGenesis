import { EGButton } from '../design-system'
import type {
  TaskDagFinalizationResolution,
  TaskDagFinalizationView,
  TaskSnapshotRecord
} from '../../../shared/types'

interface TaskDagFinalizationRecoveryPanelProps {
  zh: boolean
  finalization: TaskDagFinalizationView
  disabled: boolean
  onResolve(
    finalization: TaskDagFinalizationView,
    resolution: TaskDagFinalizationResolution
  ): void | Promise<void>
}

interface ResolutionButtonProps {
  finalization: TaskDagFinalizationView
  resolution: TaskDagFinalizationResolution
  label: string
  disabled: boolean
  onResolve: TaskDagFinalizationRecoveryPanelProps['onResolve']
}

export function pendingDagFinalization(snapshot: TaskSnapshotRecord): TaskDagFinalizationView | undefined {
  return snapshot.dagExecutions
    .map((execution) => execution.finalization)
    .find((finalization) =>
      finalization?.phase === 'waiting_reconciliation' ||
      (finalization?.phase === 'summary_pending' && Boolean(finalization.error))
    )
}

export function TaskDagFinalizationRecoveryPanel({
  zh,
  finalization,
  disabled,
  onResolve
}: TaskDagFinalizationRecoveryPanelProps): React.JSX.Element {
  const verificationWaiting =
    finalization.phase === 'waiting_reconciliation' && finalization.error?.includes('验收命令')
  return (
    <div className="task-recovery-effects">
      <div className="task-recovery-effect-heading">{zh ? '任务图的最终结果待核对' : 'Review the final task graph result'}</div>
      <div className="task-recovery-effect-row">
        <div className="task-recovery-effect-copy">
          <strong>{finalization.phase === 'summary_pending'
            ? (zh ? '汇总待投递' : 'Summary pending')
            : (zh ? '待核对' : 'Needs review')}</strong>
          <span>{finalization.executionId}</span>
          <small>{finalization.error || (zh ? '正在等待最终处理结果。' : 'Waiting for the final outcome.')}</small>
        </div>
        <div className="task-recovery-effect-actions">
          {verificationWaiting && (
            <>
              <ResolutionButton
                {...{ finalization, disabled, onResolve }}
                resolution="verification_passed"
                label={zh ? '确认验收通过' : 'Confirm verification passed'}
              />
              <ResolutionButton
                {...{ finalization, disabled, onResolve }}
                resolution="verification_failed"
                label={zh ? '确认验收失败' : 'Confirm verification failed'}
              />
              <ResolutionButton
                {...{ finalization, disabled, onResolve }}
                resolution="verification_not_started"
                label={zh ? '确认未启动' : 'Confirm not started'}
              />
            </>
          )}
          {finalization.phase === 'summary_pending' && (
            <ResolutionButton
              {...{ finalization, disabled, onResolve }}
              resolution="summary_not_delivered"
              label={zh ? '确认未投递并重试' : 'Confirm not delivered and retry'}
            />
          )}
          {finalization.phase === 'waiting_reconciliation' && (
            <ResolutionButton
              {...{ finalization, disabled, onResolve }}
              resolution="finalization_abandoned"
              label={zh ? '停止自动处理并汇总' : 'Stop automatic processing and summarize'}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function ResolutionButton({
  finalization,
  resolution,
  label,
  disabled,
  onResolve
}: ResolutionButtonProps): React.JSX.Element {
  return (
    <EGButton variant="ghost" size="sm"
      disabled={disabled}
      onClick={() => void onResolve(finalization, resolution)}
    >
      {label}
    </EGButton>
  )
}
