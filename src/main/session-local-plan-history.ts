import type { SessionMeta } from '../shared/types'
import { listHistory } from './history'
import { readTranscriptEntriesStrict } from './transcript'
import { conversationLedgerArchiveIdentity, selectOwnedConversationEntries } from './task/conversation-ledger-store'
import { planningObjectiveMessageId } from './task/planning-objective-message'
import { TaskPlanContractStore } from './task/task-plan-contract-store'
import { readTaskSnapshotDatabase } from './task/task-snapshot'
import { hasModelAttemptReconciliation } from './task/model-attempt-reconciliation'

/** Verify before constructing an engine, which appends an init event on resume.
 * Neither a missing Provider nor a renderer-supplied plan flag proves ownership. */
export async function assertLocalPlanHistoryArchive(meta: SessionMeta, rootDir: string): Promise<void> {
  const identity = conversationLedgerArchiveIdentity(meta)
  if (identity?.providerBinding !== 'unrouted-local-plan') throw new Error('无法验证本地计划的原始身份。')
  const valid = await readTaskSnapshotDatabase(rootDir, db => {
    const matches = listHistory().filter(item => item.id === meta.id || item.sdkSessionId === identity.sdkSessionId)
    const record = matches[0]
    if (matches.length !== 1 || record.id !== meta.id || record.sdkSessionId !== identity.sdkSessionId ||
        record.createdAt !== meta.createdAt || conversationLedgerArchiveIdentity(record)?.providerBinding !== identity.providerBinding ||
        (record.taskExecutionAuthorityRequired && !meta.taskExecutionAuthorityRequired) ||
        hasModelAttemptReconciliation(db, { sessionId: meta.id })) return false
    const entries = selectOwnedConversationEntries(db, identity, readTranscriptEntriesStrict(identity.sdkSessionId))
    if (!entries?.some(row => row.event.kind === 'init')) return false
    const plan = new TaskPlanContractStore(() => rootDir).get(meta.id)
    if (plan.versions.some(({ binding }) => binding.sessionId !== meta.id || binding.workspaceId !== meta.workspaceId ||
        binding.goalId !== meta.goalId || binding.workItemId !== meta.workItemId)) return false
    return entries.every(({ event, ledgerVersion }) => {
      if (ledgerVersion !== 1) return false
      switch (event.kind) {
        case 'init': return event.sdkSessionId === meta.sdkSessionId
        case 'status': return ['starting', 'idle', 'error', 'closed'].includes(event.status)
        case 'meta': return event.meta.id === meta.id && event.meta.providerId === '' && event.meta.taskStrategy === 'plan'
        case 'turn-result': return event.isError && event.subtype === 'routing-blocked'
        case 'user-message': return event.payloadDigest === undefined && event.attachments === undefined &&
          event.messageId === planningObjectiveMessageId(meta.id, event.text) &&
          plan.versions.some(version => version.objective === event.text)
        default: return false
      }
    })
  })
  if (!valid) throw new Error('本地计划与原会话记录不一致，请在恢复中心核对。')
}
