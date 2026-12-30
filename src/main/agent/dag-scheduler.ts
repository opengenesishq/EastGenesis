import type {
  SubagentDispatchItem,
  TaskDag,
  TaskDagDispatchInput,
  TaskDagExecutionStatus,
  TaskDagExecutionTask,
  TaskDagExecutionView,
  TaskDagRuntimeSnapshot,
  TaskDagTask,
  TaskDagTaskStatus
} from '../../shared/types'
import {
  MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY,
  MAX_TASKS_PER_DAG
} from '../../shared/agent-capacity-policy'

export interface TaskDagValidationResult {
  ok: boolean
  layers?: string[][]
  error?: string
}

export interface DagTaskDependencyResult {
  taskId: string
  status: TaskDagTaskStatus
  resultText?: string
  error?: string
}

export interface DagTaskRunContext {
  attempt: number
  dependencyResults: DagTaskDependencyResult[]
}

export interface DagTaskRunResult {
  sessionId: string
  dispatchItem: SubagentDispatchItem
  /** Invoked only after the scheduler has registered the new child session. */
  start?: () => void | Promise<void>
}

export interface DagTaskCompletion {
  ok: boolean
  resultText?: string
  error?: string
  /** An explicit stop or unresolved effect must not authorize a new child. */
  retryBlocked?: 'stopped' | 'reconcile'
}

/** The parent gate closed before provisioning or before engine handoff. */
export class DagAdmissionDeferred extends Error {}

export interface TaskDagSchedulerCallbacks {
  /** A pause suspends admission, not the processing of existing receipts. */
  canDispatch?(): boolean
  /** Atomically reserves global capacity; no lease keeps the task waiting without consuming a retry. */
  reserveTaskCapacity?(task: TaskDagTask): (() => void) | undefined
  runTask(task: TaskDagTask, context: DagTaskRunContext): DagTaskRunResult | Promise<DagTaskRunResult>
  onUpdate(execution: TaskDagExecutionView): void
  onTaskProvisioned?(execution: TaskDagExecutionView, sessionId: string): void | Promise<void>
  onComplete?(execution: TaskDagExecutionView): void | Promise<void>
  /** Resolve only when the original executor has stopped. */
  onTaskTimeout?(sessionId: string, taskId: string, error: string): void | Promise<void>
}

interface TaskState extends TaskDagExecutionTask {
  runningSessionId?: string
}

interface DeferredTaskStart {
  state: TaskState
  sessionId: string
  start?: () => void | Promise<void>
}

interface RecoveredChild {
  item: SubagentDispatchItem
  start?: () => void | Promise<void>
}

const DEFAULT_MAX_RETRIES = 2
const DEFAULT_TASK_TIMEOUT_MS = 20 * 60 * 1000

function normalizeMaxRetries(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_RETRIES
  return Math.min(5, Math.max(0, Math.floor(value)))
}

function normalizeTaskTimeoutMs(value: number | undefined): number {
  if (value === undefined) return DEFAULT_TASK_TIMEOUT_MS
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TASK_TIMEOUT_MS
  if (value <= 0) return 0
  return Math.min(24 * 60 * 60 * 1000, Math.max(100, Math.floor(value)))
}

function isNonRetryableTaskError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const tagged = error as { nonRetryable?: unknown; requiresReconciliation?: unknown }
  return tagged.nonRetryable === true || tagged.requiresReconciliation === true
}

function normalizeDependencies(task: TaskDagTask): string[] {
  return Array.isArray(task.dependencies)
    ? [...new Set(task.dependencies.map((id) => id.trim()).filter(Boolean))]
    : []
}

function cloneTaskState(state: TaskState): TaskDagExecutionTask {
  const { runningSessionId: _runningSessionId, ...view } = state
  return {
    ...view,
    sessionIds: [...view.sessionIds],
    task: {
      ...view.task,
      dependencies: [...view.task.dependencies]
    }
  }
}

function terminal(status: TaskDagTaskStatus): boolean {
  return status === 'success' || status === 'failed'
}

function executionStatus(states: TaskState[]): TaskDagExecutionStatus {
  if (states.some((state) => state.status === 'running')) return 'running'
  if (states.some((state) => state.status === 'waiting')) return 'waiting'
  return states.some((state) => state.status === 'failed') ? 'failed' : 'success'
}

function buildSummary(states: TaskState[]): string {
  const ok = states.filter((state) => state.status === 'success').length
  const failed = states.filter((state) => state.status === 'failed').length
  return `DAG 调度完成:${ok}/${states.length} 成功${failed > 0 ? `,${failed} 个失败已升级主 Agent` : ''}`
}

export function validateTaskDag(dag: TaskDag): TaskDagValidationResult {
  if (!dag || typeof dag !== 'object') return { ok: false, error: 'DAG 不能为空' }
  if (!Array.isArray(dag.tasks) || dag.tasks.length === 0) {
    return { ok: false, error: 'DAG 至少需要一个任务' }
  }
  if (dag.tasks.length > MAX_TASKS_PER_DAG) {
    return { ok: false, error: `一次 DAG 最多 ${MAX_TASKS_PER_DAG} 个任务` }
  }

  const ids = new Set<string>()
  for (const task of dag.tasks) {
    const id = typeof task.id === 'string' ? task.id.trim() : ''
    if (!id) return { ok: false, error: '任务 id 不能为空' }
    if (ids.has(id)) return { ok: false, error: `任务 id 重复:${id}` }
    ids.add(id)
  }

  for (const task of dag.tasks) {
    for (const dep of normalizeDependencies(task)) {
      if (dep === task.id) return { ok: false, error: `任务 ${task.id} 不能依赖自己` }
      if (!ids.has(dep)) return { ok: false, error: `任务 ${task.id} 依赖不存在:${dep}` }
    }
  }

  const indegree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const task of dag.tasks) {
    indegree.set(task.id, normalizeDependencies(task).length)
    outgoing.set(task.id, [])
  }
  for (const task of dag.tasks) {
    for (const dep of normalizeDependencies(task)) {
      outgoing.get(dep)?.push(task.id)
    }
  }

  const layers: string[][] = []
  let ready = dag.tasks.filter((task) => (indegree.get(task.id) ?? 0) === 0).map((task) => task.id)
  const visited = new Set<string>()
  while (ready.length > 0) {
    layers.push(ready)
    const next: string[] = []
    for (const id of ready) {
      visited.add(id)
      for (const target of outgoing.get(id) ?? []) {
        const value = (indegree.get(target) ?? 0) - 1
        indegree.set(target, value)
        if (value === 0) next.push(target)
      }
    }
    ready = next
  }

  if (visited.size !== dag.tasks.length) return { ok: false, error: 'DAG 存在循环依赖' }
  return { ok: true, layers }
}

export function dependencyContextText(results: DagTaskDependencyResult[]): string {
  if (results.length === 0) return '无上游依赖。'
  return results
    .map((result) => {
      const body = result.resultText || result.error || '无结果摘要'
      return `- ${result.taskId}: ${result.status}\n${body.slice(0, 1200)}`
    })
    .join('\n')
}

export function buildDagTaskPrompt(task: TaskDagTask, context: DagTaskRunContext): string {
  return [
    task.prompt,
    '',
    `当前尝试次数: ${context.attempt}`,
    '上游任务结果:',
    dependencyContextText(context.dependencyResults)
  ].join('\n')
}

export class TaskDagScheduler {
  private readonly states = new Map<string, TaskState>()
  private readonly sessionToTask = new Map<string, string>()
  private readonly layers: string[][]
  private readonly downstreamDepth = new Map<string, number>()
  private completed = false
  private restoredCompletedAt: number | undefined
  private readonly maxRetries: number
  private readonly taskTimeoutMs: number
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly pendingInterrupts = new Map<string, { receipt?: DagTaskCompletion }>()
  private scheduling: Promise<void> | null = null
  private scheduleRequested = false
  private readonly recoveredChildren = new Map<string, RecoveredChild>()
  private pendingStarts: DeferredTaskStart[] = []
  private awaitingResume = false
  private parentStopped = false

  constructor(
    readonly parentSessionId: string,
    private readonly input: TaskDagDispatchInput,
    private readonly callbacks: TaskDagSchedulerCallbacks
  ) {
    const validation = validateTaskDag(input.dag)
    if (!validation.ok || !validation.layers) throw new Error(validation.error ?? 'DAG 校验失败')
    this.layers = validation.layers
    // The longest remaining chain is an estimate in dependency steps, not time.
    // Compute once, without changing the plan, dependency edges or presentation.
    const byId = new Map(input.dag.tasks.map((task) => [task.id, task]))
    for (const layer of [...this.layers].reverse()) {
      for (const id of layer) {
        const depth = this.downstreamDepth.get(id) ?? 0
        for (const parent of normalizeDependencies(byId.get(id)!)) {
          this.downstreamDepth.set(parent, Math.max(this.downstreamDepth.get(parent) ?? 0, depth + 1))
        }
      }
    }
    this.maxRetries = normalizeMaxRetries(input.maxRetries)
    this.taskTimeoutMs = normalizeTaskTimeoutMs(input.taskTimeoutMs)
    for (const task of input.dag.tasks) {
      this.states.set(task.id, {
        task: { ...task, dependencies: normalizeDependencies(task) },
        status: 'waiting',
        attempts: 0,
        sessionIds: []
      })
    }
  }

  static fromRuntimeSnapshot(
    runtime: TaskDagRuntimeSnapshot,
    execution: TaskDagExecutionView,
    callbacks: TaskDagSchedulerCallbacks,
    activeSessionIds: Set<string> = new Set()
  ): TaskDagScheduler {
    if (runtime.executionId !== execution.id || execution.id !== execution.dag.id ||
        runtime.parentSessionId !== execution.parentSessionId) {
      throw new Error(`DAG runtime snapshot mismatch: ${runtime.executionId} != ${execution.id}`)
    }
    if (runtime.parentStopped !== undefined && typeof runtime.parentStopped !== 'boolean') {
      throw new Error('Invalid DAG stop state')
    }
    const scheduler = new TaskDagScheduler(
      runtime.parentSessionId,
      {
        dag: execution.dag,
        cwd: runtime.dispatchOptions.cwd,
        isolated: runtime.dispatchOptions.isolated,
        driveMode: runtime.dispatchOptions.driveMode,
        model: runtime.dispatchOptions.model,
        providerId: runtime.dispatchOptions.providerId,
        engine: runtime.dispatchOptions.engine,
        permissionMode: runtime.dispatchOptions.permissionMode,
        maxRetries: execution.maxRetries,
        taskTimeoutMs: runtime.dispatchOptions.taskTimeoutMs,
        autoMerge: runtime.autoMerge?.enabled,
        verificationCommand: runtime.autoMerge?.verificationCommand
      },
      callbacks
    )
    scheduler.awaitingResume = true
    scheduler.parentStopped = runtime.parentStopped === true
    scheduler.restoreExecution(execution, runtime, activeSessionIds)
    return scheduler
  }

  async start(): Promise<SubagentDispatchItem[]> {
    const before = new Set(this.sessionToTask.keys())
    await this.scheduleReadyTasks()
    return this.newDispatchItemsSince(before)
  }

  async resume(): Promise<SubagentDispatchItem[]> {
    if (this.parentStopped || this.callbacks.canDispatch?.() === false) return []
    const before = new Set(this.sessionToTask.keys())
    this.awaitingResume = false
    this.emitUpdate()
    await this.scheduleReadyTasks()
    await this.notifyCompletionOnce()
    return this.newDispatchItemsSince(before)
  }

  /** Only a live, ready node can hold a place in the parent admission queue.
   * Do not turn a recovery barrier or an unmet dependency into a reservation. */
  canClaimCapacity(): boolean {
    return this.canSchedule() && [...this.states.values()].some(state => this.ready(state))
  }

  /** A slot becoming free does not authorize a restored graph to resume.
   * Only explicit recovery can release the reconciliation barrier. */
  async wakeForCapacity(): Promise<void> {
    if (this.awaitingResume || this.parentStopped || this.recoveryBlockedError || this.callbacks.canDispatch?.() === false) return
    if (this.completed) {
      await this.notifyCompletionOnce()
      return
    }
    if (this.pendingStarts.length || [...this.states.values()].some((state) => state.status === 'waiting')) {
      await this.scheduleReadyTasks()
    }
  }

  hasSession(sessionId: string): boolean {
    return this.sessionToTask.has(sessionId)
  }

  isStopped(): boolean {
    return this.parentStopped
  }

  interruptPending(sessionId: string): boolean {
    return this.pendingInterrupts.has(sessionId)
  }

  private pendingInterruptNotice(): string | undefined {
    return this.pendingInterrupts.size ? '子任务中断尚待确认，请核对原执行结果。' : undefined
  }

  private canSchedule(): boolean {
    return !this.completed && !this.recoveryBlockedError && !this.awaitingResume &&
      !this.parentStopped && this.callbacks.canDispatch?.() !== false
  }

  private ready(state: TaskState): boolean {
    return state.status === 'waiting' && !state.runningSessionId &&
      (!this.recoveredChildren.has(state.task.id) || Boolean(this.recoveredChildren.get(state.task.id)?.start)) &&
      this.dependenciesComplete(state.task)
  }

  /** Recheck the current attempt after asynchronous session and policy gates. */
  canDeliver(sessionId: string): boolean {
    const taskId = this.sessionToTask.get(sessionId)
    return Boolean(taskId && this.canSchedule() && this.states.get(taskId)?.runningSessionId === sessionId)
  }

  /** Stop the graph before signalling children. Keep running IDs until their
   * own receipt arrives. A stopped graph is never an automatic finalizer. */
  stopForParent(): void {
    if (this.parentStopped || this.completionNotified) return
    this.parentStopped = true
    this.completed = false
    this.restoredCompletedAt = undefined
    this.clearAllTimers()
    const now = Date.now()
    const reason = '父任务已停止，不再派发或重试子任务。已发出的请求仍须按原回执核对。'
    for (const { state, sessionId } of this.pendingStarts.splice(0)) {
      if (state.runningSessionId !== sessionId) continue
      state.runningSessionId = undefined
      state.status = 'failed'
      state.completedAt = now
      state.error = reason
      state.recoveryHint = 'stopped'
    }
    for (const state of this.states.values()) {
      if (state.status === 'running') state.recoveryHint = 'confirming-stop'
      if (state.status !== 'waiting') continue
      state.status = 'failed'
      state.completedAt = now
      state.error = reason
      state.recoveryHint = 'stopped'
    }
    this.recoveredChildren.clear()
    this.setRecoveryBlock(this.recoveryBlockedError ?? reason, now)
    for (const [sessionId, pending] of this.pendingInterrupts) {
      if (pending.receipt) void this.completeSession(sessionId, pending.receipt).catch(error =>
        console.error('[caogen] stopped DAG interrupt receipt failed:', error))
    }
    this.emitUpdate()
  }

  async adoptProvisionedSession(taskId: string, meta: SubagentDispatchItem['meta']): Promise<SubagentDispatchItem | null> {
    if (this.parentStopped || this.completed || this.recoveryBlockedError || this.sessionToTask.has(meta.id)) return null
    if (!meta.id || meta.parentSessionId !== this.parentSessionId ||
        meta.orchestrationId !== this.input.dag.id || meta.childTaskId !== taskId) return null
    const state = this.states.get(taskId)
    if (!state || state.status !== 'waiting' || state.runningSessionId) return null
    if (state.task.workItemId && state.task.workItemId !== meta.workItemId) {
      await this.blockRecoveryTask(taskId, meta.id, '子任务工作项与原计划不一致，请核对派发记录。')
      return null
    }
    if (!this.dependenciesComplete(state.task)) return null
    const existing = this.recoveredChildren.get(taskId)
    if (existing?.item.meta.id === meta.id) return null
    if (existing || [...this.recoveredChildren.values()].some(child => child.item.meta.id === meta.id)) {
      await this.blockRecoveryTask(taskId, meta.id, '恢复时发现重复的子会话归属，请核对原始派发记录。')
      return null
    }
    const context = {
      attempt: state.attempts + 1,
      dependencyResults: this.dependencyResults(state.task)
    }
    const item = { taskId, prompt: buildDagTaskPrompt(state.task, context), meta: { ...meta } }
    // The pending creation journal stays authoritative until normal admission,
    // provisioning persistence and prompt delivery can run in that order.
    this.recoveredChildren.set(taskId, { item })
    return item
  }

  async startProvisionedSession(
    sessionId: string,
    start: () => void | Promise<void>
  ): Promise<boolean> {
    if (this.parentStopped || this.completed || this.recoveryBlockedError) return false
    const child = [...this.recoveredChildren.values()].find(entry => entry.item.meta.id === sessionId)
    if (!child || child.start) return false
    // Claim synchronously. True means queued, never proof that a request ran.
    child.start = start
    await this.scheduleReadyTasks()
    return true
  }

  async blockRecoveryTask(taskId: string, sessionId: string, error: string): Promise<boolean> {
    if (this.completed && !this.recoveryBlockedError) return false
    const state = this.states.get(taskId)
    if (!state || terminal(state.status)) return false
    const now = Date.now()
    this.clearTaskTimer(sessionId)
    state.status = 'failed'
    state.attempts = Math.max(1, state.attempts)
    state.startedAt ??= now
    state.completedAt = now
    state.error = error
    state.recoveryHint = 'reconcile'
    state.runningSessionId = undefined
    if (!state.sessionIds.includes(sessionId)) state.sessionIds.push(sessionId)
    this.sessionToTask.set(sessionId, taskId)
    this.setRecoveryBlock(error, now)
    this.emitUpdate()
    await this.notifyCompletionOnce()
    return true
  }

  runtimeSnapshot(options?: {
    autoMerge?: { enabled: boolean; verificationCommand?: string }
    mergeSessions?: TaskDagRuntimeSnapshot['mergeSessions']
  }): TaskDagRuntimeSnapshot {
    const runningTasks = [...this.states.values()]
      .map((state) =>
        state.runningSessionId ? { taskId: state.task.id, sessionId: state.runningSessionId } : undefined
      )
      .filter((task): task is { taskId: string; sessionId: string } => Boolean(task))
    return {
      executionId: this.input.dag.id,
      parentSessionId: this.parentSessionId,
      capturedAt: Date.now(),
      dispatchOptions: {
        cwd: this.input.cwd,
        isolated: this.input.isolated,
        driveMode: this.input.driveMode,
        model: this.input.model,
        providerId: this.input.providerId,
        engine: this.input.engine,
        permissionMode: this.input.permissionMode,
        taskTimeoutMs: this.taskTimeoutMs
      },
      runningTasks,
      ...(this.parentStopped ? { parentStopped: true } : {}),
      // A restart loses in-flight promises. Never infer that an interrupted
      // executor stopped from the absence of a local callback after restart.
      recoveryBlockedError: this.recoveryBlockedError ?? this.pendingInterruptNotice(),
      ...(options?.mergeSessions ? { mergeSessions: options.mergeSessions } : {}),
      ...(options?.autoMerge ? { autoMerge: options.autoMerge } : {})
    }
  }

  async completeSession(sessionId: string, completion: DagTaskCompletion): Promise<void> {
    const taskId = this.sessionToTask.get(sessionId)
    if (!taskId || this.completed) return
    const state = this.states.get(taskId)
    if (!state || state.runningSessionId !== sessionId) return
    const pending = this.pendingInterrupts.get(sessionId)
    if (pending && !this.parentStopped) {
      if (!pending.receipt) {
        pending.receipt = { ...completion }
        state.resultText = completion.resultText
        this.emitUpdate()
      }
      return
    }
    this.pendingInterrupts.delete(sessionId)

    this.clearTaskTimer(sessionId)
    state.runningSessionId = undefined
    const recoveryBlocked = Boolean(this.recoveryBlockedError)
    state.recoveryHint = completion.ok ? undefined
      : completion.retryBlocked ?? (this.parentStopped ? 'stopped' : recoveryBlocked ? 'reconcile' : undefined)
    if (completion.ok) {
      state.status = 'success'
      state.resultText = completion.resultText
      state.error = undefined
      state.completedAt = Date.now()
      if (recoveryBlocked) {
        this.finishRecoveryBlockIfSettled(state.completedAt)
        this.emitUpdate()
        await this.notifyCompletionOnce()
        return
      }
      this.emitUpdate()
      await this.scheduleReadyTasks()
      return
    }

    if (recoveryBlocked) {
      state.status = 'failed'
      state.error = completion.error || completion.resultText || '子任务失败'
      state.resultText = completion.resultText
      state.completedAt = Date.now()
      this.finishRecoveryBlockIfSettled(state.completedAt)
      this.emitUpdate()
      await this.notifyCompletionOnce()
      return
    }

    if (!completion.retryBlocked && state.attempts <= this.maxRetries) {
      state.status = 'waiting'
      state.error = completion.error || completion.resultText || '子任务失败,准备重试'
      this.emitUpdate()
      await this.scheduleReadyTasks()
      return
    }

    // 重试耗尽后进入终态。项目计划会阻断必需依赖，通用 DAG 仍可继续汇总失败。
    state.status = 'failed'
    state.error = completion.error || completion.resultText || '子任务失败'
    state.resultText = completion.resultText
    state.completedAt = Date.now()
    this.emitUpdate()
    await this.scheduleReadyTasks()
  }

  view(): TaskDagExecutionView {
    const states = [...this.states.values()]
    const status = this.recoveryBlockedError ? 'failed' : executionStatus(states)
    return {
      id: this.input.dag.id,
      parentSessionId: this.parentSessionId,
      dag: this.input.dag,
      status,
      maxRetries: this.maxRetries,
      startedAt: this.input.dag.createdAt,
      completedAt: this.completed ? this.restoredCompletedAt ?? Date.now() : undefined,
      layers: this.layers.map((layer) => [...layer]),
      tasks: states.map(cloneTaskState),
      summary: this.completed ? buildSummary(states) : undefined,
      error: this.recoveryBlockedError ?? this.pendingInterruptNotice() ??
        (status === 'failed' ? '存在失败任务,已升级主 Agent 汇总处理' : undefined)
    }
  }

  private readonly dispatchItems = new Map<string, SubagentDispatchItem>()
  private recoveryBlockedError?: string
  private completionNotified = false
  private completionNotification: Promise<void> | null = null

  private findDispatchItem(sessionId: string): SubagentDispatchItem | undefined {
    return this.dispatchItems.get(sessionId)
  }

  private newDispatchItemsSince(before: Set<string>): SubagentDispatchItem[] {
    return [...this.sessionToTask.keys()]
      .filter((id) => !before.has(id))
      .map((id) => {
        const taskId = this.sessionToTask.get(id)
        const state = taskId ? this.states.get(taskId) : undefined
        const meta = state?.sessionIds.includes(id)
        return meta ? this.findDispatchItem(id) : undefined
      })
      .filter((item): item is SubagentDispatchItem => Boolean(item))
  }

  private emitUpdate(): void {
    this.callbacks.onUpdate(this.view())
  }

  private restoreExecution(
    execution: TaskDagExecutionView,
    runtime: TaskDagRuntimeSnapshot,
    activeSessionIds: Set<string>
  ): void {
    const runningByTask = new Map(runtime.runningTasks.map((task) => [task.taskId, task.sessionId]))
    this.sessionToTask.clear()
    this.dispatchItems.clear()
    this.clearAllTimers()
    const recoveryBlocks: string[] = []
    const taskIds = new Set(execution.tasks.map(entry => entry.task.id))
    if (taskIds.size !== execution.tasks.length || taskIds.size !== this.states.size ||
        [...this.states.keys()].some(id => !taskIds.has(id))) {
      recoveryBlocks.push('任务快照缺少步骤或包含重复步骤，请核对原派发记录。')
    }
    const sessions = execution.tasks.flatMap(entry => entry.sessionIds)
    if (sessions.length !== new Set(sessions).size || runningByTask.size !== runtime.runningTasks.length ||
        runtime.runningTasks.some(entry => !execution.tasks.some(task => task.task.id === entry.taskId &&
          task.status === 'running' && task.sessionIds.at(-1) === entry.sessionId))) {
      recoveryBlocks.push('子会话归属或当前尝试与快照不一致，请核对原派发记录。')
    }
    for (const taskView of execution.tasks) {
      this.restoreTaskState(taskView, runningByTask, activeSessionIds, recoveryBlocks)
    }

    this.completed = execution.completedAt !== undefined &&
      (execution.status === 'success' || execution.status === 'failed')
    this.restoredCompletedAt = execution.completedAt
    const persistedBlock = runtime.recoveryBlockedError ??
      (execution.status === 'failed' && execution.completedAt === undefined ? execution.error : undefined)
    if (persistedBlock) recoveryBlocks.unshift(persistedBlock)
    else if (this.parentStopped) recoveryBlocks.unshift('父任务已停止，保留子任务回执。')
    if (recoveryBlocks.length > 0) {
      this.clearAllTimers()
      this.completed = false
      this.restoredCompletedAt = undefined
      const reason = recoveryBlocks.join('; ')
      this.setRecoveryBlock(persistedBlock ? reason : `DAG recovery blocked: ${reason}`)
    }
  }

  private restoreTaskState(
    taskView: TaskDagExecutionView['tasks'][number],
    runningByTask: ReadonlyMap<string, string>,
    activeSessionIds: ReadonlySet<string>,
    recoveryBlocks: string[]
  ): void {
    const state = this.states.get(taskView.task.id)
    if (!state) return
    const task = taskView.task
    if (state.task.workItemId !== task.workItemId || state.task.prompt !== task.prompt ||
        state.task.role !== task.role || JSON.stringify(state.task.dependencies) !== JSON.stringify(normalizeDependencies(task))) {
      recoveryBlocks.push(`步骤 ${state.task.id} 的归属、指令或依赖与原计划不一致。`)
    }
    const runningSessionId = runningByTask.get(taskView.task.id)
    const canReuseRunningSession = taskView.status === 'running' &&
      typeof runningSessionId === 'string' &&
      taskView.sessionIds.at(-1) === runningSessionId &&
      activeSessionIds.has(runningSessionId)
    Object.assign(state, {
      status: taskView.status,
      attempts: Math.max(0, Math.floor(taskView.attempts)),
      sessionIds: [...taskView.sessionIds],
      startedAt: taskView.startedAt,
      completedAt: taskView.completedAt,
      recoveryHint: taskView.recoveryHint,
      resultText: taskView.resultText,
      error: taskView.error,
      runningSessionId: undefined
    })
    for (const sessionId of state.sessionIds) this.sessionToTask.set(sessionId, state.task.id)
    if (canReuseRunningSession) {
      state.status = 'running'
      state.runningSessionId = runningSessionId
      if (!this.parentStopped) this.armTaskTimer(runningSessionId, state.task.id)
    } else if (taskView.status === 'running') {
      state.status = 'failed'
      state.completedAt = Date.now()
      state.error = taskView.error ||
        `DAG child ${runningSessionId ?? 'unknown'} was not active after snapshot recovery; ` +
        'automatic replacement is blocked to preserve its snapshot and worktree evidence.'
      state.recoveryHint = 'reconcile'
      recoveryBlocks.push(`${state.task.id}: ${state.error}`)
    }
  }

  private scheduleReadyTasks(): Promise<void> {
    if (!this.canSchedule()) return Promise.resolve()
    this.scheduleRequested = true
    if (!this.scheduling) {
      // Publish the lock before running callbacks. A completion can arrive
      // while the previous scan settles, including in its final microtask.
      this.scheduling = Promise.resolve().then(async () => {
        try {
          do {
            await this.drainReadyTasks()
          } while (this.scheduleRequested && this.canSchedule())
        } finally {
          this.scheduling = null
        }
      })
    }
    return this.scheduling
  }

  private async drainReadyTasks(): Promise<void> {
    while (this.scheduleRequested && this.canSchedule()) {
      this.scheduleRequested = false
      if (this.pendingStarts.length && !await this.deliverPendingStarts()) return
      this.blockFailedProjectDependencies()
      const ready = [...this.states.values()].filter(state => this.ready(state))
      if (ready.length === 0) {
        await this.maybeComplete()
        continue
      }
      const runningCount = [...this.states.values()].filter(
        (state) => state.status === 'running' && Boolean(state.runningSessionId)
      ).length
      const availableSlots = Math.max(0, MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY - runningCount)
      if (availableSlots === 0) return
      // Shared workspaces retain declaration order. Equal depths keep it too.
      if (this.input.isolated !== false && ready.length > 1) {
        ready.sort((a,b) =>
          (this.downstreamDepth.get(b.task.id) ?? 0) - (this.downstreamDepth.get(a.task.id) ?? 0))
      }
      let capacityBlocked = false
      for (const state of ready.slice(0, availableSlots)) {
        if (!this.canSchedule()) return
        const releaseCapacity = this.callbacks.reserveTaskCapacity?.(state.task)
        if (this.callbacks.reserveTaskCapacity && !releaseCapacity) {
          capacityBlocked = true
          break
        }
        const deferred = await this.provisionTask(state, releaseCapacity)
        if (deferred) this.pendingStarts.push(deferred)
        if (this.completed || this.recoveryBlockedError) {
          if (this.pendingStarts.length) await this.abortDeferredStarts(this.pendingStarts.splice(0))
          return
        }
      }
      if (this.pendingStarts.length && !await this.deliverPendingStarts()) return
      if (capacityBlocked) return
    }
  }

  private async deliverPendingStarts(): Promise<boolean> {
    while (this.pendingStarts.length) {
      if (!this.canSchedule()) return false
      const deferred = this.pendingStarts.shift()!
      if (!await this.startDeferredTask(deferred, this.pendingStarts.slice())) {
        if (this.recoveryBlockedError || this.parentStopped) this.pendingStarts.length = 0
        return false
      }
    }
    return true
  }

  private async provisionTask(state: TaskState, releaseCapacity?: () => void): Promise<DeferredTaskStart | undefined> {
    if (!this.canSchedule() || !this.ready(state)) {
      releaseCapacity?.()
      return undefined
    }
    while (this.canSchedule() && state.status === 'waiting' && !state.runningSessionId) {
      const context: DagTaskRunContext = {
        attempt: state.attempts + 1,
        dependencyResults: this.dependencyResults(state.task)
      }
      state.status = 'running'
      // The global capacity view counts running slots, including those without
      // a child ID. Transfer the reservation before invoking asynchronous I/O.
      releaseCapacity?.()
      releaseCapacity = undefined
      state.attempts += 1
      const previousStart = state.startedAt
      state.startedAt = Date.now()
      let provisionedSessionId: string | undefined
      try {
        const child = this.recoveredChildren.get(state.task.id)
        const run = child
          ? { sessionId: child.item.meta.id, dispatchItem: child.item, start: child.start }
          : await this.callbacks.runTask(state.task, context)
        this.recoveredChildren.delete(state.task.id)
        provisionedSessionId = run.sessionId
        if (this.sessionToTask.has(run.sessionId)) throw new Error('子会话已经参与过派发，需核对原始回执。')
        state.runningSessionId = run.sessionId
        state.sessionIds.push(run.sessionId)
        this.sessionToTask.set(run.sessionId, state.task.id)
        this.dispatchItems.set(run.sessionId, run.dispatchItem)
        this.emitUpdate()
        await this.callbacks.onTaskProvisioned?.(this.view(), run.sessionId)
        return { state, sessionId: run.sessionId, start: run.start }
      } catch (err) {
        state.runningSessionId = undefined
        state.status = 'waiting'
        if (err instanceof DagAdmissionDeferred && !provisionedSessionId) {
          state.attempts -= 1
          state.startedAt = previousStart
          if (!this.parentStopped) return
        }
        state.error = err instanceof Error ? err.message : String(err)
        if (provisionedSessionId) this.clearTaskTimer(provisionedSessionId)
        const recoveryBlocked = Boolean(provisionedSessionId) || isNonRetryableTaskError(err)
        if (!this.recoveryBlockedError && !recoveryBlocked && state.attempts <= this.maxRetries) {
          this.emitUpdate()
          // Observers can claim the free slot synchronously while publishing
          // the retry. Recheck admission without charging a waiting attempt.
          if (!this.canSchedule() || state.status !== 'waiting' || state.runningSessionId) return
          releaseCapacity = this.callbacks.reserveTaskCapacity?.(state.task)
          if (this.callbacks.reserveTaskCapacity && !releaseCapacity) return
          continue
        }
        state.status = 'failed'
        state.completedAt = Date.now()
        if (recoveryBlocked) {
          state.recoveryHint = 'reconcile'
          const blockError =
            `DAG provisioning blocked at ${state.task.id}: ${state.error}. ` +
            'Automatic downstream scheduling is disabled until the original lifecycle evidence is reconciled.'
          this.setRecoveryBlock(blockError, state.completedAt)
          this.emitUpdate()
          await this.notifyCompletionOnce()
          return undefined
        }
        this.emitUpdate()
        this.scheduleRequested = true
        return undefined
      }
    }
    return undefined
  }

  private async startDeferredTask(
    deferred: DeferredTaskStart,
    notStarted: DeferredTaskStart[]
  ): Promise<boolean> {
    if (deferred.state.status !== 'running' || deferred.state.runningSessionId !== deferred.sessionId) {
      await this.abortDeferredStarts([deferred, ...notStarted])
      return false
    }
    try {
      await deferred.start?.()
    } catch (error) {
      // An actual child receipt can precede its caller's late rejection.
      if (deferred.state.runningSessionId !== deferred.sessionId || deferred.state.status !== 'running') return true
      if (error instanceof DagAdmissionDeferred && !this.recoveryBlockedError && !this.parentStopped) {
        this.pendingStarts.unshift(deferred)
        return false
      }
      await this.blockProvisionedStart(deferred, notStarted, error)
      return false
    }
    if (!this.parentStopped && deferred.state.status === 'running' &&
        deferred.state.runningSessionId === deferred.sessionId) {
      this.armTaskTimer(deferred.sessionId, deferred.state.task.id)
    }
    return true
  }

  private async abortDeferredStarts(deferredStarts: DeferredTaskStart[]): Promise<void> {
    const now = Date.now()
    for (const deferred of deferredStarts) {
      const { state, sessionId } = deferred
      if (state.runningSessionId !== sessionId) continue
      this.clearTaskTimer(sessionId)
      state.runningSessionId = undefined
      state.status = 'failed'
      state.completedAt = now
      state.error =
        `DAG ready-batch provisioning was blocked before prompt delivery; ` +
        `session ${sessionId} is frozen for reconciliation.`
      state.recoveryHint = 'reconcile'
    }
    const blockError = `${this.recoveryBlockedError ?? 'DAG provisioning blocked.'} ` +
      'No prompt was sent to earlier sessions in the ready batch.'
    this.setRecoveryBlock(blockError, now)
    this.emitUpdate()
    await this.notifyCompletionOnce()
  }

  private async blockProvisionedStart(
    deferred: DeferredTaskStart,
    notStarted: DeferredTaskStart[],
    error: unknown
  ): Promise<void> {
    const detail = error instanceof Error ? error.message : String(error)
    const now = Date.now()
    this.clearTaskTimer(deferred.sessionId)
    deferred.state.runningSessionId = undefined
    deferred.state.status = 'failed'
    deferred.state.recoveryHint = 'reconcile'
    deferred.state.completedAt = now
    deferred.state.error = `Prompt delivery failed for frozen session ${deferred.sessionId}: ${detail}`
    for (const pending of notStarted) {
      this.clearTaskTimer(pending.sessionId)
      pending.state.runningSessionId = undefined
      pending.state.status = 'failed'
      pending.state.recoveryHint = 'reconcile'
      pending.state.completedAt = now
      pending.state.error =
        `DAG prompt delivery was blocked before session ${pending.sessionId} started; ` +
        'the frozen session is retained for reconciliation.'
    }
    this.setRecoveryBlock(
      `DAG prompt delivery blocked at ${deferred.state.task.id}; automatic downstream scheduling is disabled.`,
      now
    )
    this.emitUpdate()
    await this.notifyCompletionOnce()
  }

  private setRecoveryBlock(error: string, now = Date.now()): void {
    this.recoveryBlockedError = error
    this.scheduleRequested = false
    this.finishRecoveryBlockIfSettled(now)
  }

  private finishRecoveryBlockIfSettled(now = Date.now()): void {
    if (!this.recoveryBlockedError || this.parentStopped) return
    const hasRunningSessions = [...this.states.values()].some(
      (state) => state.status === 'running' && Boolean(state.runningSessionId)
    )
    if (hasRunningSessions) {
      this.completed = false
      this.restoredCompletedAt = undefined
      return
    }
    this.completed = true
    this.restoredCompletedAt = now
    this.clearAllTimers()
  }

  /** Project WorkItem dependencies require success, including after recovery.
   * Traverse in topological order so blocked descendants also settle without
   * allocating sessions or consuming retries. Independent branches stay live.
   */
  private blockFailedProjectDependencies(): void {
    let changed = false
    for (const layer of this.layers) {
      for (const id of layer) {
        const state = this.states.get(id)
        if (!state?.task.workItemId || state.status !== 'waiting' || state.runningSessionId) continue
        const failed = state.task.dependencies.filter((dep) => this.states.get(dep)?.status === 'failed')
        if (!failed.length) continue
        state.status = 'failed'
        state.completedAt = Date.now()
        state.error = `必需的上游步骤失败，已阻止派发：${failed.join('、')}`
        changed = true
      }
    }
    if (changed) this.emitUpdate()
  }

  private dependenciesComplete(task: TaskDagTask): boolean {
    return task.dependencies.every((dep) => {
      const state = this.states.get(dep)
      if (task.workItemId) return state?.status === 'success'
      return state ? terminal(state.status) : false
    })
  }

  private dependencyResults(task: TaskDagTask): DagTaskDependencyResult[] {
    return task.dependencies.map((dep) => {
      const state = this.states.get(dep)
      return {
        taskId: dep,
        status: state?.status ?? 'failed',
        resultText: state?.resultText,
        error: state?.error
      }
    })
  }

  private async maybeComplete(): Promise<void> {
    if ([...this.states.values()].some((state) => !terminal(state.status))) return
    this.completed = true
    this.clearAllTimers()
    const finalView = this.view()
    this.callbacks.onUpdate(finalView)
    await this.notifyCompletionOnce(finalView)
  }

  private async notifyCompletionOnce(view = this.view()): Promise<void> {
    if (!this.completed || this.awaitingResume || this.parentStopped || this.completionNotified ||
        this.callbacks.canDispatch?.() === false) return
    if (this.completionNotification) return this.completionNotification
    let delivered = false
    const notification = Promise.resolve().then(() => {
      if (this.parentStopped || this.callbacks.canDispatch?.() === false) return
      delivered = true
      return this.callbacks.onComplete?.(view)
    })
    this.completionNotification = notification
    try {
      await notification
      this.completionNotified = delivered
    } finally {
      if (this.completionNotification === notification) this.completionNotification = null
    }
  }

  private armTaskTimer(sessionId: string, taskId: string): void {
    if (this.taskTimeoutMs <= 0) return
    this.clearTaskTimer(sessionId)
    const timer = setTimeout(() => {
      this.timers.delete(sessionId)
      void this.interruptTimedOutTask(sessionId, taskId).catch((err) => {
        console.error('[caogen] DAG timeout scheduling failed:', err)
      })
    }, this.taskTimeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    this.timers.set(sessionId, timer)
  }

  private async interruptTimedOutTask(sessionId: string, taskId: string): Promise<void> {
    const state = this.states.get(taskId)
    if (this.completed || this.parentStopped || this.recoveryBlockedError || !state ||
        state.runningSessionId !== sessionId || this.pendingInterrupts.has(sessionId)) return
    const pending: { receipt?: DagTaskCompletion } = {}
    this.pendingInterrupts.set(sessionId, pending)
    const error = `子任务 ${taskId} 超时（${this.taskTimeoutMs} 毫秒）`
    state.error = error + '，中断结果待核对。'
    state.recoveryHint = 'confirming-stop'
    this.emitUpdate()
    try {
      if (!this.callbacks.onTaskTimeout) throw new Error('缺少中断回执')
      await this.callbacks.onTaskTimeout(sessionId, taskId, state.error)
    } catch {
      if (!this.parentStopped && state.runningSessionId === sessionId) {
        state.recoveryHint = 'reconcile'
        this.setRecoveryBlock(error + '，无法确认原执行已停止，请核对回执后再继续。')
      }
    } finally {
      this.pendingInterrupts.delete(sessionId)
    }
    if (this.parentStopped || state.runningSessionId !== sessionId) return
    if (pending.receipt) await this.completeSession(sessionId, pending.receipt)
    else if (this.recoveryBlockedError) this.emitUpdate()
    else await this.completeSession(sessionId, { ok: false, error })
  }

  private clearTaskTimer(sessionId: string): void {
    const timer = this.timers.get(sessionId)
    if (!timer) return
    clearTimeout(timer)
    this.timers.delete(sessionId)
  }

  private clearAllTimers(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }
}
