import { resolve } from 'node:path'
import type { ModelAttemptCompleteInput } from '../../shared/model-attempt-types'
import { earlierBillingDeadline } from '../../shared/goal-billing-deadline'
import type { NativeRequestBudgetInput } from '../model/native-request-budget'
import { nativeHttpRefusalEvidence } from '../model/native-http-refusal'
import { assertReservedRequestBudget, protectPendingModelCharge, reserveRequestBudget, settleRequestBudget, type ReserveRequestBudgetInput } from '../budget/request-budget-store'
import { ModelRouteError } from '../model/model-route-error'

interface ModelBudgetOwner {
  id: string; providerId: string; model: string; budgetScope?: NativeRequestBudgetInput
}

export function captureModelAttemptBudget(input: {
  budgetScope?: NativeRequestBudgetInput; sessionId?: string; rootDir?: string; providerId: string; model: string
}): NativeRequestBudgetInput | undefined {
  const budget = input.budgetScope
  if (!budget) return undefined
  if ((budget.target && (budget.target.model !== input.model || budget.target.providerId !== input.providerId)) ||
      (input.sessionId !== undefined && input.sessionId !== budget.scope.sessionId) ||
      (input.rootDir !== undefined && resolve(input.rootDir) !== resolve(budget.rootDir))) {
    throw new ModelRouteError('ROUTING_INVALID_BUDGET', '请求和预算归属不一致，未发送新请求。')
  }
  // Keep the main-owned resolver, never a mutable caller-owned limit object.
  return { ...budget, scope: structuredClone(budget.scope) }
}

function tighter(a?: number, b?: number): number | undefined {
  return a === undefined ? b : b === undefined ? a : Math.min(a, b)
}

function reservation(input: ModelBudgetOwner, budget: NativeRequestBudgetInput): ReserveRequestBudgetInput {
  const prior = budget.scope
  const current = budget.refreshScope?.() ?? prior
  if (current.sessionId !== prior.sessionId || current.sdkSessionId !== prior.sdkSessionId ||
      prior.aggregateBudgetIds?.some(id => !current.aggregateBudgetIds?.includes(id)) ||
      prior.aggregateBudgets?.some(item => !current.aggregateBudgets?.some(next => next.id === item.id))) {
    throw new ModelRouteError('ROUTING_INVALID_BUDGET', '请求等待期间预算归属发生变化，未发送新请求。')
  }
  const scope = { ...current,
    billingDeadlineAt: earlierBillingDeadline(prior.billingDeadlineAt, current.billingDeadlineAt),
    sessionLimitUsd: tighter(prior.sessionLimitUsd, current.sessionLimitUsd),
    monthlyLimitUsd: tighter(prior.monthlyLimitUsd, current.monthlyLimitUsd),
    aggregateBudgets: current.aggregateBudgets?.map(item => ({ ...item,
      limitUsd: tighter(prior.aggregateBudgets?.find(first => first.id === item.id)?.limitUsd, item.limitUsd) }))
  }
  // Remember any tighter constraint observed between setup and the final send.
  budget.scope = scope
  return { rootDir: budget.rootDir, estimatedUsd: budget.estimatedUsd, scope, id: 'model:' + input.id,
    kind: 'model', providerId: input.providerId, model: input.model }
}

export function reserveModelAttemptBudget(input: ModelBudgetOwner): void {
  if (!input.budgetScope) return
  const admission = reserveRequestBudget(reservation(input, input.budgetScope))
  if (admission.reused) throw new ModelRouteError('ROUTING_BUDGET_UNAFFORDABLE', '该模型请求已有预算预留；请恢复或对账原 ModelAttempt，不能重复发送。')
}

export function assertModelAttemptBudgetBeforeSend(input: ModelBudgetOwner): void {
  if (input.budgetScope) assertReservedRequestBudget(reservation(input, input.budgetScope))
}

export function releaseUnsentModelBudget(id: string, budget?: NativeRequestBudgetInput): void {
  if (budget) settleRequestBudget({ rootDir: budget.rootDir, id: `model:${id}`, status: 'released', actualUsd: 0 })
}

type Completion = Pick<ModelAttemptCompleteInput, 'status' | 'costUsd' | 'outcome' | 'usage'>

function modelCharge(completion: Completion, cause?: unknown) {
  // Classifying a text/stream error as "auth" or "rate limited" is insufficient
  // to conclude the provider refused the request before producing any output.
  const refusal = nativeHttpRefusalEvidence(cause)
  const rejected = completion.status === 'failed' && refusal && refusal.outcome === completion.outcome &&
    completion.usage === undefined && (completion.costUsd === undefined || completion.costUsd === 0)
  const actualUsd = rejected ? 0 : completion.status === 'succeeded' ? completion.costUsd : undefined
  return actualUsd !== undefined ? { status: 'settled' as const, actualUsd }
    : { status: 'unknown' as const, observedUsd: completion.costUsd }
}

export function protectModelAttemptSettlement(id: string, budget: NativeRequestBudgetInput | undefined,
  completion: Completion, cause?: unknown): symbol | undefined {
  if (budget) return protectPendingModelCharge(budget.rootDir, 'model:' + id, modelCharge(completion, cause))
}

export function settleModelAttemptBudget(id: string, budget: NativeRequestBudgetInput | undefined,
  completion: Completion, cause?: unknown, settlementOwner?: symbol): void {
  if (budget) settleRequestBudget({ rootDir: budget.rootDir, id: 'model:' + id, settlementOwner, ...modelCharge(completion, cause) })
}
