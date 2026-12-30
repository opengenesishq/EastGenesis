import { PanelHeader, PanelRefresh } from './PanelHeader'
import { EGButton } from '../../design-system'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionMeta, WorkflowLedgerRendererSelection } from '../../../../shared/types'
import { createRunDetailRoute } from '../../../../shared/run-detail-projection'
import { useStore } from '../../store'
import RunDetailPanel from '../studio/RunDetailPanel'
import { readTaskExecution, recoverVerifiedRun, ownsExecution } from '../studio/task-execution'
import SessionRawRecords from './SessionRawRecords'
import GoalContinuationPanel from './GoalContinuationPanel'
import { lastTurnWasLocalReview } from '../experience/task-display'
import { requestTaskPlanNavigation } from '../experience/task-plan-navigation'
import './task-execution-panel.css'

type Binding = Pick<SessionMeta, 'id' | 'workspaceId' | 'goalId' | 'workItemId'>

// While a control below the budget is pressed, let the figures refresh in
// place. The browser releases :active on cancellation as well as on keyup.
function measureBudget({ currentTarget, target }: React.SyntheticEvent<HTMLElement>): void {
  if (!(target instanceof Element) || !target.closest('button, summary')) return
  const budget = currentTarget.querySelector<HTMLElement>('.task-budget-summary')
  if (!budget || budget.contains(target)) return
  // Chromium may already match :active here. Discard the previous press's size first.
  budget.style.removeProperty('--pressed-budget-height')
  budget.style.setProperty('--pressed-budget-height', `${budget.getBoundingClientRect().height}px`)
}

export default function TaskExecutionPanel({ sessionId, active = true }: { sessionId: string | null; active?: boolean }): React.JSX.Element | null {
  const session = useStore(state => sessionId ? state.sessions[sessionId] : undefined)
  if (!session || !active) return null
  const binding = session.meta
  return <BoundExecutionPanel key={JSON.stringify([binding.id, binding.workspaceId, binding.goalId, binding.workItemId])} binding={binding} />
}

function BoundExecutionPanel({ binding }: { binding: Binding }): React.JSX.Element {
  const zh = useStore(state => state.settings.language) === 'zh'
  const session = useStore(state => state.sessions[binding.id])
  const [tab, setTab] = useState<'run' | 'records'>('run')
  const [ledger, setLedger] = useState<WorkflowLedgerRendererSelection>()
  const [runId, setRunId] = useState<string>()
  const [route, setRoute] = useState<string>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const sequence = useRef(0)
  const pending = useRef(false)
  const refresh = useCallback(async (): Promise<void> => {
    if (pending.current) return
    pending.current = true
    const request = ++sequence.current
    setLoading(true)
    try {
      const next = await readTaskExecution(binding)
      if (request !== sequence.current) return
      setLedger(next.ledger); setRunId(next.runId); setError('')
      setRoute(previous => next.runId && (previous?.startsWith(`run/${encodeURIComponent(next.runId)}/`)
        ? previous : createRunDetailRoute(next.runId)))
    } catch (cause) {
      if (request === sequence.current) {
        setLedger(undefined); setRunId(undefined); setRoute(undefined)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally { pending.current = false; if (request === sequence.current) setLoading(false) }
  }, [binding.id, binding.workspaceId, binding.goalId, binding.workItemId])
  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, 10_000)
    const unsubscribe = window.agentDesk.onSessionEvent((id, event) => {
      if (id === binding.id && ['turn-result', 'status', 'checkpoint-restore'].includes(event.kind)) void refresh()
    })
    return () => { sequence.current++; window.clearInterval(timer); unsubscribe() }
  }, [refresh, binding.id])
  const recover = async (requestedId: string): Promise<void> => {
    await recoverVerifiedRun(binding, requestedId, () => {
      const state = useStore.getState()
      return state.activeId === binding.id && ownsExecution(state.sessions[binding.id]?.meta, binding)
    })
    await refresh()
  }
  return <section className="task-execution-panel" data-task-execution-session={binding.id}
    onPointerDownCapture={measureBudget}
    onKeyDownCapture={event => { if (!event.repeat && event.key === ' ') measureBudget(event) }}>
    <PanelHeader title={zh ? '执行记录' : 'Execution records'}>
      <PanelRefresh label={zh ? '刷新' : 'Refresh'} loading={loading} onClick={() => void refresh()} />
    </PanelHeader>
    <nav style={{ flexWrap: 'wrap' }} aria-label={zh ? '任务执行详情' : 'Task execution details'}>
      <EGButton variant={tab === 'run' ? 'secondary' : 'ghost'} size="sm" type="button" aria-pressed={tab === 'run'} onClick={() => setTab('run')}>{zh ? '进度、验收与恢复' : 'Progress, acceptance and recovery'}</EGButton>
      <EGButton variant={tab === 'records' ? 'secondary' : 'ghost'} size="sm" type="button" aria-pressed={tab === 'records'} onClick={() => setTab('records')}>{zh ? '工具与原始记录' : 'Tools and source records'}</EGButton>
    </nav>
    {session && <GoalContinuationPanel key={binding.id} meta={session.meta} runId={runId} />}
    {tab === 'records' && session ? <SessionRawRecords session={session} zh={zh} /> : <>
      {loading && !ledger && <p role="status">{zh ? '正在读取执行记录…' : 'Reading execution records…'}</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !runId && <p>{zh ? '当前任务尚无执行记录。可以继续对话或查看计划与审批。' : 'This task has no execution record yet. Continue the conversation or review its plan and approvals.'}</p>}
      {error && <EGButton variant="secondary" size="sm" type="button" onClick={() => useStore.getState().setShowTaskRecovery(true)}>{zh ? '打开恢复中心' : 'Open Recovery'}</EGButton>}
      {ledger && route && runId && <RunDetailPanel route={route}
        localReview={session && lastTurnWasLocalReview(session.items) ? { sessionId:binding.id, runId } : undefined} onNavigate={setRoute} onRecover={recover} onRecoveryChanged={refresh}
        onOpenPlan={(id, run) => {
          if (id === binding.id && run === runId && useStore.getState().activeId === id) requestTaskPlanNavigation(id)
        }}
        input={{ runs: ledger.runs.items, workItems: ledger.workItems.items, artifacts: ledger.artifacts.items,
          acceptances: ledger.acceptances.items, evidenceLinks: ledger.evidenceLinks.items, events: ledger.events.items }}
        onOpenDelivery={() => { if (useStore.getState().activeId === binding.id) useStore.getState().openPanel('result') }} />}
    </>}
  </section>
}
