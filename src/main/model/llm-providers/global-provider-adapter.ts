/**
 * Global (cloud-native) provider adapter — a thin, read-only routing-layer shim
 * that lets EastGenesis bridge Codex (OpenAI) / Claude (Anthropic) style cloud
 * models over the OpenAI Chat Completions-compatible endpoints, mirroring how
 * `china-provider-adapter` handles domestic families.
 *
 * This module is deliberately a *thin adaptation layer*: it never touches
 * provider authentication (keys, tokens, OAuth) — those live in the provider
 * authorization core. It only:
 *   - detects the cloud family from provider id / name / baseUrl / model,
 *   - appends tool-calling prompt guidance,
 *   - flags request-body shaping decisions (e.g. Anthropic lifts `system` to the
 *     top level),
 *   - decides end-to-end readiness = endpoint sanity (baseUrl + model present and
 *     well-formed) AND a passing provider-health check.
 *
 * Everything here is a pure function over plain data (`Provider`,
 * `ProviderHealthView`), so it is independently unit-testable with no network,
 * no Electron, and no secrets. It reuses the shared, non-secret
 * `summarizeProviderHealth` interpretation for the health half of readiness.
 */
import type { Provider, ProviderHealthView } from '../../../shared/types'
import { summarizeProviderHealth, type ProviderHealthCheck } from '../../../shared/provider-health-contract'

export type GlobalProviderFamily = 'openai' | 'anthropic' | 'generic'

/** The cloud families this thin layer knows how to bridge. */
export const GLOBAL_PROVIDER_FAMILIES: readonly GlobalProviderFamily[] = ['openai', 'anthropic', 'generic']

export interface GlobalProviderAdapterContext {
  provider?: Pick<Provider, 'id' | 'name' | 'baseUrl'>
  model: string
}

export interface GlobalChatCompletionAdaptation {
  body: unknown
  family: GlobalProviderFamily
  /** True when the target shape lifts `system` out of the message body. */
  movesSystemToTopLevel: boolean
  warnings: string[]
}

export interface ProviderEndpointSanity {
  providerId: string
  hasBaseUrl: boolean
  hasModel: boolean
  validUrl: boolean
  /** Endpoint + model are present and well-formed — the config precondition for connectivity. */
  ready: boolean
}

export interface GlobalProviderReadiness {
  endpoint: ProviderEndpointSanity
  healthCheck: ProviderHealthCheck
  /** End-to-end connected: endpoint sane AND provider-health check passed with automatic access. */
  connected: boolean
}

const TOOL_PROMPT_APPEND =
  '工具调用要求:如需调用工具,必须使用接口提供的 tool_calls / function calling 结构;arguments 必须是可解析的 JSON 对象字符串,不要把工具名或参数写进普通文本、Markdown 代码块或中文说明里。'

const URL_PATTERN = /^https?:\/\/\S+$/i

function hasAny(text: string, needles: readonly string[]): boolean {
  return needles.some((needle) => text.includes(needle))
}

/** Detect the cloud family the adapter should bridge, by id / name / baseUrl / model. */
export function detectGlobalProviderFamily(context: GlobalProviderAdapterContext): GlobalProviderFamily {
  const text = `${context.provider?.id ?? ''} ${context.provider?.name ?? ''} ${context.provider?.baseUrl ?? ''} ${context.model}`.toLowerCase()
  if (hasAny(text, ['anthropic', 'claude', 'api.anthropic'])) return 'anthropic'
  if (hasAny(text, ['openai', 'gpt', 'codex', 'api.openai'])) return 'openai'
  return 'generic'
}

export function isGlobalProviderSupported(family: string): boolean {
  return (GLOBAL_PROVIDER_FAMILIES as readonly string[]).includes(family)
}

export function buildGlobalProviderPromptAppend(context: GlobalProviderAdapterContext): string {
  const family = detectGlobalProviderFamily(context)
  if (family === 'generic') return TOOL_PROMPT_APPEND
  return `${TOOL_PROMPT_APPEND}\n当前模型按 ${family} / OpenAI Chat Completions 兼容端点处理;优先返回结构化工具调用,不要用自然语言伪造工具执行结果。`
}

/**
 * Thin request-body shaping for the cloud family. The actual payload mutation
 * happens in the runtime adapter; this layer flags the *decision* so callers /
 * tests can assert the intended direction (e.g. Anthropic lifts `system`).
 */
export function adaptGlobalChatCompletionRequest(
  body: unknown,
  context: GlobalProviderAdapterContext
): GlobalChatCompletionAdaptation {
  const family = detectGlobalProviderFamily(context)
  const bodyRecord = (body ?? {}) as Record<string, unknown>
  return {
    body,
    family,
    movesSystemToTopLevel: family === 'anthropic' && bodyRecord.system === undefined,
    warnings: []
  }
}

/** Sanity-check a provider endpoint — the configuration precondition for connectivity. */
export function evaluateProviderEndpointSanity(
  provider: Pick<Provider, 'id' | 'baseUrl'>,
  model: string
): ProviderEndpointSanity {
  const baseUrl = provider.baseUrl?.trim() ?? ''
  const hasBaseUrl = baseUrl.length > 0
  const hasModel = model.trim().length > 0
  const validUrl = hasBaseUrl && URL_PATTERN.test(baseUrl)
  return {
    providerId: provider.id ?? '',
    hasBaseUrl,
    hasModel,
    validUrl,
    ready: hasModel && validUrl
  }
}

/**
 * End-to-end readiness for a cloud provider: endpoint sane AND provider-health
 * check passed. Read-only routing layer — never inspects secrets or auth.
 */
export function evaluateGlobalProviderReadiness(
  provider: Pick<Provider, 'id' | 'baseUrl'>,
  model: string,
  health: ProviderHealthView | undefined
): GlobalProviderReadiness {
  const endpoint = evaluateProviderEndpointSanity(provider, model)
  const healthCheck = summarizeProviderHealth(health)
  return {
    endpoint,
    healthCheck,
    connected: endpoint.ready && healthCheck.state === 'healthy' && healthCheck.access === 'automatic'
  }
}
