import type { ResponsesConversationContext, TranscriptEntry } from '../../shared/types'
import type { PersistedContextPack } from '../agent/context-pack-persistence'

function knownSources(sources: unknown): sources is string[] {
  return Array.isArray(sources) && sources.length > 0 && sources.every(item => typeof item === 'string' && item.length > 0)
}

/** Old Chat summaries could condense the entire enriched user payload. Never
 * try to distinguish user-supplied text from recalled text by string matching. */
export function hasLegacyMemorySummary(entries: TranscriptEntry[], pack: PersistedContextPack): boolean {
  return !pack.memoryProjection && entries.some(({ seq, event }) => {
    if (seq > pack.boundarySeq || event.kind !== 'hook-event' || event.event !== 'outbound-response') return false
    const receipt = event.outboundResponse
    return receipt?.phase !== 'summary' && (receipt?.phase !== 'turn' ||
      !knownSources(receipt.sources) || receipt.sources.includes('memory_context'))
  })
}

/** Each stored Responses generation adds one successful server operation.
 * Follow server references back to the local root, never across missing
 * receipts, a different chain or a turn that used injected memory. */
export function memoryFreeResponseChain(
  entries: TranscriptEntry[], context: ResponsesConversationContext, userSeq: number, resultSeq: number
): boolean {
  if (context.memoryProjection !== undefined && context.memoryProjection !== 'excluded-v1') return false
  let remaining = context.generation
  let audited = false
  for (let i = entries.length - 1; i >= 0; i--) {
    const { event, seq } = entries[i]
    if (seq >= resultSeq || event.kind !== 'hook-event' || event.event !== 'outbound-response') continue
    const receipt = event.outboundResponse
    if (receipt?.phase === 'summary') continue
    audited = true
    if (receipt?.phase !== 'turn' || !knownSources(receipt.sources) ||
        (receipt.status !== null && !Number.isInteger(receipt.status))) return false
    if (!receipt.status || receipt.status < 200 || receipt.status >= 300) continue
    if (remaining === context.generation && seq <= userSeq) return false
    if (receipt.sources.includes('memory_context')) return false
    remaining--
    if (receipt.history === 'none' || receipt.history === 'local_replay') return remaining === 0
    if (receipt.history !== 'server_reference' || remaining < 1) return false
  }
  // An in-process caller may issue a fresh, clean root without an outbound
  // audit sink. An unmarked legacy cursor cannot prove this.
  return !audited && context.generation === 1 && context.memoryProjection === 'excluded-v1'
}
