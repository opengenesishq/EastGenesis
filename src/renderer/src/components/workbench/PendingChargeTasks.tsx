import { useEffect, useRef, useState } from 'react'
import { isPendingGoalNotice, type PendingChargeTask } from '../../../../shared/task-charge-types'
import type { TaskBudgetView } from '../../../../shared/task-budget-types'
import type { SessionMeta, HistoryEntry } from '../../../../shared/types'
import { EGButton } from '../../design-system'
import { useStore } from '../../store'
import { historyResumeOptions } from '../../store/session-experience'
import { TaskChargeReview } from './TaskChargeReview'
import './TaskBudgetSummary.css'
import './PendingChargeTasks.css'

type Link = PendingChargeTask & { title: string; active: boolean; binding: string; origin: string }
const revealEvent = 'eastgenesis:reveal-own-charge-review'

function binding(item: SessionMeta | HistoryEntry): string {
  return JSON.stringify([item.id, item.createdAt, item.sdkSessionId, item.workspaceId, item.goalId, item.workItemId])
}

function uniqueById<T extends { id: string }>(items: T[]) {
  const index = new Map<string, T | null>()
  for (const item of items) index.set(item.id, index.has(item.id) ? null : item)
  return index
}

async function loadLinks(sessionId: string): Promise<Link[]> {
  const api = window.agentDesk
  const result = await api.listTaskCharges(sessionId, true)
  if (result.sessionId !== sessionId || !result.sources?.length) return []
  const [sessions, history] = await Promise.all([api.listSessions(), api.listHistory()])
  const current = uniqueById(sessions), past = uniqueById(history)
  const owner = current.get(sessionId)
  if (!owner?.workspaceId || owner.desktopAssistMode || !owner.workItemId ||
      owner.goalId !== result.goalId || owner.workItemId !== result.workItemId) return []
  const inUse = new Set(sessions.map(s => s.sdkSessionId))
  const seen = new Set<string>(), shared = new Set<string>()
  for (const { sdkSessionId } of history) {
    if (seen.has(sdkSessionId)) shared.add(sdkSessionId)
    seen.add(sdkSessionId)
  }
  const links: Link[] = []
  for (const source of result.sources) {
    const active = current.get(source.sessionId)
    const item = active === undefined ? past.get(source.sessionId) : active
    if (!item || item.desktopAssistMode || item.createdAt !== source.createdAt || item.workspaceId !== owner.workspaceId ||
        item.goalId !== owner.goalId || !item.workItemId || !Number.isSafeInteger(source.pending) || source.pending <= 0 ||
        (!active && (!item.sdkSessionId?.trim() || inUse.has(item.sdkSessionId) || shared.has(item.sdkSessionId)))) continue
    const title = (item.title?.trim() || item.childTaskId || '').replace(/\p{Bidi_Control}/gu, '').slice(0, 56)
    links.push({ ...source, active: Boolean(active), title, binding: binding(item), origin: binding(owner) })
  }
  return links
}

/** Only a deliberate click reopens history. Never submit a message or approve a receipt from the sibling task. */
export function PendingChargeTasks({ sessionId, error, zh }: { sessionId: string; error: string; zh: boolean }) {
  const shown = isPendingGoalNotice(error)
  const [links, setLinks] = useState<Link[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const revision = useRef(0)
  const running = useRef(false)
  useEffect(() => {
    const n = ++revision.current
    setLinks([])
    setBusy(false)
    setFailed(false)
    if (!shown) return
    void loadLinks(sessionId).then(items => {
      if (revision.current === n) { setLinks(items); setFailed(!items.length) }
    }).catch(() => { if (revision.current === n) setFailed(true) })
    return () => { ++revision.current }
  }, [sessionId, shown, error])
  const open = async (selected: Link) => {
    if (running.current) return
    running.current = true
    const n = revision.current
    setBusy(true)
    setFailed(false)
    try {
      const api = window.agentDesk
      const current = await loadLinks(sessionId)
      if (n !== revision.current) return
      setLinks(current)
      const next = current.find(t => t.binding === selected.binding && t.origin === selected.origin)
      // Never turn an "open" action into an unexpected history restoration.
      if (!next || next.active !== selected.active) throw Error()
      if (!next.active) {
        const history = await api.listHistory()
        const entry = uniqueById(history).get(next.sessionId)
        if (!entry?.sdkSessionId || entry.desktopAssistMode || binding(entry) !== next.binding ||
            history.filter(h => h.sdkSessionId === entry.sdkSessionId).length !== 1) throw Error()
        if (n !== revision.current) return
        const opened = await useStore.getState().createSession(historyResumeOptions(entry), { activate: false })
        if (opened !== next.sessionId) throw Error()
      }
      const verified = await loadLinks(sessionId)
      if (n !== revision.current) return
      setLinks(verified)
      if (!verified.some(t => t.binding === next.binding && t.origin === next.origin && t.active)) throw Error()
      if (api.taskWindowSessionId === next.sessionId) {
        // A new hold may have appeared after the window was first opened.
        // Recheck the local ledger even if no review was visible at mount.
        const request = new CustomEvent(revealEvent, { detail: next.sessionId, cancelable: true })
        if (window.dispatchEvent(request)) throw Error()
        return
      }
      if (!(await api.openTaskWindow(next.sessionId)).available) throw Error()
    } catch { if (n === revision.current) setFailed(true) }
    finally { running.current = false; if (n === revision.current) setBusy(false) }
  }
  if (!shown) return null
  return <div className="pending-charge-links" data-pending-charge-links aria-busy={busy}>
    {links.map(item => <EGButton key={item.sessionId} type="button" size="sm" variant="secondary"
      disabled={busy} onClick={() => void open(item)}>
      {item.active ? (zh ? '打开' : 'Open') : (zh ? '重开历史任务' : 'Reopen from history')}{' '}
      {item.title || (zh ? '任务' : 'Task')} · {item.sessionId.slice(0, 8)} · {item.pending}{zh ? ' 笔' : ' pending'}
    </EGButton>)}
    {failed && <span role="alert">{zh ? '任务或账本已变化，请在历史记录中核对原任务。' :
      'The task or ledger changed. Check the original task in History.'}</span>}
  </div>
}

/** No cross-window receipt access. Only the originating task can display or confirm its own details. */
export function OwnPendingReview({ sessionId, zh }: { sessionId: string; zh: boolean }) {
  const [view, setView] = useState<TaskBudgetView>()
  const [refresh, setRefresh] = useState(0)
  const container = useRef<HTMLDivElement>(null)
  const reveal = useRef(false)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    if (!view || !reveal.current) return
    reveal.current = false
    const panel = container.current?.querySelector<HTMLDetailsElement>('.task-charge-review')
    if (!panel) { setUnavailable(true); return }
    panel.open = true
    panel.querySelector('summary')?.focus()
  }, [view])
  useEffect(() => {
    let active = true
    const reload = () => setRefresh(n => n + 1)
    const open = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail !== sessionId) return
      event.preventDefault()
      reveal.current = true
      reload()
    }
    const clear = () => {
      if (!active) return
      setUnavailable(reveal.current)
      reveal.current = false
      setView(undefined)
    }
    const read = async () => {
      const api = window.agentDesk
      const budget = await api.getTaskBudget(sessionId)
      if (!active) return
      if (budget.sessionId !== sessionId || budget.state !== 'ready' || !budget.uncertainCount) return clear()
      const own = await api.listTaskCharges(sessionId)
      if (!active) return
      if (own.sessionId !== sessionId || own.goalId !== budget.goal?.id ||
          own.workItemId !== budget.workItemId || !own.pending) return clear()
      setUnavailable(false)
      setView(budget)
    }
    void read().catch(clear)
    window.addEventListener(revealEvent, open)
    window.addEventListener('focus', reload)
    return () => {
      active = false
      window.removeEventListener(revealEvent, open)
      window.removeEventListener('focus', reload)
    }
  }, [sessionId, refresh])
  if (unavailable) return <div className="notice" role="status">{zh ? '本任务的待核费用已变化，请刷新预算。' :
    'Pending charges for this task changed. Refresh the budget.'}</div>
  if (!view || view.sessionId !== sessionId) return null
  return <div ref={container} data-own-pending className="task-budget-summary local-pending-review no-drag">
    <TaskChargeReview view={view} zh={zh} refresh={() => setRefresh(n => n + 1)} />
  </div>
}
