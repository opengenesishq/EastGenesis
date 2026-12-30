import { createHash, randomUUID } from 'node:crypto'
import { app } from 'electron'
import { currentTaskHostExecutionContext, getTaskHostExecutionGate } from '../task-handoff/execution-gate'
import type { NativeRequestBudgetInput } from '../model/native-request-budget'
import {
  assertModelAttemptBudgetBeforeSend, captureModelAttemptBudget,
  protectModelAttemptSettlement, releaseUnsentModelBudget, reserveModelAttemptBudget, settleModelAttemptBudget
} from './model-attempt-budget'
import { isModelRouteError, ModelRouteError } from '../model/model-route-error'
import { ModelTransportPreflight, type BeforeModelTransport, type PrepareModelTransport } from './model-transport-preflight'
import { nativeHttpRefusalEvidence } from '../model/native-http-refusal'
import type {
  ModelAttemptCompleteInput,
  ModelAttemptOutcome,
  ModelAttemptRecord,
  ModelAttemptUsage
} from '../../shared/model-attempt-types'
import type { ModelExecutorReceipt } from '../../shared/model-attempt-types'
import {
  completePersistedModelAttempt,
  getPersistedModelAttemptRetryAuthorization,
  startPersistedModelAttempt
} from './model-attempt-api'

export interface RuntimeModelAttemptInput {
  sessionId?: string
  budgetScope?: NativeRequestBudgetInput
  runId: string
  requestId: string
  stepId?: string
  providerId: string
  model: string
  protocol: string
  adapterVersion: string
  executorReceipt?: ModelExecutorReceipt
  context: unknown
  /** Provider-neutral digest supplied by the EastGenesis context boundary. */
  contextDigest?: string
  routeReason: string
  keyIdentity?: RuntimeModelKeyIdentity
  failoverFromAttemptId?: string
  rootDir?: string
  id?: string
  startedAt?: number
}

export interface RuntimeModelKeyIdentity {
  providerId: string
  keyId?: string
  keyLabel?: string
  token?: string
}

export interface RuntimeModelAttemptSuccess {
  usage?: ModelAttemptUsage
  costUsd?: number
}

export interface RuntimeModelAttemptFailure {
  status: 'failed' | 'cancelled'
  outcome: Exclude<ModelAttemptOutcome, 'success' | 'unknown'>
  errorClass?: string
  usage?: ModelAttemptUsage
  costUsd?: number
}

export interface RuntimeModelAttemptDependencies {
  start: typeof startPersistedModelAttempt
  complete: typeof completePersistedModelAttempt
  getRetryAuthorization: typeof getPersistedModelAttemptRetryAuthorization
  now: () => number
  randomId: () => string
}

export interface RuntimeModelAttemptOptions<T> extends RuntimeModelAttemptBeginOptions {
  success?: (value: T) => RuntimeModelAttemptSuccess | undefined
  failure?: (error: unknown) => RuntimeModelAttemptFailure
}

export interface RuntimeModelAttemptBeginOptions {
  dependencies?: Partial<RuntimeModelAttemptDependencies>
  /** Only suppress a send while it is provably unsent. A dispatched
   * operation must still settle with its real usage or uncertainty. */
  signal?: AbortSignal
}

export type { BeforeModelTransport, PrepareModelTransport } from './model-transport-preflight'

export interface PersistedModelAttemptHandle {
  readonly attempt: ModelAttemptRecord
  succeed(success?: RuntimeModelAttemptSuccess): Promise<ModelAttemptRecord>
  fail(failure: RuntimeModelAttemptFailure, cause?: unknown): Promise<ModelAttemptRecord>
  cancel(cause?: unknown): Promise<ModelAttemptRecord>
}

export class ModelAttemptPersistenceError extends Error {
  readonly name = 'ModelAttemptPersistenceError'

  constructor(
    readonly phase: 'start' | 'complete',
    readonly operationStarted: boolean,
    readonly attemptId: string | undefined,
    cause: unknown
  ) {
    super(`ModelAttempt ${phase} persistence failed: ${errorMessage(cause)}`, { cause })
  }
}

export class ModelAttemptOperationError extends Error {
  readonly name = 'ModelAttemptOperationError'

  constructor(
    readonly attemptId: string,
    readonly requestId: string,
    readonly operationError: unknown
  ) {
    super(errorMessage(operationError), { cause: operationError })
  }
}

export class ModelAttemptSettlementError extends Error {
  readonly name = 'ModelAttemptSettlementError'

  constructor(readonly attemptId: string) {
    super(`ModelAttempt ${attemptId} settlement has already been attempted`)
  }
}

const DEFAULT_DEPENDENCIES: RuntimeModelAttemptDependencies = {
  start: startPersistedModelAttempt,
  complete: completePersistedModelAttempt,
  getRetryAuthorization: getPersistedModelAttemptRetryAuthorization,
  now: Date.now,
  randomId: randomUUID
}

// Called only after the reservation check or native transport gate vetoed
// dispatch and both the cancellation and the budget release succeeded.
// A previous physical request in a retry chain may already have been sent.
function cancelledBeforeSend(error: Error, attempt: ModelAttemptRecord): Error {
  return isModelRouteError(error) && !attempt.failoverFromAttemptId
    ? new ModelRouteError(error.code, error.message, attempt.id)
    : error
}

export async function executePersistedModelAttempt<T>(
  input: RuntimeModelAttemptInput,
  operation: (beforeTransport: BeforeModelTransport, prepare: PrepareModelTransport) => Promise<T>,
  options: RuntimeModelAttemptOptions<T> = {}
): Promise<T> {
  return withAdmittedModelAttempt(input, options, async (handle, assertTransport, cancelUnsent) => {
    let value: T
    let success: RuntimeModelAttemptSuccess | undefined
    const gate = new ModelTransportPreflight(body => {
      if (options.signal?.aborted) throw new DOMException('Cancelled before transport', 'AbortError')
      try { assertTransport(body) }
      catch (error) {
        throw isModelRouteError(error) ? error : new ModelAttemptPersistenceError('start', false, handle.attempt.id, error)
      }
    })
    try {
      try { value = await operation(gate.beforeTransport, gate.prepare) }
      finally { gate.close() }
      // An adapter can translate or swallow a local fetch error.
      if (gate.denied) throw gate.denied
      success = options.success?.(value)
    } catch (error) {
      if (gate.denied) {
        await cancelUnsent()
        throw cancelledBeforeSend(gate.denied, handle.attempt)
      }
      let failure: RuntimeModelAttemptFailure
      try { failure = options.failure?.(error) ?? classifyRuntimeModelFailure(error) }
      catch { failure = classifyRuntimeModelFailure(error) }
      await handle.fail(failure, error)
      throw new ModelAttemptOperationError(handle.attempt.id, handle.attempt.requestId, error)
    }
    await handle.succeed(success)
    return value
  })
}

export async function beginPersistedModelAttempt(
  input: RuntimeModelAttemptInput,
  options: RuntimeModelAttemptBeginOptions = {}
): Promise<PersistedModelAttemptHandle> {
  return withAdmittedModelAttempt(input, options, handle => handle)
}

async function withAdmittedModelAttempt<T>(
  input: RuntimeModelAttemptInput,
  options: RuntimeModelAttemptBeginOptions,
  dispatch: (handle: PersistedModelAttemptHandle, assertTransport: BeforeModelTransport, cancelUnsent: () => Promise<void>) => T | Promise<T>
): Promise<T> {
  options.signal?.throwIfAborted()
  const budgetScope = captureModelAttemptBudget(input)
  const inherited = currentTaskHostExecutionContext()
  const sessionId = input.sessionId ?? budgetScope?.scope.sessionId ?? inherited?.claim.sessionId
  const root = input.rootDir ?? budgetScope?.rootDir ?? inherited?.rootDir
  const permit = sessionId && (root || !options.dependencies)
    ? getTaskHostExecutionGate(root ?? app.getPath('userData')).acquire({ sessionId }) : undefined
  try {
    const handle = await beginPersistedModelAttemptWithHostPermit({
      ...input, budgetScope, rootDir: input.rootDir ?? budgetScope?.rootDir
    }, options)
    if (options.signal?.aborted) {
      await handle.cancelUnsent()
      throw options.signal.reason
    }
    const finish = async <R>(operation: () => Promise<R>) => {
      try { return await operation() } finally { permit?.release() }
    }
    // No promise boundary between the last accounting check and invocation of
    // the physical operation. A start can await disk writes while peers settle.
    try { handle.assertBeforeSend() }
    catch (error) {
      await handle.cancelUnsent()
      if (isModelRouteError(error)) throw cancelledBeforeSend(error, handle.attempt)
      throw new ModelAttemptPersistenceError('start', false, handle.attempt.id, error)
    }
    return dispatch({
      attempt: handle.attempt,
      succeed: value => finish(() => handle.succeed(value)),
      fail: (failure, cause) => finish(() => handle.fail(failure, cause)),
      cancel: cause => finish(() => handle.cancel(cause))
    }, body => { budgetScope?.assertWire?.(body); handle.assertBeforeSend() }, () => finish(handle.cancelUnsent))
  } catch (error) { permit?.release(); throw error }
}

async function beginPersistedModelAttemptWithHostPermit(input: RuntimeModelAttemptInput, options: RuntimeModelAttemptBeginOptions):
  Promise<PersistedModelAttemptHandle & { assertBeforeSend(): void; cancelUnsent(): Promise<void> }> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...options.dependencies }
  // Freeze caller-owned request identities before the first asynchronous recovery lookup.
  const effectiveInput = await resolveRetryAuthorizedInput({ ...input,
    ...(input.keyIdentity ? { keyIdentity: { ...input.keyIdentity } } : {}),
    ...(input.executorReceipt ? { executorReceipt: structuredClone(input.executorReceipt) } : {})
  }, dependencies)
  options.signal?.throwIfAborted()
  const attemptId = effectiveInput.id ?? dependencies.randomId()
  const startedAt = effectiveInput.startedAt ?? dependencies.now()
  try { reserveModelAttemptBudget({ ...effectiveInput, id: attemptId }) }
  catch (error) { if (isModelRouteError(error)) throw error; throw new ModelAttemptPersistenceError('start', false, attemptId, error) }
  // A failed budget write is independent of the attempt record. Do not let
  // a raw filesystem error hide the first failure or trigger a network retry.
  const releaseUnsent = (phase: 'start' | 'complete', prior?: unknown) => {
    try { releaseUnsentModelBudget(attemptId, effectiveInput.budgetScope) }
    catch (ledgerError) {
      const notice = '请求未发送，无法确认预算预留是否释放。请先核对任务账本。'
      const cause = prior === undefined
        ? new Error(notice, { cause: ledgerError })
        : new AggregateError([prior, ledgerError], notice)
      throw new ModelAttemptPersistenceError(phase, false, attemptId, cause)
    }
  }
  let attempt: ModelAttemptRecord
  try { attempt = await persistRuntimeStart(effectiveInput, attemptId, startedAt, dependencies) }
  catch (error) { releaseUnsent('start', error); throw error }
  let settlementStarted = false

  const settle = async (
    completion: Omit<ModelAttemptCompleteInput, 'commandId' | 'expectedRevision' | 'completedAt'>,
    cause?: unknown
  ): Promise<ModelAttemptRecord> => {
    if (settlementStarted) throw new ModelAttemptSettlementError(attempt.id)
    settlementStarted = true
    // The rate is the one captured for this provider/model when it was sent.
    // Later configuration edits and generic display estimates cannot reprice it.
    if (completion.usage && effectiveInput.budgetScope?.priceUsage) {
      // A broken price resolver must not strand a sent attempt at "started".
      // Preserve the measured usage, ignore fallback prices and require review.
      let costUsd: number | undefined
      try {
        const charge = effectiveInput.budgetScope.priceUsage(completion.usage, effectiveInput.protocol)
        if (charge !== undefined && Number.isFinite(charge) && charge >= 0) costUsd = charge
      } catch { /* The same unresolved-cost policy as missing pricing. */ }
      completion = { ...completion, costUsd }
    }
    const settlementOwner = protectModelAttemptSettlement(attemptId, effectiveInput.budgetScope, completion, cause)
    let completed: ModelAttemptRecord
    try {
      completed = await persistRuntimeCompletion(attempt, completion, effectiveInput.rootDir, dependencies, cause)
    } catch (error) {
      // Completion storage and the budget ledger are independent writes. A
      // failed receipt cannot leave a sent request looking safely in flight.
      const costUsd = completion.costUsd !== undefined && Number.isFinite(completion.costUsd) && completion.costUsd >= 0
        ? completion.costUsd : undefined
      try { settleModelAttemptBudget(attemptId, effectiveInput.budgetScope, { status: 'failed', outcome: 'error', costUsd }, undefined, settlementOwner) }
      catch (ledgerError) {
        throw new ModelAttemptPersistenceError('complete', true, attemptId, new AggregateError([error, ledgerError], 'Attempt and budget persistence failed'))
      }
      throw error
    }
    try { settleModelAttemptBudget(attemptId, effectiveInput.budgetScope, completion, cause, settlementOwner) }
    catch (error) { throw new ModelAttemptPersistenceError('complete', true, attemptId, error) }
    return completed
  }

  return {
    attempt,
    assertBeforeSend: () => assertModelAttemptBudgetBeforeSend({ ...effectiveInput, id: attemptId }),
    cancelUnsent: async () => {
      try {
        await persistRuntimeCompletion(attempt, { status: 'cancelled', outcome: 'cancelled', costUsd: 0 },
          effectiveInput.rootDir, dependencies, undefined, false)
      } catch (error) {
        releaseUnsent('complete', error)
        throw error
      }
      releaseUnsent('complete')
    },
    succeed: (success = {}) => settle({
      status: 'succeeded',
      outcome: 'success',
      usage: success.usage,
      costUsd: success.costUsd
    }),
    fail: (failure, cause) => settle(failureCompletion(failure), cause),
    cancel: (cause) => settle({ status: 'cancelled', outcome: 'cancelled' }, cause)
  }
}

async function resolveRetryAuthorizedInput(
  input: RuntimeModelAttemptInput,
  dependencies: RuntimeModelAttemptDependencies
): Promise<RuntimeModelAttemptInput> {
  if (input.failoverFromAttemptId !== undefined) return input
  try {
    const authorization = await dependencies.getRetryAuthorization(
      { runId: input.runId, stepId: input.stepId },
      input.rootDir
    )
    if (!authorization) return input
    return {
      ...input,
      requestId: authorization.attempt.requestId,
      stepId: authorization.attempt.stepId,
      failoverFromAttemptId: authorization.attempt.id
    }
  } catch (error) {
    throw new ModelAttemptPersistenceError(
      'start',
      false,
      undefined,
      new Error(`retry authorization lookup failed: ${errorMessage(error)}`, { cause: error })
    )
  }
}

export function stableModelContextDigest(value: unknown): string {
  return `sha256:${createHash('sha256').update(stableSerialize(value)).digest('hex')}`
}

export function stableModelKeyLabel(identity: RuntimeModelKeyIdentity | undefined): string | undefined {
  if (!identity) return undefined
  const material = identity.keyId?.trim() || identity.keyLabel?.trim() || identity.token
  if (!material) return undefined
  return stableModelContextDigest({ providerId: identity.providerId, material })
}

export { modelAttemptUsage } from '../model/provider-token-usage'

export function classifyRuntimeModelFailure(
  error: unknown,
  context: { aborted?: boolean; timedOut?: boolean } = {}
): RuntimeModelAttemptFailure {
  if (context.timedOut) return { status: 'failed', outcome: 'timeout', errorClass: 'provider_timeout' }
  if (context.aborted || errorName(error) === 'AbortError') {
    return { status: 'cancelled', outcome: 'cancelled' }
  }
  const refusal = nativeHttpRefusalEvidence(error)
  if (refusal) return { status: 'failed', outcome: refusal.outcome,
    errorClass: refusal.outcome === 'auth_failed' ? 'provider_auth' : 'provider_rate_limit' }
  const message = errorMessage(error)
  if (/\b(?:401|403)\b|auth(?:entication|orization)?|unauthori[sz]ed|forbidden/i.test(message)) {
    return { status: 'failed', outcome: 'auth_failed', errorClass: 'provider_auth' }
  }
  if (/\b429\b|rate.?limit|too many requests|quota/i.test(message)) {
    return { status: 'failed', outcome: 'rate_limited', errorClass: 'provider_rate_limit' }
  }
  if (/\b5\d\d\b|fetch failed|econn|socket|network|unavailable/i.test(message)) {
    return { status: 'failed', outcome: 'unavailable', errorClass: 'provider_unavailable' }
  }
  return { status: 'failed', outcome: 'error', errorClass: 'provider_error' }
}

export function isModelAttemptPersistenceError(error: unknown): error is ModelAttemptPersistenceError {
  return error instanceof ModelAttemptPersistenceError
}

export function isModelAttemptOperationError(error: unknown): error is ModelAttemptOperationError {
  return error instanceof ModelAttemptOperationError
}

export function unwrapModelAttemptOperationError(error: unknown): unknown {
  return isModelAttemptOperationError(error) ? error.operationError : error
}

async function persistRuntimeStart(
  input: RuntimeModelAttemptInput,
  attemptId: string,
  startedAt: number,
  dependencies: RuntimeModelAttemptDependencies
): Promise<ModelAttemptRecord> {
  try {
    return await dependencies.start({
      id: attemptId,
      commandId: `model-attempt:${attemptId}:start`,
      requestId: input.requestId,
      stepId: input.stepId,
      runId: input.runId,
      providerId: input.providerId,
      model: input.model,
      protocol: input.protocol,
      adapterVersion: input.adapterVersion,
      ...(input.executorReceipt ? { executorReceipt: input.executorReceipt } : {}),
      contextDigest: input.contextDigest ?? stableModelContextDigest(input.context),
      routeReason: input.routeReason,
      keyLabel: stableModelKeyLabel(input.keyIdentity),
      failoverFromAttemptId: input.failoverFromAttemptId,
      startedAt
    }, input.rootDir)
  } catch (error) {
    throw new ModelAttemptPersistenceError('start', false, attemptId, error)
  }
}

async function persistRuntimeCompletion(
  attempt: ModelAttemptRecord,
  input: Omit<ModelAttemptCompleteInput, 'commandId' | 'expectedRevision' | 'completedAt'>,
  rootDir: string | undefined,
  dependencies: RuntimeModelAttemptDependencies,
  operationError?: unknown,
  operationStarted = true
): Promise<ModelAttemptRecord> {
  try {
    return await dependencies.complete(attempt.id, {
      ...input,
      commandId: `model-attempt:${attempt.id}:complete`,
      expectedRevision: attempt.revision,
      completedAt: Math.max(dependencies.now(), attempt.startedAt)
    }, rootDir)
  } catch (error) {
    const detail = operationError !== undefined
      ? new Error(`provider operation failed (${errorMessage(operationError)}); ${errorMessage(error)}`)
      : error
    throw new ModelAttemptPersistenceError('complete', operationStarted, attempt.id, detail)
  }
}

function failureCompletion(failure: RuntimeModelAttemptFailure): Pick<
  ModelAttemptCompleteInput,
  'status' | 'outcome' | 'errorClass' | 'usage' | 'costUsd'
> {
  return failure.status === 'cancelled'
    ? {
        status: 'cancelled',
        outcome: 'cancelled',
        usage: failure.usage,
        costUsd: failure.costUsd
      }
    : {
        status: 'failed',
        outcome: failure.outcome,
        errorClass: failure.errorClass ?? 'provider_error',
        usage: failure.usage,
        costUsd: failure.costUsd
      }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : ''
}

function stableSerialize(value: unknown): string {
  return JSON.stringify(sortValue(value)) ?? 'undefined'
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, sortValue(item)])
  )
}
