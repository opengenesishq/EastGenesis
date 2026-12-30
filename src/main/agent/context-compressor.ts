import type { ContextPressureLevel, ProviderModelProfile } from '../../shared/types'
import { findConfiguredModelProfile } from '../model/configured-model-profile'

export interface ContextMessage {
  role: 'user' | 'assistant' | 'tool' | 'system'
  content: unknown
  tool_calls?: readonly unknown[]
}

export interface ContextUsageState {
  usedTokens: number
  windowTokens: number
  remainingTokens: number
  usageRatio: number
  warningThresholdTokens: number
  compressionThresholdTokens: number
  pressure: ContextPressureLevel
  shouldWarn: boolean
  shouldCompress: boolean
}

export interface CompressionBoundary {
  keepFrom: number
  olderCount: number
  recentCount: number
  canCompress: boolean
}

// Never copy an exception message, response, URL or transcript into a diagnostic.
// Only fixed stages and local counters can appear in the persisted hook event.
const summaryStages = {
  split: '无法分段',
  prepare: '请求准备失败',
  request: '请求未完成',
  http: '服务返回错误',
  body: '响应体未读完',
  json: '响应格式无效',
  empty: '未返回摘要正文',
  interrupted: '摘要未完整生成',
  verify: '结果核对失败',
  merge: '合并核对失败'
} as const

export interface SummaryProgress {
  depth: number
  segment: number
  stage: keyof typeof summaryStages
  status?: number
}

export function summaryFailureDetail(progress: SummaryProgress): string {
  const phase = progress.depth ? '合并第 ' + progress.depth + ' 轮' : '分段'
  const where = progress.segment ? phase + '第 ' + progress.segment + ' 段' : phase
  const status = progress.status
  const code = status && Number.isInteger(status) && status >= 100 && status <= 599 ? '（HTTP ' + status + '）' : ''
  return '未能生成摘要，' + where + summaryStages[progress.stage] + code + '。已保留原始对话并重新检查容量。'
}

export const DEFAULT_CONTEXT_WINDOW_TOKENS = 60_000
export const CONTEXT_WARNING_RATIO = 0.8
export const CONTEXT_AUTO_COMPRESS_RATIO = 0.9
export const DEFAULT_KEEP_RECENT_MESSAGES = 12

/** A local override can make an endpoint more conservative, never increase a
 * declared limit. Re-evaluate on each route rather than reusing SessionMeta. */
export function contextLimit(model: string, profiles?: ProviderModelProfile[]) {
  const declared = profiles?.length ? findConfiguredModelProfile(model, profiles)?.contextWindow : undefined
  const override = positiveInteger(process.env.CAOGEN_CONTEXT_WINDOW_TOKENS)
  if (declared && Number.isSafeInteger(declared) && declared > 0) {
    return { windowTokens: Math.min(declared, override ?? declared), declared: true }
  }
  return { windowTokens: inferContextWindowTokens(model), declared: false }
}

/** Feed every retained text span to the summarizer. Keep role markers, avoid
 * sending inline media as encoded text and split only between code points. */
export function* summarySegments(messages: readonly ContextMessage[], maxBytes: number): Generator<string> {
  if (maxBytes < 64) throw new RangeError('上下文过小，无法生成历史摘要')
  let chunk = ''
  let remaining = maxBytes
  for (const message of messages) {
    const content = Array.isArray(message.content)
      ? message.content.map(part => typeof part?.text === 'string' ? part.text : '[附件]').join('\n')
      : typeof message.content === 'string' ? message.content : ''
    const calls = message.tool_calls?.length ? '\n' + JSON.stringify(message.tool_calls) : ''
    const text = '[' + message.role + '] ' + content + calls + '\n'
    const bytes = Buffer.byteLength(JSON.stringify(text)) - 2
    if (bytes <= remaining) {
      chunk += text
      remaining -= bytes
      if (remaining < 8) {
        yield chunk
        chunk = ''
        remaining = maxBytes
      }
      continue
    }
    let offset = 0
    while (offset < text.length) {
      // For JSON strings, escaped controls, quotes and backslashes cost more
      // than their raw text. Binary search bounds work for very large turns.
      let low = 0, high = Math.min(remaining, text.length - offset)
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if (Buffer.byteLength(JSON.stringify(text.slice(offset, offset + mid))) - 2 <= remaining) low = mid
        else high = mid - 1
      }
      let end = offset + low
      if (end < text.length && end > offset && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
      const next = text.slice(offset, end)
      chunk += next
      remaining -= Buffer.byteLength(JSON.stringify(next)) - 2
      offset = end
      if (offset < text.length || remaining < 8) {
        if (!chunk) throw new RangeError('摘要分段失败')
        yield chunk
        chunk = ''
        remaining = maxBytes
      }
    }
  }
  if (chunk) yield chunk
}

/** 粗估上下文 token:对中英混排取 3 字符/token 的保守口径,额外计入工具调用参数。 */
export function estimateContextTokens(messages: readonly ContextMessage[]): number {
  let chars = 0
  for (const message of messages) {
    chars += serializedLength(message.content)
    if (message.tool_calls) chars += serializedLength(message.tool_calls)
  }
  return Math.ceil(chars / 3)
}

export function inferContextWindowTokens(model: string, override?: string): number {
  const explicit = positiveInteger(override ?? process.env.CAOGEN_CONTEXT_WINDOW_TOKENS)
  if (explicit) return explicit

  const lower = model.toLowerCase()
  const hint = lower.match(/(?:^|[-_\s])(\d{1,4})(k|m)(?:$|[-_\s])/)
  if (hint) {
    const value = Number(hint[1])
    const unit = hint[2]
    if (Number.isFinite(value) && value > 0) return unit === 'm' ? value * 1_000_000 : value * 1_000
  }

  if (/\b(32k|32768)\b/.test(lower)) return 32_000
  if (/\b(16k|16384)\b/.test(lower)) return 16_000
  if (/\b(8k|8192)\b/.test(lower)) return 8_000
  return DEFAULT_CONTEXT_WINDOW_TOKENS
}

export function evaluateContextUsage(input: {
  usedTokens: number
  model: string
  contextWindowTokens?: number
}): ContextUsageState {
  const windowTokens = Math.max(1, Math.floor(input.contextWindowTokens ?? inferContextWindowTokens(input.model)))
  const usedTokens = Math.max(0, Math.ceil(input.usedTokens))
  const warningThresholdTokens = Math.floor(windowTokens * CONTEXT_WARNING_RATIO)
  const compressionThresholdTokens = Math.floor(windowTokens * CONTEXT_AUTO_COMPRESS_RATIO)
  const usageRatio = usedTokens / windowTokens
  const pressure: ContextPressureLevel =
    usedTokens >= compressionThresholdTokens ? 'critical' : usedTokens >= warningThresholdTokens ? 'warning' : 'normal'

  return {
    usedTokens,
    windowTokens,
    remainingTokens: Math.max(0, windowTokens - usedTokens),
    usageRatio,
    warningThresholdTokens,
    compressionThresholdTokens,
    pressure,
    shouldWarn: usedTokens >= warningThresholdTokens,
    shouldCompress: usedTokens >= compressionThresholdTokens
  }
}

export function planCompressionBoundary(
  messages: readonly ContextMessage[],
  keepRecentMessages = DEFAULT_KEEP_RECENT_MESSAGES
): CompressionBoundary {
  const protectedFrom = Math.max(0, messages.length - Math.max(1, Math.floor(keepRecentMessages)))
  const keepFrom = findUserBoundary(messages, protectedFrom)
  const canCompress = keepFrom !== null && keepFrom > 1 && messages[keepFrom]?.role === 'user'
  return {
    keepFrom: keepFrom ?? 0,
    olderCount: keepFrom ?? 0,
    recentCount: keepFrom === null ? messages.length : Math.max(0, messages.length - keepFrom),
    canCompress
  }
}

function findUserBoundary(messages: readonly ContextMessage[], from: number): number | null {
  for (let i = from; i < messages.length; i++) {
    if (messages[i]?.role === 'user') return i
  }
  for (let i = Math.min(from, messages.length - 1); i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return i
  }
  return null
}

function serializedLength(value: unknown): number {
  if (value === null || value === undefined) return 0
  if (typeof value === 'string') return value.length
  try {
    return JSON.stringify(value).length
  } catch {
    return String(value).length
  }
}

function positiveInteger(value: string | undefined): number | null {
  if (!value) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null
}
