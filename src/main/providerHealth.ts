import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeDurableFileSync } from './durable-file'
import type {
  ProviderAdvancedConfig,
  ProviderCircuitBreakerSettings,
  ProviderCircuitState,
  ProviderHealthStorageIssue
} from '../shared/types'
import { redactProviderErrorText } from './provider/openai-provider-utils'
import { admitRequest, advanceCircuit, settleRequest } from './provider/circuit-ownership'

export type FailureKind =
  | 'quota'
  | 'rate_limit'
  | 'model_unavailable'
  | 'protocol_unavailable'
  | 'auth'
  | 'forbidden'
  | 'server'
  | 'network'
  | 'engine'
  | 'execution'
  | 'unknown'

export interface FailureClass {
  kind: FailureKind
  switchable: boolean
  label: string
}

export interface ProviderFailureRecord {
  at: number
  kind: FailureKind
  label: string
  message: string
  switchable: boolean
}

export interface ProviderHealth {
  /** Projection only. Never stored or interpreted as a failed provider call. */
  storageIssue?: ProviderHealthStorageIssue
  providerId: string
  successes: number
  failures: number
  consecutiveFailures: number
  probeSuccesses: number
  probeFailures: number
  lastProbeLatencyMs?: number
  lastProbeError?: string
  lastProbeSuccessAt?: number
  lastProbeFailureAt?: number
  lastLatencyMs?: number
  latencyEmaMs?: number
  lastError?: string
  lastSuccessAt?: number
  lastFailureAt?: number
  lastUsedAt?: number
  circuitState: ProviderCircuitState
  circuitOpenedAt?: number
  halfOpenSuccesses: number
  circuitTotalRequests: number
  circuitFailedRequests: number
  recentFailures: ProviderFailureRecord[]
  healthy: boolean
}

interface ProviderHealthFile {
  version: 1
  providers: Record<string, ProviderHealth>
}

const MAX_FAILURE_HISTORY = 12
const EMA_ALPHA = 0.3
export const DEFAULT_PROVIDER_CIRCUIT_BREAKER: ProviderCircuitBreakerSettings = {
  failureThreshold: 4,
  successThreshold: 2,
  timeoutSeconds: 60,
  errorRateThreshold: 0.6,
  minRequests: 10
}
let baseDir = ''
let cache: ProviderHealthFile | null = null
// null denotes an absent file. undefined means the previous bytes could not be verified.
let diskDigest: string | null | undefined
let storageIssue: ProviderHealthStorageIssue | undefined
let circuitConfig = { ...DEFAULT_PROVIDER_CIRCUIT_BREAKER }
const providerCircuitConfigs = new Map<string, ProviderCircuitBreakerSettings>()

export function configureProviderHealthDir(
  dir: string,
  config: ProviderCircuitBreakerSettings = DEFAULT_PROVIDER_CIRCUIT_BREAKER
): void {
  baseDir = dir
  cache = null
  diskDigest = undefined
  storageIssue = undefined
  providerCircuitConfigs.clear()
  configureProviderCircuitBreaker(config)
}

export function configureProviderCircuitBreaker(config: ProviderCircuitBreakerSettings): void {
  circuitConfig = normalizeCircuitConfig(config)
}

export function synchronizeProviderReliabilityPolicies(
  providers: Array<{ id: string; advancedConfig?: ProviderAdvancedConfig }>
): void {
  providerCircuitConfigs.clear()
  for (const provider of providers) {
    const config = provider.advancedConfig?.reliability?.circuitBreaker
    if (config) providerCircuitConfigs.set(key(provider.id), normalizeCircuitConfig(config))
  }
}

export function configureProviderReliabilityPolicy(
  provider: { id: string; advancedConfig?: ProviderAdvancedConfig }
): void {
  const config = provider.advancedConfig?.reliability?.circuitBreaker
  if (config) providerCircuitConfigs.set(key(provider.id), normalizeCircuitConfig(config))
  else providerCircuitConfigs.delete(key(provider.id))
}

export function recordSuccess(providerId: string, latencyMs?: number, owner?: object): void {
  const health = ensure(providerId)
  const receipt = settleRequest(health, owner)
  if (receipt === 'invalid') return
  health.successes += 1
  if (receipt === 'late') return persist()
  const config = circuitConfigFor(health.providerId)
  const now = Date.now()
  refreshCircuitState(health, now)
  health.consecutiveFailures = 0
  health.lastSuccessAt = now
  health.lastUsedAt = now
  delete health.lastError
  health.circuitTotalRequests += 1
  if (health.circuitState === 'half_open') {
    health.halfOpenSuccesses += 1
    if (health.halfOpenSuccesses >= config.successThreshold) transitionToClosed(health)
  }
  health.healthy = health.circuitState !== 'open'
  if (latencyMs !== undefined && Number.isFinite(latencyMs) && latencyMs > 0) {
    health.lastLatencyMs = Math.round(latencyMs)
    health.latencyEmaMs =
      health.latencyEmaMs === undefined
        ? health.lastLatencyMs
        : Math.round(health.latencyEmaMs * (1 - EMA_ALPHA) + health.lastLatencyMs * EMA_ALPHA)
  }
  persist()
}

export function recordFailure(providerId: string, error?: string, owner?: object): void {
  const health = ensure(providerId)
  const receipt = settleRequest(health, owner)
  if (receipt === 'invalid') return
  health.failures += 1
  if (receipt === 'late') return persist()
  const config = circuitConfigFor(health.providerId)
  const now = Date.now()
  const message = sanitizeFailureMessage(error)
  const failure = classifyFailure(message)
  refreshCircuitState(health, now)
  health.lastError = message
  health.lastFailureAt = now
  health.lastUsedAt = now
  health.circuitTotalRequests += 1
  if (failure.switchable) {
    health.circuitFailedRequests += 1
    if (health.circuitState === 'half_open') {
      transitionToOpen(health, now)
    } else if (health.circuitState === 'closed') {
      health.consecutiveFailures += 1
      const errorRate = health.circuitFailedRequests / Math.max(1, health.circuitTotalRequests)
      if (health.consecutiveFailures >= config.failureThreshold || (
        health.circuitTotalRequests >= config.minRequests && errorRate >= config.errorRateThreshold
      )) transitionToOpen(health, now)
    }
  }
  health.healthy = health.circuitState !== 'open'
  health.recentFailures = [
    { at: now, kind: failure.kind, label: failure.label, message, switchable: failure.switchable },
    ...health.recentFailures
  ].slice(0, MAX_FAILURE_HISTORY)
  persist()
}

export function recordProbeSuccess(providerId: string, latencyMs?: number): void {
  const health = ensure(providerId)
  health.probeSuccesses += 1
  health.lastProbeSuccessAt = Date.now()
  delete health.lastProbeError
  if (latencyMs !== undefined && Number.isFinite(latencyMs) && latencyMs > 0) {
    health.lastProbeLatencyMs = Math.round(latencyMs)
  }
  persist()
}

export function recordProbeFailure(providerId: string, error?: string): void {
  const health = ensure(providerId)
  health.probeFailures += 1
  health.lastProbeFailureAt = Date.now()
  health.lastProbeError = sanitizeFailureMessage(error)
  persist()
}

export function getHealth(providerId: string): ProviderHealth {
  const health = ensure(providerId)
  if (refreshCircuitState(health, Date.now())) persist()
  return cloneHealth(health)
}

export function listHealth(visibleIds?: () => string[]): ProviderHealth[] {
  const providers = Object.values(load().providers)
  if (!providers.length && storageIssue === 'read' && visibleIds) {
    // The settings panel still needs to explain an unavailable file before the
    // first probe. Do not add fabricated observations to the routing cache.
    return [...new Set(visibleIds().map(key))].map(id => cloneHealth(defaultHealth(id)))
  }
  const now = Date.now()
  let changed = false
  for (const health of providers) {
    if (refreshCircuitState(health, now)) changed = true
  }
  if (changed) persist()
  return providers
    .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))
    .map(cloneHealth)
}

export function isProviderAvailable(providerId: string, now = Date.now()): boolean {
  const health = ensure(providerId)
  if (refreshCircuitState(health, now)) persist()
  return health.circuitState !== 'open'
}

export function acquireProviderRequest(providerId: string, now = Date.now(), owner?: object): boolean {
  const health = ensure(providerId)
  if (refreshCircuitState(health, now)) persist()
  return admitRequest(health, owner)
}

export function releaseProviderRequest(providerId: string, owner?: object): void {
  const health = cache?.providers[key(providerId)]
  if (health) settleRequest(health, owner)
}

export function classifyFailure(text: string | undefined): FailureClass {
  const value = (text || '').slice(0, 2000)
  if (/circuit.{0,16}open|provider.{0,16}circuit|熔断/i.test(value))
    return { kind: 'server', switchable: true, label: 'Provider 熔断' }
  if (/credit|balance|quota|insufficient|billing|余额|配额/i.test(value))
    return { kind: 'quota', switchable: true, label: '余额/配额不足' }
  if (/rate.?limit|too.?many.?requests|\b429\b|overloaded|限流|过载/i.test(value))
    return { kind: 'rate_limit', switchable: true, label: '限流/过载' }
  if (
    /model.{0,24}(not.?found|not.?exist|not.?support|unavailable|invalid)|(unknown|invalid|no such).{0,8}model|模型不存在|无此模型/i.test(
      value
    )
  )
    return { kind: 'model_unavailable', switchable: true, label: '模型不可用' }
  if (isResponsesProtocolUnavailable(value))
    return { kind: 'protocol_unavailable', switchable: true, label: 'Responses 协议不可用' }
  if (/unauthorized|authentication|invalid.{0,12}(api.?key|token)|\b401\b|鉴权/i.test(value))
    return { kind: 'auth', switchable: true, label: '鉴权失败' }
  if (/forbidden|permission.?denied|\b403\b/i.test(value))
    return { kind: 'forbidden', switchable: true, label: '访问被拒' }
  if (/\b(500|502|503|504|529)\b|internal.?server|bad.?gateway|service.?unavailable/i.test(value))
    return { kind: 'server', switchable: true, label: '服务端错误' }
  if (/econnrefused|enotfound|etimedout|econnreset|network|fetch.?failed|socket|dns|timed?.?out|timeout/i.test(value))
    return { kind: 'network', switchable: true, label: '网络异常' }
  if (/exited with code|process exited|closed unexpectedly|spawn/i.test(value))
    return { kind: 'engine', switchable: true, label: '引擎异常退出' }
  return value && value !== '未知错误'
    ? { kind: 'execution', switchable: false, label: '执行错误' }
    : { kind: 'unknown', switchable: false, label: '未知错误' }
}

function isResponsesProtocolUnavailable(value: string): boolean {
  const explicit = /(?:responses?\s*(?:api|endpoint|protocol).{0,32}(?:not.?support|not.?found|unavailable|unknown)|(?:unsupported|unknown).{0,24}responses?)/i
  const status = /\b(?:404|405|501)\b/
  return explicit.test(value) || (status.test(value) && /protocol\s*:\s*responses/i.test(value))
}

export function _resetProviderHealthCacheForTest(): void {
  cache = null
  diskDigest = undefined
  storageIssue = undefined
}

function key(providerId: string): string {
  return providerId || 'local-login'
}

function healthFile(): string {
  return join(baseDir, 'provider-health.json')
}

function digest(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function readRecord(): Buffer | null {
  const file = healthFile()
  for (let attempt = 0; ; attempt++) {
    try {
      const info = lstatSync(file, { throwIfNoEntry: false })
      if (!info) return null
      if (!info.isFile() || info.nlink !== 1) throw new Error('Unexpected provider health record')
      return readFileSync(file)
    } catch (error) {
      // One immediate retry for a temporary reader conflict, no sleep on the main thread.
      const code = (error as NodeJS.ErrnoException)?.code
      if (attempt || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
    }
  }
}

function diskVersion(): string | null {
  const current = readRecord()
  return current === null ? null : digest(current)
}

function load(): ProviderHealthFile {
  if (cache) return cache
  const providers: Record<string, ProviderHealth> = Object.create(null)
  if (baseDir) {
    try {
      const bytes = readRecord()
      if (bytes === null) diskDigest = null
      else {
        const parsed: unknown = JSON.parse(bytes.toString('utf8'))
        if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.providers)) throw new Error('Unknown format')
        for (const [id, raw] of Object.entries(parsed.providers)) {
          if (!isRecord(raw) || (raw.providerId !== undefined && raw.providerId !== id)) throw new Error('Invalid provider entry')
          providers[id] = normalizeHealth(id, raw)
        }
        diskDigest = digest(bytes)
      }
    } catch {
      // A damaged, unavailable or newer record is never replaced by a fresh v1 file.
      // Avoid publishing the valid prefix of an otherwise inconsistent map.
      storageIssue = 'read'
      cache = { version: 1, providers: Object.create(null) }
      return cache
    }
  }
  cache = { version: 1, providers }
  return cache
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function ensure(providerId: string): ProviderHealth {
  const id = key(providerId)
  const store = load()
  return store.providers[id] ??= defaultHealth(id)
}

function defaultHealth(providerId: string): ProviderHealth {
  return {
    providerId, successes: 0, failures: 0, consecutiveFailures: 0,
    probeSuccesses: 0, probeFailures: 0,
    circuitState: 'closed', halfOpenSuccesses: 0, circuitTotalRequests: 0,
    circuitFailedRequests: 0, recentFailures: [], healthy: true
  }
}

function persist(): void {
  if (!baseDir || !cache || diskDigest === undefined || storageIssue === 'changed') return
  let next: string | undefined
  try {
    const bytes = Buffer.from(JSON.stringify(cache, null, 2) + '\n')
    next = digest(bytes)
    writeDurableFileSync(healthFile(), bytes, { beforePublish: () => {
      if (diskVersion() !== diskDigest) {
        storageIssue = 'changed'
        throw new Error('Provider health record changed')
      }
      return undefined
    } })
    diskDigest = next
    storageIssue = undefined
  } catch {
    // Keep in-flight ownership intact and never rerun the request. A later mutation
    // may flush our cached updates only if the known file still belongs to us.
    storageIssue = 'write'
    try {
      const current = diskVersion()
      if (current === next) diskDigest = current // e.g. directory flush failed after rename
      else if (current !== diskDigest) storageIssue = 'changed'
    } catch { /* Leave the last known digest in force. */ }
  }
}

function normalizeHealth(providerId: string, value: unknown): ProviderHealth {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const consecutiveFailures = nonNegativeInt(raw.consecutiveFailures)
  const storedLastError = optionalString(raw.lastError)
  const recentFailures = Array.isArray(raw.recentFailures)
    ? raw.recentFailures.map(normalizeFailureRecord).filter((item): item is ProviderFailureRecord => Boolean(item)).slice(0, MAX_FAILURE_HISTORY)
    : []
  const circuitState = normalizeCircuitState(raw.circuitState, consecutiveFailures, circuitConfigFor(providerId))
  const health: ProviderHealth = {
    providerId,
    successes: nonNegativeInt(raw.successes),
    failures: nonNegativeInt(raw.failures),
    consecutiveFailures,
    probeSuccesses: nonNegativeInt(raw.probeSuccesses),
    probeFailures: nonNegativeInt(raw.probeFailures),
    lastProbeLatencyMs: positiveNumber(raw.lastProbeLatencyMs),
    lastProbeError: optionalString(raw.lastProbeError)
      ? sanitizeFailureMessage(optionalString(raw.lastProbeError))
      : undefined,
    lastProbeSuccessAt: positiveNumber(raw.lastProbeSuccessAt),
    lastProbeFailureAt: positiveNumber(raw.lastProbeFailureAt),
    lastLatencyMs: positiveNumber(raw.lastLatencyMs),
    latencyEmaMs: positiveNumber(raw.latencyEmaMs),
    lastError: storedLastError ? sanitizeFailureMessage(storedLastError) : undefined,
    lastSuccessAt: positiveNumber(raw.lastSuccessAt),
    lastFailureAt: positiveNumber(raw.lastFailureAt),
    lastUsedAt: positiveNumber(raw.lastUsedAt),
    circuitState,
    circuitOpenedAt: positiveNumber(raw.circuitOpenedAt),
    halfOpenSuccesses: nonNegativeInt(raw.halfOpenSuccesses),
    circuitTotalRequests: nonNegativeInt(raw.circuitTotalRequests),
    circuitFailedRequests: nonNegativeInt(raw.circuitFailedRequests),
    recentFailures,
    healthy: circuitState !== 'open'
  }
  if (health.circuitState === 'open' && !health.circuitOpenedAt) health.circuitOpenedAt = health.lastFailureAt ?? Date.now()
  return health
}

function refreshCircuitState(health: ProviderHealth, now: number): boolean {
  if (health.circuitState !== 'open' || !health.circuitOpenedAt) return false
  if (now - health.circuitOpenedAt < circuitConfigFor(health.providerId).timeoutSeconds * 1000) return false
  transitionToHalfOpen(health)
  return true
}

function transitionToOpen(health: ProviderHealth, now: number): void {
  health.circuitState = 'open'
  health.circuitOpenedAt = now
  health.consecutiveFailures = 0
  health.halfOpenSuccesses = 0
  health.healthy = false
  advanceCircuit(health)
}

function transitionToHalfOpen(health: ProviderHealth): void {
  health.circuitState = 'half_open'
  health.halfOpenSuccesses = 0
  health.healthy = true
  advanceCircuit(health)
}

function transitionToClosed(health: ProviderHealth): void {
  health.circuitState = 'closed'
  delete health.circuitOpenedAt
  health.consecutiveFailures = 0
  health.halfOpenSuccesses = 0
  health.circuitTotalRequests = 0
  health.circuitFailedRequests = 0
  health.healthy = true
  advanceCircuit(health)
}

function normalizeCircuitState(
  value: unknown,
  consecutiveFailures: number,
  config: ProviderCircuitBreakerSettings
): ProviderCircuitState {
  if (value === 'closed' || value === 'open' || value === 'half_open') return value
  return consecutiveFailures >= config.failureThreshold ? 'open' : 'closed'
}

function circuitConfigFor(providerId: string): ProviderCircuitBreakerSettings {
  return providerCircuitConfigs.get(key(providerId)) ?? circuitConfig
}

function normalizeCircuitConfig(value: ProviderCircuitBreakerSettings): ProviderCircuitBreakerSettings {
  return {
    failureThreshold: boundedInt(value?.failureThreshold, 1, 20, DEFAULT_PROVIDER_CIRCUIT_BREAKER.failureThreshold),
    successThreshold: boundedInt(value?.successThreshold, 1, 10, DEFAULT_PROVIDER_CIRCUIT_BREAKER.successThreshold),
    timeoutSeconds: boundedInt(value?.timeoutSeconds, 0, 300, DEFAULT_PROVIDER_CIRCUIT_BREAKER.timeoutSeconds),
    errorRateThreshold: boundedNumber(
      value?.errorRateThreshold,
      0.01,
      1,
      DEFAULT_PROVIDER_CIRCUIT_BREAKER.errorRateThreshold
    ),
    minRequests: boundedInt(value?.minRequests, 1, 100, DEFAULT_PROVIDER_CIRCUIT_BREAKER.minRequests)
  }
}

function normalizeFailureRecord(value: unknown): ProviderFailureRecord | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const at = positiveNumber(raw.at)
  const label = optionalString(raw.label)
  const message = optionalString(raw.message)
  if (!at || !label || !message) return null
  const failure = classifyFailure(message)
  const kind = isFailureKind(raw.kind) ? raw.kind : failure.kind
  return { at, kind, label, message: sanitizeFailureMessage(message), switchable: raw.switchable === true }
}

function cloneHealth(health: ProviderHealth): ProviderHealth {
  return { ...health, ...(storageIssue && { storageIssue }), recentFailures: health.recentFailures.map((failure) => ({ ...failure })) }
}

function sanitizeFailureMessage(error: string | undefined): string {
  const compact = redactProviderErrorText(error ?? '未知错误').replace(/\s+/g, ' ').trim().slice(0, 500)
  return compact
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
    .replace(/((?:api[-_ ]?key|token)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]')
}

function nonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function boundedInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(boundedNumber(value, min, max, fallback))
}

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  return Math.min(max, Math.max(min, numeric))
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function isFailureKind(value: unknown): value is FailureKind {
  return [
    'quota',
    'rate_limit',
    'model_unavailable',
    'protocol_unavailable',
    'auth',
    'forbidden',
    'server',
    'network',
    'engine',
    'execution',
    'unknown'
  ].includes(typeof value === 'string' ? value : '')
}
