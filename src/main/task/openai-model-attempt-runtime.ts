import { setTimeout as delay } from 'node:timers/promises'
import type { ModelAttemptUsage } from '../../shared/model-attempt-types'
import { usageTotals } from '../model/provider-token-usage'
import type { NativeRequestBudgetInput } from '../model/native-request-budget'
import { createNativeModelExecutorReceipt } from './model-attempt-executor'
import { isModelRouteError } from '../model/model-route-error'
import { consumeWithNativeHttpRefusal } from '../model/native-http-refusal'
import type { TaskRunRecord, UsageTotals } from '../../shared/types'
import {
  classifyRuntimeModelFailure,
  executePersistedModelAttempt,
  isModelAttemptOperationError,
  isModelAttemptPersistenceError,
  modelAttemptUsage,
  ModelAttemptPersistenceError,
  type BeforeModelTransport,
  type PrepareModelTransport,
  type RuntimeModelAttemptDependencies,
  unwrapModelAttemptOperationError
} from './model-attempt-runtime'

export interface OpenAIModelAttemptAuth {
  /** Legacy test-only identity input; production request paths use keyId/keyLabel and a scoped lease. */
  token?: string
  keyId?: string
  keyLabel?: string
}

export type OpenAIUsageObserver = (totals: UsageTotals, reported: ModelAttemptUsage) => void

export interface OpenAIModelAttemptFetch<T> {
  budgetScope?: NativeRequestBudgetInput
  run?: TaskRunRecord
  providerId: string
  model: string
  protocol: 'openai.chat-completions' | 'openai.responses'
  url: string
  init: RequestInit
  signal: AbortSignal
  auth: OpenAIModelAttemptAuth
  canonicalContextDigest?: string
  /** Compatibility for callers exposing only a cumulative turn counter. */
  readUsage?: () => UsageTotals | undefined
  recordUsage?: OpenAIUsageObserver
  estimateCost?: (usage: ModelAttemptUsage | undefined) => number | undefined
  consume: (response: Response, observe: OpenAIUsageObserver) => Promise<T>
  preflight?: () => void | Promise<void>
  fetch?: typeof fetch
  executeFetch?: (operationId: string, beforeTransport: BeforeModelTransport, prepare: PrepareModelTransport) => Promise<Response>
}

interface LogicalRequest {
  requestId: string
  stepId?: string
  failoverFromAttemptId?: string
}

const MAX_INFLIGHT = Math.max(1, Number(process.env.CAOGEN_MAX_INFLIGHT) || 8)
let inflight = 0
const waitQueue: Array<() => void> = []

export class OpenAIModelAttemptTracker {
  private messageId = ''
  private sequence = 0
  private routeReason = 'Session uses the configured provider and model'
  private pending?: { requestId: string; attemptId: string }

  constructor(
    private readonly dependencies?: Partial<RuntimeModelAttemptDependencies>
  ) {}

  startTurn(messageId: string): void {
    this.messageId = messageId
    this.sequence = 0
    this.pending = undefined
    this.routeReason = 'Session uses the configured provider and model'
  }

  setRouteReason(reason: string): void {
    this.routeReason = reason.trim() || 'Session uses the configured provider and model'
  }

  discardPendingFailover(): void {
    this.pending = undefined
  }

  async fetch<T>(input: OpenAIModelAttemptFetch<T>): Promise<T> {
    await acquireSlot(input.signal)
    try {
      input.signal.throwIfAborted()
      const logical = this.logicalRequest(input.run)
      return await this.fetchWithRetries(input, logical)
    } finally {
      releaseSlot()
    }
  }

  private logicalRequest(run: TaskRunRecord | undefined): LogicalRequest {
    if (!run) {
      throw new ModelAttemptPersistenceError(
        'start', false, undefined, new Error('active TaskRun is missing for OpenAI request')
      )
    }
    const pending = this.pending
    this.pending = undefined
    const requestId = pending?.requestId ??
      `model-request:${run.id}:${this.messageId || 'system'}:${++this.sequence}`
    const stepId = [...(run.steps ?? [])].reverse().find((step) =>
      step.messageId === this.messageId || !step.finishedAt
    )?.id
    return { requestId, stepId, failoverFromAttemptId: pending?.attemptId }
  }

  private async fetchWithRetries<T>(
    input: OpenAIModelAttemptFetch<T>,
    logical: LogicalRequest
  ): Promise<T> {
    const delays = [500, 1500]
    let failoverFromAttemptId = logical.failoverFromAttemptId
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      // Keep policy denial outside the Attempt transaction: no ledger start and no network.
      input.signal.throwIfAborted()
      await input.preflight?.()
      input.signal.throwIfAborted()
      let fetchResolved = false
      const usageBefore = input.readUsage?.()
      // A stream may repeat a cumulative snapshot or send its counters on separate frames.
      // Scope it to this physical request, including failures and retries.
      let reported: ModelAttemptUsage | undefined
      const observe: OpenAIUsageObserver = (_totals, snapshot) => {
        reported = { ...reported, ...snapshot }
      }
      const observedUsage = () => reported ?? modelAttemptUsageDelta(usageBefore, input.readUsage?.())
      try {
        return await executePersistedModelAttempt({
          budgetScope: input.budgetScope,
          sessionId: input.run!.sessionId,
          runId: input.run!.id,
          requestId: logical.requestId,
          stepId: logical.stepId,
          providerId: input.providerId,
          model: input.model,
          protocol: input.protocol,
          adapterVersion: 'openai-engine-v1',
          executorReceipt: createNativeModelExecutorReceipt('openai_engine', {
            providerId: input.providerId, model: input.model, protocol: input.protocol, adapterVersion: 'openai-engine-v1'
          }),
          context: { url: input.url, method: input.init.method ?? 'GET', body: input.init.body },
          contextDigest: input.canonicalContextDigest,
          routeReason: this.attemptRouteReason(failoverFromAttemptId),
          keyIdentity: { providerId: input.providerId, ...input.auth },
          failoverFromAttemptId
        }, async (beforeTransport, prepare) => {
          const response = input.executeFetch
            ? await input.executeFetch(logical.requestId, beforeTransport, prepare)
            : await (input.fetch ?? fetch)(input.url, input.init)
          fetchResolved = true
          try {
            return await consumeWithNativeHttpRefusal(response, res => input.consume(res, observe), input.signal)
          } finally {
            if (reported) input.recordUsage?.(usageTotals(reported), reported)
          }
        }, {
          dependencies: this.dependencies,
          signal: input.signal,
          success: () => {
            const usage = observedUsage()
            return { usage, costUsd: input.estimateCost?.(usage) }
          },
          failure: (error) => {
            const failure = classifyRuntimeModelFailure(error, { aborted: input.signal.aborted })
            const usage = observedUsage()
            return { ...failure, usage, costUsd: input.estimateCost?.(usage) }
          }
        })
      } catch (error) {
        if (isModelRouteError(error)) throw error
        if (isModelAttemptPersistenceError(error)) throw error
        // Preflight and policy refusals cannot be retried as failed transports.
        if (!isModelAttemptOperationError(error)) throw error
        failoverFromAttemptId = error.attemptId
        if (requestWasAborted(error, input.signal)) throw error
        if (!fetchResolved && attempt < delays.length) {
          await delay(delays[attempt], undefined, { signal: input.signal })
          continue
        }
        if (failoverFromAttemptId) {
          this.pending = { requestId: logical.requestId, attemptId: failoverFromAttemptId }
        }
        throw error
      }
    }
    throw new Error('OpenAI request retry loop exhausted')
  }

  private attemptRouteReason(failoverFromAttemptId: string | undefined): string {
    return failoverFromAttemptId
      ? `${this.routeReason}; retry/failover predecessor recorded`
      : this.routeReason
  }
}

export function modelAttemptUsageDelta(
  before: UsageTotals | undefined,
  after: UsageTotals | undefined
) {
  if (!after || before === after) return undefined
  if (before && before.input === after.input && before.output === after.output &&
      before.cacheRead === after.cacheRead && before.cacheCreation === after.cacheCreation) return undefined
  return modelAttemptUsage({
    input: after.input - (before?.input ?? 0),
    output: after.output - (before?.output ?? 0),
    cacheRead: after.cacheRead - (before?.cacheRead ?? 0),
    cacheWrite: after.cacheCreation - (before?.cacheCreation ?? 0)
  })
}

export function addUsageTotals(current: UsageTotals | undefined, next: UsageTotals): UsageTotals {
  return current ? {
    input: current.input + next.input,
    output: current.output + next.output,
    cacheRead: current.cacheRead + next.cacheRead,
    cacheCreation: current.cacheCreation + next.cacheCreation
  } : next
}

function requestWasAborted(error: unknown, signal: AbortSignal): boolean {
  const original = unwrapModelAttemptOperationError(error)
  return signal.aborted || (original instanceof Error && original.name === 'AbortError')
}

function acquireSlot(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  if (inflight < MAX_INFLIGHT) {
    inflight += 1
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const grant = () => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }
    const cancel = () => {
      const index = waitQueue.indexOf(grant)
      if (index < 0) return
      waitQueue.splice(index, 1)
      reject(signal.reason)
    }
    waitQueue.push(grant)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

function releaseSlot(): void {
  const next = waitQueue.shift()
  if (next) next()
  else inflight = Math.max(0, inflight - 1)
}
