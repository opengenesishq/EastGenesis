import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { reviewedAmount, type ChargeReviewInput, type ChargeReviewResult, type TaskChargeList, type TaskChargeRow } from '../../shared/task-charge-types'
import { join, resolve } from 'node:path'
import { writeDurableFileSync } from '../durable-file'
import { ModelRouteError } from '../model/model-route-error'
import { assertRequestBillingDeadline } from './request-billing-deadline'
import { assertRequestBudget, requestBudgetSnapshot, sameBudgetSession } from './request-budget-accounting'
import type { RequestBudgetDocument, RequestBudgetReservation, RequestBudgetScope, ReserveRequestBudgetInput } from './request-budget-types'
export type { RequestBudgetScope, ReserveRequestBudgetInput } from './request-budget-types'

// Only the single-instance owner may run this before admitting any work. There
// is no timeout that proves an in-flight provider request was never billed.
const interruptedRecoveryPending = new Set<string>()
// A provider can finish while its SQL receipt is still queued. The main process
// is the sole writer. Keep the durable hold intact until the SQL write returns,
// and overlay newly known risk only for admission. A crash leaves the durable
// reservation for the existing interrupted-request recovery, never a refund.
type PendingCharge = { actualUsd?: number; observedUsd?: number }
type PendingSettlement = PendingCharge & { owner: symbol }
const completing = new Map<string, Map<string, PendingSettlement>>()

export function protectPendingModelCharge(rootDir: string, id: string, charge: PendingCharge): symbol {
  const file = budgetFile(rootDir)
  const pending = completing.get(file) ?? new Map<string, PendingSettlement>()
  if (pending.has(id)) throw new Error('Request completion is already pending')
  const owner = Symbol('pending model receipt')
  pending.set(id, { ...charge, owner })
  completing.set(file, pending)
  return owner
}

function admissionSnapshot(input: Pick<ReserveRequestBudgetInput, 'rootDir' | 'scope' | 'now'>, document: RequestBudgetDocument) {
  const pending = completing.get(budgetFile(input.rootDir))
  if (!pending?.size) return requestBudgetSnapshot(document, input.scope, input.now)
  const reservations = document.reservations.map(entry => {
    const charge = pending.get(entry.id)
    if (entry.status !== 'reserved' || !charge) return entry
    if (!finiteMoney(charge.actualUsd)) return { ...entry, status: 'unknown' as const,
      observedUsd: finiteMoney(charge.observedUsd) ? charge.observedUsd : undefined }
    // A cheaper completion cannot release capacity early. A cost over the
    // estimate must be visible even to peers already waiting at the wire.
    return entry.estimatedUsd === undefined || entry.estimatedUsd >= charge.actualUsd
      ? entry : { ...entry, estimatedUsd: charge.actualUsd }
  })
  return requestBudgetSnapshot({ ...document, reservations }, input.scope, input.now)
}

export function recoverInterruptedRequestBudgets(rootDir: string): number {
  const key = budgetFile(rootDir)
  interruptedRecoveryPending.add(key)
  const document = readBudgetDocument(rootDir)
  const orphaned = document.reservations.filter(entry => entry.status === 'reserved')
  if (orphaned.length) {
    const now = Date.now()
    for (const entry of orphaned) { entry.status = 'unknown'; entry.updatedAt = now }
    writeBudgetDocument(rootDir, document)
  }
  completing.delete(key)
  interruptedRecoveryPending.delete(key)
  return orphaned.length
}

/** One synchronous durable transaction before a billable request. The application
 * has one main process per userData root; no await may split this barrier. */
export function reserveRequestBudget(input: ReserveRequestBudgetInput): RequestBudgetReservation & { reused: boolean } {
  if (interruptedRecoveryPending.has(budgetFile(input.rootDir))) recoverInterruptedRequestBudgets(input.rootDir)
  validateScope(input.scope)
  assertRequestBillingDeadline(input.scope, input.now)
  if (!input.id || !input.providerId || !money(input.estimatedUsd)) throw new Error('Invalid request budget reservation')
  const document = readBudgetDocument(input.rootDir)
  const existing = document.reservations.find((entry) => entry.id === input.id)
  if (existing) {
    assertReservationReplay(document, existing, input)
    if (existing.status === 'released') {
      assertRequestBudget(admissionSnapshot(input, document), input.estimatedUsd)
      existing.status = 'reserved'
      delete existing.actualUsd
      delete existing.observedUsd
      existing.createdAt = existing.updatedAt = input.now ?? Date.now()
      bindAggregateBudgets(document.sessions.find((entry) => entry.key === existing.sessionKey)!, input.scope)
      writeBudgetDocument(input.rootDir, document)
      return { ...existing, reused: false }
    }
    return { ...existing, reused: true }
  }
  const now = input.now ?? Date.now()
  let session = document.sessions.find((entry) => sameBudgetSession(entry, input.scope))
  if (!session) {
    session = { key: input.scope.sessionId, sessionIds: [input.scope.sessionId], sdkSessionId: input.scope.sdkSessionId,
      baselineTextUsd: input.scope.sessionTextCostUsd, observedTextUsd: input.scope.sessionTextCostUsd, createdAt: now }
    document.sessions.push(session)
  }
  bindAggregateBudgets(session, input.scope)
  assertRequestBudget(admissionSnapshot({ ...input, now }, document), input.estimatedUsd)
  session.sessionIds = [...new Set([...session.sessionIds, input.scope.sessionId])]
  session.sdkSessionId ??= input.scope.sdkSessionId
  if (input.scope.sessionTextCostUsd > session.observedTextUsd) {
    session.observedTextUsd = input.scope.sessionTextCostUsd
    session.observedAt = now
  }
  const reservation: RequestBudgetReservation = { id: input.id, kind: input.kind, sessionKey: session.key,
    ...(input.scope.taskOwner ? { taskOwnerDigest: taskOwnerDigest(input.scope.sessionId, input.scope.taskOwner) } : {}),
    providerId: input.providerId, model: input.model, estimatedUsd: input.estimatedUsd,
    status: 'reserved', createdAt: now, updatedAt: now }
  document.reservations.push(reservation)
  writeBudgetDocument(input.rootDir, document)
  return { ...reservation, reused: false }
}

/** Recheck after any asynchronous start/queue work. Exclude just this hold to
 * allow an exact fit, retaining every sibling reservation and any new charge. */
export function assertReservedRequestBudget(input: ReserveRequestBudgetInput): void {
  validateScope(input.scope)
  const document = readBudgetDocument(input.rootDir)
  const reservation = document.reservations.find(entry => entry.id === input.id)
  if (reservation?.status !== 'reserved' || completing.get(budgetFile(input.rootDir))?.has(input.id)) {
    throw new ModelRouteError('ROUTING_INVALID_BUDGET', '费用预留已失效，未发送新请求。')
  }
  assertReservationReplay(document, reservation, input)
  const others = { ...document, reservations: document.reservations.filter(entry => entry.id !== reservation.id) }
  assertRequestBudget(admissionSnapshot(input, others), reservation.estimatedUsd)
  assertRequestBillingDeadline(input.scope, input.now)
}

export function readRequestBudgetSnapshot(rootDir: string, scope: RequestBudgetScope, now = Date.now()) {
  validateScope(scope)
  return admissionSnapshot({ rootDir, scope, now }, readBudgetDocument(rootDir))
}

/** Unknown results retain the reservation. Only a receipt or a proven
 * pre-send failure may release funds; cancellation alone is not a refund. */
export function settleRequestBudget(input: {
  rootDir: string; id: string; status: 'reserved' | 'settled' | 'unknown' | 'released'; actualUsd?: number
  observedUsd?: number; settlementOwner?: symbol
}): void {
  if (!money(input.actualUsd) || !money(input.observedUsd) ||
      (input.observedUsd !== undefined && input.status !== 'unknown') ||
      (input.status === 'released' && (input.actualUsd ?? 0) !== 0) ||
      (input.status !== 'released' && input.status !== 'settled' && input.actualUsd !== undefined)) {
    throw new Error('Invalid request budget settlement')
  }
  const file = budgetFile(input.rootDir)
  const pending = completing.get(file)
  const hold = pending?.get(input.id)
  if (hold?.owner !== input.settlementOwner ||
      (input.settlementOwner && (input.status === 'released' || input.status === 'reserved'))) {
    throw new Error('Only the pending model receipt may settle its reservation')
  }
  // Settlement below is synchronous. On a read or write failure, keep a
  // pending charge uncertain until recovery instead of admitting new work
  // against an unconfirmed balance. A successful write removes this overlay.
  if (hold) {
    hold.observedUsd = hold.actualUsd ?? hold.observedUsd
    delete hold.actualUsd
  }
  const document = readBudgetDocument(input.rootDir)
  const entry = document.reservations.find((item) => item.id === input.id)
  if (!entry) throw new Error('Request budget reservation is missing')
  if (entry.status === 'released') {
    if (input.status === 'released') return
    throw new Error('Released request budget cannot be reused')
  }
  if (entry.status === 'settled' && entry.actualUsd !== undefined) {
    if (input.status === 'released' || (input.actualUsd !== undefined && input.actualUsd !== entry.actualUsd)) {
      throw new Error('A confirmed request charge cannot be replaced or refunded by replay')
    }
    return
  }
  if (entry.status !== 'reserved' && (input.status === 'reserved' || input.status === 'released')) {
    throw new Error('An uncertain request charge requires a receipt')
  }
  entry.status = input.status === 'settled' && input.actualUsd === undefined ? 'unknown' : input.status
  if (input.observedUsd !== undefined) entry.observedUsd = Math.max(entry.observedUsd ?? 0, input.observedUsd)
  if (entry.status !== 'unknown') delete entry.observedUsd
  if (input.actualUsd !== undefined) entry.actualUsd = input.actualUsd
  entry.updatedAt = Date.now()
  writeBudgetDocument(input.rootDir, document)
  if (pending?.delete(input.id) && !pending.size) completing.delete(file)
}

export function readBudgetDocument(rootDir: string): RequestBudgetDocument {
  const file = budgetFile(rootDir)
  if (!existsSync(file)) return { schemaVersion: 1, sessions: [], reservations: [] }
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.sessions) || !Array.isArray(value.reservations)) {
    throw new Error('Request budget ledger is invalid; repair it before new requests')
  }
  for (const entry of value.sessions) validateStoredSession(entry)
  for (const entry of value.reservations) validateStoredReservation(entry)
  const document = value as unknown as RequestBudgetDocument // Validated persisted schema boundary.
  const references = document.reservations.flatMap(entry => entry.operatorReceipt ? [entry.operatorReceipt.referenceHash] : [])
  const sessionKeys = new Set(document.sessions.map(entry => entry.key))
  if (new Set(references).size !== references.length ||
      sessionKeys.size !== document.sessions.length ||
      new Set(document.reservations.map((entry) => entry.id)).size !== document.reservations.length ||
      document.reservations.some(entry => !sessionKeys.has(entry.sessionKey))) {
    throw new Error('Request budget ledger identity is invalid')
  }
  return document
}

export interface ChargeOwner {
  sessionId: string
  sdkSessionId?: string
  projectId: string
  goalId: string
  workItemId: string
  createdAt: number
}

const isReceiptHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function taskOwnerDigest(id: string, owner: NonNullable<RequestBudgetScope['taskOwner']>) {
  return hash([id, owner.createdAt, owner.projectId, owner.goalId, owner.workItemId])
}

function matchesChargeOwner(session: RequestBudgetDocument['sessions'][number], owner: ChargeOwner): boolean {
  const goals = session.aggregateBudgetIds?.filter(id => id.startsWith('goal:')) ?? []
  // An old reservation has no per-run identity. Do not assign shared or
  // transferred history to a different session on the strength of the goal alone.
  return goals.length === 1 && goals[0] === 'goal:' + owner.projectId + ':' + owner.goalId &&
    (!session.sdkSessionId || session.sdkSessionId === owner.sdkSessionId) &&
    session.sessionIds.length === 1 && session.key === owner.sessionId
}

function ownCharges(document: RequestBudgetDocument, owner: ChargeOwner) {
  const sessions = document.sessions.filter(s => s.sessionIds.includes(owner.sessionId))
  if (sessions.length !== 1 || !matchesChargeOwner(sessions[0], owner)) return []
  const [session] = sessions
  const binding = taskOwnerDigest(owner.sessionId, owner)
  return document.reservations.filter(entry => entry.sessionKey === session.key && entry.createdAt >= owner.createdAt &&
    (entry.taskOwnerDigest === undefined ? Boolean(session.sdkSessionId && session.sdkSessionId === owner.sdkSessionId)
      : entry.taskOwnerDigest === binding) &&
    (entry.status === 'unknown' || (entry.status === 'settled' && entry.actualUsd === undefined) || entry.operatorReceipt))
}

function chargeRow(owner: ChargeOwner, entry: RequestBudgetReservation): TaskChargeRow {
  const label = typeof entry.model === 'string' && /^[\p{L}\d_.:/ -]{1,100}$/u.test(entry.model) &&
    !/https?:|sk-|token|password|bearer|secret/i.test(entry.model) ? entry.model : ''
  return {
    token: hash([owner.sessionId, owner.createdAt, owner.sdkSessionId, owner.projectId, owner.goalId, owner.workItemId, entry]),
    requestCode: hash([entry.id, entry.sessionKey, entry.providerId, entry.createdAt]).slice(0, 12),
    kind: entry.kind, providerCode: hash(entry.providerId).slice(0, 10), model: label, at: entry.createdAt,
    estimate: entry.estimatedUsd, observed: entry.observedUsd ?? entry.operatorReceipt?.previousObservedUsd,
    ...(entry.operatorReceipt ? { receipt: { usd: entry.actualUsd!, reviewedAt: entry.operatorReceipt.reviewedAt,
      referenceTag: entry.operatorReceipt.referenceHash.slice(0, 12) } } : {})
  }
}

/** Return only navigable session references, never sibling charges or tokens.
 * A legacy row can still be reviewed in its own task. It cannot establish
 * cross-task ownership without the exact original task binding. */
function pendingChargeTasks(doc: RequestBudgetDocument, scope: ChargeOwner, candidates: ChargeOwner[]): NonNullable<TaskChargeList['sources']> {
  const identities = new Map<string, RequestBudgetDocument['sessions'][number] | null>()
  for (const session of doc.sessions) for (const id of session.sessionIds) {
    identities.set(id, identities.has(id) ? null : session)
  }
  const pending = new Map<string, RequestBudgetReservation[]>()
  for (const entry of doc.reservations) {
    if (entry.operatorReceipt || !(entry.status === 'unknown' || (entry.status === 'settled' && entry.actualUsd === undefined))) continue
    const existing = pending.get(entry.sessionKey)
    if (existing) existing.push(entry)
    else pending.set(entry.sessionKey, [entry])
  }
  const result: NonNullable<TaskChargeList['sources']> = []
  const seen = new Set<string>(), ambiguous = new Set<string>()
  for (const { sessionId } of candidates) {
    if (seen.has(sessionId)) ambiguous.add(sessionId)
    seen.add(sessionId)
  }
  for (const candidate of candidates) {
    const { sessionId, createdAt } = candidate
    const session = identities.get(sessionId), rows = pending.get(sessionId)
    if (!rows || !session || ambiguous.has(sessionId) || !validTime(createdAt) || !candidate.workItemId ||
        candidate.goalId !== scope.goalId || candidate.projectId !== scope.projectId || !matchesChargeOwner(session, candidate)) continue
    const binding = taskOwnerDigest(sessionId, candidate)
    const count = rows.filter(row => row.createdAt >= createdAt && (row.taskOwnerDigest === binding ||
      (row.taskOwnerDigest === undefined && sessionId === scope.sessionId && session.sdkSessionId &&
        session.sdkSessionId === scope.sdkSessionId && binding === taskOwnerDigest(scope.sessionId, scope)))).length
    if (count) result.push({ sessionId, createdAt, pending: count })
  }
  return result
}

export function listOwnCharges(rootDir: string, owner: ChargeOwner, candidates?: ChargeOwner[]): TaskChargeList {
  const document = readBudgetDocument(rootDir)
  const entries = ownCharges(document, owner)
  const pending = entries.filter(e => !e.operatorReceipt)
  const reviewed = entries.filter(e => e.operatorReceipt).sort((a, b) => b.updatedAt - a.updatedAt)
  return { sessionId: owner.sessionId, goalId: owner.goalId, workItemId: owner.workItemId,
    ...(candidates ? { sources: pendingChargeTasks(document, owner, candidates) } : {}),
    pending: pending.length, reviewed: reviewed.length,
    rows: [...pending.slice(0, 20), ...reviewed.slice(0, 5)].map(entry => chargeRow(owner, entry)) }
}

export function validChargeInput(value: unknown): value is ChargeReviewInput {
  return isRecord(value) && Object.keys(value).length === 3 &&
    ['token', 'referenceHash', 'amount'].every(key => Object.hasOwn(value, key)) &&
    isReceiptHash(value.token) && isReceiptHash(value.referenceHash) && reviewedAmount(value.amount) !== undefined
}

/** Run synchronously after native confirmation. The receipt and the released
 * hold must reach disk together. Neither a replay nor another task can consume
 * the same statement line. No credit, provider payment, permission or retry. */
export function recordOperatorCharge(rootDir: string, owner: ChargeOwner, input: ChargeReviewInput): ChargeReviewResult {
  if (!validChargeInput(input)) return 'invalid'
  const document = readBudgetDocument(rootDir)
  if (document.reservations.some(entry => entry.operatorReceipt?.referenceHash === input.referenceHash)) return 'duplicate'
  const row = ownCharges(document, owner).find(entry => !entry.operatorReceipt && chargeRow(owner, entry).token === input.token)
  if (!row) return 'stale'
  const now = Date.now()
  row.operatorReceipt = { referenceHash: input.referenceHash, reviewedAt: now, previousObservedUsd: row.observedUsd }
  row.actualUsd = reviewedAmount(input.amount)!
  row.status = 'settled'
  row.updatedAt = now
  delete row.observedUsd
  writeBudgetDocument(rootDir, document)
  return 'recorded'
}

function assertReservationReplay(document: RequestBudgetDocument, existing: RequestBudgetReservation, input: ReserveRequestBudgetInput) {
  const session = document.sessions.find((entry) => entry.key === existing.sessionKey)
  if (!session || !sameBudgetSession(session, input.scope) || existing.kind !== input.kind ||
      (existing.taskOwnerDigest && (!input.scope.taskOwner ||
        taskOwnerDigest(input.scope.sessionId, input.scope.taskOwner) !== existing.taskOwnerDigest)) ||
      existing.providerId !== input.providerId || existing.model !== input.model || existing.estimatedUsd !== input.estimatedUsd) {
    throw new Error('Request budget reservation identity conflict')
  }
  // Budget replay itself is never permission to send again. The caller's durable
  // ModelAttempt/MediaJob identity owns that decision.
  return existing
}

function writeBudgetDocument(rootDir: string, document: RequestBudgetDocument): void {
  writeDurableFileSync(budgetFile(rootDir), JSON.stringify(document))
}
function budgetFile(rootDir: string): string {
  if (!rootDir || !rootDir.trim()) throw new Error('Request budget root is required')
  return join(resolve(rootDir), 'request-budget-reservations.json')
}
function validateScope(scope: RequestBudgetScope): void {
  const owner = scope.taskOwner
  if (owner !== undefined && (!owner || !validTime(owner.createdAt) ||
    !optionalIds([owner.projectId, owner.goalId, owner.workItemId]))) throw new Error('Invalid budget task owner')
  if (!optionalIds(scope.aggregateBudgetIds)) throw new Error('Invalid aggregate request budget membership')
  if (scope.aggregateBudgets !== undefined && (!Array.isArray(scope.aggregateBudgets) || scope.aggregateBudgets.some((budget) =>
    !budget.id || !Array.isArray(budget.sessionIds) || budget.sessionIds.some((id) => typeof id !== 'string' || !id) ||
    typeof budget.limitUsd !== 'number' || !Number.isFinite(budget.limitUsd) || budget.limitUsd < 0 || !Number.isFinite(budget.textSpentUsd) || budget.textSpentUsd < 0 ||
    (budget.textCostFloors !== undefined && (!Array.isArray(budget.textCostFloors) || budget.textCostFloors.some((floor) =>
      !floor.id || !Array.isArray(floor.sessionIds) || !optionalIds(floor.sessionIds) ||
      !finiteMoney(floor.observedUsd) || !finiteMoney(floor.minimumUsd))))))) {
    throw new Error('Invalid aggregate request budget scope')
  }
  if (!scope.sessionId || !finiteMoney(scope.sessionTextCostUsd) || !finiteMoney(scope.monthlyTextSpentUsd) ||
      !money(scope.sessionLimitUsd) || !money(scope.monthlyLimitUsd) || !Array.isArray(scope.observedSessions)) {
    throw new Error('Invalid trusted request budget scope')
  }
  if (scope.observedSessions.some((entry) => !entry.id || !finiteMoney(entry.costUsd))) throw new Error('Invalid observed session cost')
}
function validateStoredSession(value: unknown): void {
  if (!isRecord(value) || typeof value.key !== 'string' || !Array.isArray(value.sessionIds) ||
    value.sessionIds.some((id) => typeof id !== 'string') || !finiteMoney(value.baselineTextUsd) ||
    !finiteMoney(value.observedTextUsd) || !validTime(value.createdAt) ||
    (value.observedAt !== undefined && !validTime(value.observedAt)) || !optionalIds(value.aggregateBudgetIds)) throw new Error('Invalid budget session record')
}
function validateStoredReservation(value: unknown): void {
  if (isRecord(value) && value.operatorReceipt !== undefined) {
    const proof = value.operatorReceipt
    if (!isRecord(proof) || !isReceiptHash(proof.referenceHash) || !Number.isSafeInteger(proof.reviewedAt) ||
        !finiteMoney(proof.reviewedAt) || !money(proof.previousObservedUsd) ||
        value.status !== 'settled' || !finiteMoney(value.actualUsd)) throw new Error('Invalid operator receipt')
  }
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.sessionKey !== 'string' ||
      (value.taskOwnerDigest !== undefined && !isReceiptHash(value.taskOwnerDigest)) ||
      typeof value.providerId !== 'string' || typeof value.kind !== 'string' || !['model', 'media'].includes(value.kind) ||
      typeof value.status !== 'string' || !['reserved', 'settled', 'unknown', 'released'].includes(value.status) ||
      !money(value.estimatedUsd) || !money(value.observedUsd) || !money(value.actualUsd) ||
      !validTime(value.createdAt) || !validTime(value.updatedAt)) {
    throw new Error('Invalid budget reservation record')
  }
}
function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value) }
function validTime(value: unknown): value is number {
  return finiteMoney(value) && Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime())
}
function finiteMoney(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 }
function money(value: unknown): value is number | undefined { return value === undefined || finiteMoney(value) }
function optionalIds(value: unknown): boolean { return value === undefined || (Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length > 0)) }
function bindAggregateBudgets(session: RequestBudgetDocument['sessions'][number], scope: RequestBudgetScope): void {
  const ids = [...new Set([...(session.aggregateBudgetIds ?? []), ...(scope.aggregateBudgetIds ?? []), ...(scope.aggregateBudgets ?? []).map((budget) => budget.id)])]
  if (ids.length) session.aggregateBudgetIds = ids
}
