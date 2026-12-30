import type { ContextOverflow, ProviderModelPricing } from '../../shared/types'
import { ModelRouteError } from './model-route-error'

/** Only a local capacity check can supply these figures. Provider errors and
 * other route refusals must not produce a context recovery action. */
export class NativeContextOverflowError extends ModelRouteError {
  constructor(
    readonly source: ContextOverflow['source'],
    readonly used: number,
    readonly limit: number,
    message: string
  ) {
    super('ROUTING_CAPABILITY_UNAVAILABLE', message)
  }
}

/** Share the final request guard's conservative byte bound for a declared
 * window. For undeclared endpoints use the UI's rough text estimate instead.
 * Count the full envelope including schemas and explicit output reservations. */
export function measureNativeRequest(body: unknown, declared: boolean) {
  const request = parsedRequest(body)
  if (!request) throw new Error('Native request body cannot be inspected for context limits')
  // The byte guard for declared windows stays exact. Where the endpoint has
  // supplied no window, count image placeholders rather than base64 as text.
  // This estimate never substitutes for the separate media / pricing check.
  let images = 0
  const serialized = declared ? JSON.stringify(request) : JSON.stringify(request, (key, value) => {
    if (key === 'image_url' && typeof value?.url === 'string' && value.url.startsWith('data:image/')) {
      images++
      return { url: '[image]' }
    }
    return value
  })
  const input = declared ? Buffer.byteLength(serialized, 'utf8') : Math.ceil(serialized.length / 3) + images * 1024
  const output = outputLimit(request) ?? 0
  return { input, output, total: input + output }
}

export function assertNativeRequestContext(body: unknown, contextWindow?: number): void {
  if (!contextWindow) return
  const { total } = measureNativeRequest(body, true)
  if (total > contextWindow) {
    throw new NativeContextOverflowError('request', total, contextWindow,
      '完整请求与显式输出上限超过已声明上下文容量，请缩短上下文或调整输出上限。')
  }
}

/** No media-token or hidden output-limit guesses: finite budgets require a
 * declared USD token price and an explicit output bound on the wire request. */
export function estimateNativeRequestUpperCost(body: unknown, pricing: ProviderModelPricing | undefined): number | undefined {
  if (!pricing) return undefined
  const request = parsedRequest(body)
  if (!request) return undefined
  const maxOutput = outputLimit(request)
  const candidates = candidateCount(request)
  if (!maxOutput || !candidates || !Number.isSafeInteger(maxOutput * candidates)) return undefined
  const serialized = JSON.stringify(request)
  if (/"(?:image_url|inlineData|input_image|input_audio|image|audio|file_data)"\s*:/.test(serialized)) return undefined
  const inputBytes = Buffer.byteLength(serialized, 'utf8')
  // Each candidate has its own window. Reserve the full cost of each, even
  // where a provider may bill the shared prompt just once. Settle from usage.
  const usd = candidates * (inputBytes * Math.max(pricing.inputPerMillion, pricing.cacheReadPerMillion ?? 0, pricing.cacheWritePerMillion ?? 0)
    + maxOutput * pricing.outputPerMillion) / 1_000_000
  return Number.isFinite(usd) ? usd : undefined
}

function generationOptions(request: Record<string, unknown>) {
  return [request, request.generationConfig, request.generation_config]
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
}

function candidateCount(request: Record<string, unknown>): number | undefined {
  const values = generationOptions(request).flatMap(item =>
    [item.n, item.best_of, item.bestOf, item.candidateCount, item.candidate_count, item.num_return_sequences]
  ).filter(value => value !== undefined)
  if (!values.length) return 1
  // Vendor extensions can interact. Never assume that one overrides another.
  const count = values[0]
  return values.length === 1 && typeof count === 'number' && Number.isSafeInteger(count) && count >= 1 ? count : undefined
}

function outputLimit(request: Record<string, unknown>): number | undefined {
  // Do not let a smaller alias in a provider override mask a larger ceiling.
  const limits = generationOptions(request).flatMap(item =>
    [item.max_completion_tokens, item.max_output_tokens, item.max_tokens, item.maxTokens, item.maxOutputTokens]
  ).filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
  return limits.length ? Math.max(...limits) : undefined
}

function parsedRequest(body: unknown): Record<string, unknown> | undefined {
  let value = body
  if (typeof body === 'string') { try { value = JSON.parse(body) } catch { return undefined } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
