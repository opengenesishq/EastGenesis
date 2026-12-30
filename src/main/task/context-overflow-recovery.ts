import type { TaskSnapshotRecord, TranscriptEntry } from '../../shared/types'
import { verifyConversationLedgerEntries } from '../transcript'
import { assertFrozenRoutingSnapshotOwner } from './frozen-routing-ownership'
import { digest } from './workflow-ledger-canonical'

const diagnosticOnly = new Set(['context-warning', 'context-compressed', 'context-compression-skipped',
  'context-pack-ignored', 'conversation-ledger-replay', 'provider-adapter', 'draft-resend-ready'])

/**
 * A refused draft has no replayable step. Keep its canonical run available for
 * explicit Supervisor retry and resume, then wait for a fresh send. This check
 * is additional to ledger integrity, attempt reconciliation and live authority.
 */
export function manualOverflowOnly(snapshot: TaskSnapshotRecord, live?: TranscriptEntry[]): boolean {
  const { run, meta, transcript, sessionId, conversationLedger: ledger, execution } = snapshot
  if (!run || !meta || !execution || !Array.isArray(transcript) || !meta.workspaceId || !meta.goalId || !meta.workItemId || meta.id !== sessionId ||
    run.sessionId !== sessionId || !run.messageId || !run.routingPolicy || run.operation ||
    (run.status !== 'failed' && run.status !== 'recovering') ||
    run.pendingPermissionRequestId || run.effects?.length || run.toolExecutions?.length ||
    (snapshot.replayCandidate && snapshot.replayCandidate.messageId !== run.messageId) ||
    snapshot.dagExecutions?.length || snapshot.dagRuntimes?.length ||
    snapshot.subtasks?.length || !ledger?.valid || ledger.schemaVersion !== 1 || ledger.mode !== 'sealed' ||
    !ledger.headDigest || ledger.entryCount !== transcript.length || run.steps?.length !== 1 ||
    snapshot.model !== meta.model || snapshot.providerId !== meta.providerId || snapshot.engine !== meta.engine ||
    !meta.sdkSessionId || execution.sdkSessionId !== meta.sdkSessionId || execution.lastUserMessageId !== run.messageId) return false
  try {
    assertFrozenRoutingSnapshotOwner(snapshot)
    const verified = verifyConversationLedgerEntries(transcript)
    if (!verified.valid || verified.headDigest !== ledger.headDigest) return false
  } catch { return false }
  const [step] = run.steps
  if (!step || step.sequence !== 1 || step.runId !== run.id || step.sessionId !== sessionId || step.status !== 'failed' ||
      step.pendingPermissionRequestId || step.messageId !== run.messageId) return false
  const start = transcript.findLastIndex(entry => entry.event.kind === 'user-message')
  if (start < 0) return false
  const user = transcript[start].event
  if (user.kind !== 'user-message' || user.messageId !== run.messageId || typeof user.text !== 'string' ||
    !user.text.trim() || !transcript[start].digest || run.routingPolicy.originalPromptDigest !== digest(user.text) ||
    (step.requestText !== undefined && step.requestText !== user.text) ||
    (snapshot.replayCandidate && (snapshot.replayCandidate.seq !== transcript[start].seq ||
      snapshot.replayCandidate.text !== user.text.trim() || snapshot.replayCandidate.reason !== 'running-user-message'))) return false
  // The live view may be a bounded tail and can include fresh init/status
  // events after recovery. Anchor it in the same sealed refusal, never text alone.
  if (live) {
    const index = live.findLastIndex(entry => entry.event.kind === 'user-message')
    if (index < 0 || live[index].digest !== transcript[start].digest || live[index].seq !== transcript[start].seq ||
        digest(live[index].event) !== digest(user)) return false
    const expected = transcript.slice(start).find(entry => entry.event.kind === 'turn-result')
    const observed = live.slice(index).find(entry => entry.event.kind === 'turn-result')
    if (!expected?.digest || observed?.digest !== expected.digest || observed.seq !== expected.seq ||
        digest(observed.event) !== digest(expected.event) || !onlyRefusal(live, index, run.messageId, meta.sdkSessionId)) return false
  }
  return onlyRefusal(transcript, start, run.messageId, meta.sdkSessionId)
}

function onlyRefusal(transcript: TranscriptEntry[], start: number, messageId: string, sdk: string): boolean {
  let refused = false
  for (let i = start + 1; i < transcript.length; i++) {
    const { event } = transcript[i]
    switch (event.kind) {
      case 'turn-result': {
        const overflow = event.contextOverflow
        if (refused || !event.isError || event.subtype !== 'routing-blocked' ||
          !overflow || overflow.source === 'tool' || !['history', 'message', 'request'].includes(overflow.source) ||
          overflow.messageId !== messageId || event.messageId !== messageId ||
          !Number.isSafeInteger(overflow.used) || !Number.isSafeInteger(overflow.limit) ||
          overflow.limit < 1 || overflow.used <= overflow.limit) return false
        refused = true
        break
      }
      case 'hook-event':
        if (event.toolName || event.shellCommand || event.shellOutput || event.shellOk !== undefined) return false
        if (event.event === 'outbound-response') {
          if (refused || event.outboundResponse?.phase !== 'summary') return false
        } else if (!diagnosticOnly.has(event.event) || event.outboundResponse) return false
        break
      case 'init':
        if (!refused || event.sdkSessionId !== sdk) return false
        break
      case 'status':
        if (refused && event.status === 'running') return false
        break
      case 'meta': case 'checkpoint': break
      default: return false
    }
  }
  return refused
}
