import { monthKeyFor } from '../../shared/budget'
import { heldOrSettledUsd, monthlyRequestUsage, unknownCharge } from './monthly-request-usage'
import { ModelRouteError } from '../model/model-route-error'
import type { BudgetSession, RequestBudgetDocument, RequestBudgetReservation, RequestBudgetScope, RequestBudgetSnapshot } from './request-budget-types'

export function requestBudgetSnapshot(document: RequestBudgetDocument, scope: RequestBudgetScope, now = Date.now()): RequestBudgetSnapshot {
  const monthly = scope.monthlyObservations && monthlyRequestUsage(document, scope.monthlyObservations, now)
  let monthlySpentUsd = monthly?.accountedUsd ?? scope.monthlyTextSpentUsd
  let sessionSpentUsd = scope.sessionTextCostUsd
  let monthlyUnknown = Boolean(monthly?.unknownCount)
  let sessionUnknown = false
  let actualTextCostUsd: number | undefined
  // Build per-read indexes. A new reservation, receipt or SDK alias must be
  // visible on the next read, including the check just before dispatch.
  const charges = new Map<string, RequestBudgetReservation[]>()
  for (const entry of document.reservations) {
    if (entry.status === 'released') continue
    const rows = charges.get(entry.sessionKey)
    if (rows) rows.push(entry)
    else charges.set(entry.sessionKey, [entry])
  }
  const costs = observedCostIndex(scope.observedSessions)
  const aggregates = (scope.aggregateBudgets ?? []).map(budget => {
    const members = new Set(budget.sessionIds)
    const projectedCost = observedCostIndex(scope.observedSessions.filter(row => members.has(row.id)))
    return { ...budget, members, projectedCost, spent: budget.textSpentUsd, pending: 0, unknown: false,
      recorded: budget.textSpentUsd, reservedUsd: 0, reservedCount: 0, unpricedReservedCount: 0, uncertainHeldUsd: 0, uncertainCount: 0,
      floors: (budget.textCostFloors ?? []).map(floor => ({ ...floor, members: new Set(floor.sessionIds),
        spent: floor.observedUsd, recorded: floor.observedUsd })) }
  })
  const month = monthKeyFor(now)
  for (const session of document.sessions) {
    const own = sameBudgetSession(session, scope)
    const entries = charges.get(session.key) ?? []
    const observed = Math.max(session.observedTextUsd, own ? scope.sessionTextCostUsd : 0, costs(session))
    const settledText = entries.filter((entry) => entry.kind === 'model' && entry.status === 'settled')
      .reduce((sum, entry) => sum + (entry.actualUsd ?? entry.estimatedUsd ?? 0), 0)
    // Completion can reach this ledger before Session/history cost projection.
    // Retain only that unreflected delta, so a later projection is not charged twice.
    const unreflected = Math.max(0, session.baselineTextUsd + settledText - observed)
    const pendingText = entries.filter((entry) => entry.kind === 'model' && entry.status !== 'settled')
    const unpricedText = entries.filter((entry) => entry.kind === 'model' && entry.status === 'settled' && entry.actualUsd === undefined)
    const media = entries.filter((entry) => entry.kind === 'media')
    if (!monthly) {
      // Old callers supply only a lump sum. Limit the unprojected delta to
      // charges that can fall in this month. Never age out a missing receipt.
      const monthlyMedia = media.filter(entry => entry.status !== 'settled' || unknownCharge(entry) || monthKeyFor(entry.createdAt) === month)
      const dated = entries.filter(entry => entry.kind === 'model' && entry.status === 'settled' &&
        (unknownCharge(entry) || monthKeyFor(entry.createdAt) === month))
      const cap = sumCharges(dated) + (monthKeyFor(session.createdAt) === month ? session.baselineTextUsd : 0)
      monthlySpentUsd += Math.min(unreflected, cap) + sumCharges(pendingText) + sumCharges(monthlyMedia)
      monthlyUnknown ||= [...pendingText, ...monthlyMedia, ...unpricedText].some(unknownCharge)
    }
    for (const aggregate of aggregates) {
      if (!session.aggregateBudgetIds?.includes(aggregate.id) && !(own && scope.aggregateBudgetIds?.includes(aggregate.id)) &&
          !session.sessionIds.some((id) => aggregate.members.has(id))) continue
      // A sibling may not have a history row yet, or its row may have been
      // deleted. Its durable observed cost still belongs to the canonical Goal.
      const projected = aggregate.projectedCost(session)
      const unprojected = Math.max(0, observed + unreflected - projected)
      aggregate.spent += unprojected
      const recordedText = Math.max(observed, session.baselineTextUsd + entries.filter(entry => entry.kind === 'model' && entry.status === 'settled')
        .reduce((sum, entry) => sum + (entry.actualUsd ?? 0), 0))
      const recordedDelta = Math.max(0, recordedText - projected)
      aggregate.recorded += recordedDelta + media.filter(entry => entry.status === 'settled').reduce((sum, entry) => sum + (entry.actualUsd ?? 0), 0)
      const reserved = entries.filter(entry => entry.status === 'reserved')
      const uncertain = entries.filter(unknownCharge)
      aggregate.reservedUsd += sumCharges(reserved)
      aggregate.reservedCount += reserved.length
      aggregate.unpricedReservedCount += reserved.filter(entry => entry.actualUsd === undefined && entry.estimatedUsd === undefined).length
      aggregate.uncertainHeldUsd += sumCharges(uncertain.filter(entry => entry.status !== 'reserved'))
      aggregate.uncertainCount += uncertain.length
      for (const floor of aggregate.floors) {
        if (session.aggregateBudgetIds?.includes(floor.id) || (own && scope.aggregateBudgetIds?.includes(floor.id)) ||
            session.sessionIds.some((id) => floor.members.has(id))) {
          floor.spent += unprojected
          floor.recorded += recordedDelta
        }
      }
      aggregate.pending += sumCharges(pendingText) + sumCharges(media)
      aggregate.unknown ||= [...pendingText, ...media, ...unpricedText].some(unknownCharge)
    }
    if (own) {
      const completed = entries.filter((entry) => entry.kind === 'model' && entry.status === 'settled')
      actualTextCostUsd = !unpricedText.length && !pendingText.some(unknownCharge)
        ? Math.max(observed, session.baselineTextUsd + completed.reduce((sum, entry) => sum + (entry.actualUsd ?? 0), 0)) : undefined
      sessionSpentUsd = observed + unreflected + sumCharges(pendingText) + sumCharges(media)
      sessionUnknown = [...pendingText, ...media, ...unpricedText].some(unknownCharge)
    }
  }
  return {
    ...(aggregates.length ? { aggregateRemainingUsd: aggregates.filter(budget => budget.limitUsd !== undefined).map((budget) => remaining(budget.limitUsd,
      budget.spent + budget.floors.reduce((sum, floor) => sum + Math.max(0, floor.minimumUsd - floor.spent), 0) + budget.pending,
      budget.unknown)!), aggregateUsage: aggregates.map(budget => ({
        id: budget.id,
        recordedSpentUsd: budget.recorded + budget.floors.reduce((sum, floor) => sum + Math.max(0, floor.minimumUsd - floor.recorded), 0),
        accountedUsd: budget.spent + budget.floors.reduce((sum, floor) => sum + Math.max(0, floor.minimumUsd - floor.spent), 0) + budget.pending,
        reservedUsd: budget.reservedUsd, reservedCount: budget.reservedCount,
        unpricedReservedCount: budget.unpricedReservedCount,
        uncertainHeldUsd: budget.uncertainHeldUsd, uncertainCount: budget.uncertainCount,
        remainingUsd: budget.uncertainCount ? undefined : remaining(budget.limitUsd,
          budget.spent + budget.floors.reduce((sum, floor) => sum + Math.max(0, floor.minimumUsd - floor.spent), 0) + budget.pending, false),
        admissionBlocked: budget.limitUsd !== undefined && budget.unknown
      })) } : {}),
    actualTextCostUsd, sessionSpentUsd, monthlySpentUsd, sessionUnknown, monthlyUnknown,
    sessionRemainingUsd: remaining(scope.sessionLimitUsd, sessionSpentUsd, sessionUnknown),
    monthlyRemainingUsd: remaining(scope.monthlyLimitUsd, monthlySpentUsd, monthlyUnknown)
  }
}

export function assertRequestBudget(snapshot: RequestBudgetSnapshot, estimatedUsd: number | undefined): void {
  for (const remaining of [snapshot.sessionRemainingUsd, snapshot.monthlyRemainingUsd, ...(snapshot.aggregateRemainingUsd ?? [])]) {
    if (remaining === undefined) continue
    if (remaining <= 0) throw new ModelRouteError('ROUTING_BUDGET_EXHAUSTED', '任务、目标或月度预算已耗尽，或存在费用待对账的请求。')
    // Adding independent decimal holds can leave e.g. 0.29999999999999993
    // for a 0.30 request. Allow only floating-point roundoff, never a cent
    // or a whole billing unit. The exhausted check above remains strict.
    const roundoff = Math.min(1e-12, 4 * Number.EPSILON * remaining)
    if (estimatedUsd === undefined || estimatedUsd - remaining > roundoff) {
      throw new ModelRouteError('ROUTING_BUDGET_UNAFFORDABLE', '请求未定价或超过任务、目标或月度剩余预算，未发送请求。')
    }
  }
}

export function sameBudgetSession(session: BudgetSession, scope: Pick<RequestBudgetScope, 'sessionId' | 'sdkSessionId'>): boolean {
  return session.sessionIds.includes(scope.sessionId) || Boolean(scope.sdkSessionId && session.sdkSessionId === scope.sdkSessionId)
}

/** Same id OR non-empty SDK identity as sameBudgetSession. Never sum aliases.
 * Filter to aggregate membership before indexing so an out-of-scope row with
 * the same SDK id cannot lower a Goal's unprojected cost. */
function observedCostIndex(rows: RequestBudgetScope['observedSessions']) {
  const ids = new Map<string, number>(), sdk = new Map<string, number>()
  for (const row of rows) {
    ids.set(row.id, Math.max(ids.get(row.id) ?? 0, row.costUsd))
    if (row.sdkSessionId) sdk.set(row.sdkSessionId, Math.max(sdk.get(row.sdkSessionId) ?? 0, row.costUsd))
  }
  return (session: BudgetSession): number => {
    let max = session.sdkSessionId ? sdk.get(session.sdkSessionId) ?? 0 : 0
    for (const id of session.sessionIds) max = Math.max(max, ids.get(id) ?? 0)
    return max
  }
}

function sumCharges(entries: RequestBudgetReservation[]): number {
  return entries.reduce((sum, entry) => sum + heldOrSettledUsd(entry), 0)
}

function remaining(limit: number | undefined, spent: number, unknown: boolean): number | undefined {
  return limit === undefined ? undefined : unknown ? 0 : Math.max(0, limit - spent)
}
