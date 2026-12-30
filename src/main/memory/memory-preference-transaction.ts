import { createHash, randomUUID } from 'node:crypto'
import { app } from 'electron'
import type { SessionMeta } from '../../shared/types'
import { normalizeMemoryOverrides, type MemoryOverrides, type TaskMemoryPreferences } from '../../shared/memory-preferences-types'
import { withDataLifecycleMutation } from '../data-lifecycle/data-lifecycle-mutation-lock'
import { withSessionOperationQueue } from '../session-operation-queue'
import { assertMemoryProjectWritable } from './memory-project-lifecycle'
import { assertMemorySessionWritable, bindMemoryOwner } from './memory-session-lifecycle'
import { acquirePreferenceLease, beginPendingPreference, readPendingPreference, type PendingPreferenceFile } from './memory-preference-pending'

export type PreferenceMeta = Partial<Pick<SessionMeta,
  'memoryOverrides' | 'status' | 'id' | 'createdAt' | 'workspaceId' | 'taskMemorySessionId' | 'workItemId' | 'goalId' | 'sourceCwd' | 'cwd'>>
interface Stores {
  current(): boolean
  active(): void
  history(): void
  snapshot(): Promise<void>
}

const READ = 1, WRITE = 2, ALL = READ | WRITE
const live = new WeakMap<PreferenceMeta, { denied: number; token: string; writing: boolean }>()
const panelOwners = new WeakMap<PreferenceMeta, string>()

function restricted(overrides: MemoryOverrides | undefined, denied: number): MemoryOverrides {
  return { ...normalizeMemoryOverrides(overrides), ...(denied & READ ? { useSharedMemory: false } : {}),
    ...(denied & WRITE ? { contributeSharedMemory: false } : {}) }
}

function pendingMask(previous: MemoryOverrides, requested: MemoryOverrides): number {
  // Absence means "inherit", which can be more permissive than an explicit
  // false. Never infer a task-specific grant from the current global default.
  const hold = (key: keyof MemoryOverrides) => previous[key] !== requested[key] || previous[key] === false
  return (hold('useSharedMemory') ? READ : 0) | (hold('contributeSharedMemory') ? WRITE : 0)
}

export function protectMemoryPreferences(
  meta: PreferenceMeta, snapshot: TaskMemoryPreferences, includeRevision = false
): TaskMemoryPreferences {
  if (!meta.id || snapshot.temporary) return snapshot
  const local = live.get(meta)
  let denied = local?.denied ?? 0
  let identity: string | undefined
  try {
    const root = app?.getPath?.('userData') ?? process.env.CAOGEN_USER_DATA_DIR
    if (root) {
      const file = readPendingPreference(root, meta as SessionMeta)
      if (file) { denied |= file.marker.denied; identity = file.identity }
    }
  } catch {
    // Only an absent file means "no pending change". Broken links, permission
    // failures, future schemas or a different owner all leave sharing off.
    denied = ALL
    identity = 'unknown'
  }
  if (local || identity) {
    snapshot.pending = true
    snapshot.overrides = restricted(snapshot.overrides, denied)
    snapshot.effective = { ...snapshot.effective, ...snapshot.overrides }
  }
  if (includeRevision) {
    // Reopening a task can recreate every stored field, including createdAt.
    // A previous panel may only act on the live instance it actually read.
    let instance = panelOwners.get(meta)
    if (!instance) { instance = randomUUID(); panelOwners.set(meta, instance) }
    const owner = createHash('sha256').update(JSON.stringify([
      instance, meta.id, meta.createdAt, meta.workspaceId, meta.taskMemorySessionId, meta.workItemId, meta.goalId,
      meta.sourceCwd ?? meta.cwd
    ])).digest('hex')
    const version = createHash('sha256').update(JSON.stringify([
      owner, snapshot.defaults, snapshot.overrides, identity, local?.token
    ])).digest('hex')
    snapshot.revision = owner + '.' + version
  }
  return snapshot
}

export async function persistMemoryPreferences(
  root: string, meta: SessionMeta, requested: MemoryOverrides, stores: Stores
): Promise<void> {
  const { id, createdAt } = meta
  const owner = bindMemoryOwner(meta)
  const latest = live.get(meta)
  const original = normalizeMemoryOverrides(meta.memoryOverrides)
  let previous: PendingPreferenceFile | undefined
  let denied = (latest?.denied ?? 0) | pendingMask(original, requested)
  let unreadable = false, accessDenied = false
  try {
    previous = readPendingPreference(root, meta)
    denied |= previous?.marker.denied ?? 0
  } catch (error) {
    denied = ALL
    unreadable = true
    const code = (error as NodeJS.ErrnoException)?.code
    accessDenied = code === 'EACCES' || code === 'EPERM'
  }
  if (latest?.writing) {
    const safe = restricted(original, latest.denied)
    if (Object.keys(safe).some(k => safe[k as keyof MemoryOverrides] === false && requested[k as keyof MemoryOverrides] !== false)) {
      throw new Error('另一项记忆设置正在保存，请先刷新再开启。')
    }
  }
  // Make revocations effective synchronously, even behind a busy task queue.
  const guard = { denied, token: randomUUID(), writing: true }
  live.set(meta, guard)
  const current = () => {
    owner()
    if (!stores.current() || meta.createdAt !== createdAt || live.get(meta) !== guard) {
      throw new Error('保存记忆设置时任务或选项已变化，请重新核对。')
    }
  }
  const writable = () => {
    current()
    if (meta.workspaceId) assertMemoryProjectWritable(root, meta.workspaceId)
    assertMemorySessionWritable(root, {
      projectId: meta.workspaceId, sessionId: meta.taskMemorySessionId ?? id, writerSessionId: id, workItemId: meta.workItemId
    })
  }
  await withSessionOperationQueue(id, async () => {
    let transaction: ReturnType<typeof beginPendingPreference> | undefined
    let restrictionOnly: ReturnType<typeof acquirePreferenceLease> | undefined
    let admitted = false
    try {
      if (unreadable) {
        // An unreadable marker may not be replaced or acknowledged. If the
        // owner and separate writer lease can still be verified, persist
        // explicit revocations to the ordinary stores while they are usable.
        if (accessDenied && (requested.useSharedMemory === false || requested.contributeSharedMemory === false)) {
          restrictionOnly = await withDataLifecycleMutation(root, async () => {
            writable()
            return acquirePreferenceLease(root, meta)
          })
          admitted = true
        }
        throw new Error('无法读取待处理设置。')
      }
      transaction = await withDataLifecycleMutation(root, async () => {
        writable()
        return beginPendingPreference(root, meta, denied, previous, current, () => { admitted = true })
      })
      await transaction.publish()
      current()
      meta.memoryOverrides = requested
      stores.active()
      transaction.verify()
      stores.history()
      transaction.verify()
      await stores.snapshot()
      await withDataLifecycleMutation(root, async () => {
        writable()
        transaction!.finish()
        live.delete(meta)
      })
    } catch (error) {
      let restored = 0
      try {
        current()
        const explicit = (requested.useSharedMemory === false ? READ : 0) | (requested.contributeSharedMemory === false ? WRITE : 0)
        meta.memoryOverrides = restricted(original, restrictionOnly ? explicit : denied)
        // A failure of one projection must not prevent safe rollback of the
        // others. The pending deny record stays until an explicit retry.
        if (admitted) {
          for (const save of [stores.active, stores.history, stores.snapshot]) {
            current()
            if (restrictionOnly) restrictionOnly.verify()
            else if (transaction) transaction.verify()
            else if (readPendingPreference(root, meta)?.identity !== previous?.identity) break
            try { await save(); restored++ } catch { /* report all incomplete rollbacks below */ }
          }
        }
      } catch { /* Never overwrite a replacement session or a later request. */ }
      const reason = unreadable ? '无法核对待处理记录。'
        : restored < 3 ? '部分恢复记录未写入。' : '已恢复受限设置。'
      // Obtaining the writer lease does not prove that a failed replacement
      // published every new restriction. An older record may only deny reads.
      let covered = restored === 3
      if (!covered) {
        try {
          const persisted = transaction?.verify()
          covered = !!persisted && (persisted.marker.denied & denied) === denied
        } catch { /* Unknown ownership or version cannot establish durability. */ }
      }
      const durability = covered ? '' : '请勿依赖重启后的状态。'
      throw new Error('记忆设置未保存。' + reason + durability + '请检查存储和当前任务后重试。', { cause: error })
    } finally {
      guard.writing = false
      transaction?.close()
      restrictionOnly?.close()
    }
  })
}
