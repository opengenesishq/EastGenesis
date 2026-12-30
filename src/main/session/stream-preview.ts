/**
 * Session stream + preview helpers — the "streaming + inline preview" pair used
 * to bring a Claude-like "see-it-as-it's-generated" experience to long-running
 * agent sessions.
 *
 * Two pure functions live here, both side-effect free (no DOM, no node globals,
 * no network) so they are independently unit-testable:
 *
 *   - `renderAgentPreview`        : one agent intermediate text product -> a
 *                                   renderable preview fragment (truncated with
 *                                   an ellipsis hint when it exceeds a cap).
 *   - `concatStreamText`          : an ordered/unordered stream of text deltas
 *                                   -> one concatenation, tolerant of empty and
 *                                   oversized chunks and of out-of-order seq.
 *
 * `previewableAgentEvent` is a zero-cost type guard that maps the streaming
 * subset of the shared `AgentEvent` union onto `AgentTextEvent`, so callers in
 * the session layer can pipe durable/realtime events straight in.
 *
 * Only `import type { AgentEvent }` is used — the import is erased at compile
 * time, so this module carries no runtime dependency on the shared types.
 */
import type { AgentEvent } from '../../shared/types'

/** The streaming-text subset of `AgentEvent` that carries a renderable payload. */
export type AgentTextEvent =
  | { kind: 'text-delta'; text: string }
  | { kind: 'thinking-delta'; text: string }
  | { kind: 'tool-result'; content: string }

export interface RenderedPreview {
  type: 'text' | 'thinking' | 'tool'
  text: string
  truncated: boolean
  maxLength: number
}

export interface StreamTextChunk {
  /** Optional monotonic seq used to re-order chunks that arrive out of order. */
  seq?: number
  text: string
}

export interface StreamConcatResult {
  text: string
  /** True if the input chunks were found out of order (and had to be sorted). */
  ordered: boolean
  /** True if any chunk or the total was truncated to a byte cap. */
  truncated: boolean
  chunkCount: number
  droppedEmpty: number
}

/** Default per-preview byte cap (matches the "fold long output behind a preview" UX). */
export const DEFAULT_PREVIEW_MAX_BYTES = 2000

function charByteLength(codePoint: number): number {
  if (codePoint < 0x80) return 1
  if (codePoint < 0x800) return 2
  if (codePoint < 0x10000) return 3
  return 4
}

/** Truncate a string on a character boundary so multi-byte UTF-8 is never split. */
export function truncateToBytes(value: string, maxBytes: number): { text: string; truncated: boolean } {
  if (maxBytes <= 0) return { text: '', truncated: value.length > 0 }
  if (value.length === 0) return { text: '', truncated: false }
  let bytes = 0
  let result = ''
  for (const ch of value) {
    const length = charByteLength(ch.codePointAt(0) ?? 0)
    if (bytes + length > maxBytes) break // stop on a clean character boundary
    bytes += length
    result += ch
  }
  return { text: result, truncated: result.length < value.length }
}

/**
 * Concatenate a stream of text deltas into one string.
 *
 * Tolerates the boundary cases called out in the DoD: empty deltas are dropped
 * (not concatenated), oversized single deltas are clipped on a character
 * boundary, and deltas carrying a `seq` are re-sorted so out-of-order arrivals
 * never corrupt the final text.
 */
export function concatStreamText(
  chunks: StreamTextChunk[],
  options?: { maxChunkBytes?: number; maxTotalBytes?: number }
): StreamConcatResult {
  const maxChunkBytes = options?.maxChunkBytes ?? Infinity
  const maxTotalBytes = options?.maxTotalBytes ?? Infinity

  const hasSeq = chunks.some((chunk) => typeof chunk.seq === 'number')
  const indexed = chunks.map((chunk, index) => ({ chunk, index }))
  let ordered = true
  if (hasSeq) {
    for (let i = 1; i < indexed.length; i += 1) {
      const prev = indexed[i - 1].chunk.seq ?? 0
      const curr = indexed[i].chunk.seq ?? 0
      if (prev > curr) ordered = false
    }
    // Array#sort is stable, so equal/missing seq preserves arrival order.
    indexed.sort((a, b) => (a.chunk.seq ?? 0) - (b.chunk.seq ?? 0))
  }

  let text = ''
  let droppedEmpty = 0
  let truncated = false
  for (const { chunk } of indexed) {
    const raw = chunk.text ?? ''
    if (raw.length === 0) {
      droppedEmpty += 1
      continue
    }
    const clipped = truncateToBytes(raw, maxChunkBytes)
    if (clipped.truncated) truncated = true
    text += clipped.text
  }

  if (maxTotalBytes !== Infinity) {
    const total = truncateToBytes(text, maxTotalBytes)
    text = total.text
    if (total.truncated) truncated = true
  }

  return {
    text,
    ordered,
    truncated,
    chunkCount: chunks.length,
    droppedEmpty
  }
}

/** Render one intermediate agent text product into a preview fragment. */
export function renderAgentPreview(event: AgentTextEvent, options?: { maxPreviewBytes?: number }): RenderedPreview {
  const maxBytes = options?.maxPreviewBytes ?? DEFAULT_PREVIEW_MAX_BYTES
  const source = event.kind === 'tool-result' ? event.content ?? '' : event.text ?? ''
  const type =
    event.kind === 'thinking-delta' ? 'thinking' : event.kind === 'tool-result' ? 'tool' : 'text'
  const { text, truncated } = truncateToBytes(source, maxBytes)
  return { type, text, truncated, maxLength: maxBytes }
}

/**
 * Zero-cost guard mapping the streaming-text subset of `AgentEvent` onto
 * `AgentTextEvent`; returns null for events that carry no renderable text.
 */
export function previewableAgentEvent(event: AgentEvent): AgentTextEvent | null {
  if (event.kind === 'text-delta' || event.kind === 'thinking-delta' || event.kind === 'tool-result') {
    return event as AgentTextEvent
  }
  return null
}
