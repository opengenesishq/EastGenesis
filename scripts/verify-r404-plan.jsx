import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '../src/renderer/src/design-system/design-tokens.css'
import '../src/renderer/src/styles.css'
import '../src/renderer/src/components/workbench/modern-workbench.css'
import '../src/renderer/src/components/conversation-layout.css'
import TaskExecutionPanel from '../src/renderer/src/components/workbench/TaskExecutionPanel'
import TaskPlanWorkbench from '../src/renderer/src/components/experience/TaskPlanWorkbench'
import { useStore } from '../src/renderer/src/store'
import { announceRequirementRevision } from '../src/renderer/src/components/experience/requirement-revision-events'
import { notifyTaskReview } from '../src/renderer/src/store/task-plan-sync'

const id = 'club'
const defaults = useStore.getState()
const store = useStore.getState
const root = createRoot(document.getElementById('root'))
const primary = { id: 'fixture', name: 'Fixture', baseUrl: 'https://one.invalid', engine: 'local', authMode: 'none', createdAt: 1 }
const alternate = { ...primary, id: 'recipient', name: 'Routed', baseUrl: 'https://two.invalid' }
const budget = { schemaVersion: 1, source: 'request_budget_ledger', state: 'ready', sessionId: id, workItemId: 'proof',
  goal: { id: 'draft', projectId: 'reading' }, limitUsd: 8, recordedSpentUsd: 0, reservedUsd: 0, reservedCount: 0,
  missingUsageRunCount: 0, unpricedReservedCount: 0, uncertainCount: 0, remainingState: 'available', remainingUsd: 8,
  startState: 'pending', billingDeadlineState: 'unset', observedAt: 1798531200000 }
const logs = []
const invoke = (method, ...args) => window.planBridge(method, args)
window.agentDesk = new Proxy({
  getTaskBudget: async () => budget,
  listRoutines: async () => [],
  getTaskEffectRecovery: async (sessionId, runId, taskId) => ({ sessionId, runId, taskId, snapshots: [] }),
  onSessionEvent: () => () => {}
}, {
  get(target, key) {
    if (key in target) return target[key]
    if (typeof key !== 'string' || key === 'then') return undefined
    return (...args) => invoke(key, ...args)
  }
})
window.addEventListener('caogen:task-plan-navigation', event => logs.push(event.detail.sessionId))

function Panel() {
  const meta = useStore(state => state.sessions[id]?.meta)
  return <>
    <section className="chat">
      <TaskPlanWorkbench compact sessionId={id} strategy={meta.taskStrategy} running={meta.status === 'running'} />
    </section>
    <TaskExecutionPanel sessionId={id} />
  </>
}
function reset(snapshot, language) {
  flushSync(() => root.render(null))
  localStorage.clear()
  sessionStorage.clear()
  logs.length = 0
  const { plan, meta } = snapshot
  const doc = document.documentElement
  doc.lang = language
  doc.dataset.theme = language === 'zh' ? 'light' : 'dark'
  doc.dataset.density = language === 'zh' ? 'comfortable' : 'compact'
  useStore.setState({ ...defaults, settings: { ...defaults.settings, language }, activeId: id,
    sessions: { [id]: { meta, items: [] } }, providers: [primary, alternate],
    taskPlans: { [id]: plan }, taskPlanBusy: {}, taskPlanErrors: {},
    openPanel: () => {} })
  root.render(<Panel />)
}
function mutate(patch, providerChanges) {
  useStore.setState(s => ({ sessions: { [id]: { ...s.sessions[id], meta: { ...s.sessions[id].meta, ...patch } } },
    providers: s.providers.map(p => providerChanges?.[p.id] ? { ...p, ...providerChanges[p.id] } : p) }))
}
function state() {
  const s = store(), plan = s.taskPlans[id]
  const q = selector => document.querySelector(selector)
  const text = selector => q(selector)?.textContent
  const active = selector => !!q(selector + ':enabled')?.getClientRects().length
  return { version: plan?.currentVersion?.version, digest: plan?.currentVersion?.digest, status: plan?.approvalStatus,
    decision: plan?.approvalEvents.at(-1)?.id, alerts: [...document.querySelectorAll('[role=alert]')].map(n => n.textContent),
    busy: !!s.taskPlanBusy[id], nav: [...logs], entries: document.querySelectorAll('[data-task-plan-session]').length,
    details: !!q('.task-plan-details:not([hidden])'), focus: document.activeElement.className,
    approve: active('[data-task-plan-approve]'), execute: active('[data-task-plan-approve-execute]'),
    revoke: active('[data-task-plan-revoke]'), edit: active('[data-task-plan-edit]'),
    savedGoal: text('[data-goal-objective-saved]'), goalError: text('[data-goal-objective-revision] [role=alert]'),
    savedRequirements: text('[data-task-requirement-revision-notice]'),
    recipient: text('[data-task-plan-recipient]'), retryLabel: text('[data-task-requirement-plan-outdated] button'),
    goalRetry: active('[data-goal-objective-replan]'), goalRevision: q('[data-task-requirement-session]')?.dataset.goalRequirementRevision,
    stale: text('[data-task-requirement-plan-outdated]'), retry: active('[data-task-requirement-plan-outdated] button'),
    title: text('[data-task-plan-objective-label]'), criteria: text('[data-task-requirement-group=goalAcceptance]'),
    planCriteria: text('[data-task-requirement-group=planAcceptance]'), error: text('.task-plan-error'),
    currentGoal: text('[data-task-plan-current-goal]'), draft: q('[data-task-plan-objective]')?.value,
    readOnly: !!text('.task-plan-details [role=status]')?.match(/仅可查看|read-only/),
    summary: q('.task-plan-status')?.textContent, activeId: s.activeId }
}
window.plan = { reset, state, mutate, leave: () => useStore.setState({ activeId: 'other' }),
  refresh: () => store().refreshTaskPlan(id),
  invalidate: kind => kind === 'goal' ? announceRequirementRevision(id) : notifyTaskReview(id, kind) }
