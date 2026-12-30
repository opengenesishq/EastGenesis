import type { TaskBudgetView } from './task-budget-types'
import { isBillingDeadlineAt } from './goal-billing-deadline'

/** A budget projection from another task, or a partially reconciled one, cannot authorize another turn. */
export function goalContinuationBudget(
  budget: TaskBudgetView,
  owner: { id: string; workspaceId?: string; goalId?: string; workItemId?: string },
  now = Date.now(),
  otherDeadlines: Array<number | undefined> = []
): 'available' | 'exhausted' | 'expired' | 'unknown' {
  if (budget.schemaVersion !== 1 || budget.sessionId !== owner.id || budget.source !== 'request_budget_ledger' ||
      budget.state !== 'ready' || (budget.goal && (budget.goal.id !== owner.goalId || budget.goal.projectId !== owner.workspaceId)) ||
      (budget.workItemId && budget.workItemId !== owner.workItemId) || budget.billingDeadlineState === 'unknown') return 'unknown'
  const deadlines = [budget.billingDeadlineAt, budget.goalBillingDeadlineAt, budget.frozenRunBillingDeadlineAt, ...otherDeadlines]
    .filter((value): value is number => value !== undefined)
  if (deadlines.some(value => !isBillingDeadlineAt(value)) || (budget.billingDeadlineState === 'active' && budget.billingDeadlineAt === undefined)) return 'unknown'
  if (deadlines.length && (!Number.isFinite(now) || !Number.isFinite(budget.observedAt))) return 'unknown'
  if (budget.billingDeadlineState === 'expired' || deadlines.some(value => Math.max(now, budget.observedAt) >= value)) return 'expired'
  if ((budget.uncertainCount ?? 0) !== 0 || (budget.missingUsageRunCount ?? 0) !== 0) return 'unknown'
  if (budget.remainingState === 'exhausted') return 'exhausted'
  if (budget.remainingState === 'unlimited') return budget.limitUsd === undefined ? 'available' : 'unknown'
  if (budget.remainingState !== 'available' || budget.remainingUsd === undefined || !Number.isFinite(budget.remainingUsd)) return 'unknown'
  return budget.remainingUsd > 0 ? 'available' : 'exhausted'
}
