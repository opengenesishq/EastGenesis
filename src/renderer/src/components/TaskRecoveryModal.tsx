import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Ban, CircleAlert, CirclePause, Play, RotateCcw } from 'lucide-react'
import { EGButton, EGNotice } from '../design-system'
import { EGDialogHeader } from '../design-system/components/DialogHeader'
import { useKeyLayer } from '../hooks/use-focus-trap'
import './desktop-action-surfaces.css'
import type { LucideIcon } from 'lucide-react'
import type {
  EffectRecord,
  TaskDagFinalizationResolution,
  TaskDagFinalizationView,
  TaskSnapshotRecord,
  WorkItem,
  SupervisorRunRecord
} from '../../../shared/types'
import { useStore } from '../store'
import {
  modelAttemptMatchesSnapshot,
  ModelAttemptRecoveryPanel
} from './ModelAttemptRecoveryPanel'
import { isTaskSnapshotRecoverable, TaskRecoveryItem } from './TaskRecoveryItem'
import type { RecoveryWorkItem } from './studio/RecoveryRun'

const RecoveryRun = lazy(() => import('./studio/RecoveryRun'))

type SupervisorControlAction = 'pause' | 'cancel' | 'resume' | 'retry'

function useRecoveryAttentionRefresh(
  ready: boolean,
  showTaskRecovery: boolean,
  refreshWorkflowAttention: () => Promise<void>
): void {
  const initialHydrationOwnedByStore = useRef(true)
  useEffect(() => {
    if (!ready || !showTaskRecovery) return
    if (initialHydrationOwnedByStore.current) {
      initialHydrationOwnedByStore.current = false
      return
    }
    void refreshWorkflowAttention()
  }, [ready, refreshWorkflowAttention, showTaskRecovery])
}

export default function TaskRecoveryModal(): React.JSX.Element | null {
  const recovery = useTaskRecoveryView()
  if (!recovery.available || !recovery.show) return null
  return <TaskRecoveryDrawer recovery={recovery} />
}

function useTaskRecoveryView() {
  const ready = useStore((s) => s.ready)
  const sessions = useStore((s) => s.sessions)
  const snapshots = useStore((s) => s.taskSnapshots)
  const modelAttemptReconciliations = useStore((s) => s.modelAttemptReconciliations)
  const attentionWorkItems = useStore((s) => s.workflowAttentionWorkItems)
  const attentionSupervisorRuns = useStore((s) => s.workflowAttentionSupervisorRuns)
  const attentionLoading = useStore((s) => s.workflowAttentionLoading)
  const attentionError = useStore((s) => s.workflowAttentionError)
  const attentionActionError = useStore((s) => s.workflowAttentionActionError)
  const refreshWorkflowAttention = useStore((s) => s.refreshWorkflowAttention)
  const controlWorkflowSupervisorRun = useStore((s) => s.controlWorkflowSupervisorRun)
  const loading = useStore((s) => s.taskSnapshotsLoading)
  const error = useStore((s) => s.taskSnapshotsError)
  const language = useStore((s) => s.settings.language)
  const showTaskRecovery = useStore((s) => s.showTaskRecovery)
  const recoverTaskSnapshot = useStore((s) => s.recoverTaskSnapshot)
  const resolveTaskEffect = useStore((s) => s.resolveTaskEffect)
  const resolveTaskDagFinalization = useStore((s) => s.resolveTaskDagFinalization)
  const deleteTaskSnapshot = useStore((s) => s.deleteTaskSnapshot)
  const setShowTaskRecovery = useStore((s) => s.setShowTaskRecovery)
  const selectSession = useStore((s) => s.selectSession)
  const [busyId, setBusyId] = useState<string | null>(null)
  const activeIds = useMemo(() => new Set(Object.keys(sessions)), [sessions])
  const recoverable = snapshots.filter((snapshot) =>
    isTaskSnapshotRecoverable(snapshot, activeIds) ||
    modelAttemptReconciliations.some((item) => modelAttemptMatchesSnapshot(item, snapshot))
  )
  const permissionSessions = Object.values(sessions).filter((session) => session.pendingPermissions.length > 0)
  const attentionCount = attentionWorkItems.length + attentionSupervisorRuns.length + permissionSessions
    .reduce((total, session) => total + session.pendingPermissions.length, 0)

  useRecoveryAttentionRefresh(ready, showTaskRecovery, refreshWorkflowAttention)

  const recover = async (snapshot: TaskSnapshotRecord): Promise<void> => {
    setBusyId(snapshot.id)
    try {
      await recoverTaskSnapshot(snapshot.id)
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (snapshot: TaskSnapshotRecord): Promise<void> => {
    setBusyId(snapshot.id)
    try {
      await deleteTaskSnapshot(snapshot.id)
    } finally {
      setBusyId(null)
    }
  }

  const resolveEffect = async (
    snapshot: TaskSnapshotRecord,
    effect: EffectRecord,
    resolution: 'confirmed_applied' | 'confirmed_not_applied'
  ): Promise<void> => {
    setBusyId(effect.id)
    try {
      await resolveTaskEffect(snapshot.id, effect.id, effect.revision, resolution)
    } catch {
      // Store 保留并展示 IPC/CAS 错误；此处只消费事件处理 Promise。
    } finally {
      setBusyId(null)
    }
  }

  const resolveFinalization = async (
    finalization: TaskDagFinalizationView,
    resolution: TaskDagFinalizationResolution
  ): Promise<void> => {
    setBusyId(finalization.executionId)
    try {
      await resolveTaskDagFinalization(finalization.executionId, finalization.revision, resolution)
    } catch {
      // Store keeps the CAS/IPC error visible in the recovery modal.
    } finally {
      setBusyId(null)
    }
  }

  const controlSupervisorRun = async (
    run: SupervisorRunRecord,
    action: SupervisorControlAction
  ): Promise<void> => {
    setBusyId(`supervisor:${run.id}`)
    try {
      await controlWorkflowSupervisorRun(run, action)
    } catch {
      // The store retains the control failure for this drawer.
    } finally {
      setBusyId(null)
    }
  }

  const close = (): void => setShowTaskRecovery(false)
  const openSession = (sessionId: string): void => {
    selectSession(sessionId)
    close()
  }

  return {
    attentionCount,
    attentionActionError,
    attentionError,
    attentionLoading,
    attentionSupervisorRuns,
    attentionWorkItems,
    // An explicit open must remain visible even when every queue is empty.
    // Readiness still prevents rendering before the canonical store is ready.
    available: ready,
    busyId,
    close,
    controlSupervisorRun,
    error,
    language,
    loading,
    modelAttemptReconciliations,
    openSession,
    permissionSessions,
    recover,
    recoverable,
    remove,
    resolveEffect,
    resolveFinalization,
    setBusyId,
    show: showTaskRecovery,
    snapshots
  }
}

type TaskRecoveryView = ReturnType<typeof useTaskRecoveryView>

function TaskRecoveryDrawer({ recovery }: { recovery: TaskRecoveryView }): React.JSX.Element {
  const trigger = useRef<HTMLElement | null>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const [focused, setFocused] = useState(false)
  const [selected, setSelected] = useState<RecoveryWorkItem>()
  const rowTrigger = useRef<HTMLElement | null>(null)
  const review = (item: RecoveryWorkItem) => {
    rowTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSelected(item)
  }
  const back = () => {
    setSelected(undefined)
    window.requestAnimationFrame(() => {
      if (rowTrigger.current?.isConnected) rowTrigger.current.focus()
      else closeButton.current?.focus()
    })
  }
  useLayoutEffect(() => {
    if (document.activeElement === closeButton.current) return
    if (document.activeElement instanceof HTMLElement) trigger.current = document.activeElement
    closeButton.current?.focus({ preventScroll: true })
  }, [])
  const dismiss = (): void => {
    if (recovery.busyId !== null) return
    recovery.close()
    if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true })
  }
  // This is a non-modal drawer. Preserve normal Tab navigation into the workspace.
  useKeyLayer({ active: focused, onEsc: () => {
    if (recovery.busyId !== null) return
    if (selected) back()
    else dismiss()
  } })
  const labels = taskRecoveryLabels(recovery.language, {
    attention: recovery.attentionCount,
    attempts: recovery.modelAttemptReconciliations.length,
    snapshots: recovery.recoverable.length
  })
  const empty = recovery.attentionCount === 0 && recovery.modelAttemptReconciliations.length === 0 && recovery.recoverable.length === 0
  const settled = !recovery.loading && !recovery.attentionLoading
  const failed = Boolean(recovery.error || recovery.attentionError || recovery.attentionActionError)
  return (
    <aside
      className="task-recovery-drawer eg-dialog-frame no-drag"
      data-task-recovery-drawer="true"
      data-task-recovery-attention-count={recovery.attentionCount}
      data-task-recovery-snapshot-count={recovery.recoverable.length}
      data-task-recovery-model-attempt-count={recovery.modelAttemptReconciliations.length}
      role="dialog"
      aria-modal="false"
      aria-labelledby="task-recovery-title"
      onFocus={() => setFocused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
    >
      <EGDialogHeader
        className="task-recovery-drawer-header"
        titleId="task-recovery-title"
        title={labels.title}
        closeRef={closeButton}
        closeClassName="task-recovery-drawer-close"
        closeLabel={labels.close}
        disabled={recovery.busyId !== null}
        onClose={dismiss}
      />
      <div className="task-recovery-drawer-body eg-dialog__body">
        {selected && <Suspense fallback={<p role="status">{recovery.language === 'zh' ? '加载中…' : 'Loading…'}</p>}>
          <RecoveryRun item={selected} zh={recovery.language === 'zh'} onBack={back}
            busy={recovery.busyId !== null} setBusyId={recovery.setBusyId} />
        </Suspense>}
        <div hidden={!!selected}>
          <p className="task-recovery-subtitle">{labels.subtitle}</p>
          {[recovery.error, recovery.attentionError, recovery.attentionActionError].map((message, index) =>
            message && <EGNotice variant="error" role="alert" key={index} icon={<CircleAlert size={16} />}
              className="task-recovery-notice">{message}</EGNotice>
          )}
          {recovery.loading && <div className="task-recovery-meta">{recovery.language === 'zh' ? '正在刷新恢复候选...' : 'Refreshing recovery candidates...'}</div>}
          {recovery.attentionLoading && <div className="task-recovery-meta">{recovery.language === 'zh' ? '正在刷新工作流事项...' : 'Refreshing workflow attention...'}</div>}
          {empty && settled && !failed && <div className="task-recovery-attention" role="status" data-task-recovery-empty="true">
            <header><h3>{labels.emptyTitle}</h3></header>
            <p className="task-recovery-meta">{labels.emptyDescription}</p>
          </div>}

          <div className="task-recovery-list">
            <WorkflowAttentionPanel
              zh={recovery.language === 'zh'}
              workItems={recovery.attentionWorkItems}
              supervisorRuns={recovery.attentionSupervisorRuns}
              permissionSessions={recovery.permissionSessions}
              busyId={recovery.busyId}
              onControlSupervisorRun={recovery.controlSupervisorRun}
              onReview={review}
              onOpenSession={recovery.openSession}
            />
            <ModelAttemptRecoveryPanel
              zh={recovery.language === 'zh'}
              reconciliations={recovery.modelAttemptReconciliations}
              snapshots={recovery.snapshots}
              busyId={recovery.busyId}
              setBusyId={recovery.setBusyId}
            />
            {recovery.recoverable.map((snapshot) => (
              <TaskRecoveryItem
                zh={recovery.language === 'zh'}
                key={snapshot.id}
                snapshot={snapshot}
                modelAttemptBlocked={recovery.modelAttemptReconciliations.some((reconciliation) =>
                  modelAttemptMatchesSnapshot(reconciliation, snapshot)
                )}
                busyId={recovery.busyId}
                onRecover={recovery.recover}
                onRemove={recovery.remove}
                onResolveEffect={recovery.resolveEffect}
                onResolveFinalization={recovery.resolveFinalization}
              />
            ))}
          </div>
        </div>
      </div>

      <footer className="task-recovery-drawer-footer eg-dialog__foot">
        <EGButton
          variant="secondary"
          disabled={recovery.busyId !== null}
          onClick={dismiss}
        >
          {labels.later}
        </EGButton>
      </footer>
    </aside>
  )
}

function taskRecoveryLabels(
  language: string,
  counts: { attention: number; attempts: number; snapshots: number }
): { close: string; later: string; subtitle: string; title: string; emptyTitle: string; emptyDescription: string } {
  if (language === 'zh') {
    return {
      close: '关闭恢复中心',
      later: '稍后处理',
      emptyTitle: '当前没有待处理事项',
      emptyDescription: '没有待审批权限、需要对账的模型请求或可恢复的任务。出现需要处理的事项时会显示在这里。',
      subtitle: `检测到 ${counts.snapshots} 个任务快照、${counts.attempts} 个模型请求和 ${counts.attention} 个工作流事项。`,
      title: '恢复中心'
    }
  }
  return {
    close: 'Close Recovery Center',
    later: 'Review later',
    emptyTitle: 'No items need attention',
    emptyDescription: 'There are no pending permissions, model requests to reconcile, or recoverable tasks. Items that need review will appear here.',
    subtitle: [
      `${counts.snapshots} task snapshot${counts.snapshots === 1 ? '' : 's'}`,
      `${counts.attempts} model request${counts.attempts === 1 ? '' : 's'}`,
      `${counts.attention} workflow item${counts.attention === 1 ? '' : 's'}`
    ].join(' · '),
    title: 'Recovery Center'
  }
}

function WorkflowAttentionPanel({
  zh,
  workItems,
  supervisorRuns,
  permissionSessions,
  busyId,
  onControlSupervisorRun,
  onReview,
  onOpenSession
}: {
  zh: boolean
  workItems: readonly WorkItem[]
  supervisorRuns: readonly SupervisorRunRecord[]
  permissionSessions: Array<{ meta: { id: string; title?: string }; pendingPermissions: unknown[] }>
  busyId: string | null
  onControlSupervisorRun: (run: SupervisorRunRecord, action: SupervisorControlAction) => Promise<void>
  onReview: (item: RecoveryWorkItem) => void
  onOpenSession: (sessionId: string) => void
}): React.JSX.Element | null {
  if (workItems.length === 0 && supervisorRuns.length === 0 && permissionSessions.length === 0) return null
  return (
    <section className="task-recovery-attention" aria-labelledby="workflow-attention-title">
      <header><h3 id="workflow-attention-title">{zh ? '待处理工作流' : 'Workflows to review'}</h3></header>
      <div role="list">
        {permissionSessions.map((session) => (
          <div className="task-recovery-attention-row" role="listitem" key={`permission:${session.meta.id}`}>
            <span className="task-recovery-attention-state">{attentionStateLabel('waiting_approval', zh)}</span>
            <div><strong>{session.meta.title || session.meta.id}</strong><small>
              {zh ? `${session.pendingPermissions.length} 项权限请求` : `Permission requests: ${session.pendingPermissions.length}`}
            </small></div>
            <EGButton variant="secondary" size="sm" onClick={() => onOpenSession(session.meta.id)}>{zh ? '打开会话' : 'Open session'}</EGButton>
          </div>
        ))}
        {supervisorRuns.map((run) => (
          <div className="task-recovery-attention-row" role="listitem" key={`supervisor:${run.id}`}>
            <span className="task-recovery-attention-state">{attentionStateLabel(run.status, zh)}</span>
            <div>
              <strong>{run.workItemId}</strong>
              <small>{supervisorRunDetail(run, zh)}</small>
            </div>
            <div className="task-recovery-attention-actions">
              <SupervisorRunControls
                zh={zh}
                run={run}
                busy={busyId === `supervisor:${run.id}`}
                onControl={onControlSupervisorRun}
              />
              <EGButton variant="secondary" size="sm" disabled={busyId !== null}
                onClick={() => onReview({ projectId: run.projectId, workItemId: run.workItemId, goalId: run.goalId })}>
                {zh ? '执行记录' : 'Execution records'}
              </EGButton>
            </div>
          </div>
        ))}
        {workItems.map((item) => (
          <div className="task-recovery-attention-row" role="listitem" data-work-inbox-item={item.id} key={`work-item:${item.id}`}>
            <span className="task-recovery-attention-state">{attentionStateLabel(item.acceptance?.status === 'failed' ? 'acceptance_failed' : item.status, zh)}</span>
            <div><strong>{item.title}</strong><small>{item.description || item.id}</small></div>
            <EGButton variant="secondary" size="sm" disabled={busyId !== null} data-work-inbox-open-run
              onClick={() => onReview({ projectId: item.projectId, workItemId: item.id, goalId: item.goalId })}>
              {zh ? '执行记录' : 'Execution records'}
            </EGButton>
          </div>
        ))}
      </div>
    </section>
  )
}

function SupervisorRunControls({
  zh,
  run,
  busy,
  onControl
}: {
  zh: boolean
  run: SupervisorRunRecord
  busy: boolean
  onControl: (run: SupervisorRunRecord, action: SupervisorControlAction) => Promise<void>
}): React.JSX.Element | null {
  const controls = supervisorControlsFor(run, zh)
  if (controls.length === 0) return null
  return <div className="task-recovery-supervisor-controls" role="group"
    aria-label={zh ? `Supervisor 运行 ${run.id} 操作` : `Controls for supervisor run ${run.id}`}>
    {controls.map((control) => (
      <EGButton
        key={control.action}
        variant={control.action === 'retry' ? 'approve' : 'text'}
        size="sm"
        icon={<control.Icon size={14} />}
        disabled={busy}
        onClick={() => void onControl(run, control.action)}
        title={control.label}
        aria-label={control.label}
      />
    ))}
  </div>
}

function supervisorControlsFor(run: SupervisorRunRecord, zh: boolean): Array<{
  action: SupervisorControlAction
  label: string
  Icon: LucideIcon
}> {
  if (run.status === 'running' || run.status === 'waiting_approval') {
    return [
      { action: 'pause', label: zh ? '暂停运行' : 'Pause run', Icon: CirclePause },
      { action: 'cancel', label: zh ? '取消运行' : 'Cancel run', Icon: Ban }
    ]
  }
  if (run.status === 'queued' || run.status === 'paused' || run.status === 'blocked') {
    return [
      { action: 'resume', label: zh ? '恢复运行' : 'Resume run', Icon: Play },
      { action: 'cancel', label: zh ? '取消运行' : 'Cancel run', Icon: Ban }
    ]
  }
  if (run.status === 'failed') {
    return [{ action: 'retry', label: zh ? '授权重试' : 'Authorize retry', Icon: RotateCcw }]
  }
  return []
}

function supervisorRunDetail(run: SupervisorRunRecord, zh: boolean): string {
  const tokens = (run.usage?.input ?? 0) + (run.usage?.output ?? 0)
  const budget = run.budget?.maxTokens === undefined ? undefined : `${tokens}/${run.budget.maxTokens} tokens`
  const retry = `${run.retryCount}/${run.maxRetries} ${zh ? '次重试' : 'retries'}`
  return [run.error, budget, retry].filter((value): value is string => Boolean(value)).join(' · ') || `Supervisor Run ${run.id}`
}

function attentionStateLabel(status: string, zh: boolean): string {
  if (status === 'queued') return zh ? '待恢复' : 'Queued'
  if (status === 'paused') return zh ? '已暂停' : 'Paused'
  if (status === 'waiting_approval') return zh ? '待审批' : 'Awaiting approval'
  if (status === 'waiting_reconciliation') return zh ? '待对账' : 'To reconcile'
  if (status === 'verifying') return zh ? '待验收' : 'In review'
  if (status === 'acceptance_failed') return zh ? '验收失败' : 'Review failed'
  if (status === 'failed' || status === 'blocked') return zh ? '失败' : 'Failed'
  return zh ? '运行中' : 'Running'
}
