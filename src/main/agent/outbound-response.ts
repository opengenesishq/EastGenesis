import { createHash } from 'node:crypto'
import type { AgentEvent, OutboundContextManifest } from '../../shared/types'
import { redactSensitiveText } from '../security/secret-redaction'

// Record when the actual transport returns or rejects. Null does not prove
// whether the recipient received a request. HTTP headers do not prove usage.
// Bodies, request headers, credentials, paths and query strings stay out.
export function recordOutboundResponse(
  emit: (event: AgentEvent) => void, manifest: OutboundContextManifest | undefined,
  providerId: string, model: string, endpoint: string, body: unknown, status: number|null,
  operationId?: string, elapsedMs?: number
): void {
  const sources = manifest?.requestSources
  if (!manifest || !sources) return
  try {
    const url = new URL(endpoint)
    if (!['http:', 'https:'].includes(url.protocol)) return
    const safe = (value: string) => redactSensitiveText(value).replace(/https?:\/\/\S+/gi, '[URL]').slice(0, 128)
    const provider = manifest.receiver.providerId === providerId ? manifest.receiver.providerName : providerId
    const items = new Set<string>(sources.phase === 'summary' ? ['conversation_context'] :
      manifest.items.filter(item => item.decision === 'included' && item.promptCoverage !== 'omitted').map(item => item.kind))
    if (sources.instructions) items.add('instructions')
    if (sources.summary) items.add('summary')
    if (sources.toolResults) items.add('tool_result')
    if (sources.editor) items.add('ide_context')
    const bodyDigest = typeof body === 'string' ? 'sha256:' + createHash('sha256').update(body).digest('hex') : undefined
    emit({ kind: 'hook-event', event: 'outbound-response', outboundResponse: {
      phase: sources.phase, history: sources.history, status, bodyDigest,
      ...(typeof body==='string'?{bodyBytes:Buffer.byteLength(body)}:{}),
      ...(operationId?{requestTag:createHash('sha256').update(operationId).digest('hex').slice(0,12)}:{}),
      ...(elapsedMs!==undefined&&Number.isSafeInteger(elapsedMs)&&elapsedMs>=0?{elapsedMs}:{}),
      provider: safe(provider), model: safe(model), origin: redactSensitiveText(url.origin), sources: [...items]
    } })
  } catch {
    // A failed local display projection must not retry an accepted request.
    console.warn('Outbound response metadata unavailable')
  }
}
