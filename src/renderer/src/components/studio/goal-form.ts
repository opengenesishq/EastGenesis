import type { AcceptanceSpec, Goal, GoalBudget, GoalContract, GoalRiskLevel } from '../../../../shared/project-workspace-types'
import { parseBillingDeadline } from '../../lib/goal-billing-deadline'

export const deliverablePrefix = '交付物：'
const lines = (text: string) => text.split(/\r?\n/).map(value => value.trim()).filter(Boolean)

/** A reordered line keeps its ID. Preserve positional IDs on edits even when
 * other lines move, and never duplicate one ID on two criteria. */
function acceptanceRows(text: string, existing: AcceptanceSpec[]) {
  const criteria = lines(text)
  const available = new Set(existing)
  const matched = criteria.map(value => {
    const row = existing.find(item => available.has(item) && item.criterion === value)
    if (row) available.delete(row)
    return row
  })
  return criteria.map((criterion, index) => {
    const old = matched[index] ?? (available.has(existing[index]) ? existing[index] : undefined)
    return { id: old?.id ?? crypto.randomUUID(), criterion, required: old?.required ?? true }
  })
}

export function goalFormValues(data: FormData, existing?: Goal): { title: string; contract: GoalContract } {
  const text = (key: string) => String(data.get(key) ?? '').trim()
  const number = (key: string) => text(key) ? Number(text(key)) : undefined
  const currentDeadline = existing?.budget?.billingDeadlineAt
  const budget: GoalBudget = {
    billingDeadlineAt: data.has('budget-deadline') ? parseBillingDeadline(text('budget-deadline'), currentDeadline) : currentDeadline,
    amount: number('budget-amount'), currency: text('budget-currency').toUpperCase() || undefined,
    maxRuns: number('budget-runs'), maxTokens: number('budget-tokens'), maxConcurrentRuns: existing?.budget?.maxConcurrentRuns
  }
  const due = text('due')
  const contract: GoalContract = {
    objective: text('objective'),
    background: text('background') || undefined,
    constraints: [...lines(text('constraints')), ...lines(text('deliverables')).map(item => deliverablePrefix + item)],
    forbiddenActions: lines(text('forbidden')),
    successCriteria: lines(text('success')),
    riskLevel: text('risk') as GoalRiskLevel,
    acceptance: acceptanceRows(text('acceptance'), existing?.acceptance ?? []),
    dueAt: due === goalLocalDate(existing?.dueAt) ? existing?.dueAt : due ? new Date(due + 'T23:59:59').getTime() : undefined,
    // A missing budget means "keep current". Send an explicit empty budget to clear the final limit.
    budget: Object.values(budget).some(value => value !== undefined) || existing?.budget ? budget : undefined
  }
  return { title: text('title'), contract }
}

export function goalLocalDate(dueAt?: number) {
  if (dueAt == null) return ''
  const date = new Date(dueAt)
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}
