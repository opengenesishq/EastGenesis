import type { AgentEvent, ContextOverflow, DocumentAttachmentView, ImageAttachmentView } from '../../../shared/types'
import { appendComposerDraft, hasPendingComposerDraftAdditions } from './composer-draft-inbox'
import {
  COMPOSER_DRAFT_DELIVERED_EVENT, COMPOSER_DRAFTS_DELETED_EVENT, isDeletedComposerDraft, readComposerDraft,
  rememberRecoveredText, forgetRecoveredText
} from './composer-draft-persistence'
export { recoveredComposerText, forgetRecoveredText } from './composer-draft-persistence'

export interface ComposerSendDraft {
  text: string
  images: (ImageAttachmentView & { name: string })[]
  documents: DocumentAttachmentView[]
}

interface PendingSend {
  draft: ComposerSendDraft
  edited?: boolean
  optimisticId: string
  messageId?: string
  earlyRejections: Map<string, ContextOverflow | undefined>
  earlyUnknown?: boolean
}

export interface ComposerOverflow {
  detail?: ContextOverflow
  /** A correlated refusal without a capacity estimate. */
  routingId?: string
  /** ID of this window's candidate, never attributed to the unnumbered error. */
  unverifiedId?: string
  /** A newer draft exists. Never mix them without a deliberate user action. */
  staged?: ComposerSendDraft
  /** Earlier unclaimed drafts from this same task and window, newest first. */
  previous?: ComposerOverflow
}

export class ComposerOverflowError extends Error {}

/** Recovery is window-local, never storage-backed. It must never initiate a retry. */
const pending = new Map<string, PendingSend>()
const overflows = new Map<string, ComposerOverflow>()
const overflowListeners = new Set<() => void>()
export const COMPOSER_SEND_RECOVERED_EVENT = 'caogen:composer-send-recovered'

export function subscribeComposerOverflow(listener: () => void): () => void {
  overflowListeners.add(listener)
  return () => { overflowListeners.delete(listener) }
}

export function composerOverflow(sessionId: string | null): ComposerOverflow | undefined {
  return sessionId ? overflows.get(sessionId) : undefined
}

function showOverflow(sessionId: string, notice: Omit<ComposerOverflow, 'previous'>): void {
  const current = overflows.get(sessionId)
  const previous = current?.staged ? current : current?.previous
  overflows.set(sessionId, { ...notice, previous })
  overflowListeners.forEach(listener => listener())
}

export function clearComposerOverflow(sessionId: string, expected: ComposerOverflow): void {
  if (overflows.get(sessionId) !== expected) return
  if (expected.previous) overflows.set(sessionId, expected.previous)
  else overflows.delete(sessionId)
  overflowListeners.forEach(listener => listener())
}

export function appendOverflowDraft(sessionId: string, expected: ComposerOverflow, current: string): void {
  if (!expected.staged || overflows.get(sessionId) !== expected || isDeletedComposerDraft(sessionId)) return
  const { text, ...files } = expected.staged
  const combined = current && text && current !== text ? [current, text].join('\n\n') : current || text
  restoreDraft(sessionId, { text: combined, ...files })
  if (expected.previous) clearComposerOverflow(sessionId, expected)
  else if (overflows.get(sessionId) === expected) {
    overflows.set(sessionId, { detail: expected.detail, unverifiedId: expected.unverifiedId, routingId: expected.routingId })
    overflowListeners.forEach(listener => listener())
  }
}

export function discardComposerRecovery(sessionId: string | null): void {
  if (!sessionId) return
  pending.delete(sessionId)
  forgetRecoveredText(sessionId)
  if (overflows.delete(sessionId)) overflowListeners.forEach(listener => listener())
}

export function cancelPendingComposerRecovery(sessionId: string): void {
  // Later edits win. An overflow may still offer the original as a separate
  // draft, but must not replace new input or reattach files automatically.
  const entry = pending.get(sessionId)
  if (entry) entry.edited = true
}

export function trackComposerSend(sessionId: string, draft: ComposerSendDraft, optimisticId: string) {
  const entry: PendingSend = { draft, optimisticId, earlyRejections: new Map() }
  pending.set(sessionId, entry)
  const cancel = (): void => {
    if (pending.get(sessionId) === entry) pending.delete(sessionId)
  }
  return {
    cancel,
    accept(messageId: string): boolean {
      // A turn can fail before the IPC reply. In this case the original draft
      // is still in the composer and must not be cleared and then reinserted.
      if (entry.earlyRejections.has(messageId)) {
        const overflow = entry.earlyRejections.get(messageId)
        if (pending.get(sessionId) === entry && !isDeletedComposerDraft(sessionId)) {
          if (overflow) showOverflow(sessionId, { detail: overflow, staged: entry.edited ? entry.draft : undefined })
          else if (entry.edited) showOverflow(sessionId, { routingId: messageId, staged: entry.draft })
        }
        cancel()
        return false
      }
      entry.messageId = messageId
      if (entry.earlyUnknown && pending.get(sessionId) === entry && !isDeletedComposerDraft(sessionId)) {
        showOverflow(sessionId, { unverifiedId: messageId, staged: entry.draft })
        cancel()
      }
      entry.earlyRejections.clear()
      return true
    }
  }
}

/** Live events only. Replaying a transcript must not resurrect old messages. */
export function settleComposerSend(sessionId: string, event: Extract<AgentEvent, { kind: 'turn-result' }>): string | undefined {
  const entry = pending.get(sessionId)
  if (!entry) return
  const rejected = event.isError && event.subtype === 'routing-blocked'
  // After tool use the top-level ID is intentionally absent. The nested ID
  // identifies a draft only and does not mean earlier work can be rolled back.
  const overflow = rejected ? event.contextOverflow : undefined
  if (overflow && (event.messageId && event.messageId !== overflow.messageId ||
      !overflow.messageId || !['message', 'history', 'tool', 'request'].includes(overflow.source) ||
      !Number.isSafeInteger(overflow.used) || !Number.isSafeInteger(overflow.limit) ||
      overflow.limit <= 0 || overflow.used <= overflow.limit)) return
  const messageId = overflow?.messageId ?? event.messageId
  if (messageId && !entry.messageId) {
    if (rejected) entry.earlyRejections.set(messageId, overflow)
    return
  }
  if (messageId && messageId !== entry.messageId) return
  if (!messageId && rejected) return
  // A remote failure can arrive without a receipt ID, even after tool use.
  // Never assume the candidate caused it, roll back history or resend. Only
  // this issuing window can offer its own submission for manual inspection.
  if (!messageId && event.isError && (event.subtype === 'error' || event.subtype === 'context-window')) {
    if (!entry.messageId) { entry.earlyUnknown = true; return }
    if (!isDeletedComposerDraft(sessionId)) showOverflow(sessionId, { unverifiedId: entry.messageId, staged: entry.draft })
  }
  pending.delete(sessionId)
  if (!rejected || !messageId || isDeletedComposerDraft(sessionId)) return
  // A new draft can arrive from another panel while this task is in the background.
  let edited = entry.edited || hasPendingComposerDraftAdditions(sessionId)
  try { edited ||= !!readComposerDraft(window.localStorage, sessionId) } catch { edited = true }
  if (overflow) showOverflow(sessionId, { detail: overflow, staged: edited ? entry.draft : undefined })
  else if (edited) showOverflow(sessionId, { routingId: messageId, staged: entry.draft })
  if (!edited) restoreDraft(sessionId, entry.draft)
  return event.messageId ? entry.optimisticId : undefined
}

function restoreDraft(sessionId: string, { text, images, documents }: ComposerSendDraft): void {
  rememberRecoveredText(sessionId, text)
  if (images.length || documents.length) {
    appendComposerDraft(sessionId, {
      payload: { text: '', images: images.map(({ name: _name, ...image }) => image), documents },
      imageNames: Object.fromEntries(images.map(image => [image.id, image.name]))
    })
  }
  window.dispatchEvent(new CustomEvent(COMPOSER_SEND_RECOVERED_EVENT, { detail: sessionId }))
}

if (typeof window !== 'undefined') {
  window.addEventListener(COMPOSER_DRAFT_DELIVERED_EVENT, event => {
    const id = (event as CustomEvent<{ sessionId: string }>).detail?.sessionId
    if (id) {
      cancelPendingComposerRecovery(id)
      forgetRecoveredText(id)
    }
  })
  window.addEventListener(COMPOSER_DRAFTS_DELETED_EVENT, () => {
    for (const id of [...pending.keys(), ...overflows.keys()]) {
      if (isDeletedComposerDraft(id)) discardComposerRecovery(id)
    }
  })
}
