import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import type {
  ProviderAuthorizationPollResult, ProviderAuthorizationService, ProviderQuickDeviceAuthorizationView
} from '../../shared/provider-authorization-types'
import type { Provider } from '../../shared/types'
import { getProvider, getProviderConnectionIdentity } from '../providers'
import { markProviderAuthorizationError } from './providerAuthorizationAccountService'
import { observeProviderLogins } from './providerAuthorizationStore'
import { withProviderStoreMutationLock } from './providerStoreMutationLock'
import {
  fetchXaiOAuthModels, pollXaiDeviceAuthorization, startXaiDeviceAuthorization, XaiOAuthError,
  type XaiDeviceAuthorization, type XaiOAuthTokens
} from './xaiOAuthClient'

type Authorized = Extract<ProviderAuthorizationPollResult, { status: 'authorized' }>
type Publish = (tokens: XaiOAuthTokens, models: string[]) => Authorized

interface Login {
  id: string
  providerId?: string
  service: ProviderAuthorizationService
  requireCurrent: (principal?: string) => Provider | undefined
  device?: XaiDeviceAuthorization
  expiresAt: number
  nextPollAt: number
  polling?: Promise<ProviderAuthorizationPollResult>
}

const pending = new Map<string, Login>()

export function cancelProviderDeviceLogin(providerId: string): void {
  for (const [id, login] of pending) if (login.providerId === providerId) pending.delete(id)
}

function changed(): never {
  throw new Error('授权流程已结束或连接已变化，请重新发起登录。')
}

// Reserve before even discovering the device endpoint. A later start replaces
// this reservation immediately, even if its own discovery subsequently fails.
function reserve(service: ProviderAuthorizationService, now: number, provider?: Provider): Login {
  const providerId = provider?.id
  for (const [id, earlier] of pending) {
    if (now >= earlier.expiresAt || (earlier.providerId === providerId && (providerId || earlier.service === service))) {
      pending.delete(id)
    }
  }
  const id = randomUUID()
  const connection = provider && getProviderConnectionIdentity(provider.id)
  const currentLogins = provider && observeProviderLogins(provider.id, service)
  const login: Login = {
    id, providerId, service, expiresAt: Infinity, nextPollAt: now,
    requireCurrent(principal) {
      if (pending.get(id) !== login) changed()
      if (!provider) return
      const live = getProvider(provider.id)
      if (!live || live.engine !== 'openai' || live.authorization?.status !== provider.authorization?.status) changed()
      const current = getProviderConnectionIdentity(provider.id)
      if (current.generationId !== connection?.generationId || current.revision !== connection.revision ||
          !currentLogins?.(principal)) changed()
      return live
    }
  }
  pending.set(id, login)
  return login
}

function transport(login: Login, fetchImpl: typeof fetch): typeof fetch {
  return (input, init) => {
    login.requireCurrent()
    return fetchImpl(input, init)
  }
}

export async function startDeviceLogin(
  service: ProviderAuthorizationService, fetchImpl: typeof fetch, now: number, provider?: Provider
): Promise<ProviderQuickDeviceAuthorizationView> {
  const login = reserve(service, now, provider)
  try {
    const device = await startXaiDeviceAuthorization(transport(login, fetchImpl))
    login.requireCurrent()
    login.device = device
    login.expiresAt = now + device.expiresInSeconds * 1000
    // A pending challenge must not erase an already usable login.
    return {
      flowId: login.id, service, userCode: device.userCode, verificationUri: device.verificationUri,
      expiresAt: login.expiresAt, intervalSeconds: device.intervalSeconds
    }
  } catch (error) {
    pending.delete(login.id)
    throw error
  }
}

function rejectLogin(login: Login, code: string): void {
  try {
    if (!login.providerId) return
    withProviderStoreMutationLock(app.getPath('userData'), () => {
      const live = login.requireCurrent()
      if (!live || live.authorization?.status === 'authorized' || live.authorization?.status === 'revoked') return
      const expired = code === 'expired' || code === 'device_code_expired'
      markProviderAuthorizationError(live.id, login.service, expired ? 'expired' : 'error', code)
    })
  } finally { pending.delete(login.id) }
}

export async function pollDeviceLogin(
  flowId: string, providerId: string | undefined, fetchImpl: typeof fetch, now: number, publish: Publish
): Promise<ProviderAuthorizationPollResult> {
  const login = pending.get(flowId)
  if (!login?.device || login.providerId !== providerId) throw new Error('Provider authorization flow was not found')
  const device = login.device
  const started = performance.now()
  const checkTime = () => {
    if (now + (performance.now() - started) >= login.expiresAt) {
      rejectLogin(login, 'device_code_expired')
      throw new Error('Provider authorization flow expired')
    }
  }
  try {
    login.requireCurrent()
    checkTime()
  } catch (error) {
    pending.delete(flowId)
    throw error
  }
  if (login.polling) return login.polling
  if (now < login.nextPollAt) return { status: 'pending', nextPollAt: login.nextPollAt }
  login.nextPollAt = now + device.intervalSeconds * 1000

  // Reserve synchronously, before invoking the transport. A repeated poll
  // joins this operation even after the normal poll interval has elapsed.
  login.polling = Promise.resolve().then(async (): Promise<ProviderAuthorizationPollResult> => {
    let waiting = false
    try {
      const send = transport(login, fetchImpl)
      let tokens: XaiOAuthTokens
      try {
        tokens = await pollXaiDeviceAuthorization(device.deviceAuthId, device.tokenEndpoint, send, now)
      } catch (error) {
        login.requireCurrent()
        checkTime()
        if (error instanceof XaiOAuthError && error.code === 'authorization_pending') {
          waiting = true
          return { status: 'pending', nextPollAt: login.nextPollAt }
        }
        rejectLogin(login, error instanceof XaiOAuthError ? error.code : 'authorization_failed')
        throw error
      }
      login.requireCurrent(tokens.accountId)
      checkTime()
      const models = await fetchXaiOAuthModels(tokens.accessToken, send).catch(() => [])
      // No provisional Provider, account or stored token exists during the
      // optional model lookup. Hold the shared lock only for synchronous I/O.
      return withProviderStoreMutationLock(app.getPath('userData'), () => {
        login.requireCurrent(tokens.accountId)
        checkTime()
        return publish(tokens, models)
      })
    } finally {
      login.polling = undefined
      if (!waiting) pending.delete(flowId)
    }
  })
  return login.polling
}
