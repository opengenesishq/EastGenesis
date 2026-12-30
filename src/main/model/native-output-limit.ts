const DEFAULT_OUTPUT_TOKENS = 8192

/** Bound the actual wire request after user runtime overrides, so finite USD reservations have an output ceiling. */
export function boundedOpenAiRequestBody(body: RequestInit['body'], protocol: string, baseUrl: string, windowTokens?: number): RequestInit['body'] {
  if (typeof body !== 'string') return body
  const value: unknown = JSON.parse(body)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return body
  const request = value as Record<string, unknown>
  if (['max_output_tokens', 'max_completion_tokens', 'max_tokens'].some((key) => request[key] !== undefined)) return body
  return JSON.stringify({ ...request, ...openAiOutputLimit(protocol, baseUrl, windowTokens) })
}

/** Apply the same output ceiling to adapters that prepare a JSON object directly. */
export function openAiOutputLimit(protocol: string, baseUrl: string, windowTokens?: number, configured?: number): Record<string, number> {
  const key = protocol === 'openai.responses' ? 'max_output_tokens'
    : new URL(baseUrl).hostname === 'api.openai.com' ? 'max_completion_tokens' : 'max_tokens'
  // Small windows cannot fit a fixed 8192-token response plus a prompt. Only
  // adapt the default. An explicit provider/user ceiling is always preserved.
  const limit = windowTokens && windowTokens > 0
    ? Math.max(1, Math.min(DEFAULT_OUTPUT_TOKENS, Math.floor(windowTokens / 4)))
    : DEFAULT_OUTPUT_TOKENS
  return { [key]: configured ?? limit }
}
