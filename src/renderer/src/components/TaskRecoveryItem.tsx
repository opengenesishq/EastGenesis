import { DisclosureSummary } from './DisclosureSummary'
import { EGButton } from '../design-system'
import type {
  EffectRecord,
  TaskDagFinalizationResolution,
  TaskDagFinalizationView,
  TaskSnapshotRecord
} from '../../../shared/types'
import {
  pendingDagFinalization,
  TaskDagFinalizationRecoveryPanel
} from './TaskDagFinalizationRecoveryPanel'

import {
  effectStatus, generationLabel, ledgerEventLabel, recoveryTime, shortId, snapshotReason, snapshotStatus
} from './task-recovery-labels'

interface TaskRecoveryItemProps {
  zh: boolean
  snapshot: TaskSnapshotRecord
  modelAttemptBlocked?: boolean
  busyId: string | null
  onRecover(snapshot: TaskSnapshotRecord): void | Promise<void>
  onRemove(snapshot: TaskSnapshotRecord): void | Promise<void>
  onResolveEffect(
    snapshot: TaskSnapshotRecord,
    effect: EffectRecord,
    resolution: 'confirmed_applied' | 'confirmed_not_applied'
  ): void | Promise<void>
  onResolveFinalization(
    finalization: TaskDagFinalizationView,
    resolution: TaskDagFinalizationResolution
  ): void | Promise<void>
}

export function waitingEffects(snapshot: TaskSnapshotRecord): EffectRecord[] {
  return (snapshot.run?.effects ?? []).filter((effect) => effect.status === 'waiting_reconciliation')
}

export function isTaskSnapshotRecoverable(
  snapshot: TaskSnapshotRecord,
  activeIds: ReadonlySet<string>
): boolean {
  return (
    !activeIds.has(snapshot.sessionId) ||
    waitingEffects(snapshot).length > 0 ||
    pendingDagFinalization(snapshot) !== undefined
  )
}

export function TaskRecoveryItem({
  zh,
  snapshot,
  modelAttemptBlocked = false,
  busyId,
  onRecover,
  onRemove,
  onResolveEffect,
  onResolveFinalization
}: TaskRecoveryItemProps): React.JSX.Element {
  const unresolvedEffects = waitingEffects(snapshot)
  const operationSnapshot = snapshot.run?.operation !== undefined
  const finalization = pendingDagFinalization(snapshot)
  const replay = replaySummary(snapshot)
  const disabled = busyId !== null
  return (
    <div className="task-recovery-row">
      <div className="task-recovery-main">
        <div className="task-recovery-title">{snapshot.title}</div>
        <div className="task-recovery-meta">{snapshotSubtitle(snapshot, zh)}</div>
        {replay && <div className="task-recovery-meta">{zh ? '待续内容' : 'Draft to resume'} · {replay}</div>}
        <div className="task-recovery-meta">{snapshotReason(snapshot.reason, zh)} · {recoveryTime(snapshot.updatedAt, zh)}</div>
        <RecoveryBoundary snapshot={snapshot} zh={zh} />
        <RecoveryTimeline snapshot={snapshot} zh={zh} />
        {unresolvedEffects.length > 0 && (
          <EffectRecoveryPanel
            zh={zh}
            snapshot={snapshot}
            effects={unresolvedEffects}
            disabled={disabled}
            onResolve={onResolveEffect}
          />
        )}
        {finalization && (
          <TaskDagFinalizationRecoveryPanel
            zh={zh}
            finalization={finalization}
            disabled={disabled}
            onResolve={onResolveFinalization}
          />
        )}
      </div>
      <div className="task-recovery-actions">
        <EGButton variant="approve" size="sm"
          disabled={
            disabled ||
            modelAttemptBlocked ||
            unresolvedEffects.length > 0 ||
            operationSnapshot ||
            Boolean(finalization)
          }
          onClick={() => void onRecover(snapshot)}
        >
          {recoveryActionLabel(busyId, snapshot, unresolvedEffects, modelAttemptBlocked, zh)}
        </EGButton>
        <EGButton variant="danger" size="sm"
          disabled={
            disabled || modelAttemptBlocked || unresolvedEffects.length > 0 || Boolean(finalization)
          }
          onClick={() => void onRemove(snapshot)}
        >
          {zh ? '删除' : 'Delete'}
        </EGButton>
      </div>
    </div>
  )
}

function RecoveryBoundary({ snapshot, zh }: { snapshot: TaskSnapshotRecord; zh: boolean }): React.JSX.Element {
  const effects = snapshot.run?.effects ?? []
  const confirmed = effects.filter((effect) => effect.status === 'confirmed').length
  const pending = effects.filter((effect) =>
    effect.status === 'prepared' || effect.status === 'executing' || effect.status === 'waiting_reconciliation'
  ).length
  const checkpoint = snapshot.execution.lastCheckpointMessageId
  const context = snapshot.meta.responsesContext
  const ledger = snapshot.conversationLedger
  return (
    <div className="task-recovery-boundary" aria-label={zh ? '恢复边界' : 'Recovery details'}>
      <div className="task-recovery-section-heading">{zh ? '恢复边界' : 'Recovery details'}</div>
      <div className="task-recovery-boundary-grid">
        <span>{zh ? '本地转录' : 'Local transcript'}</span>
        <strong>{snapshot.transcript.length} {zh ? '条 · 序号' : 'events · seq'} {snapshot.execution.lastSeq}</strong>
        <span>{zh ? '账本完整性' : 'Ledger integrity'}</span>
        <strong>
          {!ledger
            ? (zh ? '旧快照 · 恢复时重新校验' : 'Older snapshot · verify on recovery')
            : ledger.valid
              ? `${ledger.mode === 'sealed' ? (zh ? '已封链' : 'Sealed') : ledger.mode === 'legacy' ? (zh ? '旧版' : 'Legacy') : (zh ? '空账本' : 'Empty')}${ledger.headDigest ? ` · ${shortId(ledger.headDigest)}` : ''}`
              : [zh ? '校验失败' : 'Verification failed', ledger.error ?? (zh ? '未知错误' : 'Unknown error')].join(' · ')}
        </strong>
        <span>{zh ? '服务端上下文' : 'Server context'}</span>
        <strong>
          {context
            ? `${context.providerId} / ${context.model} · ${generationLabel(context.generation, zh)}`
            : (zh ? '无可安全复用的服务端游标' : 'No safe server cursor to reuse')}
        </strong>
        <span>{zh ? '检查点' : 'Checkpoint'}</span>
        <strong>{checkpoint ? shortId(checkpoint) : (zh ? '无' : 'None')}</strong>
        <span>{zh ? '外部效果' : 'External actions'}</span>
        <strong>{confirmed} {zh ? '已确认' : 'confirmed'} · {pending} {zh ? '待核对' : 'pending'}</strong>
      </div>
      {effects.length > 0 && (
        <details className="task-recovery-effect-ledger">
          <DisclosureSummary>{zh ? '外部操作记录' : 'Action ledger'} ({effects.length})</DisclosureSummary>
          <ul>
            {effects.slice(-8).map((effect) => {
              const evidence = effect.evidence[effect.evidence.length - 1]
              return (
                <li key={effect.id}>
                  <strong>{effect.toolName} · {effectStatus(effect.status, zh)}</strong>
                  <span>
                    {generationLabel(effect.generation, zh)}
                    {effect.lease ? ` · ${zh ? '租约' : 'lease'} ${shortId(effect.lease.id)} / ${zh ? '序号' : 'fence'} ${effect.lease.fencingToken}` : (zh ? ' · 无活动租约' : ' · No active lease')}
                  </span>
                  <span>
                    {evidence
                      ? `${zh ? '凭据' : 'Evidence'} ${evidence.kind} · ${shortId(evidence.digest)}`
                      : (zh ? '无执行凭据' : 'No evidence')}
                  </span>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </div>
  )
}

function RecoveryTimeline({ snapshot, zh }: { snapshot: TaskSnapshotRecord; zh: boolean }): React.JSX.Element | null {
  const entries = snapshot.transcript
    .filter((entry) => ledgerEventLabel(entry.event, zh) !== null)
    .slice(-10)
  if (entries.length === 0) return null
  return (
    <details className="task-recovery-timeline">
      <DisclosureSummary>{zh ? '最近事件' : 'Recent events'} ({entries.length})</DisclosureSummary>
      <ol>
        {entries.map((entry) => (
          <li key={entry.eventId ?? `${entry.seq}-${entry.event.kind}`}>
            <div className="task-recovery-timeline-head">
              <strong>{ledgerEventLabel(entry.event, zh)}</strong>
              <span>{zh ? '序号' : 'seq'} {entry.seq} · {recoveryTime(entry.occurredAt ?? snapshot.updatedAt, zh)}</span>
            </div>
            {(entry.causationId || entry.correlationId) && (
              <div className="task-recovery-event-links">
                {entry.causationId && <span title={entry.causationId}>{zh ? '原因' : 'Cause'} {shortId(entry.causationId)}</span>}
                {entry.correlationId && <span title={entry.correlationId}>{zh ? '链路' : 'Trace'} {shortId(entry.correlationId)}</span>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </details>
  )
}

function EffectRecoveryPanel({
  zh,
  snapshot,
  effects,
  disabled,
  onResolve
}: {
  zh: boolean
  snapshot: TaskSnapshotRecord
  effects: EffectRecord[]
  disabled: boolean
  onResolve: TaskRecoveryItemProps['onResolveEffect']
}): React.JSX.Element {
  return (
    <div className="task-recovery-effects">
      <div className="task-recovery-effect-heading">{zh ? '等待核对外部操作' : 'External actions to review'} ({effects.length})</div>
      {effects.map((effect) => (
        <div key={effect.id} className="task-recovery-effect-row">
          <div className="task-recovery-effect-copy">
            <strong>{effect.toolName}</strong>
            <span>{effectTargetLabel(effect, zh)}</span>
            <small>{effect.error || (zh ? '自动查询无法得到唯一结论，已禁止重放。' : 'The outcome is uncertain. Automatic replay is blocked.')}</small>
          </div>
          <div className="task-recovery-effect-actions">
            <EGButton variant="ghost" size="sm"
              disabled={disabled}
              onClick={() => void onResolve(snapshot, effect, 'confirmed_applied')}
            >
              {zh ? '确认已执行' : 'Confirm applied'}
            </EGButton>
            <EGButton variant="ghost" size="sm"
              disabled={disabled}
              onClick={() => void onResolve(snapshot, effect, 'confirmed_not_applied')}
            >
              {zh ? '确认未执行' : 'Confirm not applied'}
            </EGButton>
          </div>
        </div>
      ))}
    </div>
  )
}

function snapshotSubtitle(snapshot: TaskSnapshotRecord, zh: boolean): string {
  const bits = [
    snapshot.projectPath,
    snapshot.run?.operation ? (zh ? '交互操作' : 'Interactive action') : snapshotStatus(snapshot.execution.status, zh),
    `${snapshot.transcript.length} ${zh ? '条记录' : 'entries'}`,
    `${zh ? '序号' : 'seq'} ${snapshot.execution.lastSeq}`
  ]
  return bits.filter(Boolean).join(' · ')
}

function replaySummary(snapshot: TaskSnapshotRecord): string | null {
  const text = snapshot.replayCandidate?.text?.replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > 96 ? `${text.slice(0, 95)}...` : text
}

function effectTargetLabel(effect: EffectRecord, zh: boolean): string {
  if (effect.target.kind === 'file_content') return effect.target.relativePath
  if (effect.target.kind === 'git_commit') return `${effect.target.branch} @ ${effect.target.preHead.slice(0, 8)}`
  if (effect.target.kind === 'git_merge') return `${effect.target.destinationRef} <- ${effect.target.sourceRef}`
  if (effect.target.kind === 'git_push') return `${effect.target.remote}/${effect.target.branch}`
  if (effect.target.kind === 'worktree_patch_apply') {
    return `${effect.target.changedPaths.length} ${zh ? '个文件' : 'files'} · ${effect.target.patchSha256.slice(0, 12)}`
  }
  if (effect.target.kind === 'code_forge_patch') {
    return `${effect.target.changedPaths.length} ${zh ? '个文件' : 'files'} · ${zh ? '产物' : 'artifact'} ${effect.target.patchSha256.slice(0, 12)}`
  }
  if (effect.target.kind === 'pull_request_create') {
    return `${effect.target.projectPath}: ${effect.target.sourceBranch} -> ${effect.target.baseBranch}`
  }
  return zh ? '无法自动核对' : 'No automatic check available'
}

function recoveryActionLabel(
  busyId: string | null,
  snapshot: TaskSnapshotRecord,
  unresolvedEffects: EffectRecord[],
  modelAttemptBlocked: boolean,
  zh: boolean
): string {
  if (busyId === snapshot.id) return zh ? '恢复中' : 'Restoring'
  if (modelAttemptBlocked) return zh ? '等待模型请求处置' : 'Review model request first'
  if (unresolvedEffects.length > 0) return zh ? '等待对账' : 'Review required'
  return snapshot.run?.operation !== undefined ? (zh ? '仅支持对账' : 'Review only') : (zh ? '恢复' : 'Restore')
}
