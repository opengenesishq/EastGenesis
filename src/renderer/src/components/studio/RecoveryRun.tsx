import { useCallback, useEffect, useRef, useState } from 'react'
import { createRunDetailRoute } from '../../../../shared/run-detail-projection'
import { EGButton } from '../../design-system'
import { useStore } from '../../store'
import RunDetailPanel from './RunDetailPanel'
import { ownsExecution, readTaskExecution, recoverVerifiedRun, type TaskExecutionScope } from './task-execution'

export type RecoveryWorkItem = { projectId: string; goalId?: string; workItemId: string }

type Props = {
  item: RecoveryWorkItem
  zh: boolean
  busy: boolean
  setBusyId(id: string | null): void
  onBack(): void
}

export default function RecoveryRun({ item, zh, busy, setBusyId, onBack }: Props) {
  const [view, setView] = useState<Awaited<ReturnType<typeof readTaskExecution>>>()
  const [route, setRoute] = useState('')
  const [receipt, setReceipt] = useState<{ from: string; to: string; failed: boolean }>()
  const [error, setError] = useState('')
  const pending = useRef(false)
  const ticket = useRef(0)
  const back = useRef<HTMLButtonElement>(null)
  const binding: TaskExecutionScope = { workspaceId: item.projectId, workItemId: item.workItemId, goalId: item.goalId }
  const { ledger, runId } = view ?? {}
  const run = ledger?.runs.items.find(entry => entry.id === runId)
  const owner = run && { ...binding, id: run.sessionId }
  const available = useStore(state => !!owner && ownsExecution(state.sessions[owner.id]?.meta, owner))
  const refresh = useCallback(async () => {
    const key = ++ticket.current
    setError('')
    try {
      const current = await readTaskExecution({ workspaceId: item.projectId, workItemId: item.workItemId, goalId: item.goalId })
      if (key !== ticket.current) return
      setView(current)
      setReceipt(undefined)
      setRoute(old => current.runId ? (old.startsWith('run/' + encodeURIComponent(current.runId) + '/')
        ? old : createRunDetailRoute(current.runId)) : '')
    } catch (cause) {
      if (key === ticket.current) { setView(undefined); setError(message(cause)) }
    }
  }, [item])
  useEffect(() => {
    back.current?.focus()
    void refresh()
    return () => { ticket.current++ }
  }, [refresh])

  async function recover(id: string) {
    if (pending.current || !owner || id !== runId || busy) throw new Error(zh ? '请重新选择执行记录。' : 'Reopen this run.')
    const key = ticket.current
    pending.current = true
    setBusyId(id)
    try {
      await recoverVerifiedRun(owner, id, () => ticket.current === key && useStore.getState().showTaskRecovery)
      // A failed run can reopen under a new run ID. Keep the original failed
      // acceptance visible and pin any subsequent navigation to the new receipt.
      const latest = await readTaskExecution(owner)
      const restored = latest.ledger?.runs.items.find(entry => entry.id === latest.runId)
      const meta = useStore.getState().sessions[owner.id]?.meta
      if (ticket.current !== key || !restored || !run || restored.taskId !== run.taskId || !ownsExecution(meta, owner)) {
        throw new Error(zh ? '会话已恢复，执行记录已更新。请重新打开核对。' : 'Session reopened. Reopen the record to verify the new run.')
      }
      setReceipt({ from: id, to: restored.id, failed: meta?.status === 'error' || restored.status === 'failed' })
    } finally {
      pending.current = false
      setBusyId(null)
    }
  }

  async function openDelivery(project: string, workItem?: string) {
    if (!owner || pending.current || busy || project !== item.projectId || workItem !== item.workItemId) return
    const key = ticket.current
    pending.current = true
    setBusyId(owner.id)
    try {
      const latest = await readTaskExecution(owner)
      const state = useStore.getState()
      if (ticket.current !== key || !state.showTaskRecovery) return
      if (!latest.runId || latest.runId !== (receipt?.to ?? runId) || !ownsExecution(state.sessions[owner.id]?.meta, owner)) {
        throw new Error(zh ? '任务已变化，请刷新记录。' : 'The task changed. Refresh the run.')
      }
      state.selectSession(owner.id)
      state.setShowSettings(false)
      state.setShowTaskRecovery(false)
      state.setView('list')
      state.setStudioSurface('session')
      state.openPanel('result')
    } catch (cause) {
      if (key === ticket.current) setError(message(cause))
    } finally {
      pending.current = false
      setBusyId(null)
    }
  }

  return <section data-recovery-work-item={item.workItemId}>
    <EGButton ref={back} variant="ghost" size="sm" disabled={busy} onClick={onBack}>
      {zh ? '返回待处理项' : 'Back to pending items'}
    </EGButton>
    {error && <p role="alert">{error} <EGButton variant="secondary" size="sm" disabled={busy}
      onClick={() => void refresh()}>{zh ? '刷新' : 'Refresh'}</EGButton></p>}
    {!view && !error && <p role="status">{zh ? '正在读取执行记录…' : 'Reading execution records…'}</p>}
    {view && !runId && <p role="status">{zh ? '这项任务还没有执行记录。' : 'This task has no execution record.'}</p>}
    {receipt && <p role="status" data-recovery-source={receipt.from} data-recovery-current={receipt.to}>
      {receipt.failed
        ? (zh ? '原会话已打开，任务仍未成功。请核对原验收记录和当前连接。' : 'Session reopened. The task is still unsuccessful. Check acceptance and the connection.')
        : (zh ? '原会话已打开。下方保留恢复前的验收记录。' : 'Session reopened. The original acceptance is retained below.')}
    </p>}
    {route && ledger && owner && <RunDetailPanel route={route} onNavigate={setRoute}
      input={{ runs: ledger.runs.items, workItems: ledger.workItems.items, artifacts: ledger.artifacts.items,
        acceptances: ledger.acceptances.items, evidenceLinks: ledger.evidenceLinks.items, events: ledger.events.items }}
      onRecover={available || receipt ? undefined : recover} onRecoveryChanged={refresh}
      onOpenDelivery={available && !busy ? (project, workItem) => void openDelivery(project, workItem) : undefined} />}
  </section>
}

function message(cause: unknown): string { return cause instanceof Error ? cause.message : String(cause) }
