import type { ModelAttemptUsage } from '../../shared/model-attempt-types'
import { isTokenCount, TOKEN_FIELDS } from '../../shared/provider-token-totals'
import type { UsageTotals } from '../../shared/types'

/** The attempt ledger records only observed counters, even when the value is zero. */
export function modelAttemptUsage(input: {
  input?: unknown
  output?: unknown
  cacheRead?: unknown
  cacheWrite?: unknown
} | undefined): ModelAttemptUsage | undefined {
  if (!input) return undefined
  const usage: ModelAttemptUsage = {}
  if (isTokenCount(input.input)) usage.inputTokens = input.input
  if (isTokenCount(input.output)) usage.outputTokens = input.output
  if (isTokenCount(input.cacheRead)) usage.cacheReadTokens = input.cacheRead
  if (isTokenCount(input.cacheWrite)) usage.cacheWriteTokens = input.cacheWrite
  return Object.keys(usage).length ? usage : undefined
}

/** Turn counters keep their existing numeric contract. Never infer observations from this projection. */
export function usageTotals(usage: ModelAttemptUsage | undefined): UsageTotals {
  return {
    input: usage?.inputTokens ?? 0,
    output: usage?.outputTokens ?? 0,
    cacheRead: usage?.cacheReadTokens ?? 0,
    cacheCreation: usage?.cacheWriteTokens ?? 0
  }
}

/** Gateway messages are translated from OpenAI Chat. The local ledger stores the upstream counts. */
export function includesCachedInput(protocol: string | undefined): boolean {
  return protocol === 'openai.chat-completions' || protocol === 'openai.responses' ||
    protocol === 'google.generative-language' || protocol === 'gateway.openai.chat-completions' ||
    protocol === 'gateway.openai.responses' || protocol === 'gateway.google.generative-language' ||
    protocol === 'gateway.anthropic.messages'
}

/** UsageTotals consumers add input and cache counters. Only split protocols with inclusive input. */
export function splitCachedInput(usage: UsageTotals, reported?: ModelAttemptUsage): UsageTotals {
  // A cache-only sample has no inclusive total. Conversely, when both are present
  // and incompatible, keep the input total and leave the conflicting detail in the ledger.
  if (reported && reported.inputTokens === undefined) return usage
  if (usage.cacheRead > usage.input) return { ...usage, cacheRead: 0 }
  return { ...usage, input: usage.input - usage.cacheRead }
}

export function usageForPricing(usage: ModelAttemptUsage | undefined, protocol: string): UsageTotals | undefined {
  if (!usage || usage.inputTokens === undefined || usage.outputTokens === undefined ||
      TOKEN_FIELDS.some(field => usage[field] !== undefined && !isTokenCount(usage[field]))) return undefined
  const totals = usageTotals(usage)
  if (!includesCachedInput(protocol)) return totals
  return totals.cacheRead <= totals.input ? splitCachedInput(totals) : undefined
}

/** OpenAI Chat/Responses and compatible messages use cumulative snapshots, not increments. */
export function messageUsage(value: unknown): ModelAttemptUsage | undefined {
  if (!isRecord(value)) return undefined
  const details = isRecord(value.input_tokens_details) ? value.input_tokens_details
    : isRecord(value.prompt_tokens_details) ? value.prompt_tokens_details : undefined
  return modelAttemptUsage({
    input: value.input ?? value.input_tokens ?? value.prompt_tokens,
    output: value.output ?? value.output_tokens ?? value.completion_tokens,
    cacheRead: value.cacheRead ?? details?.cached_tokens ?? value.cache_read_input_tokens,
    cacheWrite: value.cacheCreation ?? value.cache_creation_input_tokens
  })
}

/** Gemini reports candidate and thinking counts separately, sometimes on different frames. */
export class GoogleUsage {
  private input?: number
  private candidates?: number
  private thoughts?: number
  private cached?: number

  observe(value: unknown): void {
    if (!isRecord(value)) return
    if (isTokenCount(value.promptTokenCount)) this.input = value.promptTokenCount
    if (isTokenCount(value.candidatesTokenCount)) this.candidates = value.candidatesTokenCount
    if (isTokenCount(value.thoughtsTokenCount)) this.thoughts = value.thoughtsTokenCount
    if (isTokenCount(value.cachedContentTokenCount)) this.cached = value.cachedContentTokenCount
  }

  reported(): ModelAttemptUsage | undefined {
    const output = this.candidates === undefined && this.thoughts === undefined
      ? undefined : (this.candidates ?? 0) + (this.thoughts ?? 0)
    return modelAttemptUsage({ input: this.input, output, cacheRead: this.cached })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
