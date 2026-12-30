// Standalone test for the route-aware scheduler: capacity-aware + budget-aware
// subtask placement on top of the real desktop admission boundary.
// Run with: node --import ./scripts/run-spec.mjs scripts/route-aware-scheduler.spec.ts
import {
  MAX_ACTIVE_CHILD_AGENTS,
  MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY
} from '../src/shared/agent-capacity-policy'
import { routeAwareScheduler, type RouteAwareSubtask } from '../src/main/agent/route-aware-scheduler'

let passed = 0
let failed = 0

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`)
  }
}
function checkTrue(label: string, actual: unknown): void {
  check(label, actual, true)
}

const routing = () => ({ providerId: 'openai', model: 'gpt-5' })
const make = (n: number, cost = 0.01): RouteAwareSubtask[] =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, estimatedCostUsd: cost }))

console.log('== DoD: routing selection applied ==')
const routed = (t: RouteAwareSubtask): { providerId: string; model: string } =>
  t.id === 'q1'
    ? { providerId: 'openai', model: 'gpt-5-codex' }
    : t.id === 'q2'
      ? { providerId: 'anthropic', model: 'claude-opus' }
      : { providerId: 'deepseek', model: 'deepseek-chat' }
const routePlan = routeAwareScheduler(
  [
    { id: 'q1', title: 'Q1', estimatedCostUsd: 0.02 },
    { id: 'q2', title: 'Q2', estimatedCostUsd: 0.02 },
    { id: 'q3', title: 'Q3', estimatedCostUsd: 0.02 }
  ],
  routed,
  { limitUsd: 10 },
  { activeSlots: 10 }
)
check('q1 -> openai/gpt-5-codex', routePlan.plan[0].providerId, 'openai')
check('q1 model', routePlan.plan[0].model, 'gpt-5-codex')
check('q2 -> anthropic/claude-opus', routePlan.plan[1].providerId, 'anthropic')
check('q2 model', routePlan.plan[1].model, 'claude-opus')
check('q3 -> deepseek/deepseek-chat', routePlan.plan[2].providerId, 'deepseek')
check('q3 model', routePlan.plan[2].model, 'deepseek-chat')

console.log('== DoD: cost budget cap (cheapest-first) ==')
const budgetSubtasks: RouteAwareSubtask[] = [
  { id: 'a', title: 'A', estimatedCostUsd: 0.2 },
  { id: 'b', title: 'B', estimatedCostUsd: 0.1 },
  { id: 'c', title: 'C', estimatedCostUsd: 0.15 },
  { id: 'd', title: 'D', estimatedCostUsd: 0.25 }
]
const budgetPlan = routeAwareScheduler(budgetSubtasks, routing, { limitUsd: 0.3 }, { activeSlots: 10 })
check('0.10+0.15=0.25 fits under 0.30', budgetPlan.totalBudgetAllocatedUsd, 0.25)
check('within cap', budgetPlan.budgetWithinLimit, true)
check('exactly 2 run', budgetPlan.plan.filter((e) => e.mode === 'run').length, 2)
check('over-budget a deferred by budget', budgetPlan.plan.find((e) => e.taskId === 'a')?.waitReason, 'budget')
check('over-budget d deferred by budget', budgetPlan.plan.find((e) => e.taskId === 'd')?.waitReason, 'budget')

const spentPlan = routeAwareScheduler(make(2, 0.1), routing, { limitUsd: 0.25, spentUsd: 0.1 }, { activeSlots: 10 })
check('spent subtracts from cap: one 0.10 task fits', spentPlan.totalBudgetAllocatedUsd, 0.1)
check('spent: one run', spentPlan.plan.filter((e) => e.mode === 'run').length, 1)

const noCapPlan = routeAwareScheduler(make(3, 5), routing, {}, { activeSlots: 10 })
check('no cap: all affordable', noCapPlan.budgetWithinLimit, true)
check('no cap: zero budget deferrals', noCapPlan.plan.filter((e) => e.waitReason === 'budget').length, 0)

const costCapPlan = routeAwareScheduler(
  [{ id: 'a', title: 'A', estimatedCostUsd: 0.4, costCapUsd: 0.12 }],
  routing,
  { limitUsd: 0.3 },
  { activeSlots: 10 }
)
check('per-task costCap caps allocation', costCapPlan.plan[0].budgetUsd, 0.12)
check('per-task costCap total', costCapPlan.totalBudgetAllocatedUsd, 0.12)

console.log('== DoD: capacity serialization ==')
check('default boundary = desktop active-child slot 2', MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY, 2)
check('default boundary = total active child 6', MAX_ACTIVE_CHILD_AGENTS, 6)

const capPlan = routeAwareScheduler(make(4), routing, { limitUsd: 10 }, {})
check('4 tasks @ 2 slots -> layers [2,2]', capPlan.concurrentBatchSizes, [2, 2])
checkTrue('capacity respected', capPlan.capacityRespected)
check('first 2 run', capPlan.plan.filter((e) => e.mode === 'run').length, 2)
check('last 2 wait on capacity', capPlan.plan.filter((e) => e.mode === 'wait' && e.waitReason === 'capacity').length, 2)
check('t0 in layer 0', capPlan.plan.find((e) => e.taskId === 't0')?.layer, 0)
check('t2 in layer 1', capPlan.plan.find((e) => e.taskId === 't2')?.layer, 1)

const loosePlan = routeAwareScheduler(make(3), routing, { limitUsd: 10 }, { activeSlots: 5 })
check('3 tasks @ 5 slots -> single layer [3]', loosePlan.concurrentBatchSizes, [3])
checkTrue('all run under loose capacity', loosePlan.plan.every((e) => e.mode === 'run'))

const combinedPlan = routeAwareScheduler(make(6), routing, { limitUsd: 0.03 }, { activeSlots: 2 })
checkTrue('combined: total never exceeds cap', combinedPlan.totalBudgetAllocatedUsd <= 0.03)
checkTrue('combined: capacity respected', combinedPlan.capacityRespected)
// budget funds exactly 3 of the 6 tasks -> layers [2,1]; the rest are budget-deferred
check('combined: affordable 3 layered [2,1]', combinedPlan.concurrentBatchSizes, [2, 1])
check('combined: 3 budget-deferred', combinedPlan.plan.filter((e) => e.waitReason === 'budget').length, 3)

const capacityOnlyPlan = routeAwareScheduler(make(6), routing, {}, { activeSlots: 2 })
check('no cap: pure capacity layering [2,2,2]', capacityOnlyPlan.concurrentBatchSizes, [2, 2, 2])
check('no cap: first 2 run', capacityOnlyPlan.plan.filter((e) => e.mode === 'run').length, 2)
check('no cap: 4 wait on capacity', capacityOnlyPlan.plan.filter((e) => e.mode === 'wait' && e.waitReason === 'capacity').length, 4)

console.log('== boundaries ==')
const emptyPlan = routeAwareScheduler([], routing, {})
check('empty plan has no entries', emptyPlan.plan.length, 0)
check('empty plan has no layers', emptyPlan.concurrentBatchSizes, [])

const singlePlan = routeAwareScheduler([{ id: 'solo', title: 'Solo', estimatedCostUsd: 0.5 }], routing, { limitUsd: 1 })
check('single task runs', singlePlan.plan[0].mode, 'run')
check('single task in layer 0', singlePlan.plan[0].layer, 0)
check('single task budget', singlePlan.totalBudgetAllocatedUsd, 0.5)

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)
