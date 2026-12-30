import { app } from 'electron'
import type { Provider } from '../../shared/types'
import type { ProviderAuthorizationService } from '../../shared/provider-authorization-types'
import { getProvider, getProviderConnectionIdentity } from '../providers'
import { currentProviderAuthorizationGrant, type ProviderAuthorizationGrant } from './providerAuthorizationStore'
import { withProviderStoreMutationLock } from './providerStoreMutationLock'

export interface AuthorizationOperation {
  grant: ProviderAuthorizationGrant
  current(): boolean
  requireCurrent(): Provider
  transport(fetchImpl: typeof fetch): typeof fetch
  commit<T>(write: (provider: Provider) => T): T
}

function changed(): never {
  throw new Error('绑定账号的授权或策略已变化，请重新确认连接。')
}

/**
 * Pin the initiating connection and login for the entire operation. A refresh
 * may rotate this login's token, but may never create a new login. A change
 * during an await cancels every later request and mutation, including errors.
 */
export function beginAuthorizationOperation(
  provider: Provider,
  accountId: string,
  service: ProviderAuthorizationService,
  eligible?: (current: Provider) => boolean
): AuthorizationOperation {
  const { id } = provider
  const { generationId, revision } = provider.connectionIdentity ?? {}
  const active = provider.authorization?.accountId
  const status = provider.authorization?.status
  if (active === accountId && status === 'revoked') changed()
  const grant = currentProviderAuthorizationGrant(id, accountId, service)
  if (!grant) changed()

  function requireCurrent(): Provider {
    const current = getProvider(id)
    if (!current || current.engine !== 'openai' || current.authorization?.provider !== service ||
      current.authorization.status !== status || current.authorization.accountId !== active ||
      currentProviderAuthorizationGrant(id, accountId, service) !== grant) changed()
    const identity = getProviderConnectionIdentity(id)
    if (identity.generationId !== generationId || identity.revision !== revision) changed()
    if (eligible && !eligible(current)) changed()
    return current
  }

  requireCurrent()
  return {
    grant,
    requireCurrent,
    current() {
      try { requireCurrent(); return true } catch { return false }
    },
    transport(fetchImpl) {
      return (input, init) => {
        requireCurrent()
        return fetchImpl(input, init)
      }
    },
    commit(write) {
      // Synchronous only. No lock is ever held over a network wait.
      return withProviderStoreMutationLock(app.getPath('userData'), () => write(requireCurrent()))
    }
  }
}
