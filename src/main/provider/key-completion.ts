import type { Provider, ProviderApiKey } from '../../shared/types'

interface KeyUse {
  providerId: string
  keyId: string
  generationId: string
  revision: number
  createdAt: number
  started: number
  failureAt?: number
  outcome?: ProviderApiKey['lastFailureOutcome']
}

// Store no credential material. A pending response belongs only to the
// connection and key history observed at its own admission.
const uses = new WeakMap<object, KeyUse>()

export function beginKeyUse(owner: object, provider: Provider, key: ProviderApiKey, started: number): void {
  const connection = provider.connectionIdentity
  if (!connection || key.disabled) return
  uses.set(owner, {
    providerId: provider.id, keyId: key.id, generationId: connection.generationId, revision: connection.revision,
    createdAt: key.createdAt, started, failureAt: key.lastFailureAt, outcome: key.lastFailureOutcome
  })
}

export function completeKeyUse(owner: object, provider: Provider, key: ProviderApiKey): boolean {
  const use = uses.get(owner)
  if (!use || use.providerId !== provider.id || use.keyId !== key.id) return false
  uses.delete(owner)
  const identity = provider.connectionIdentity
  // Check the refusal observed at dispatch, even for equal timestamps or
  // a clock rollback. A newer use owns the last-used field as well.
  return !!identity && use.generationId === identity.generationId && use.revision === identity.revision &&
    !key.disabled && use.createdAt === key.createdAt && use.started === key.lastUsedAt &&
    use.failureAt === key.lastFailureAt && use.outcome === key.lastFailureOutcome
}
