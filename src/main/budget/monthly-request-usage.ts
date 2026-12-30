import { monthKeyFor, type MonthlyRequestUsage } from '../../shared/budget'
import type { BudgetSession, RequestBudgetDocument, RequestBudgetReservation } from './request-budget-types'

export interface MonthlyObservation {
  id: string
  sdkSessionId?: string
  costUsd: number
  at?: number
  active?: boolean
  providerId?: string
}

type ObservationSource = Pick<MonthlyObservation, 'id' | 'sdkSessionId' | 'costUsd' | 'providerId'> &
  { createdAt?: number; updatedAt?: number }

/** Keep dates, rather than a precomputed total, across a queue or a month boundary. */
export function monthlyObservations(history: ObservationSource[], active: ObservationSource[]): MonthlyObservation[] {
  const rows = (items: ObservationSource[], current: boolean) => items.filter(item => item.id).map(item => ({
    id: item.id, sdkSessionId: item.sdkSessionId, providerId: item.providerId, costUsd: item.costUsd ?? 0,
    active: current, at: item.updatedAt || item.createdAt
  }))
  return [...rows(history, false), ...rows(active, true)]
}

export function unknownCharge(entry: RequestBudgetReservation): boolean {
  return entry.status === 'unknown' || (entry.status === 'settled' && entry.actualUsd === undefined) ||
    (entry.status === 'reserved' && entry.estimatedUsd === undefined)
}

export function heldOrSettledUsd(entry: RequestBudgetReservation): number {
  return entry.status === 'unknown'
    ? Math.max(entry.observedUsd ?? 0, entry.estimatedUsd ?? 0, entry.actualUsd ?? 0)
    : entry.actualUsd ?? entry.estimatedUsd ?? 0
}

interface Group {
  session?: BudgetSession
  observations: MonthlyObservation[]
  settledTextUsd: number
}

/** Actual charges belong to the local month in which a request was reserved.
 * Holds remain until a receipt arrives, even across restarts and New Year.
 * Only the residual for which no request exists may use an observation date.
 * Session and Goal limits are lifetime totals and never consume this projection. */
export function monthlyRequestUsage(document: RequestBudgetDocument, observations: MonthlyObservation[], now = Date.now()): MonthlyRequestUsage {
  const monthKey = monthKeyFor(now)
  const inMonth = (at: number) => monthKeyFor(at) === monthKey
  const groups = new Set<Group>()
  const identities = new Map<string, Group>()
  const ledger = new Map<string, Group>()
  const bind = (id: string, group: Group) => {
    const found = identities.get(id)
    if (found && found !== group) throw new Error('Ambiguous budget ownership')
    identities.set(id, group)
  }
  for (const session of document.sessions) {
    const group: Group = { session, observations: [], settledTextUsd: 0 }
    groups.add(group)
    ledger.set(session.key, group)
    for (const id of session.sessionIds) bind('id:' + id, group)
    if (session.sdkSessionId) bind('sdk:' + session.sdkSessionId, group)
  }
  // Register SDK aliases first, including a restored session with a new local id.
  for (const row of observations) {
    if (!row.id || !Number.isFinite(row.costUsd) || row.costUsd < 0) throw new Error('Invalid monthly cost observation')
    const group = identities.get('id:' + row.id)
    if (group && row.sdkSessionId) bind('sdk:' + row.sdkSessionId, group)
  }
  for (const withSdk of [true, false]) for (const row of observations) {
    if (Boolean(row.sdkSessionId) !== withSdk) continue
    const id = 'id:' + row.id
    const sdk = row.sdkSessionId && 'sdk:' + row.sdkSessionId
    const group: Group = identities.get(id) ?? (sdk ? identities.get(sdk) : undefined) ?? { observations: [], settledTextUsd: 0 }
    groups.add(group)
    bind(id, group)
    if (sdk) bind(sdk, group)
    group.observations.push(row)
  }

  let textUsd = 0, mediaUsd = 0, heldUsd = 0, legacyUsd = 0, unknownCount = 0, heldCount = 0
  const providers = new Map<string, number>()
  const add = (provider: string | undefined, amount: number) => {
    if (amount > 0) providers.set(provider || '', (providers.get(provider || '') ?? 0) + amount)
  }
  for (const entry of document.reservations) {
    if (entry.status === 'released') continue
    const group = ledger.get(entry.sessionKey)
    if (!group) throw new Error('Unowned budget charge')
    if (entry.status !== 'settled' || entry.actualUsd === undefined) {
      if (unknownCharge(entry)) unknownCount++
      heldCount++
      const amount = heldOrSettledUsd(entry)
      heldUsd += amount
      add(entry.providerId, amount)
      continue
    }
    if (entry.kind === 'model') group.settledTextUsd += entry.actualUsd
    if (!inMonth(entry.createdAt)) continue
    if (entry.kind === 'model') textUsd += entry.actualUsd
    else mediaUsd += entry.actualUsd
    add(entry.providerId, entry.actualUsd)
  }
  for (const { session, observations: rows, settledTextUsd } of groups) {
    const baseline = session?.baselineTextUsd ?? 0
    const latest = rows.reduce<MonthlyObservation | undefined>((best, row) =>
      !best || row.costUsd > best.costUsd || (row.costUsd === best.costUsd &&
        (row.active || (!best.active && (row.at ?? 0) >= (best.at ?? 0)))) ? row : best, undefined)
    const observed = Math.max(session?.observedTextUsd ?? 0, latest?.costUsd ?? 0)
    const residual = Math.max(0, observed - (baseline + settledTextUsd))
    // The opening balance predates the very first hold. A later edit must not
    // move it to another month. Keep undated legacy deltas conservative.
    let legacy = session && inMonth(session.createdAt) ? baseline : 0
    const persisted = session?.observedTextUsd === observed && session.observedAt
    const at = persisted || (latest && latest.costUsd === observed && !latest.active ? latest.at : undefined)
    if (!at || inMonth(at)) legacy += residual
    legacyUsd += legacy
    add(latest?.providerId, legacy)
  }
  const accountedUsd = textUsd + mediaUsd + heldUsd + legacyUsd
  if (!Number.isFinite(accountedUsd)) throw new Error('Invalid monthly total')
  return { state: 'ready', monthKey, textUsd, mediaUsd, legacyUsd, heldUsd, heldCount, unknownCount, accountedUsd,
    providers: [...providers].map(([providerId, usd]) => ({ providerId, usd })) }
}
