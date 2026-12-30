import { createHash } from 'node:crypto'
import type { TaskSnapshotRecord } from '../../shared/types'
import type { WorkflowEventRecord } from '../../shared/workflow-types'
import type { TaskPlanVersion } from '../../shared/task-plan-types'
import { verifyConversationLedgerEntries } from '../transcript'
import { validateTaskPlanSessionRecord } from './task-plan-contract-store'

export function planningObjectiveMessageId(sessionId: string, objective: string): string {
  return `plan-objective-${createHash('sha256')
    .update(`caogen.plan-objective.v1\0${sessionId}\0${objective}`)
    .digest('hex')
    .slice(0, 32)}`
}

/** Generating a local plan records its objective in chat before the first
 * provider turn. Require proof from both ledgers. A native send always has a
 * payload digest, including when its text and message id match the plan. */
export function hasOnlyLocalPlanningObjective(snapshot: TaskSnapshotRecord, events: readonly WorkflowEventRecord[]): boolean {
  const { sessionId, meta, transcript, execution, conversationLedger } = snapshot
  if (!execution.lastUserMessageId?.startsWith('plan-objective-') || !meta.workItemId ||
      !meta.sdkSessionId || meta.id !== sessionId || !conversationLedger?.valid || conversationLedger.mode !== 'sealed') return false
  const messages = transcript.filter(({ event }) => event.kind === 'user-message')
  const entry = messages[0]
  if (messages.length !== 1 || entry.ledgerVersion !== 1 || entry.event.kind !== 'user-message') return false
  const { messageId, text, payloadDigest, attachments } = entry.event
  if (messageId !== execution.lastUserMessageId || messageId !== planningObjectiveMessageId(sessionId, text) ||
      payloadDigest !== undefined || attachments !== undefined) return false
  if (!transcript.every(({ event }) => {
    switch (event.kind) {
      case 'user-message': return true
      case 'init': return event.sdkSessionId === meta.sdkSessionId
      case 'meta': return event.meta.id === sessionId && event.meta.status !== 'running'
      case 'status': return ['starting', 'idle', 'closed'].includes(event.status)
      default: return false
    }
  })) return false
  const verified = verifyConversationLedgerEntries(transcript)
  if (!verified.valid || verified.headDigest !== conversationLedger.headDigest || verified.entryCount !== conversationLedger.entryCount) return false

  // These events come from the verified workflow chain in the same transaction
  // as the first routing binding. Plan approval is checked separately at send.
  const stream = `task-plan:${sessionId}`
  const versions = events.filter(event => event.kind === 'workflow.task_plan.version.created' &&
    event.entityType === 'system' && event.entityId === stream && event.streamId === stream &&
    event.sessionId === sessionId && event.projectId === meta.workspaceId &&
    event.goalId === meta.goalId && event.workItemId === meta.workItemId && event.payload.type === 'version')
    .map(event => event.payload.version as TaskPlanVersion)
  validateTaskPlanSessionRecord(sessionId, { sessionId, versions, approvalEvents: [] })
  return versions.some(version => version.objective === text && version.binding.sessionId === sessionId &&
    version.binding.workspaceId === meta.workspaceId && version.binding.goalId === meta.goalId &&
    version.binding.workItemId === meta.workItemId)
}
