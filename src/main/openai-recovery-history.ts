import type { SessionMeta, TranscriptEntry } from '../shared/types'
import { runtimeConversationReplay } from './session-runtime-continuation-context'

const MAX_HISTORY_EVENTS = 1_000

/** The server cursor and effect proofs still use the unfiltered raw event suffix.
 * Neither is allowed to gain evidence from the model's projected history. */
export function recentOpenAiEvents(entries: TranscriptEntry[]): TranscriptEntry[] {
  return entries.length <= MAX_HISTORY_EVENTS ? entries : entries.slice(-MAX_HISTORY_EVENTS)
}

/** Selection for same-engine text recovery, after ledger verification. Keep
 * control events for cancellations, interrupted turns and tool boundaries.
 * Omit only events ignored by portable replay. Do not inspect attachment data. */
export function selectOpenAiHistory(entries: TranscriptEntry[], end = entries.length) {
  if (end <= MAX_HISTORY_EVENTS) {
    return { history: end === entries.length ? entries : entries.slice(0, end), omittedPrefix: false }
  }
  const history: TranscriptEntry[] = []
  let omittedPrefix = false
  for (let i = end - 1; i >= 0; i--) {
    const { event } = entries[i]
    if (event.kind === 'init' || event.kind === 'status' || event.kind === 'meta' ||
        event.kind === 'task-dag-update' || event.kind === 'subagent-result' ||
        (event.kind === 'hook-event' && event.event !== 'context-compressed')) continue
    if (history.length === MAX_HISTORY_EVENTS) {
      omittedPrefix = true
      break
    }
    history.push(entries[i])
  }
  history.reverse()
  if (omittedPrefix) {
    // No orphan reply or observation, even when one turn alone exceeded the cap.
    const first = history.findIndex(({ event }) => event.kind === 'user-message')
    if (first !== 0) history.splice(0, first < 0 ? history.length : first)
  }
  return { history, omittedPrefix }
}

export function replayOpenAiHistory(meta: SessionMeta, entries: TranscriptEntry[], messageId?: string, retry = false) {
  // On cursor rejection the active input and live tool pairs are already on the
  // request. Locate them before bounding the history, even on reused message IDs.
  const cut = retry && messageId
    ? entries.findLastIndex(({ event }) => event.kind === 'user-message' && event.messageId === messageId)
    : -1
  const end = cut < 0 ? entries.length : cut
  // A cross-protocol transfer has an exact, independently validated boundary.
  const { history, omittedPrefix } = meta.runtimeContinuation
    ? { history: cut < 0 ? entries : entries.slice(0, cut), omittedPrefix: false }
    : selectOpenAiHistory(entries, end)
  return { history, replay: runtimeConversationReplay(meta, history, messageId, undefined, omittedPrefix) }
}
