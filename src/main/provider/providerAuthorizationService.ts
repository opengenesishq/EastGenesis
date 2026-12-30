import { createHash } from 'node:crypto'
import type {
  ProviderAuthorizationPollResult, ProviderAuthorizationQuotaView, ProviderAuthorizationService,
  ProviderDeviceAuthorizationView, ProviderQuickAuthorizationPollResult, ProviderQuickDeviceAuthorizationView
} from '../../shared/provider-authorization-types'
import type { Provider, ProviderView } from '../../shared/types'
import {
  createProvider,
  deleteProvider,
  getProvider,
  issueDirectProviderCredentialLease,
  toView,
  updateProvider,
  updateProviderForDeviceLogin,
  updateProviderForVerifiedOAuthRefresh
} from '../providers'
import type { ProviderCredentialLeaseScope } from '../providerCredentialBroker'
import { DevicePublicationUncertainError, type DeviceAuthorizationCommit } from './providerDevicePublication'
import {
  fetchXaiOAuthModels,
  fetchXaiOAuthQuota,
  refreshXaiOAuthTokens,
  XAI_API_BASE,
  XaiOAuthError,
  type XaiOAuthTokens
} from './xaiOAuthClient'
import {
  listProviderAuthorizationAccountsFromStore,
  removeAllProviderAuthorizationAccounts,
  removeProviderAuthorizationAccount,
  resolveProviderAuthorizationRefreshToken,
  rotateProviderAuthorizationAccount,
  commitDeviceAuthorizationAccount,
  type ProviderAuthorizationGrant
} from './providerAuthorizationStore'
import {
  markProviderAuthorizationAccountFailure,
  markProviderAuthorizationError,
  recordProviderAuthorizationQuota,
  resolveProviderAuthorizationAccountSelection
} from './providerAuthorizationAccountService'
import { cancelProviderDeviceLogin, pollDeviceLogin, startDeviceLogin } from './providerDeviceLogin'
import { beginAuthorizationOperation, type AuthorizationOperation } from './providerAuthorizationOperation'
import type { ProviderAuthorizationRoutingDecision } from './providerAuthorizationRouting'
import { providerAuthorizationAccountFetch, providerCredentialFetch } from './providerAuthorizationCredentialFetch'

const XAI_MODEL_FALLBACK = 'grok-4'
const REFRESH_BUFFER_MS = 60_000

type AuthorizationTokens = { service: 'xai-oauth'; tokens: XaiOAuthTokens }

interface AuthorizedValue<T> {
  operation: AuthorizationOperation
  value: T
}

const refreshes = new Map<string, AuthorizedValue<Promise<ProviderView>>>()
const tokenRefreshes = new WeakMap<ProviderAuthorizationGrant, AuthorizedValue<Promise<AuthorizationTokens>>>()
const runtimeAccountTokens = new WeakMap<ProviderAuthorizationGrant, AuthorizedValue<AuthorizationTokens>>()

export interface ProviderAuthorizationAccountLease {
  accountId: string
  keyId: string
  keyLabel: string
  credentialProvider: Pick<Provider, 'authMode' | 'baseUrl' | 'credentialMigrationRequired' | 'customHeaders' | 'credentialHeaderNames'>
  lease: NonNullable<ReturnType<typeof issueDirectProviderCredentialLease>['lease']>
}

export async function startProviderAuthorization(
  providerId: string,
  serviceOrFetch: ProviderAuthorizationService | typeof fetch = 'xai-oauth',
  fetchOrNow: typeof fetch | number = fetch,
  requestedNow = Date.now()
): Promise<ProviderDeviceAuthorizationView> {
  const { service, fetchImpl, now } = authorizationStartArguments(serviceOrFetch, fetchOrNow, requestedNow)
  const provider = requireOpenAiProvider(providerId, service)
  const flow = await startDeviceLogin(service, fetchImpl, now, provider)
  return { ...flow, providerId: provider.id }
}

export async function pollProviderAuthorization(
  providerId: string,
  flowId: string,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<ProviderAuthorizationPollResult> {
  const id = providerId.trim()
  return pollDeviceLogin(flowId, id, fetchImpl, now, (tokens, models) =>
    completeAuthorization(id, { service: 'xai-oauth', tokens }, models, now))
}

export async function startQuickProviderAuthorization(
  serviceOrFetch: ProviderAuthorizationService | typeof fetch = 'xai-oauth',
  fetchOrNow: typeof fetch | number = fetch,
  requestedNow = Date.now()
): Promise<ProviderQuickDeviceAuthorizationView> {
  const { service, fetchImpl, now } = authorizationStartArguments(serviceOrFetch, fetchOrNow, requestedNow)
  return startDeviceLogin(service, fetchImpl, now)
}

export async function pollQuickProviderAuthorization(
  flowId: string,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<ProviderQuickAuthorizationPollResult> {
  return pollDeviceLogin(flowId, undefined, fetchImpl, now, (tokens, models) => {
    const created = createProvider(quickProviderInput('xai-oauth'))
    try {
      return completeAuthorization(created.id, { service: 'xai-oauth', tokens }, models, now)
    } catch (error) {
      if (error instanceof DevicePublicationUncertainError) throw error
      // Only this synchronous commit can see the new, unconfigured provider.
      removeAllProviderAuthorizationAccounts(created.id)
      deleteProvider(created.id)
      throw error
    }
  })
}

export async function bindProviderAuthorizationAccount(
  providerId: string,
  accountId: string,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<ProviderView> {
  const provider = requireOpenAiProvider(providerId)
  const service = requireAuthorizationService(provider)
  const operation = beginAuthorizationOperation(provider, accountId, service)
  const tokens = await refreshAccountTokens(operation, fetchImpl, now)
  return configureProvider(operation, accountLabel(provider.id, accountId, service), tokens, fetchImpl, now)
}

export async function refreshProviderAuthorization(
  providerId: string,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<ProviderView> {
  const provider = requireOpenAiProvider(providerId)
  const { id, authorization } = provider
  const service = requireAuthorizationService(provider)
  const accountId = authorization?.accountId
  if (!accountId) throw new Error('Provider is not bound to an authorization account')
  const existing = refreshes.get(id)
  if (existing?.operation.current()) return existing.value
  const operation = beginAuthorizationOperation(provider, accountId, service)
  const value = refreshBoundProvider(operation, fetchImpl, now).finally(() => {
    if (refreshes.get(id)?.operation === operation) refreshes.delete(id)
  })
  refreshes.set(id, { operation, value })
  return value
}

export async function ensureProviderAuthorizationFresh(
  providerId: string,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<ProviderView | undefined> {
  const provider = getProvider(providerId)
  if (!provider?.authorization?.provider || provider.authorization.status !== 'authorized') {
    return provider ? toView(provider) : undefined
  }
  if ((provider.authorization.expiresAt ?? 0) - now > REFRESH_BUFFER_MS) return toView(provider)
  return refreshProviderAuthorization(providerId, fetchImpl, now)
}

/**
 * Select an OAuth account for one runtime request without mutating the Provider's
 * persisted active account or serializing an access token into configuration.
 */
export async function issueProviderAuthorizationAccountLease(
  provider: Provider,
  accountId: string,
  scope: ProviderCredentialLeaseScope,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<ProviderAuthorizationAccountLease> {
  const service = requireAuthorizationService(provider)
  const normalizedAccountId = accountId.trim()
  if (!normalizedAccountId) throw new Error('Provider authorization account was not found')
  if (provider.authorization?.status !== 'authorized') throw new Error('Provider does not have an active authorization')
  const operation = beginAuthorizationOperation(provider, normalizedAccountId, service, current =>
    resolveProviderAuthorizationAccountSelection(current, normalizedAccountId).account?.id === normalizedAccountId)
  const credentials = await runtimeAccountCredentials(operation, fetchImpl, now)
  operation.requireCurrent()
  const stillAllowed = operation.current
  const token = runtimeAccessToken(credentials)
  const keyId = runtimeAccountKeyId(provider.id, service, normalizedAccountId)
  const selection = issueDirectProviderCredentialLease(provider.id, keyId, token, scope, { stillAllowed })
  if (!selection.lease) throw new Error('Provider authorization credential lease is unavailable')
  return {
    accountId: normalizedAccountId,
    keyId,
    keyLabel: 'OAuth app binding',
    credentialProvider: {
      authMode: 'api-key',
      baseUrl: provider.baseUrl,
      credentialMigrationRequired: false,
      customHeaders: runtimeAuthorizationHeaders(provider),
      credentialHeaderNames: ['authorization']
    },
    lease: selection.lease
  }
}

export function recordProviderAuthorizationAccountFailure(
  providerId: string,
  accountId: string,
  failedAt = Date.now()
): ProviderAuthorizationRoutingDecision {
  const provider = requireOpenAiProvider(providerId)
  return markProviderAuthorizationAccountFailure(provider, accountId, failedAt)
}

export function revokeProviderAuthorization(providerId: string, accountId?: string): ProviderView {
  const provider = requireOpenAiProvider(providerId)
  const service = requireAuthorizationService(provider)
  const targetId = accountId?.trim() || provider.authorization?.accountId
  if (!targetId) throw new Error('Provider authorization account was not found')
  cancelProviderDeviceLogin(provider.id)
  removeProviderAuthorizationAccount(providerId, targetId, service)
  const bound = provider.authorization?.accountId === targetId
  if (!bound) return toView(provider)
  const removeKeyIds = provider.activeKeyId ? [provider.activeKeyId] : []
  return updateProvider(providerId, {
    removeKeyIds,
    authorization: {
      schemaVersion: 1,
      method: 'device-code',
      status: 'revoked',
      provider: service,
      accountId: targetId,
      accountLabel: provider.authorization?.accountLabel,
      accountRoutingMode: provider.authorization?.accountRoutingMode ?? 'preferred'
    }
  })
}

export async function queryProviderAuthorizationQuota(
  providerId: string,
  accountOrFetch: string | typeof fetch = fetch,
  fetchOrNow: typeof fetch | number = fetch,
  requestedNow = Date.now()
): Promise<ProviderAuthorizationQuotaView> {
  const provider = requireOpenAiProvider(providerId)
  const service = requireAuthorizationService(provider)
  const accountId = typeof accountOrFetch === 'string'
    ? accountOrFetch.trim()
    : provider.authorization?.accountId
  const fetchImpl = typeof accountOrFetch === 'function'
    ? accountOrFetch
    : typeof fetchOrNow === 'function' ? fetchOrNow : fetch
  const now = typeof accountOrFetch === 'function'
    ? typeof fetchOrNow === 'number' ? fetchOrNow : requestedNow
    : typeof fetchOrNow === 'number' ? fetchOrNow : requestedNow
  if (provider.authorization?.status !== 'authorized' || !accountId) {
    throw new Error('Provider does not have an active authorization')
  }
  const operation = beginAuthorizationOperation(provider, accountId, service)
  const transport = operation.transport(fetchImpl)
  const credentialFetch = accountId === provider.authorization.accountId
    ? providerCredentialFetch(provider, transport)
    : await accountCredentialFetch(operation, fetchImpl, now)
  const quota = await fetchXaiOAuthQuota(provider.id, accountId, 'lease-managed', credentialFetch, now)
  return operation.commit(current => {
    recordProviderAuthorizationQuota(quota, service)
    if (quota.status === 'expired') {
      const next = markProviderAuthorizationAccountFailure(current, accountId, now)
      if (current.authorization?.accountId === accountId && !next.account) {
        markProviderAuthorizationError(current.id, service, 'expired', 'quota_authorization_expired')
      }
    }
    return quota
  })
}

export function removeProviderAuthorizations(providerId: string): void {
  cancelProviderDeviceLogin(providerId)
  removeAllProviderAuthorizationAccounts(providerId)
}

function completeAuthorization(
  providerId: string,
  credentials: AuthorizationTokens,
  models: string[],
  now: number
): Extract<ProviderAuthorizationPollResult, { status: 'authorized' }> {
  const identity = authorizationIdentity(credentials)
  const { provider, account } = commitDeviceAuthorizationAccount({
    id: identity.accountId,
    providerId,
    service: credentials.service,
    label: identity.label,
    refreshToken: authorizationStoredCredential(credentials),
    authenticatedAt: now
  }, commit => installAuthorization(requireOpenAiProvider(providerId), credentials, identity.label, models, now, false, commit))
  return { status: 'authorized', account, provider }
}

async function refreshBoundProvider(
  operation: AuthorizationOperation,
  fetchImpl: typeof fetch,
  now: number
): Promise<ProviderView> {
  const { providerId, accountId, service } = operation.grant
  try {
    const tokens = await refreshAccountTokens(operation, fetchImpl, now)
    const provider = operation.requireCurrent()
    const label = provider.authorization?.accountLabel ?? accountLabel(providerId, accountId, service)
    return await configureProvider(operation, label, tokens, fetchImpl, now)
  } catch (error) {
    if (operation.current()) {
      operation.commit(() => markProviderAuthorizationError(
        providerId,
        service,
        authorizationErrorCode(error) === 'refresh_rejected' ? 'expired' : 'error',
        authorizationErrorCode(error) ?? 'refresh_failed'
      ))
    }
    throw error
  }
}

function refreshAccountTokens(
  operation: AuthorizationOperation,
  fetchImpl: typeof fetch,
  now: number
): Promise<AuthorizationTokens> {
  const { grant } = operation
  const existing = tokenRefreshes.get(grant)
  if (existing?.operation.current()) return existing.value
  const value = rotateAccountTokens(operation, fetchImpl, now).finally(() => {
    if (tokenRefreshes.get(grant)?.operation === operation) tokenRefreshes.delete(grant)
  })
  tokenRefreshes.set(grant, { operation, value })
  return value
}

async function rotateAccountTokens(
  operation: AuthorizationOperation,
  fetchImpl: typeof fetch,
  now: number
): Promise<AuthorizationTokens> {
  const { grant } = operation
  const { providerId, accountId, service } = grant
  const stored = resolveProviderAuthorizationRefreshToken(providerId, accountId, service)
  const tokens = await refreshXaiOAuthTokens(stored, operation.transport(fetchImpl), now)
  if (tokens.accountId !== accountId) throw new Error('OAuth refresh returned a different authorization principal')
  const credentials = { service, tokens }
  return operation.commit(() => {
    rotateProviderAuthorizationAccount(grant, authorizationStoredCredential(credentials))
    runtimeAccountTokens.set(grant, { operation, value: credentials })
    return credentials
  })
}

async function runtimeAccountCredentials(
  operation: AuthorizationOperation,
  fetchImpl: typeof fetch,
  now: number
): Promise<AuthorizationTokens> {
  const cached = runtimeAccountTokens.get(operation.grant)
  if (cached && authorizationExpiresAt(cached.value) - now > REFRESH_BUFFER_MS && cached.operation.current()) {
    return cached.value
  }
  return refreshAccountTokens(operation, fetchImpl, now)
}

function runtimeAccessToken(credentials: AuthorizationTokens): string {
  return credentials.tokens.accessToken
}

function authorizationExpiresAt(credentials: AuthorizationTokens): number {
  return credentials.tokens.expiresAt
}

function runtimeAccountKeyId(
  providerId: string,
  service: ProviderAuthorizationService,
  accountId: string
): string {
  const digest = createHash('sha256').update(`${providerId}:${service}:${accountId}`).digest('hex')
  return `oauth-app-binding:${service}:${digest}`
}

function runtimeAuthorizationHeaders(provider: Provider): string {
  return provider.customHeaders ?? ''
}

async function configureProvider(
  operation: AuthorizationOperation,
  label: string,
  credentials: AuthorizationTokens,
  fetchImpl: typeof fetch,
  now: number
): Promise<ProviderView> {
  const { accountId } = operation.grant
  const { tokens } = credentials
  if (tokens.accountId !== accountId) throw new Error('OAuth refresh returned a different authorization principal')
  operation.requireCurrent()
  const models = await fetchXaiOAuthModels(tokens.accessToken, operation.transport(fetchImpl)).catch(() => [])
  return operation.commit(previous => installAuthorization(previous, credentials, label, models, now, true))
}

function installAuthorization(
  previous: Provider, credentials: AuthorizationTokens, label: string, models: string[], now: number, refresh: boolean,
  device?: DeviceAuthorizationCommit
): ProviderView {
  const { service, tokens } = credentials
  const { accountId } = tokens
  return updateAuthorizedProvider(previous, {
    service,
    baseUrl: XAI_API_BASE,
    protocol: 'chat',
    token: tokens.accessToken,
    tokenLabel: `xAI OAuth - ${label}`,
    expiresAt: tokens.expiresAt,
    models,
    customHeaders: previous.customHeaders,
    accountId,
    label,
    now
  }, refresh, device)
}

function updateAuthorizedProvider(
  previous: Provider,
  input: {
    service: ProviderAuthorizationService
    baseUrl: string
    protocol: 'responses' | 'chat'
    token: string
    tokenLabel: string
    expiresAt: number
    models: string[]
    customHeaders?: string
    accountId: string
    label: string
    now: number
  },
  refresh: boolean,
  device?: DeviceAuthorizationCommit
): ProviderView {
  const patch: Parameters<typeof updateProvider>[1] = {
    baseUrl: input.baseUrl,
    engine: 'openai',
    openaiProtocol: input.protocol,
    credentialHeaderNames: ['authorization'],
    customHeaders: input.customHeaders,
    token: input.token,
    tokenLabel: input.tokenLabel,
    removeKeyIds: (previous.apiKeys ?? []).map((key) => key.id).filter((keyId) => keyId !== previous.activeKeyId),
    ...(input.models.length > 0 ? { models: input.models } : {}),
    authorization: {
      schemaVersion: 1,
      method: 'device-code',
      status: 'authorized',
      provider: input.service,
      accountId: input.accountId,
      accountLabel: input.label,
      expiresAt: input.expiresAt,
      lastAuthenticatedAt: input.now,
      accountRoutingMode: previous.authorization?.accountRoutingMode ?? 'preferred'
    }
  }
  if (device) return updateProviderForDeviceLogin(previous.id, patch, device)
  return refresh && previous.authorization?.provider === input.service && previous.authorization.accountId === input.accountId
    ? updateProviderForVerifiedOAuthRefresh(previous.id, patch, { service: input.service, accountId: input.accountId })
    : updateProvider(previous.id, patch)
}

async function accountCredentialFetch(
  operation: AuthorizationOperation,
  fetchImpl: typeof fetch,
  now: number
): Promise<typeof fetch> {
  const { accountId, service } = operation.grant
  const credentials = await runtimeAccountCredentials(operation, fetchImpl, now)
  const provider = operation.requireCurrent()
  return providerAuthorizationAccountFetch(
    provider,
    accountId,
    runtimeAccountKeyId(provider.id, service, accountId),
    runtimeAccessToken(credentials),
    runtimeAuthorizationHeaders(provider),
    operation.transport(fetchImpl)
  )
}

function requireOpenAiProvider(providerId: string, service?: ProviderAuthorizationService): Provider {
  const id = providerId.trim()
  const provider = id ? getProvider(id) : undefined
  if (!provider) throw new Error('Provider was not found')
  if (provider.engine !== 'openai') throw new Error(`${serviceLabel(service)} authorization requires an OpenAI-compatible Provider`)
  return provider
}

function requireAuthorizationService(provider: Provider): ProviderAuthorizationService {
  const service = provider.authorization?.provider
  if (!service) throw new Error('Provider authorization service is not configured')
  return service
}

function authorizationIdentity(credentials: AuthorizationTokens): { accountId: string; label: string } {
  return { accountId: credentials.tokens.accountId, label: credentials.tokens.label }
}

function authorizationStoredCredential(credentials: AuthorizationTokens): string {
  return credentials.tokens.refreshToken
}

function authorizationErrorCode(error: unknown): string | undefined {
  return error instanceof XaiOAuthError ? error.code : undefined
}

function accountLabel(providerId: string, accountId: string, service: ProviderAuthorizationService): string {
  return listProviderAuthorizationAccountsFromStore(providerId, accountId, service)
    .find((account) => account.id === accountId)?.label ?? `${serviceLabel(service)} (${accountId.slice(0, 12)})`
}

function quickProviderInput(service: ProviderAuthorizationService): Parameters<typeof createProvider>[0] {
  return {
    name: 'xAI OAuth',
    baseUrl: XAI_API_BASE,
    models: [XAI_MODEL_FALLBACK],
    authMode: 'api-key',
    engine: 'openai',
    openaiProtocol: 'chat',
    credentialHeaderNames: ['authorization'],
    authorization: {
      schemaVersion: 1,
      method: 'device-code',
      status: 'unconfigured',
      provider: service,
      accountRoutingMode: 'preferred'
    }
  }
}

function serviceLabel(service: ProviderAuthorizationService | undefined): string {
  return service === 'xai-oauth' ? 'xAI' : 'subscription'
}

function authorizationStartArguments(
  serviceOrFetch: ProviderAuthorizationService | typeof fetch,
  fetchOrNow: typeof fetch | number,
  requestedNow: number
): { service: ProviderAuthorizationService; fetchImpl: typeof fetch; now: number } {
  if (typeof serviceOrFetch === 'function') {
    return {
      service: 'xai-oauth',
      fetchImpl: serviceOrFetch,
      now: typeof fetchOrNow === 'number' ? fetchOrNow : requestedNow
    }
  }
  return {
    service: serviceOrFetch,
    fetchImpl: typeof fetchOrNow === 'function' ? fetchOrNow : fetch,
    now: typeof fetchOrNow === 'number' ? fetchOrNow : requestedNow
  }
}
