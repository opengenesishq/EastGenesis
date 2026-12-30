import type { Provider, SessionMeta } from '../shared/types'
import type {
  ProviderCredentialLease,
  ProviderCredentialLeaseScope
} from './providerCredentialBroker'
import { redeemProviderCredentialLease } from './providerCredentialRuntime'
import { providerCredentialHeaders } from './provider/providerCredentialHeaders'

type RuntimeCredentialProvider = Pick<
  Provider,
  'authMode' | 'baseUrl' | 'credentialMigrationRequired' | 'customHeaders' | 'credentialHeaderNames'
>

export function mergeProviderCredentialHeaders(
  provider: RuntimeCredentialProvider | undefined,
  token: string,
  headers: Record<string, string>
): Record<string, string> {
  return { ...headers, ...providerCredentialHeaders(provider, token) }
}

export interface ProviderCredentialFetchInput {
  provider: RuntimeCredentialProvider | undefined
  lease?: ProviderCredentialLease
  scope: ProviderCredentialLeaseScope
  url: string
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
  fetch?: typeof fetch
  /** Called only for a transport invocation. Headers, exceptions, credentials
   * and content never enter this observer. Null means no response headers. */
  onTransportResult?: (status:number|null,elapsedMs:number)=>void
}

export async function fetchWithProviderCredentialLease(
  input: ProviderCredentialFetchInput
): Promise<Response> {
  const authMode = input.provider?.authMode === 'none' ? 'none' : 'api-key'
  if (authMode !== 'none' && !input.lease) {
    throw new Error('Provider credential lease is unavailable')
  }
  const token = input.lease
    ? redeemProviderCredentialLease(input.lease, input.scope).token
    : ''
  const headers = mergeProviderCredentialHeaders(input.provider, token, input.init.headers ?? {})
  const send=input.fetch ?? fetch
  const init={ ...input.init, headers }
  if(!input.onTransportResult)return send(input.url,init)
  const start=performance.now()
  let status:number|null=null
  try {
    const response=await send(input.url,init)
    status=response.status
    return response
  } finally {
    // A local audit rendering problem must never change the retry decision.
    try { input.onTransportResult(status,Math.max(0,Math.round(performance.now()-start))) }
    catch { console.warn('Transport metadata unavailable') }
  }
}

export function providerCredentialScopeForSession(
  meta: Pick<SessionMeta, 'id' | 'workspaceId' | 'projectId'>,
  providerId: string,
  operationId: string
): ProviderCredentialLeaseScope {
  return {
    providerId,
    projectId: meta.workspaceId?.trim() || meta.projectId?.trim() || `unassigned:${meta.id}`,
    sessionId: meta.id,
    operationId
  }
}
