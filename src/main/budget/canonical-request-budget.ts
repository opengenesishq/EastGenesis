import { readFileSync } from 'node:fs'
import type { GoalBudget } from '../../shared/project-workspace-types'
import { earlierBillingDeadline, isBillingDeadlineAt } from '../../shared/goal-billing-deadline'
import type { SessionMeta } from '../../shared/types'
import { parseProjectWorkspaceState, projectWorkspaceFile } from '../project-workspace/persistence'
import { readSupervisorStateSync } from '../task/supervisor-state'
import { taskRuntimeRegistry } from '../task/task-runtime-registry'
import { ModelRouteError } from '../model/model-route-error'
import type { RequestBudgetScope } from './request-budget-types'
import { readBudgetDocument } from './request-budget-store'

export type BudgetOwner = Pick<SessionMeta, 'id' | 'workspaceId' | 'goalId' | 'workItemId' | 'sdkSessionId' | 'costUsd'>

interface GoalBudgetIdentity {
  id: string; title: string; projectId: string
  createdAt: number; billingDeadlineAt?: number; goalBillingDeadlineAt?: number; runBillingDeadlineAt?: number
  goalLimitUsd?: number; runLimitUsd?: number; effectiveLimitUsd?: number
  missingUsageRunCount: number
}

/** Ordinary DAG children, retries and media calls share the same Goal purse.
 * Resolve it at the physical request boundary, not from renderer arguments or
 * a plan-time balance that multiple parallel requests can spend independently. */
export function canonicalRequestBudgets(meta: BudgetOwner, history: BudgetOwner[], rootDir: string, includeUnbounded = false): {
  ids: string[]; budgets: NonNullable<RequestBudgetScope['aggregateBudgets']>
  goal?: GoalBudgetIdentity
  /** Main-only snapshot for consistent task timing in the read projection. */
  supervisor?: ReturnType<typeof readSupervisorStateSync>
} {
  if (!meta.goalId) return { ids: [], budgets: [] }
  try {
    if (!meta.workspaceId) throw new Error('目标缺少项目归属')
    const state = parseProjectWorkspaceState(readFileSync(projectWorkspaceFile(rootDir), 'utf8'))
    const goal = state.goals.find((entry) => entry.id === meta.goalId && entry.projectId === meta.workspaceId)
    if (!goal || !state.workspaces.some((entry) => entry.id === meta.workspaceId && entry.status !== 'deleted')) {
      throw new Error('原目标或项目记录缺失，无法核对共享预算')
    }
    if (meta.workItemId && !state.workItems.some((entry) => entry.id === meta.workItemId &&
        entry.projectId === meta.workspaceId && entry.goalId === meta.goalId)) {
      throw new Error('任务与目标归属不一致，无法核对共享预算')
    }
    const id = `goal:${meta.workspaceId}:${meta.goalId}`
    const supervisor = readSupervisorStateSync(rootDir)
    const runs = supervisor.runs.filter((run) => run.projectId === meta.workspaceId && run.goalId === meta.goalId)
    const registered = taskRuntimeRegistry.get(meta.id)
    const activeRunId = registered?.id
    const activeRun = activeRunId ? runs.find((run) => run.id === activeRunId) : undefined
    if ((registered && registered.sessionId !== meta.id) || (activeRun && meta.workItemId && activeRun.workItemId !== meta.workItemId)) {
      throw new Error('运行与当前任务归属不一致，无法核对共享预算')
    }
    const ids = [id, ...(activeRun ? [`run:${activeRun.id}`] : [])]
    // A later Goal edit may tighten the purse, but cannot enlarge the budget
    // frozen on an already-running Run.
    const { limitUsd: goalLimitUsd, currency } = budgetMoney(goal.budget)
    // Legacy goals can predate the contract. When both representations exist,
    // never interpret a lost or altered copy as permission to spend more.
    if (goal.contract !== undefined) {
      if (!goal.contract || typeof goal.contract !== 'object' || Array.isArray(goal.contract)) throw new Error('目标合同无效')
      const contract = budgetMoney(goal.contract.budget)
      if (contract.limitUsd !== goalLimitUsd || contract.currency !== currency) {
        throw new Error('目标预算金额或币种与目标合同不一致')
      }
    }
    const goalBillingDeadlineAt = goal.budget?.billingDeadlineAt
    if ((goalBillingDeadlineAt !== undefined && !isBillingDeadlineAt(goalBillingDeadlineAt)) ||
        (goal.contract && goal.contract.budget?.billingDeadlineAt !== goalBillingDeadlineAt)) {
      throw new Error('目标收费截止时间无效或与目标合同不一致')
    }
    // During restart the task registry may not be hydrated yet. Preserve the
    // strictest open Run limits of this WorkItem until its identity is known.
    const openRuns = activeRun ? [activeRun] : runs.filter(run =>
      run.origin === 'task_run' && run.workItemId === meta.workItemId)
    let runBillingDeadlineAt: number | undefined
    let openRunLimitUsd: number | undefined
    for (const run of openRuns) {
      if (!['completed', 'cancelled', 'failed'].includes(run.status)) {
        runBillingDeadlineAt = earlierBillingDeadline(runBillingDeadlineAt, run.budget?.billingDeadlineAt)
        const limit = budgetMoney(run.budget).limitUsd
        if (limit !== undefined) openRunLimitUsd = Math.min(openRunLimitUsd ?? limit, limit)
      }
    }
    // The last registered Run remains visible after its terminal event. Keep
    // its own frozen receipt stable without applying it to the next request.
    const runLimitUsd = activeRun ? budgetMoney(activeRun.budget).limitUsd : openRunLimitUsd
    const limits = [goalLimitUsd, openRunLimitUsd].filter((value): value is number => value !== undefined)
    const identity = { id: goal.id, title: goal.title, projectId: goal.projectId, createdAt: goal.createdAt,
      goalBillingDeadlineAt, runBillingDeadlineAt, billingDeadlineAt: earlierBillingDeadline(goalBillingDeadlineAt, runBillingDeadlineAt),
      goalLimitUsd, runLimitUsd,
      effectiveLimitUsd: limits.length ? Math.min(...limits) : undefined, missingUsageRunCount: runs.filter(run => !run.usage).length }
    if (!limits.length && !includeUnbounded) return { ids, budgets: [], goal: identity }
    if (identity.missingUsageRunCount && !includeUnbounded) throw new Error('目标已有运行缺少完整费用记录，请先核对预算')
    const entries = [...history, meta].filter((entry) => entry.workspaceId === meta.workspaceId && entry.goalId === meta.goalId)
    const ledger = readBudgetDocument(rootDir)
    // Match Supervisor totals to durable Session ownership before deduplicating.
    // A legacy Run with no recoverable Session association remains an additive
    // floor; guessing a same-WorkItem match could erase earlier session costs.
    const floors = new Map<string, { id: string; sessionIds: string[]; observedUsd: number; minimumUsd: number }>()
    for (const run of runs) {
      const member = `run:${run.id}`
      const ledgerSession = ledger.sessions.find((session) => session.aggregateBudgetIds?.includes(member) ||
        (run.id === activeRunId && (session.sessionIds.includes(meta.id) || Boolean(meta.sdkSessionId && session.sdkSessionId === meta.sdkSessionId))))
      const sessionIds = ledgerSession?.sessionIds ?? (run.id === activeRunId ? [meta.id] : [])
      const key = ledgerSession?.key ?? (run.id === activeRunId ? meta.id : member)
      const floor = floors.get(key) ?? { id: member, sessionIds, observedUsd: totalCost(entries.filter((entry) => sessionIds.includes(entry.id))), minimumUsd: 0 }
      floor.minimumUsd += run.usage?.costUsd ?? 0
      floors.set(key, floor)
    }
    const textCostFloors = [...floors.values()]
    return { ids, goal: identity, ...(includeUnbounded ? { supervisor } : {}), budgets: [{ id, sessionIds: [...new Set(entries.map((entry) => entry.id))],
      limitUsd: identity.effectiveLimitUsd, textSpentUsd: totalCost(entries), textCostFloors }] }
  } catch (error) {
    throw new ModelRouteError('ROUTING_INVALID_BUDGET', `无法核对目标共享预算，未发送请求：${error instanceof Error ? error.message : String(error)}`)
  }
}

function totalCost(entries: BudgetOwner[]): number {
  const costs = new Map<string, number>()
  for (const entry of entries) {
    if (!Number.isFinite(entry.costUsd) || entry.costUsd < 0) throw new Error('目标的会话费用记录无效')
    const key = entry.sdkSessionId || entry.id
    costs.set(key, Math.max(costs.get(key) ?? 0, entry.costUsd))
  }
  return [...costs.values()].reduce((sum, cost) => sum + cost, 0)
}

function budgetMoney(budget: GoalBudget | undefined) {
  if (budget !== undefined && (!budget || typeof budget !== 'object' || Array.isArray(budget))) throw new Error('目标预算无效')
  const amount = budget?.amount
  if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) throw new Error('目标金额预算无效')
  const unit = budget?.currency
  if (unit !== undefined && (typeof unit !== 'string' || !unit.trim())) throw new Error('目标预算币种无效')
  const currency = unit?.trim().toUpperCase() ?? 'USD'
  // Supervisor treats a missing or zero amount as unlimited and defaults to USD.
  if (amount && currency !== 'USD') throw new Error('目标预算币种无法按 USD 费用账本核对')
  return { limitUsd: amount || undefined, currency }
}
