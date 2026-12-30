import type {
  AgentEvent,
  TaskRunRecord,
  TaskSnapshotRecord,
  TranscriptEntry
} from '../../shared/types'
import {
  readEventReceipts,
  readTranscriptEntriesStrict,
  verifyConversationLedgerEntries,
  type EventReceipt
} from '../transcript'
import {
  hasTaskRunAppliedEvent,
  recordTaskRunEvent,
  reduceTaskRunEvent
} from './task-run'
import {
  hasPendingTaskSteps,
  isToolPermissionOutcome,
  reduceTaskExecutionEvent,
  resultEffectStatus,
  toolStatusFromEffect
} from './task-execution'
import { hasUnresolvedEffects } from './effect-ledger'

export function reconcileSnapshotWithReceipts(snapshot: TaskSnapshotRecord): {
  snapshot: TaskSnapshotRecord
  terminalRun?: TaskRunRecord
} {
  const sdkSessionId = snapshot.execution.sdkSessionId ?? snapshot.meta.sdkSessionId
  if (!sdkSessionId) return { snapshot }
  const baseSeq = snapshot.execution.cursor?.seq ?? snapshot.execution.lastSeq
  const byEventId = new Map<string, EventReceipt>()
  const transcriptByEventId = new Map<string, TranscriptEntry>()
  const fullTranscript = readTranscriptEntriesStrict(sdkSessionId)
  const canonicalEventIds = new Set(
    fullTranscript.map((entry) => entry.eventId).filter((eventId): eventId is string => Boolean(eventId))
  )
  for (const receipt of readEventReceipts(sdkSessionId)) {
    if (
      receipt.seq > baseSeq &&
      (fullTranscript.length === 0 || canonicalEventIds.has(receipt.eventId))
    ) byEventId.set(receipt.eventId, receipt)
  }
  for (const entry of fullTranscript) {
    if (entry.seq <= baseSeq || !entry.eventId || !entry.streamId) continue
    transcriptByEventId.set(entry.eventId, entry)
    const receipt = receiptFromTranscriptEntry(entry, snapshot.updatedAt)
    // The receipt sidecar is a rebuildable projection; canonical transcript identity and outcome always win.
    byEventId.set(receipt.eventId, receipt)
  }
  const receipts = [...byEventId.values()].sort((left, right) => left.seq - right.seq)
  if (receipts.length === 0) {
    const terminalRun = safelyCompletedRun(snapshot.run)
    if (!terminalRun) return { snapshot }
    const transcript = fullTranscript.length > 0 ? fullTranscript : snapshot.transcript
    const conversationLedger = verifiedConversationLedger(transcript)
    return {
      snapshot: { ...snapshot, conversationLedger, transcript },
      terminalRun
    }
  }

  let run = snapshot.run
  let successfulTerminal = false
  for (const receipt of receipts) {
    if (!run || hasTaskRunAppliedEvent(run, receipt)) continue
    let changed = false
    const transcriptEntry = transcriptByEventId.get(receipt.eventId)
    if (transcriptEntry) {
      const previous = run
      run = reduceTaskExecutionEvent(
        run,
        transcriptEntry.event,
        snapshot.meta.cwd,
        receipt.occurredAt,
        receipt
      )
      if (!(transcriptEntry.event.kind === 'turn-result' && hasPendingTaskSteps(run))) {
        run = reduceTaskRunEvent(run, transcriptEntry.event, receipt.occurredAt)
      }
      if (
        transcriptEntry.event.kind === 'turn-result' &&
        transcriptEntry.event.isError === false &&
        !hasPendingTaskSteps(run) &&
        !hasUnresolvedEffects(run)
      ) {
        successfulTerminal = true
      }
      changed = run !== previous
    } else {
      const reconciled = applyReceiptOnly(run, receipt, snapshot.meta.cwd)
      run = reconciled.run
      changed = reconciled.changed
      successfulTerminal ||= reconciled.successfulTerminal
    }
    run = recordTaskRunEvent(run, receipt, !changed)
  }

  const lastReceipt = receipts[receipts.length - 1]
  const transcript = fullTranscript.length > 0 ? fullTranscript : snapshot.transcript
  const conversationLedger = verifiedConversationLedger(transcript)
  const nextSnapshot: TaskSnapshotRecord = {
    ...snapshot,
    updatedAt: Math.max(snapshot.updatedAt, lastReceipt.occurredAt),
    eventCount: snapshot.eventCount + receipts.length,
    execution: {
      ...snapshot.execution,
      lastSeq: lastReceipt.seq,
      cursor: { seq: lastReceipt.seq, eventId: lastReceipt.eventId },
      lastEventId: lastReceipt.eventId,
      lastEventKind: lastReceipt.kind,
      lastEventAt: lastReceipt.occurredAt
    },
    conversationLedger,
    transcript,
    ...(run ? { run } : {})
  }
  const terminalRun = successfulTerminal ? run : safelyCompletedRun(run)
  return terminalRun ? { snapshot: nextSnapshot, terminalRun } : { snapshot: nextSnapshot }
}

function safelyCompletedRun(run: TaskRunRecord | undefined): TaskRunRecord | undefined {
  return run?.status === 'completed' && !hasPendingTaskSteps(run) && !hasUnresolvedEffects(run)
    ? run
    : undefined
}

function verifiedConversationLedger(transcript: TranscriptEntry[]) {
  const conversationLedger = verifyConversationLedgerEntries(transcript)
  if (!conversationLedger.valid) {
    throw new Error(
      `Canonical Conversation Ledger 校验失败，已阻止事件回执对账:${conversationLedger.error ?? 'unknown integrity error'}`
    )
  }
  return conversationLedger
}

function receiptFromTranscriptEntry(entry: TranscriptEntry, fallbackAt: number): EventReceipt {
  const event = entry.event
  const receipt: EventReceipt = {
    schemaVersion: 1,
    streamId: entry.streamId ?? 'legacy-stream',
    eventId: entry.eventId ?? `legacy-event:${entry.seq}`,
    seq: entry.seq,
    occurredAt: entry.occurredAt ?? fallbackAt,
    kind: event.kind,
    ...(entry.causationId ? { causationId: entry.causationId } : {}),
    ...(entry.correlationId ? { correlationId: entry.correlationId } : {})
  }
  if (event.kind === 'tool-result') {
    receipt.toolUseId = event.toolUseId
    receipt.isError = event.isError
    receipt.effectStatus = event.effectStatus
    receipt.permissionOutcome = event.permissionOutcome
  } else if (event.kind === 'turn-result') {
    receipt.isError = event.isError
  } else if (event.kind === 'permission-resolved') {
    receipt.requestId = event.requestId
    receipt.behavior = event.behavior
    receipt.permissionOutcome = event.permissionOutcome
  }
  return receipt
}

function applyReceiptOnly(
  run: TaskRunRecord,
  receipt: EventReceipt,
  cwd: string
): { run: TaskRunRecord; changed: boolean; successfulTerminal: boolean } {
  if (receipt.kind === 'permission-resolved' && receipt.requestId) {
    const behavior = receipt.behavior
    if (behavior !== 'allow' && behavior !== 'deny') return { run, changed: false, successfulTerminal: false }
    const event: AgentEvent = {
      kind: 'permission-resolved', requestId: receipt.requestId, behavior,
      permissionOutcome: receipt.permissionOutcome
    }
    // Use the same reducer so settling one request retains other pending approvals.
    const next = reduceTaskExecutionEvent(run, event, cwd, receipt.occurredAt, receipt)
    if (next === run) return { run, changed: false, successfulTerminal: false }
    return { run: reduceTaskRunEvent(next, event, receipt.occurredAt), changed: true, successfulTerminal: false }
  }
  if (receipt.kind === 'tool-result' && receipt.toolUseId) {
    const tool = run.toolExecutions?.find(item => item.toolUseId === receipt.toolUseId)
    if (!tool || tool.resultEventId || (tool.lastEventSeq ?? -1) >= receipt.seq || typeof receipt.isError !== 'boolean') {
      return { run, changed: false, successfulTerminal: false }
    }
    const effect = run.effects?.find(item => item.toolUseId === receipt.toolUseId)
    const effectStatus = resultEffectStatus(effect?.status ?? tool.effectStatus, receipt.effectStatus)
    const permissionOutcome = isToolPermissionOutcome(receipt.permissionOutcome) ? receipt.permissionOutcome : tool.permissionOutcome
    return {
      run: {
        ...run,
        revision: run.revision + 1,
        updatedAt: Math.max(run.updatedAt, receipt.occurredAt),
        toolExecutions: (run.toolExecutions ?? []).map((execution) =>
          execution.toolUseId === receipt.toolUseId
            ? {
                ...execution,
                status: toolStatusFromEffect(effectStatus, receipt.isError === true, permissionOutcome),
                effectStatus,
                permissionOutcome,
                resultEventId: receipt.eventId,
                lastEventId: receipt.eventId,
                lastEventSeq: receipt.seq,
                updatedAt: receipt.occurredAt,
                finishedAt: receipt.occurredAt,
                error: receipt.isError ? '工具执行失败，详情见转录记录' : undefined
              }
            : execution
        )
      },
      changed: true,
      successfulTerminal: false
    }
  }
  if (receipt.kind !== 'turn-result') {
    return { run, changed: false, successfulTerminal: false }
  }

  const status: TaskRunRecord['status'] = receipt.isError ? 'failed' : 'completed'
  let finishedOne = false
  const steps: NonNullable<TaskRunRecord['steps']> = (run.steps ?? []).map((step) => {
    if (
      finishedOne ||
      step.status === 'completed' ||
      step.status === 'failed' ||
      step.status === 'cancelled'
    ) {
      return step
    }
    finishedOne = true
    return {
      ...step,
      status,
      updatedAt: receipt.occurredAt,
      finishedAt: receipt.occurredAt,
      pendingPermissionRequestId: undefined,
      lastEventId: receipt.eventId,
      lastEventSeq: receipt.seq,
      lastEventKind: 'turn-result' as const
    }
  })
  const pending = steps.some((step) => !isTerminalStepStatus(step.status))
  const unresolvedEffects = hasUnresolvedEffects(run)
  const nextStatus: TaskRunRecord['status'] = pending
    ? 'executing'
    : unresolvedEffects
      ? 'waiting_reconciliation'
      : status
  const next: TaskRunRecord = {
    ...run,
    status: nextStatus,
    revision: run.revision + 1,
    updatedAt: Math.max(run.updatedAt, receipt.occurredAt),
    finishedAt: pending || unresolvedEffects ? undefined : receipt.occurredAt,
    pendingPermissionRequestId: undefined,
    lastEventKind: 'turn-result',
    error: receipt.isError ? run.error ?? '恢复时发现已落盘的失败轮次' : undefined,
    steps
  }
  return {
    run: next,
    changed: true,
    successfulTerminal: !receipt.isError && !pending && !unresolvedEffects
  }
}

function isTerminalStepStatus(status: TaskRunRecord['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}

export function isTaskLedgerEvent(event: AgentEvent): boolean {
  if (event.kind === 'assistant-message') {
    return event.blocks.some((block) => block.type === 'tool_use')
  }
  return (
    event.kind === 'user-message' ||
    event.kind === 'status' ||
    event.kind === 'permission-request' ||
    event.kind === 'permission-resolved' ||
    event.kind === 'tool-start' ||
    event.kind === 'tool-result' ||
    event.kind === 'turn-result'
  )
}
