import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isScheduledInput, sameScheduledReceipt, UnsentScheduledInput } from '../routines/scheduled-input-gate'
import type { SendMessagePayload, SessionMeta } from '../../shared/types'
import type { SessionInputRecord } from '../../shared/session-input-types'
import { writeDurableFile, writeDurableFileSync } from '../durable-file'
import { stableValueDigest } from './tool-idempotency'
import { withDataLifecycleMutation } from '../data-lifecycle/data-lifecycle-mutation-lock'
import { messagePayloadDigest } from '../message-payload-digest'
import { normalizeGoalRevisionIntent } from '../../shared/session-goal-revision'
import { applySessionGoalRevision } from './session-goal-revision'
import { normalizeRequirementRevisionIntent } from '../../shared/session-requirement-revision'
import { applySessionRequirementRevision } from './session-requirement-revision'
import { withSessionOperationQueue } from '../session-operation-queue'
import type { SessionInputQueueOptions } from '../../shared/session-follow-up'
import { armSessionFollowUp, isSessionFollowUpActive, withdrawSessionFollowUp } from './session-follow-up-gate'

export interface SessionInputRuntime {
  meta(sessionId: string): SessionMeta | undefined
  send(sessionId: string, payload: SendMessagePayload): Promise<boolean>
  accepted(record: SessionInputRecord): Promise<boolean>
  resumeScheduled?(record: SessionInputRecord): Promise<SessionInputRecord>
  /** Deterministic local checks before a send barrier; rejection keeps the outbox queued. */
  afterGoalRevision?(sessionId: string): Promise<void>
  preflight?(record: SessionInputRecord): Promise<void>
}

const scheduledOperations = new Map<string, Promise<SessionInputRecord>>()

/** Receipts index the existing transcript/Run. They do not own task or execution state. */
export class SessionInputService {
  private readonly operations = new Map<string, Promise<SessionInputRecord>>()
  private readonly lastQueuedAt = new Map<string, number>()

  constructor(private readonly rootDir: string, private readonly runtime: SessionInputRuntime) {}

  async list(sessionId: string): Promise<SessionInputRecord[]> {
    checkedId(sessionId)
    let files: string[]
    try { files = readdirSync(this.directory(sessionId)) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const records: SessionInputRecord[] = []
    for (const file of files.filter((name) => /^[a-f0-9]{64}\.json$/.test(name))) {
      const record = this.parse(JSON.parse(readFileSync(join(this.directory(sessionId), file), 'utf8')))
      if (record.sessionId !== sessionId || this.path(sessionId, record.id) !== join(this.directory(sessionId), file)) {
        throw new Error('补充要求的会话身份不一致')
      }
      // A currently sending operation owns its receipt; a read cannot race its write.
      const reconciled = this.operationsFor(record.id).has(this.key(sessionId, record.id)) ? record : await this.reconcile(record)
      records.push(reconciled.followUp && !isSessionFollowUpActive(this.rootDir, reconciled, this.runtime.meta(sessionId))
        ? { ...reconciled, followUp: { ...reconciled.followUp, state: 'paused' } } : reconciled)
    }
    return records.sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
  }

  queue(sessionId: string, id: string, payload: SendMessagePayload, options?: SessionInputQueueOptions): Promise<SessionInputRecord> {
    return withDataLifecycleMutation(this.rootDir, async () => this.performQueue(sessionId, id, payload, options))
  }

  private performQueue(sessionId: string, id: string, payload: SendMessagePayload, options?: SessionInputQueueOptions): SessionInputRecord {
    checkedId(sessionId)
    checkedId(id)
    const meta = this.runtime.meta(sessionId)
    if (!meta || meta.status === 'closed') throw new Error('当前任务已关闭，请先恢复此任务')
    const existing = this.read(sessionId, id)
    if (existing) {
      this.assertIdentity(existing, meta)
      if (stableValueDigest(existing.payload) !== stableValueDigest(payload)) throw new Error('相同提交标识不能用于不同补充要求')
      return existing
    }
    if (typeof payload.text !== 'string' || payload.text.length > 200_000 ||
        (!payload.text.trim() && !payload.images?.length && !payload.documents?.length) || payload.messageId) {
      throw new Error('补充要求内容无效')
    }
    if (payload.goalRevisionIntent) {
      normalizeGoalRevisionIntent(payload.goalRevisionIntent)
      if (!meta.workspaceId || !meta.goalId || !meta.workItemId || meta.parentSessionId || payload.requirementRevisionIntent || payload.officeRevisionIntent || payload.images?.length || payload.documents?.length) {
        throw new Error('目标修订必须绑定原目标和工作项，且不能夹带其他意图或附件')
      }
    }
    if (payload.requirementRevisionIntent) {
      normalizeRequirementRevisionIntent(payload.requirementRevisionIntent)
      if (!meta.workspaceId || !meta.goalId || !meta.workItemId || meta.parentSessionId || payload.officeRevisionIntent || payload.images?.length || payload.documents?.length) {
        throw new Error('交付要求修订必须绑定原目标和工作项，且不能夹带文件执行或附件')
      }
    }
    const now = Math.max(Date.now(), (this.lastQueuedAt.get(sessionId) ?? 0) + 1)
    const record: SessionInputRecord = {
      schemaVersion: 1, revision: 1, id, sessionId,
      workspaceId: meta.workspaceId, goalId: meta.goalId, workItemId: meta.workItemId,
      messageId: `session-input:${sessionId}:${id}`, payload,
      phase: 'queued', createdAt: now, updatedAt: now
    }
    if (options?.followUpBehavior && options.followUpBehavior !== 'manual' && !payload.requirementRevisionIntent && !payload.goalRevisionIntent) {
      record.followUp = armSessionFollowUp(this.rootDir, meta, record.messageId, options.followUpBehavior)
    }
    writeDurableFileSync(this.path(sessionId, id), JSON.stringify(record), { replace: false })
    this.lastQueuedAt.set(sessionId, now)
    return record
  }

  apply(sessionId: string, id: string, beforeDispatch?: () => Promise<void>): Promise<SessionInputRecord> {
    const key = this.key(sessionId, id)
    const operations = this.operationsFor(id)
    const existing = operations.get(key)
    if (existing) return existing
    // Rejoin the original occurrence outside this map. Its guarded callback
    // re-enters apply and must not wait on its own pending manual request.
    if (!beforeDispatch && isScheduledInput(id)) return this.resumeScheduled(sessionId, id)
    const operation = this.performApply(sessionId, id, beforeDispatch).finally(() => operations.delete(key))
    operations.set(key, operation)
    return operation
  }

  private async resumeScheduled(sessionId: string, id: string): Promise<SessionInputRecord> {
    const current = this.required(sessionId, id)
    if (current.phase !== 'queued') return this.finishedReceipt(await this.reconcile(current))
    if (!this.runtime.resumeScheduled) throw new Error('请在原任务的定时计划中核对本次补充。')
    return this.runtime.resumeScheduled(current)
  }

  cancel(sessionId: string, id: string): Promise<SessionInputRecord> {
    return withDataLifecycleMutation(this.rootDir, async () => {
      if (this.operationsFor(id).has(this.key(sessionId, id))) throw new Error('补充要求正在提交，请等待结果')
      const record = this.required(sessionId, id)
      if (record.phase !== 'queued') throw new Error('只能撤回尚未提交的补充要求')
      withdrawSessionFollowUp(record)
      return this.save(record, { phase: 'cancelled', error: undefined })
    })
  }

  async suspendFollowUp(sessionId: string, id: string, error: string): Promise<void> {
    const record = this.required(sessionId, id)
    withdrawSessionFollowUp(record)
    if (record.phase === 'queued') await this.save(record, { phase: 'queued', error })
  }

  private finishedReceipt(record: SessionInputRecord): SessionInputRecord {
    if (record.phase === 'goal_revised') return record
    if (record.phase === 'applied' || record.phase === 'requirements_applied') return record
    throw new Error(record.error ?? '此补充要求不能重发，请先核对执行记录')
  }

  private async performApply(sessionId: string, id: string, beforeDispatch?: () => Promise<void>): Promise<SessionInputRecord> {
    let record = await this.reconcile(this.required(sessionId, id))
    if (record.phase !== 'queued') return this.finishedReceipt(record)
    const meta = this.runtime.meta(sessionId)
    if (!meta) throw new Error('请先恢复原任务，再应用补充要求')
    this.assertIdentity(record, meta)
    if (meta.status === 'running' || meta.status === 'starting') throw new Error('任务仍在运行；请等待本轮结束或先暂停')
    if (meta.status === 'closed') throw new Error('当前任务已关闭，请先恢复此任务')
    if (record.payload.requirementRevisionIntent || record.payload.goalRevisionIntent) {
      return withSessionOperationQueue(sessionId, () => withDataLifecycleMutation(this.rootDir, async () => {
        const current = this.required(sessionId, id)
        const currentMeta = this.runtime.meta(sessionId)
        if (!currentMeta || currentMeta.status === 'closed' || currentMeta.status === 'running' || currentMeta.status === 'starting') {
          throw new Error('当前任务状态已变化，请在本轮结束后重新确认交付要求')
        }
        this.assertIdentity(current, currentMeta)
        if (currentMeta.parentSessionId) throw new Error('请回到原目标任务修改交付要求')
        if (current.phase !== 'queued') throw new Error('修订请求已变化，请核对原回执')
        if (current.payload.goalRevisionIntent) {
          const pending = await this.list(sessionId)
          if (pending.some(item => item.id !== id && ['dispatching', 'needs_reconciliation'].includes(item.phase))) throw new Error('原任务仍有提交结果待核对，请先核对后修订目标')
          const goalRevision = await applySessionGoalRevision(this.rootDir, current)
          const saved = await this.save(current, { phase: 'goal_revised', error: undefined, goalRevision })
          await this.runtime.afterGoalRevision?.(sessionId)
          return saved
        }
        const requirementRevision = await applySessionRequirementRevision(this.rootDir, current)
        return this.save(current, { phase: 'requirements_applied', error: undefined, requirementRevision })
      }))
    }
    await this.runtime.preflight?.(record)
    await beforeDispatch?.()
    // Persist the dispatch barrier before entering the existing authorization/Run path.
    record = await this.save(record, { phase: 'dispatching', error: undefined })
    if (beforeDispatch && isScheduledInput(id)) {
      try { await beforeDispatch() }
      catch (reason) {
        const restored = await this.save(record, { phase: 'queued', error: undefined })
        throw new UnsentScheduledInput(restored, reason)
      }
    }
    try {
      // A local schedule may be paused/rebound while authorization or persistence waits.
      if (!isScheduledInput(id)) await beforeDispatch?.()
      const accepted = await this.runtime.send(sessionId, { ...record.payload, messageId: record.messageId })
      if (await this.runtime.accepted(record)) return this.save(record, { phase: 'applied' })
      return this.save(record, { phase: 'needs_reconciliation', error: accepted
        ? '接收结果缺少完整持久记录。要求已保存，请核对执行记录；不会自动重发。'
        : '执行引擎未确认接收。要求已保存，请核对任务中的错误和执行记录；不会自动重发。' })
    } catch (error) {
      // Even false/throw may follow an accepted send; only positive evidence resolves it.
      record = await this.save(record, { phase: 'needs_reconciliation', error: `提交结果待核对：${error instanceof Error ? error.message : String(error)}` })
      return this.reconcile(record)
    }
  }

  private async reconcile(record: SessionInputRecord): Promise<SessionInputRecord> {
    if (record.phase === 'queued' && (record.payload.requirementRevisionIntent || record.payload.goalRevisionIntent)) {
      // A failed canonical transaction stays queued. Explicit apply recovers its
      // command journal and matching source event before creating another revision.
      return record
    }
    if (record.phase !== 'dispatching' && record.phase !== 'needs_reconciliation') return record
    const meta = this.runtime.meta(record.sessionId)
    if (meta) this.assertIdentity(record, meta)
    if (await this.runtime.accepted(record)) return this.save(record, { phase: 'applied', error: undefined })
    if (record.phase === 'dispatching') return this.save(record, { phase: 'needs_reconciliation', error: '上次提交结果尚未确认，请核对原任务的执行记录；不会自动重发。' })
    return record
  }

  private assertIdentity(record: SessionInputRecord, meta: SessionMeta): void {
    if (record.sessionId !== meta.id || record.workspaceId !== meta.workspaceId ||
        record.goalId !== meta.goalId || record.workItemId !== meta.workItemId ||
        (record.followUp && record.followUp.sessionCreatedAt !== meta.createdAt)) throw new Error('补充要求与原任务归属不一致')
  }

  private required(sessionId: string, id: string): SessionInputRecord {
    const record = this.read(sessionId, id)
    if (!record) throw new Error('找不到此任务的补充要求')
    return record
  }

  private read(sessionId: string, id: string): SessionInputRecord | null {
    let raw: string
    try { raw = readFileSync(this.path(sessionId, id), 'utf8') } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    const record = this.parse(JSON.parse(raw))
    if (record.sessionId !== sessionId || record.id !== id) throw new Error('补充要求回执身份不一致')
    return record
  }

  private parse(value: unknown): SessionInputRecord {
    const record = value as SessionInputRecord | null
    if (!record || record.schemaVersion !== 1 || typeof record.id !== 'string' || typeof record.sessionId !== 'string' ||
        !['queued', 'dispatching', 'applied', 'requirements_applied', 'goal_revised', 'needs_reconciliation', 'cancelled'].includes(record.phase) ||
        record.messageId !== `session-input:${record.sessionId}:${record.id}` ||
        typeof record.payload?.text !== 'string' || record.payload.text.length > 200_000 || !Number.isFinite(record.createdAt) || !Number.isFinite(record.updatedAt)) {
      throw new Error('补充要求回执损坏，已阻止提交')
    }
    checkedId(record.id)
    checkedId(record.sessionId)
    if (record.followUp && (!['queue', 'pause_and_apply'].includes(record.followUp.behavior) ||
        typeof record.followUp.token !== 'string' || !/^[a-zA-Z0-9-]{1,160}$/.test(record.followUp.token) ||
        !Number.isFinite(record.followUp.sessionCreatedAt) || !['armed', 'paused'].includes(record.followUp.state) ||
        record.payload.goalRevisionIntent || record.payload.requirementRevisionIntent)) throw new Error('补充要求的自动继续记录无效')
    if (record.payload.goalRevisionIntent) {
      normalizeGoalRevisionIntent(record.payload.goalRevisionIntent)
      if (record.payload.requirementRevisionIntent || record.payload.officeRevisionIntent || record.payload.images?.length || record.payload.documents?.length) throw new Error('目标修订意图冲突')
    }
    if (record.phase === 'goal_revised' && (!record.payload.goalRevisionIntent || record.goalRevision?.schemaVersion !== 1 ||
        !record.goalRevision.sourceEventId || record.goalRevision.objective !== record.payload.text.trim() ||
        !Number.isSafeInteger(record.goalRevision.goalRevision) || !Number.isSafeInteger(record.goalRevision.workItemRevision))) throw new Error('目标修订回执无效')
    if (record.payload.requirementRevisionIntent) normalizeRequirementRevisionIntent(record.payload.requirementRevisionIntent)
    if (record.phase === 'requirements_applied' && (!record.payload.requirementRevisionIntent ||
        record.requirementRevision?.schemaVersion !== 1 || !record.requirementRevision.sourceEventId ||
        !Number.isSafeInteger(record.requirementRevision.goalRevision) || !Number.isSafeInteger(record.requirementRevision.workItemRevision))) {
      throw new Error('交付要求修订回执无效')
    }
    if (record.revision !== undefined && (!Number.isSafeInteger(record.revision) || record.revision < 1)) throw new Error('补充要求回执版本无效')
    if (record.importedPayloadDigest !== undefined && (!/^[a-f0-9]{64}$/.test(record.importedPayloadDigest) || record.phase === 'queued')) {
      throw new Error('导入补充要求的接收证据无效')
    }
    if (record.importedPayloadDigest !== undefined && record.importedPayloadPaths === undefined) {
      throw new Error('导入补充要求缺少源请求证据')
    }
    if (record.importedPayloadPaths !== undefined) {
      const paths = record.importedPayloadPaths
      const valid = paths && Array.isArray(paths.images) && Array.isArray(paths.documents) &&
        paths.images.length === (record.payload.images?.length ?? 0) &&
        paths.documents.length === (record.payload.documents?.length ?? 0) &&
        [...paths.images, ...paths.documents].every((path) => typeof path === 'string' &&
          (/^(?:\/|[A-Za-z]:[\\/])/.test(path)) && !/[\0-\x1f]/.test(path))
      if (!valid || record.importedPayloadDigest === undefined || record.phase === 'queued') {
        throw new Error('导入补充要求的源附件证据无效')
      }
      const source = { ...record.payload,
        ...(record.payload.images ? { images: record.payload.images.map((item, index) => ({ ...item, path: paths.images[index] })) } : {}),
        ...(record.payload.documents ? { documents: record.payload.documents.map((item, index) => ({ ...item, path: paths.documents[index] })) } : {}) }
      if (messagePayloadDigest(source) !== record.importedPayloadDigest) throw new Error('导入补充要求的源请求摘要不一致')
    }
    return { ...record, revision: record.revision ?? 1 }
  }

  private save(record: SessionInputRecord, patch: Pick<SessionInputRecord, 'phase'> & Pick<Partial<SessionInputRecord>, 'error' | 'requirementRevision' | 'goalRevision'>): Promise<SessionInputRecord> {
    return withDataLifecycleMutation(this.rootDir, async () => {
      // Serialize with deletion/retention and compare the durable version inside the same lock.
      const current = this.required(record.sessionId, record.id)
      const changed = isScheduledInput(record.id) ? !sameScheduledReceipt(current, record) :
        current.revision !== record.revision || current.phase !== record.phase ||
        current.messageId !== record.messageId || stableValueDigest(current.payload) !== stableValueDigest(record.payload)
      if (changed) {
        throw new Error('补充要求回执已变化，已停止写入')
      }
      const next = { ...current, ...patch, revision: current.revision! + 1, updatedAt: Date.now() }
      await writeDurableFile(this.path(record.sessionId, record.id), JSON.stringify(next), { requireUnchangedTarget: true })
      return next
    })
  }

  private operationsFor(id: string) { return isScheduledInput(id) ? scheduledOperations : this.operations }
  private key(sessionId: string, id: string): string { return `${resolve(this.rootDir)}\0${checkedId(sessionId)}:${checkedId(id)}` }
  private directory(sessionId: string): string {
    return join(this.rootDir, 'private', 'session-inputs', digest(checkedId(sessionId)))
  }
  private path(sessionId: string, id: string): string { return join(this.directory(sessionId), `${digest(checkedId(id))}.json`) }
}

function checkedId(value: string): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) throw new Error('会话或提交标识无效')
  return value
}
function digest(value: string): string { return createHash('sha256').update(value).digest('hex') }
