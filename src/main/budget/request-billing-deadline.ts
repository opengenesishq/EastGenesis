import { isBillingDeadlineAt } from '../../shared/goal-billing-deadline'
import { ModelRouteError } from '../model/model-route-error'
import type { RequestBudgetScope } from './request-budget-types'

/** Recheck on each reservation and immediately before a new external dispatch.
 * Never call from settlement, reconciliation or local history reads. */
export function assertRequestBillingDeadline(
  scope: Pick<RequestBudgetScope, 'billingDeadlineAt'>, now = Date.now()
): void {
  const deadline = scope.billingDeadlineAt
  if (deadline === undefined) return
  if (!isBillingDeadlineAt(deadline) || !Number.isFinite(now)) {
    throw new ModelRouteError('ROUTING_INVALID_BUDGET', '无法确认任务的收费截止时间，已暂停新请求。请核对目标预算。')
  }
  if (now >= deadline) {
    throw new ModelRouteError('ROUTING_BUDGET_EXHAUSTED', '已到任务的收费截止时间，未发送新请求。请核对目标预算后再开始新运行。')
  }
}
