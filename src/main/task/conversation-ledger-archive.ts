import type { TranscriptEntry } from '../../shared/types'
import {
  readTranscriptEntriesStrict,
  safeRevisionText,
  TranscriptWriter,
  restoreTranscriptIfMissing
} from '../transcript'
import {
  mutateTaskSnapshotDatabase,
  readTaskSnapshotDatabase
} from './task-snapshot'
import {
  archiveConversationLedgerEntries,
  countConversationLedgerSessionResiduals,
  interruptedRevisionBase,
  purgeConversationLedgerSession,
  selectCurrentConversationLedgerEntries,
  type ConversationLedgerArchiveIdentity,
  type ConversationLedgerArchiveReason,
  type ConversationLedgerArchiveResult
} from './conversation-ledger-store'

export interface ConversationLedgerBackfillReport {
  discovered: number
  archived: number
  events: number
  failures: Array<{ sdkSessionId: string; error: string }>
}

export async function archiveConversationLedgerFromJsonl(
  identity: ConversationLedgerArchiveIdentity,
  options: { rootDir?: string; reason?: ConversationLedgerArchiveReason } = {}
): Promise<ConversationLedgerArchiveResult | null> {
  const entries = readTranscriptEntriesStrict(identity.sdkSessionId)
  if (entries.length === 0) return null
  return mutateTaskSnapshotDatabase(options.rootDir, (db) =>
    archiveConversationLedgerEntries(db, identity, entries, options.reason ?? 'append'))
}

export async function backfillConversationLedgerArchives(
  identities: readonly ConversationLedgerArchiveIdentity[],
  rootDir?: string
): Promise<ConversationLedgerBackfillReport> {
  const latest = new Map<string, ConversationLedgerArchiveIdentity>()
  for (const identity of identities) {
    const sdkSessionId = identity.sdkSessionId.trim()
    if (!sdkSessionId) continue
    const previous = latest.get(sdkSessionId)
    if (!previous || (identity.updatedAt ?? identity.createdAt) >= (previous.updatedAt ?? previous.createdAt)) {
      latest.set(sdkSessionId, { ...identity, sdkSessionId })
    }
  }

  const sources: Array<{ identity: ConversationLedgerArchiveIdentity; entries: TranscriptEntry[] }> = []
  const failures: ConversationLedgerBackfillReport['failures'] = []
  for (const identity of latest.values()) {
    try {
      const entries = readTranscriptEntriesStrict(identity.sdkSessionId)
      if (entries.length > 0) sources.push({ identity, entries })
    } catch (error) {
      failures.push({ sdkSessionId: identity.sdkSessionId, error: safeError(error) })
    }
  }

  const pending: Array<{ identity: ConversationLedgerArchiveIdentity; head: string; original: TranscriptEntry[] }> = []
  if (sources.length > 0) {
    await mutateTaskSnapshotDatabase(rootDir, (db) => {
      for (const source of sources) {
        try {
          const { identity, entries } = source
          const index = entries.findLastIndex(entry => entry.event.kind === 'checkpoint-restore')
          const marker = entries[index]?.event
          const interrupted = marker?.kind === 'checkpoint-restore' && marker.mode === 'chat' &&
            marker.pendingRevision?.sessionId === identity.currentSessionId &&
            !!safeRevisionText(entries.slice(index + 1), 'chat:' + marker.pendingRevision.messageId)
          // If power was lost immediately after publishing the rollback, its
          // existing marker must retain the same ancestry on the next startup.
          const reason = interrupted || (marker?.kind === 'checkpoint-restore' && marker.revertedRevision)
            ? 'checkpoint_restore' : 'backfill'
          const archived = archiveConversationLedgerEntries(db, identity, entries, reason)
          if (interrupted && archived.ledgerHeadDigest) {
            const original = interruptedRevisionBase(db, identity, archived.ledgerHeadDigest)
            if (original) pending.push({ identity, head: archived.ledgerHeadDigest, original })
          }
        } catch (error) {
          failures.push({ sdkSessionId: source.identity.sdkSessionId, error: safeError(error) })
        }
      }
    })
  }
  // The first transaction must be durable before touching any JSONL. Recovery
  // changes only the chat view. Model and tool reconciliation remain pending.
  for (const { identity, head, original } of pending) {
    try {
      const writer = new TranscriptWriter(identity.sdkSessionId)
      if (writer.restoreInterruptedRevision(identity.currentSessionId, head, original)) {
        await archiveConversationLedgerFromJsonl(identity, { rootDir, reason: 'checkpoint_restore' })
      }
    } catch (error) {
      failures.push({ sdkSessionId: identity.sdkSessionId, error: safeError(error) })
    }
  }
  return {
    discovered: latest.size,
    archived: sources.length - failures.filter((failure) =>
      sources.some((source) => source.identity.sdkSessionId === failure.sdkSessionId)).length,
    events: sources.reduce((total, source) => total + source.entries.length, 0),
    failures
  }
}

/** Restore only a missing/empty JSONL. A corrupt existing file is surfaced and never overwritten. */
export async function restoreConversationLedgerJsonlFromArchive(
  sdkSessionIdInput: string | undefined,
  rootDir?: string
): Promise<boolean> {
  const sdkSessionId = sdkSessionIdInput?.trim()
  if (!sdkSessionId) return false
  const existing = readTranscriptEntriesStrict(sdkSessionId)
  if (existing.length > 0) return false
  const archived = await readTaskSnapshotDatabase(rootDir, (db) =>
    selectCurrentConversationLedgerEntries(db, sdkSessionId))
  if (archived.length === 0) return false
  restoreTranscriptIfMissing(sdkSessionId, archived)
  return true
}

export async function purgeConversationLedgerArchiveForSession(
  sdkSessionId: string,
  rootDir?: string
): Promise<{ streams: number; generations: number; events: number }> {
  return mutateTaskSnapshotDatabase(rootDir, (db) =>
    purgeConversationLedgerSession(db, sdkSessionId))
}

export async function countConversationLedgerArchiveResidualsForSession(
  sdkSessionId: string,
  rootDir?: string
): Promise<{ streams: number; generations: number; events: number }> {
  return readTaskSnapshotDatabase(rootDir, (db) =>
    countConversationLedgerSessionResiduals(db, sdkSessionId))
}

function safeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
