/**
 * Route-aware scheduler: turns a set of subtasks plus a routing decision into a
 * capacity-aware, budget-aware execution plan.
 *
 * This is a PURE, dependency-light increment on top of the existing desktop
 * orchestration model (see `agent-capacity-coordinator`, `dag-scheduler`,
 * `council-service`). It never touches sessionManager or model-router; it only
 * reads the single source of truth for the per-parent active-child slot count.
 *
 * Model:
 *   - Routing decides the model for each subtask (the "which model" question).
 *   - Budget decides WHICH subtasks are affordable now (cheapest-first to fit
 *     the cap), the rest are deferred.
 *   - Capacity decides the concurrency LAYER for affordable tasks: the first
 *     N active-child slots run, the rest serialize into later layers.
 *
 * Pure by construction: given the same inputs it returns the same plan, so it is
 * independently unit-testable with no engine or IPC.
 */
import { MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY } from '../../shared/agent-capacity-policy'
import type { SchedulerStrategy } from '../../shared/types'
// RoutingTargetRef is defined alongside the routing policy data model, not in the
// general types barrel (which depends back on routing-policy-types); import it
// directly to avoid a circular type import.
import type { RoutingTargetRef } from '../../shared/routing-policy-types'

export type RouteAwareTaskStrategy = SchedulerStrategy

/** One unit of work the scheduler must place into the plan. */
export interface RouteAwareSubtask {
  id: string
  title: string
  /** Estimated upper USD cost of a single attempt (from pricing / cost estimate). */
  estimatedCostUsd: number
  /** Strategy hint carried from routing; informational for placement. */
  strategy?: RouteAwareTaskStrategy
  /** Hard per-task USD cap; defaults to `estimatedCostUsd` when omitted. */
  costCapUsd?: number
}

/** USD accounting cap for the whole plan (mirrors `TaskBudgetView.limitUsd`). */
export interface RouteAwareBudget {
  /** USD cap; zero/undefined means unlimited. */
  limitUsd?: number
  /** Already-spent USD subtracted from the cap. */
  spentUsd?: number
}

/** The routing decision for one subtask (the model it will execute on). */
export type RouteAwareRouting = (subtask: RouteAwareSubtask) => RoutingTargetRef

export interface RouteAwareTaskPlan {
  taskId: string
  /** 'run' = dispatched in the current layer; 'wait' = deferred. */
  mode: 'run' | 'wait'
  /** USD budget reserved for this task (0 when it waits). */
  budgetUsd: number
  providerId: string
  model: string
  /** Zero-based execution layer (0 runs now, 1 runs after layer 0 releases slots). */
  layer: number
  waitReason?: 'capacity' | 'budget'
}

export interface RouteAwareSchedule {
  /** One plan entry per input subtask, in input order. */
  plan: RouteAwareTaskPlan[]
  /** Size of each execution layer; every entry is <= active slots. */
  concurrentBatchSizes: number[]
  totalBudgetAllocatedUsd: number
  budgetWithinLimit: boolean
  capacityRespected: boolean
  blockedReasons: string[]
}

export interface RouteAwareSchedulerOptions {
  /** Concurrency per parent; defaults to the real desktop boundary (2). */
  activeSlots?: number
}

function normalizePositiveNumber(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

function effectiveCost(subtask: RouteAwareSubtask): number {
  const estimated = normalizePositiveNumber(subtask.estimatedCostUsd)
  const costCap =
    typeof subtask.costCapUsd === 'number' && Number.isFinite(subtask.costCapUsd) && subtask.costCapUsd > 0
      ? subtask.costCapUsd
      : Infinity
  return Math.min(estimated, costCap)
}

/**
 * Produce a capacity-aware, budget-aware plan for `subtasks` given a routing
 * decision and a budget cap.
 */
export function routeAwareScheduler(
  subtasks: RouteAwareSubtask[],
  routing: RouteAwareRouting,
  budget: RouteAwareBudget,
  options?: RouteAwareSchedulerOptions
): RouteAwareSchedule {
  const activeSlots = options?.activeSlots ?? MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY
  const limitUsd = normalizePositiveNumber(budget.limitUsd)
  const spentUsd = normalizePositiveNumber(budget.spentUsd)

  const budgetAffordable = new Set<string>()
  const budgetByTask = new Map<string, number>()
  // Work in integer micro-USD to avoid float drift at the cap boundary.
  let remaining = limitUsd > 0 ? Math.round((limitUsd - spentUsd) * 1_000_000) : Infinity
  // Cheapest-first so the plan fits the most work inside the cap (stable on input order).
  const byCost = subtasks
    .map((subtask, index) => ({ subtask, index }))
    .sort((a, b) => effectiveCost(a.subtask) - effectiveCost(b.subtask) || a.index - b.index)
  for (const { subtask, index } of byCost) {
    if (index >= subtasks.length) break
    const cost = effectiveCost(subtask)
    if (remaining !== Infinity && Math.round(cost * 1_000_000) > remaining) break // sorted ascending: the rest cannot fit either
    budgetAffordable.add(subtask.id)
    budgetByTask.set(subtask.id, cost)
    remaining -= Math.round(cost * 1_000_000)
  }

  // Affordable tasks layer by input order; first `activeSlots` run, rest serialize.
  const affordableInOrder = subtasks
    .map((subtask, index) => ({ subtask, index }))
    .filter(({ subtask }) => budgetAffordable.has(subtask.id))
  // Each layer is a batch of subtask ids (strings); sizes are derived from their lengths.
  const layers: string[][] = []
  for (let start = 0; start < affordableInOrder.length; start += activeSlots) {
    layers.push(affordableInOrder.slice(start, start + activeSlots).map(({ subtask }) => subtask.id))
  }
  const layerOf = new Map<string, number>()
  layers.forEach((layer, layerIndex) => {
    for (const taskId of layer) layerOf.set(taskId, layerIndex)
  })

  const plan = subtasks.map((subtask, index) => {
    const decision = routing(subtasks[index])
    if (!budgetAffordable.has(subtask.id)) {
      return {
        taskId: subtask.id,
        mode: 'wait' as const,
        budgetUsd: 0,
        providerId: decision.providerId,
        model: decision.model,
        layer: Infinity,
        waitReason: 'budget' as const
      }
    }
    const layer = layerOf.get(subtask.id) ?? 0
    return {
      taskId: subtask.id,
      mode: (layer === 0 ? 'run' : 'wait') as 'run' | 'wait',
      budgetUsd: layer === 0 ? roundUsd(budgetByTask.get(subtask.id) ?? 0) : 0,
      providerId: decision.providerId,
      model: decision.model,
      layer,
      ...(layer === 0 ? {} : { waitReason: 'capacity' as const })
    }
  })

  const totalAllocated = roundUsd(plan.reduce((sum, task) => sum + task.budgetUsd, 0))
  const blockedReasons: string[] = []
  if (limitUsd > 0 && totalAllocated > limitUsd) blockedReasons.push('调度预算超出上限')
  if (layers.length === 0) blockedReasons.push('没有可执行的子任务')

  return {
    plan,
    concurrentBatchSizes: layers.map((layer) => layer.length),
    totalBudgetAllocatedUsd: totalAllocated,
    budgetWithinLimit: limitUsd > 0 ? totalAllocated <= limitUsd : true,
    capacityRespected: layers.every((layer) => layer.length <= activeSlots),
    blockedReasons
  }
}
