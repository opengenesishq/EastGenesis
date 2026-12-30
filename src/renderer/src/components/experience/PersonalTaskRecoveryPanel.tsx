import { EGButton } from '../../design-system'
import { useStore } from '../../store'
import './personal-task-recovery.css'
import { useEffect, useRef, useState } from 'react'
import type { PersonalTaskSubmissionRecovery } from '../../lib/personal-task-submission'
import { openPersonalTaskReceipt, personalTaskReceiptMessage, welcomePersonalTaskClient, WELCOME_PERSONAL_SUBMISSION_KEY } from './welcome-personal-task'

/** Recovery is read-only until the user chooses an exact pending submission to retry. */
export default function PersonalTaskRecoveryPanel({ refreshKey, storageKey = WELCOME_PERSONAL_SUBMISSION_KEY, captureOrigin }: {
  refreshKey?: boolean; storageKey?: string; captureOrigin: () => () => boolean
}): React.JSX.Element | null {
  const providersLoaded = useStore((state) => state.providersLoaded)
  const [records, setRecords] = useState<PersonalTaskSubmissionRecovery[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)
  const refresh = async (): Promise<void> => {
    const ticket = ++sequence.current
    try {
      const recovered = await welcomePersonalTaskClient(storageKey).recover()
      if (ticket !== sequence.current) return
      setRecords(recovered); setError('')
    }
    catch (cause) { if (ticket === sequence.current) setError(cause instanceof Error ? cause.message : String(cause)) }
  }
  useEffect(() => {
    if (!refreshKey && providersLoaded) void refresh()
    return () => { sequence.current++ }
  }, [refreshKey, storageKey, providersLoaded])
  const act = async (record: PersonalTaskSubmissionRecovery): Promise<void> => {
    if (busy || refreshKey) return
    const isCurrent = captureOrigin()
    sequence.current++
    setBusy(true); setError('')
    try {
      const receipt = record.receipt?.status === 'submitted' || record.receipt?.status === 'planned' ? record.receipt :
        (await welcomePersonalTaskClient(storageKey).retry(record.draft.clientRequestId)).receipt
      setRecords((current) => current.map((item) => item.draft.clientRequestId === record.draft.clientRequestId ? { ...item, receipt } : item))
      if (receipt.status === 'submitted' || receipt.status === 'planned') {
        await openPersonalTaskReceipt(receipt, isCurrent, record.draft.input, storageKey)
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  if (!records.length && !error) return null
  return <section className="personal-task-recovery" data-personal-task-recovery aria-label="待确认的任务提交">
    <strong>任务提交回执</strong>
    <EGButton variant="secondary" size="sm" type="button" disabled={busy || refreshKey} onClick={() => void refresh()}>查询回执</EGButton>
    {records.map((record) => <div key={record.draft.clientRequestId} data-personal-task-request={record.draft.clientRequestId}>
      <p>{record.draft.input.text.slice(0, 120)}</p>
      <small>{record.receipt ? personalTaskReceiptMessage(record.receipt) : record.error ?? '尚未找到回执；可以重试原提交。'}</small>
      {record.receipt?.status !== 'needs_reconciliation' && <EGButton variant="secondary" size="sm" type="button" disabled={busy || refreshKey} onClick={() => void act(record)}>{record.receipt?.status === 'planned' ? '打开本地计划' : record.receipt?.status === 'submitted' ? '打开任务' : record.draft.input.localPlanOnly ? '重试本地规划' : '重试原提交'}</EGButton>}
      {record.pendingCleanupError && <p role="status">{record.pendingCleanupError}</p>}
    </div>)}
    {error && <p role="alert">{error}</p>}
  </section>
}
