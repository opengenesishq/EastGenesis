import type { OpenAIProtocol, Provider } from '../../shared/types'
import { ModelRouteError } from '../model/model-route-error'
import { beginAuthorizationOperation, type AuthorizationOperation } from './providerAuthorizationOperation'
import { providerAuthMode, selectProviderCredential, type ProviderCredentialLeaseSelection } from '../providers'
import { configureProviderReliabilityPolicy } from '../providerHealth'
import { parseProviderHeaders } from './openai-provider-utils'
import { resolveProviderRuntimeTarget } from './providerRuntimeTarget'
import {
  providerAuthorizationAccountKeyId,
  resolveProviderAuthorizationAccountSelection
} from './providerAuthorizationAccountService'

export interface OpenAiAuthorizationRoute {
  available: boolean
  keyId?: string
  keyLabel?: string
  authorizationAccountId?: string
  authorizationAccountExplicit?: boolean
  authorizationRouteReason?: string
}

export interface OpenAIAuthConfig {
  baseUrl: string
  authMode: 'api-key' | 'none'
  headers: Record<string, string>
  providerId: string
  available: boolean
  provider?: Provider
  environmentCredential: boolean
  authorizationOperation?: AuthorizationOperation
  keyId?: string
  keyLabel?: string
  authorizationAccountId?: string
  authorizationAccountExplicit?: boolean
  authorizationRouteReason?: string
}

/** Bind a real turn once, before the attempt and its budget reservation.
 * Read-only model previews and history alignment don't start a login operation. */
export function pinOpenAiAuthorization(auth: OpenAIAuthConfig): OpenAIAuthConfig {
  const { provider, authorizationAccountId } = auth
  if (!authorizationAccountId) return auth
  const service = provider?.authorization?.provider
  if (provider && service && provider.authorization?.status === 'authorized') {
    try {
      const authorizationOperation = beginAuthorizationOperation(provider, authorizationAccountId, service)
      return { ...auth, authorizationOperation }
    } catch { /* route failure below, without exposing storage details */ }
  }
  throw new ModelRouteError('ROUTING_MANUAL_TARGET_UNAVAILABLE', '账号授权已变化，未发送本次请求，请核对连接。')
}

export function resolveOpenAiAuthConfig(input: {
  provider?: Provider
  providerId?: string
  model: string
  protocol: OpenAIProtocol
}): OpenAIAuthConfig {
  if (input.provider) configureProviderReliabilityPolicy(input.provider)
  const runtimeTarget = input.provider
    ? resolveProviderRuntimeTarget(input.provider, { appId: 'openai', model: input.model })
    : undefined
  let baseUrl = (runtimeTarget?.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/, '')
  if (input.protocol === 'chat') baseUrl = baseUrl.replace(/\/anthropic$/, '')
  const providerId = input.provider?.id || input.providerId || 'openai'
  const environmentCredential = !input.provider && !input.providerId
  const selection: ProviderCredentialLeaseSelection = input.provider
    ? selectProviderCredential(input.provider)
    : environmentCredential ? {
        providerId,
        keyId: 'environment:OPENAI_API_KEY',
        authMode: 'api-key' as const,
        available: Boolean(process.env.OPENAI_API_KEY)
      } : { providerId, authMode: 'api-key', available: false, blockedReason: '原连接已不存在，请重新选择连接' }
  const authorizationRoute = resolveOpenAiAuthorizationRoute(input.provider, runtimeTarget?.accountId)
  return {
    baseUrl,
    authMode: providerAuthMode(input.provider),
    headers: parseProviderHeaders(input.provider?.customHeaders),
    providerId,
    available: authorizationRoute?.available ?? selection.available,
    provider: input.provider ? { ...input.provider, baseUrl } : undefined,
    environmentCredential,
    keyId: authorizationRoute ? authorizationRoute.keyId : selection.keyId,
    keyLabel: authorizationRoute ? authorizationRoute.keyLabel : selection.keyLabel,
    ...authorizationRoute,
    // 原因优先级:OAuth 授权路由 > 逐密钥受阻原因(冷却/禁用/预算/额度) > 选择级原因
    // 非 OAuth 分支传播选择器受阻原因,供引擎在不可用时向用户说明具体原因
    authorizationRouteReason: authorizationRoute?.authorizationRouteReason ?? selection.blockedReason ?? selection.routeReason
  }
}

export function resolveOpenAiAuthorizationRoute(
  provider: Provider | undefined,
  explicitAccountId?: string
): OpenAiAuthorizationRoute | undefined {
  if (!provider?.authorization?.provider || provider.authorization.status !== 'authorized') return undefined
  const decision = resolveProviderAuthorizationAccountSelection(provider, explicitAccountId)
  const account = decision.account
  return {
    available: Boolean(account),
    keyId: account ? providerAuthorizationAccountKeyId(provider, account.id) : undefined,
    keyLabel: account ? `OAuth - ${account.label}` : undefined,
    authorizationAccountId: account?.id,
    authorizationAccountExplicit: Boolean(explicitAccountId),
    authorizationRouteReason: decision.reason
  }
}
