import { app } from 'electron'
import type { HistoryEntry, OfflineHistoryView } from '../../shared/types'
import { listHistory } from '../history'
import { getProvider, providerIsReady, toView } from '../providers'
import { sessionManager } from '../sessionManager'
import { readTranscriptEntriesStrict } from '../transcript'
import { readTaskSnapshotDatabase } from '../task/task-snapshot'
import { hasModelAttemptReconciliation } from '../task/model-attempt-reconciliation'
import {
  conversationLedgerArchiveIdentity,
  selectOwnedConversationEntries,
  selectRevertedRevisionTexts
} from '../task/conversation-ledger-store'
import { recentConversation } from './recent-conversation'

function closedHistory(id: string): HistoryEntry | null {
  const all = listHistory()
  const matches = all.filter(row => row.id === id)
  const row = matches[0]
  if (matches.length !== 1 || !row.providerId || !row.sdkSessionId ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(row.sdkSessionId)) return null
  if (all.some(item => item !== row && item.sdkSessionId === row.sdkSessionId)) return null
  if (sessionManager.list().some(item => item.status !== 'closed' &&
      (item.id === row.id || item.sdkSessionId === row.sdkSessionId))) return null
  return row
}

/** Accept an existing history id only. Never create a session, route to a
 * fallback provider, change live drafts or grant permission to replay. */
export async function readOfflineHistory(id: string, allowed: () => boolean): Promise<OfflineHistoryView | null> {
  try {
    if (!allowed()) return null
    const record = closedHistory(id)
    if (!record) return null
    const identity = conversationLedgerArchiveIdentity(record, record.updatedAt)
    if (!identity) return null
    return await readTaskSnapshotDatabase(app.getPath('userData'), db => {
      // The read waits for earlier writers. Check ownership and activity again.
      if (!allowed() || closedHistory(id) !== record) return null
      const provider = getProvider(record.providerId)
      if (provider && (providerIsReady(provider) || toView(provider).credentialSelectable)) return null
      const current = readTranscriptEntriesStrict(identity.sdkSessionId)
      const entries = selectOwnedConversationEntries(db, identity, current)
      if (!entries) return null
      const hasRevision = entries.some(({ event }) => event.kind === 'checkpoint-restore' && event.revertedRevision)
      const conversation = recentConversation(entries, hasRevision ? checkpoints => {
        try { return selectRevertedRevisionTexts(db, identity, entries, checkpoints) }
        catch { return new Map() }
      } : undefined)
      return {
        sessionId: id, sdkSessionId: identity.sdkSessionId, title: record.title,
        providerId: record.providerId, providerName: provider?.name ?? '',
        pendingReview: hasModelAttemptReconciliation(db, { sessionId: id }),
        ...conversation
      }
    })
  } catch {
    // Unreadable or mismatched archives cannot authorize a less strict read.
    return null
  }
}
