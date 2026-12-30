import type { ModelAttemptUsage } from './model-attempt-types'
import type { ProviderTokenSamples } from './provider-usage-types'

export const TOKEN_FIELDS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const

export function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function emptyTokenSamples(): ProviderTokenSamples {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

/** A rollup's values are already sums. Only the sample counts are weighted. */
export function addTokenUsage(
  totals: Required<ModelAttemptUsage> & { tokenSamples?: ProviderTokenSamples },
  usage: ModelAttemptUsage | undefined,
  requests = 1
): void {
  const samples = totals.tokenSamples ??= emptyTokenSamples()
  if (!usage) return
  for (const field of TOKEN_FIELDS) {
    const value = usage[field]
    if (!isTokenCount(value)) continue
    totals[field] += value
    samples[field] += requests
  }
}
