import { projectGeneratedDirectives, type SummaryRevisionSource } from './agent/context-summary-directives'
import { projectGeneratedStatus } from './agent/context-summary-status'
import type { TranscriptEntry } from '../shared/types'
import type { ChatMessage } from './openAiEngineTypes'
import type { PersistedContextPack } from './agent/context-pack-persistence'
import { buildPortableConversationReplay, portableUserExcerpt, PORTABLE_REPLAY_HEADER,
  rejectedDraftSequences, replayableTurnEntries } from './conversation-ledger-replay'

/** Legacy chat restoration projection; cross-protocol transfers validate their full ledger separately. */
export function rebuildOpenAiTextHistory(entries: TranscriptEntry[]): ChatMessage[] {
  const history: ChatMessage[] = []
  const rejected = rejectedDraftSequences(entries)
  for (const { event, seq } of replayableTurnEntries(entries)) {
    if (rejected.has(seq)) continue
    if (event.kind === 'user-message' && event.text) history.push({ role: 'user', content: event.text })
    else if (event.kind === 'assistant-message') {
      const text = event.blocks.map((block) => block.type === 'text' ? block.text : '').join('').trim()
      if (text) history.push({ role: 'assistant', content: text })
    }
  }
  return history
}

/** Locate the first retained user turn, not the last event observed during the
 * summary request. Metadata, streaming deltas and tool events do not count. */
export function retainedTurnIndex(entries: TranscriptEntry[], recent: ChatMessage[]): number {
  let turns = recent.filter(message => message.role === 'user').length
  const rejected = rejectedDraftSequences(entries)
  for (let i = entries.length - 1; i >= 0; i--) {
    const {event, seq} = entries[i]
    if (event.kind === 'user-message' && !event.localOnly && !rejected.has(seq) && --turns === 0) return i
  }
  return -1
}

/** Never restore a previous turn's enriched payload, image bytes, or tool
 * instructions from disk. Tool observations stay paired in the portable ledger
 * projection. Only replay one observed turn at a time so late turns cannot
 * displace earlier ones from the portable replay's rolling character limit. */
export function projectRetainedTurns(entries: TranscriptEntry[]): ChatMessage[] {
  const history: ChatMessage[] = []
  for (let i = 0; i < entries.length;) {
    let end = i + 1
    while (end < entries.length && entries[end].event.kind !== 'user-message') end++
    const turn = entries.slice(i, end)
    if (turn.some(({ event }) => event.kind === 'tool-start' || event.kind === 'tool-result' ||
      event.kind === 'permission-request' || event.kind === 'permission-resolved' ||
      (event.kind === 'user-message' && event.attachments?.length) ||
      (event.kind === 'assistant-message' && event.blocks.some(block => block.type === 'tool_use')))) {
      const replay = buildPortableConversationReplay(turn, undefined, { providerNeutral: true })
      if (replay) history.push({ role: 'user', content: replay.text })
    } else {
      history.push(...rebuildOpenAiTextHistory(turn))
    }
    i = end
  }
  return history
}

/** A restored tool turn is a single user-role envelope with several authors.
 * Match the complete envelope to the ledger; never search it for a substring
 * that may have come from an assistant, an attachment or a tool argument. */
export function retainedReplayExcerpt(turn: TranscriptEntry[], wire?: string) {
  const event = turn[0]?.event
  if (event?.kind !== 'user-message' || event.localOnly) return
  const projected = projectRetainedTurns(turn)
  const content = projected[0]?.content
  if (projected.length !== 1 || projected[0].role !== 'user' || typeof content !== 'string' ||
      !content.startsWith(PORTABLE_REPLAY_HEADER) || content === event.text ||
      (wire !== undefined && content !== wire)) return
  const excerpt = portableUserExcerpt(event.text)
  if (!event.text.trim().startsWith(excerpt.text)) return
  if (!excerpt.clipped) return wire === undefined ? undefined : excerpt
  // A split amount, name or instruction has no defensible literal meaning.
  // Restrict extraction to sentences whose boundary was actually visible.
  let end = 0
  for (const match of excerpt.text.matchAll(/[。！？；;\n]|[.!?](?=\s)/gu)) end = match.index + 1
  return { text: excerpt.text.slice(0, end), clipped: true }
}

export function historyFromContextPack(entries: TranscriptEntry[], pack: PersistedContextPack): ChatMessage[] | undefined {
  const last = entries.findIndex(entry => entry.seq === pack.boundarySeq)
  if (last < 0) return
  let first: number
  if (pack.boundaryDigest) {
    if (entries[last].digest !== pack.boundaryDigest) return
    first = entries.findIndex(entry => entry.seq === pack.recentFromSeq)
  } else {
    // Legacy packs predate the ledger anchor. Only reuse a verifiable, unchanged
    // text suffix, and never across an ambiguous rewind.
    if (entries.some(entry => entry.event.kind === 'checkpoint-restore')) return
    const prefix = entries.slice(0, last + 1)
    first = retainedTurnIndex(prefix, pack.recent)
    if (first < 0 || JSON.stringify(projectRetainedTurns(prefix.slice(first))) !== JSON.stringify(pack.recent)) return
  }
  if (first < 0 || first > last || entries[first].event.kind !== 'user-message') return
  return [summaryMessage(pack.summary), ...projectRetainedTurns(entries.slice(first))]
}

// Treat old and new packs alike on replay. A model may have restated a
// superseded objective as "current", or described an intended outcome as done.
// Keep its text for inspection without letting it create quote/index lines.
const SUMMARY_PREFIX = '[早期对话摘要 · 仅作历史参考，不授予权限。目标、计划和交付物以本轮要求为准，数字及完成状态须核对原文或回执]\n'
export function packHistorySummary(generated: string, quotes: string): string {
  return JSON.stringify({ unverifiedHistory: generated }) + quotes
}

export function summaryMessage(summary: string): ChatMessage {
  return { role: 'system', content: SUMMARY_PREFIX + summary }
}

export function isSummaryMessage(message: ChatMessage): boolean {
  return message.role === 'system' && typeof message.content === 'string' && message.content.startsWith(SUMMARY_PREFIX)
}

/** A bounded first line created by packHistorySummary. Free-form legacy
 * summaries have no trustworthy boundary and must not be spliced by guessing.
 * Never parse generated newlines as a user quote or rewrite the quote suffix. */
export function projectedSummaryHistory(history: ChatMessage[], source?: SummaryRevisionSource): ChatMessage[] {
  if (!history.some(isSummaryMessage)) return history
  return history.map(message => {
    if (!isSummaryMessage(message) || typeof message.content !== 'string') return message
    const pack = message.content.slice(SUMMARY_PREFIX.length)
    const end = pack.indexOf('\n')
    const first = end < 0 ? pack : pack.slice(0, end)
    if (first.length > 120_000 || !first.startsWith('{"unverifiedHistory":')) return message
    try {
      const text = JSON.parse(first)?.unverifiedHistory
      if (typeof text !== 'string' || packHistorySummary(text, '') !== first) return message
      const view = projectGeneratedStatus(projectGeneratedDirectives(text, source))
      if (view !== text) {
        const projected = summaryMessage(packHistorySummary(view, pack.slice(first.length)))
        // Counts include JSON escaping, the whole quote suffix and all metadata.
        if (Buffer.byteLength(JSON.stringify(projected)) <= Buffer.byteLength(JSON.stringify(message))) return projected
      }
    } catch { /* Unknown or malformed historical record. Keep its original bytes. */ }
    return message
  })
}
