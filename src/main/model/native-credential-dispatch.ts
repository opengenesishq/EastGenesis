import { fetchWithProviderCredentialLease } from '../providerRuntimeAuth'
import { boundCredentialIssue } from '../providers'
import type { PrepareModelTransport } from '../task/model-attempt-runtime'
import { ModelRouteError } from './model-route-error'
import { nativeTurnRejection } from './native-turn-rejection'

type CredentialRequest = typeof fetchWithProviderCredentialLease

/**
 * The only way out of a native preparation is through the attempt's guarded
 * send. Keep redemption and header creation on the unsent side of that gate.
 */
export function dispatchNativeCredentialRequest(
  prepare: PrepareModelTransport,
  target: { providerId: string; keyId?: string },
  physical: (request: CredentialRequest) => Promise<Response>
): Promise<Response> {
  return prepare(
    send => physical(input => fetchWithProviderCredentialLease({ ...input, fetch: send })),
    error => {
      // A key disable also changes the connection revision. Explain the
      // specific action the user can take, without exposing internal errors.
      if (error instanceof DOMException && error.name === 'AbortError') return error
      const rejection = error instanceof Error && nativeTurnRejection(error)
      if (rejection && rejection.subtype !== 'routing-blocked' && rejection.subtype !== 'outbound-policy-denied') return error
      const issue = target.keyId ? boundCredentialIssue(target.providerId, target.keyId) : undefined
      if (issue?.blockedCode === 'disabled' && issue.blockedReason) {
        return new ModelRouteError('ROUTING_MANUAL_TARGET_UNAVAILABLE', issue.blockedReason)
      }
      if (issue?.blockedCode === 'migration' && issue.blockedReason) {
        return new ModelRouteError('ROUTING_MANUAL_TARGET_UNAVAILABLE', '请核对当前连接与协议。' + issue.blockedReason)
      }
      if (rejection) return error
      return new ModelRouteError('ROUTING_MANUAL_TARGET_UNAVAILABLE',
        issue?.blockedReason ?? '本次请求未发送，请重新核对连接、凭据和路由权限。')
    }
  )
}
