import { useEffect, useRef, useState } from 'react'
import type { TaskBudgetView } from '../../../../shared/task-budget-types'
import type { SessionMeta } from '../../../../shared/types'

export type BudgetBinding = Pick<SessionMeta, 'id' | 'createdAt' | 'workspaceId' | 'goalId' | 'workItemId'>

interface BudgetRead {
  binding: string
  view?: TaskBudgetView
}

/** Coalesce events while IPC is in flight. Never present the previous binding's allowance. */
export function useTaskBudget(meta: BudgetBinding, goalRevision?: number) {
  const { id, workspaceId, goalId, workItemId } = meta
  const binding = JSON.stringify([id, meta.createdAt, workspaceId, goalId, workItemId, goalRevision])
  const [snapshot, setSnapshot] = useState<BudgetRead>()
  const [busy, setBusy] = useState(false)
  const refreshRef = useRef<() => void>(() => {})
  useEffect(() => {
    let disposed = false, pending = false, invalidated = false
    let timeout: number | undefined
    const refresh = async (): Promise<void> => {
      if (disposed) return
      if (pending) { invalidated = true; return }
      pending = true
      setBusy(true)
      try {
        const view = await Promise.race([
          window.agentDesk.getTaskBudget(id),
          new Promise<never>((_, reject) => { timeout = window.setTimeout(reject, 15_000) })
        ])
        if (disposed || invalidated) return
        const matches = view.schemaVersion === 1 && view.sessionId === id && view.source === 'request_budget_ledger' &&
          (view.state === 'unbound' || (view.state === 'ready' && view.goal?.id === goalId &&
            view.goal?.projectId === workspaceId && view.workItemId === workItemId))
        setSnapshot({ binding, view: matches ? view : undefined })
      } catch {
        if (!disposed) setSnapshot({ binding })
      } finally {
        window.clearTimeout(timeout)
        pending = false
        if (!disposed) {
          setBusy(false)
          if (invalidated) { invalidated = false; void refresh() }
        }
      }
    }
    refreshRef.current = refresh
    void refresh()
    // A panel opened during window restoration still needs an initial read.
    // Only background polls are suspended while the window is hidden.
    const onVisible = (): void => { if (!document.hidden) void refresh() }
    const timer = window.setInterval(() => { if (!pending) onVisible() }, 5000)
    const stop = window.agentDesk.onSessionEvent((sessionId, event) => {
      if (sessionId === id && ['turn-result', 'status', 'checkpoint-restore'].includes(event.kind)) onVisible()
    })
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      disposed = true
      stop()
      window.clearTimeout(timeout)
      window.clearInterval(timer)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [id, workspaceId, goalId, workItemId, binding])
  const current = snapshot?.binding === binding ? snapshot : undefined
  // Do not wait for the next five-second poll to mark an imminent cut-off.
  const deadline = current?.view?.billingDeadlineAt
  useEffect(() => {
    if (deadline === undefined || current?.view?.billingDeadlineState !== 'active') return
    const delay = deadline - Date.now()
    if (!Number.isFinite(delay) || delay <= 0 || delay > 10_000) return
    const timer = window.setTimeout(() => refreshRef.current(), delay)
    return () => window.clearTimeout(timer)
  }, [deadline, current?.view?.billingDeadlineState, current?.view?.observedAt])
  return { view: current?.view, failed: !!current && !current.view, busy, refresh: () => refreshRef.current() }
}
