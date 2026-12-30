import type {
  ProjectGoalTaskPrepareInput, ProjectGoalTaskPrepared, ProjectGoalTaskStarted, ProjectGoalTaskStartInput
} from '../../../shared/types'

export interface ProjectGoalSubmissionHost {
  prepare(input: ProjectGoalTaskPrepareInput): Promise<ProjectGoalTaskPrepared>
  start?(input: ProjectGoalTaskStartInput): Promise<ProjectGoalTaskStarted>
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Draft = Omit<ProjectGoalTaskStartInput, 'requestId' | 'legacySessionId' | 'legacyCreationClaimed' | 'mode'> &
  { mode?: 'auto' | 'plan' }
type Pending = Partial<Draft> & {
  fingerprint?: string
  requestId: string
  sessionId?: string
  sessionCreationClaimed?: boolean
}
type Receipt = {
  kind: 'direct' | 'plan'
  sessionId: string
  goalId: string
  workItemId: string
  requestId: string
  inputPhase?: string
  message?: string
}
const key = 'caogen.project-goal-submissions.v1'
const inflight = new WeakMap<StorageLike, Map<string, Promise<Receipt>>>()

function read(storage: StorageLike): Pending[] {
  const raw = storage.getItem(key)
  if (raw === null) return []
  try {
    const entries: Pending[] = JSON.parse(raw)
    if (Array.isArray(entries) && entries.every(entry => entry && typeof entry.requestId === 'string' &&
      entry.requestId.trim() && (typeof entry.fingerprint === 'string' ||
        (typeof entry.projectId === 'string' && typeof entry.objective === 'string')) &&
      (!entry.mode || entry.mode === 'auto' || entry.mode === 'plan'))) return entries
  } catch { /* Never replace an unreadable journal. */ }
  throw new Error('无法读取项目目标提交记录，已保留原记录。')
}

function verify(response: ProjectGoalTaskPrepared | ProjectGoalTaskStarted, entry: Pending, projectId: string): Receipt {
  const { requestId, sessionId, goal, workItem } = response
  if (!sessionId || (entry.sessionId && entry.sessionId !== sessionId)) throw new Error('会话回执无效')
  if (requestId !== entry.requestId || !goal?.id || !workItem?.id || goal.projectId !== projectId ||
    workItem.projectId !== projectId || workItem.goalId !== goal.id) throw new Error('回执与原提交身份不一致')
  if ('kind' in response && response.kind === 'direct') {
    const { input } = response
    if (entry.mode !== 'auto' || !input || input.sessionId !== sessionId || input.workspaceId !== projectId ||
      input.goalId !== goal.id || input.workItemId !== workItem.id) throw new Error('执行回执与原任务身份不一致')
    return { requestId, sessionId, goalId: goal.id, workItemId: workItem.id,
      kind: 'direct', inputPhase: input.phase, message: input.error }
  }
  const binding = response.plan?.currentVersion?.binding
  if (response.plan?.sessionId !== sessionId || binding?.sessionId !== sessionId ||
    binding.workspaceId !== projectId || binding.goalId !== goal.id || binding.workItemId !== workItem.id) {
    throw new Error('计划回执与原提交身份不一致')
  }
  return { requestId, sessionId, goalId: goal.id, workItemId: workItem.id, kind: 'plan' }
}

export function createProjectGoalSubmissionClient(storage: StorageLike, host: ProjectGoalSubmissionHost) {
  async function submit(draft: Draft): Promise<Receipt> {
    const { projectId, objective, template, businessLineId } = draft
    if (!projectId.trim() || !objective.trim()) throw new Error('请先选择项目并填写目标。')
    const mode = draft.mode ?? 'auto'
    const identity = JSON.stringify([projectId, objective, template, businessLineId])
    const inflightKey = JSON.stringify([identity, mode, Boolean(host.start)])
    const active = inflight.get(storage) ?? new Map<string, Promise<Receipt>>()
    inflight.set(storage, active)
    const existing = active.get(inflightKey)
    if (existing) return existing
    const run = async () => {
      // New records retain the identity only. The main process owns task content.
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
      const fingerprint = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
      const reserve = () => {
        const pending = read(storage)
        const entry = pending.find(item => item.fingerprint ? item.fingerprint === fingerprint :
          item.projectId === projectId && item.objective === objective && item.template === template &&
          item.businessLineId === businessLineId)
        if (entry) {
          if (entry.mode && entry.mode !== mode) throw new Error('待核对的目标已固定开始方式，请按原方式重试。')
          return entry
        }
        const next: Pending = { fingerprint, requestId: crypto.randomUUID(), mode }
        storage.setItem(key, JSON.stringify([...pending, next]))
        return next
      }
      const locks = typeof window === 'undefined' ? undefined : window.navigator.locks
      const entry = locks ? await locks.request(key, reserve) : reserve()
      const input: ProjectGoalTaskPrepareInput = { projectId, objective, template, requestId: entry.requestId,
        ...(businessLineId ? { businessLineId } : {}),
        ...(!entry.fingerprint && entry.sessionId ? { legacySessionId: entry.sessionId } : {}),
        ...(entry.sessionCreationClaimed ? { legacyCreationClaimed: true } : {}) }
      const response = entry.mode === 'auto' && host.start
        ? await host.start({ ...input, mode }) : await host.prepare(input)
      const receipt = verify(response, entry, projectId)
      const pending = read(storage)
      const target = pending.find(row => row.requestId === entry.requestId)
      if (target) {
        if (target.sessionId && target.sessionId !== receipt.sessionId) throw new Error('会话回执无效')
        target.sessionId = receipt.sessionId
        storage.setItem(key, JSON.stringify(pending))
      }
      return receipt
    }
    const result = run().finally(() => active.delete(inflightKey))
    active.set(inflightKey, result)
    return result
  }
  function acknowledge(requestId: string) {
    const next = read(storage).filter(entry => entry.requestId !== requestId || !entry.sessionId)
    if (next.length) storage.setItem(key, JSON.stringify(next))
    else storage.removeItem(key)
  }
  return { submit, acknowledge }
}
