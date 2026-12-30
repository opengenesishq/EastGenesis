import type { ResponsesConversationContext, TranscriptEntry } from '../../shared/types'
import type { OutboundContextItemKind } from '../../shared/project-workspace-types'
import type { PersistedContextPack } from '../agent/context-pack-persistence'

// A new outbound source needs an explicit review before old records can
// attest to its provenance. Auxiliary flags alone do not describe input.
const recordedSources = {
  user_prompt: true, image_attachment: true, document_attachment: true,
  project_resource: true, project_resource_metadata: true, conversation_context: true,
  memory_context: true, ide_context: true, workflow_context: true, tool_result: true
} satisfies Record<OutboundContextItemKind, true>

function knownSources(sources: unknown): sources is string[] {
  if (!Array.isArray(sources)) return false
  let hasInput = false
  for (const item of sources) {
    if (item === 'instructions' || item === 'summary') continue
    if (typeof item !== 'string' || !Object.hasOwn(recordedSources, item)) return false
    hasInput = true
  }
  return hasInput
}

interface RestoreEvidence {
  requireAudit: boolean
  sessionId?: string
}

/** Before v2 a signed model-change handoff could include approved memory
 * inside workflow_context. Direct recall and handoffs have separate origins.
 * Do not search the summary for words a user could also have written. */
export function hasLegacyMemorySummary(
  entries: TranscriptEntry[], pack: PersistedContextPack, evidence?: RestoreEvidence
): boolean {
  if (pack.memoryProjection === 'excluded-v2') return false
  let audited = false
  let needsReceipt = false
  for (const { seq, event } of entries) {
    if (seq > pack.boundarySeq) break
    if (event.kind === 'user-message' && !event.localOnly) {
      if (needsReceipt) return true
      // A summary is saved before the retained active input is sent.
      needsReceipt = Boolean(evidence?.requireAudit && seq < (pack.recentFromSeq ?? pack.boundarySeq))
    }
    if (event.kind === 'turn-result' && !event.localOnly && event.isError) needsReceipt = false
    if (event.kind !== 'hook-event' || event.event !== 'outbound-response') continue
    const receipt = event.outboundResponse
    if (receipt?.phase === 'summary') continue
    if (receipt?.phase !== 'turn' || !knownSources(receipt.sources) || receipt.sources.includes('workflow_context') ||
        (!pack.memoryProjection && receipt.sources.includes('memory_context'))) return true
    if (receipt.status !== null && !Number.isInteger(receipt.status)) return true
    if (receipt.status && receipt.status >= 200 && receipt.status < 300) {
      audited = true
      needsReceipt = false
    }
  }
  return Boolean(evidence?.requireAudit && (!audited || needsReceipt))
}

/** A mutable restored cursor cannot upgrade the generation markers recorded
 * in the verified transcript. Older generations naturally have other IDs. */
function projectedGeneration(
  proof: ResponsesConversationContext, cursor: ResponsesConversationContext, generation: number
): boolean {
  return proof.memoryProjection === 'excluded-v2' && proof.protocol === 'responses' &&
    proof.providerId === cursor.providerId && proof.model === cursor.model && proof.keyId === cursor.keyId &&
    Boolean(cursor.connectionIdentity && proof.connectionIdentity &&
      proof.connectionIdentity.generationId === cursor.connectionIdentity.generationId &&
      proof.connectionIdentity.revision === cursor.connectionIdentity.revision) &&
    typeof proof.responseId === 'string' && Boolean(proof.responseId.trim()) &&
    (generation !== cursor.generation || (proof.responseId === cursor.responseId &&
      proof.userMessageId === cursor.userMessageId && proof.updatedAt === cursor.updatedAt))
}

/** Each stored Responses generation adds one successful server operation.
 * Follow server references back to the local root, never across missing
 * receipts, a different chain or a turn that used injected memory. */
export function memoryFreeResponseChain(
  entries: TranscriptEntry[], context: ResponsesConversationContext, userSeq: number, resultSeq: number, evidence?: RestoreEvidence
): boolean {
  const projected = context.memoryProjection === 'excluded-v2'
  if (context.memoryProjection !== undefined && context.memoryProjection !== 'excluded-v1' && !projected) return false
  let remaining = context.generation
  let audited = false
  let proof: boolean | undefined
  for (let i = entries.length - 1; i >= 0; i--) {
    const { event, seq } = entries[i]
    if (seq >= resultSeq) continue
    if (projected && proof === undefined && event.kind === 'meta' && event.meta?.responsesContext?.generation === remaining) {
      proof = (!evidence?.sessionId || event.meta.id === evidence.sessionId) &&
        projectedGeneration(event.meta.responsesContext, context, remaining)
    }
    if (event.kind !== 'hook-event' || event.event !== 'outbound-response') continue
    const receipt = event.outboundResponse
    if (receipt?.phase === 'summary') continue
    audited = true
    if (receipt?.phase !== 'turn' || !knownSources(receipt.sources) ||
        (receipt.status !== null && !Number.isInteger(receipt.status))) return false
    if (!receipt.status || receipt.status < 200 || receipt.status >= 300) continue
    if (remaining === context.generation && seq <= userSeq) return false
    if (receipt.sources.includes('memory_context')) return false
    if (receipt.sources.includes('workflow_context') && !proof) return false
    proof = undefined
    remaining--
    if (receipt.history === 'none' || receipt.history === 'local_replay') return remaining === 0
    if (receipt.history !== 'server_reference' || remaining < 1) return false
  }
  // An in-process caller may issue a fresh, clean root without an outbound
  // audit sink. An unmarked legacy cursor cannot prove this.
  return !evidence?.requireAudit && !audited && context.generation === 1 && context.memoryProjection === 'excluded-v1'
}
