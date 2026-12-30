import type { SessionMeta, TaskDagExecutionView } from '../../shared/types'
import {
  MAX_ACTIVE_AGENT_COUNT,
  MAX_ACTIVE_CHILD_AGENTS,
  MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY,
  MAX_ACTIVE_PRIMARY_AGENTS
} from '../../shared/agent-capacity-policy'

interface CapacityScheduler {
  readonly parentSessionId?: string
  view(): TaskDagExecutionView
  resume(): Promise<unknown>
  wakeForCapacity?(): Promise<void>
  canClaimCapacity?(): boolean
}

interface CapacityOrchestrationState {
  parentSessionId: string
  pending: ReadonlySet<string>
}

interface AgentCapacityDependencies {
  schedulers(): Iterable<CapacityScheduler>
  orchestrations(): Iterable<CapacityOrchestrationState>
  sessions(): Iterable<SessionMeta>
}

interface AgentCapacitySnapshot {
  total: number
  byParent: Map<string, number>
  ready: Set<string>
  owners: ReadonlyMap<string, string>
}

interface ParentDrain {
  requested: boolean
  finished: Promise<void>
}

export type AgentCapacityRelease = (count?: number) => void

/** Owns the desktop 3-primary + 6-child admission boundary across every DAG and direct dispatch. */
export class AgentCapacityCoordinator {
  private readonly directReservations = new Map<string, number>()
  private readonly drains = new Map<string, ParentDrain>()
  private readonly waitingParents = new Set<string>()
  private readonly filledParents = new Set<string>()
  private yieldingParent?: string
  private readonly refills = new Map<string, { child: string; changed: boolean }>()
  private generation = 0

  constructor(private readonly dependencies: AgentCapacityDependencies) {}

  has(parentSessionId: string, count = 1): boolean {
    if (!Number.isSafeInteger(count) || count <= 0) return false
    return this.canAdmit(this.snapshot(parentSessionId), parentSessionId, count)
  }

  private hasSlots(capacity: AgentCapacitySnapshot, parent: string, count: number): boolean {
    const active = capacity.byParent.get(parent) ?? 0
    return (active > 0 || capacity.byParent.size < MAX_ACTIVE_PRIMARY_AGENTS) &&
      capacity.total + count <= MAX_ACTIVE_CHILD_AGENTS &&
      active + count <= MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY
  }

  private canAdmit(capacity: AgentCapacitySnapshot, parent: string, count: number, reserve = false): boolean {
    if (!this.hasSlots(capacity, parent, count)) return false
    if (!this.waitingParents.size) return true
    const active = capacity.byParent.get(parent) ?? 0
    const vacant = MAX_ACTIVE_PRIMARY_AGENTS - capacity.byParent.size
    for (const id of this.filledParents) {
      if (!capacity.byParent.has(id)) this.filledParents.delete(id)
    }
    for (const id of this.waitingParents) {
      if (capacity.byParent.has(id) || !capacity.ready.has(id)) this.waitingParents.delete(id)
    }
    if (!this.waitingParents.size) {
      this.resetTurns()
      return true
    }
    if (vacant > 0) {
      const previous = this.yieldingParent
      if (previous && !capacity.byParent.has(previous) && capacity.ready.has(previous)) {
        this.waitingParents.add(previous)
      }
      this.yieldingParent = undefined
      this.refills.clear()
      if (active) return true
      // Vacant primary slots go to the oldest runnable parents. Others may
      // still use any remaining slots, including after simultaneous exits.
      const index = [...this.waitingParents].indexOf(parent)
      return (index < 0 ? this.waitingParents.size : index) < vacant
    }
    // Drain just one previously full parent. Never cancel work or withhold
    // the second child from a parent filling its initial pair.
    if (this.yieldingParent === parent) return false
    // A sibling can stay busy while other pairs keep making progress.
    // Switch the turn only to a pair that has demonstrably turned over.
    if (this.filledParents.has(parent) &&
        (!this.yieldingParent || this.canRotateTo(capacity, parent, reserve))) {
      if (reserve) {
        const previous = this.yieldingParent
        this.yieldingParent = parent
        this.refills.clear()
        if (previous && capacity.ready.has(previous)) {
          // It may already have been scanned before this turn changed.
          void this.wakeParent(previous).catch(error =>
            console.error('[caogen] queued DAG refill failed:', error))
        }
      }
      return false
    }
    return true
  }

  private canRotateTo(capacity: AgentCapacitySnapshot, parent: string, reserve: boolean): boolean {
    // Admission has already checked that exactly one sibling is active.
    // Two consecutive changes across real refills avoid choosing a parent
    // whose same slow child survives every refill. Probes never count.
    for (const [child, owner] of capacity.owners) {
      if (owner !== parent) continue
      const prior = this.refills.get(parent)
      const changed = prior !== undefined && prior.child !== child
      if (changed && prior.changed) return true
      if (reserve) this.refills.set(parent, { child, changed })
      return false
    }
    // A direct lease has no stable child identity.
    if (reserve) this.refills.delete(parent)
    return false
  }

  private resetTurns(): void {
    this.waitingParents.clear()
    this.filledParents.clear()
    this.yieldingParent = undefined
    this.refills.clear()
  }

  tryReserve(parentSessionId: string, count = 1): AgentCapacityRelease | undefined {
    if (!Number.isSafeInteger(count) || count <= 0) return undefined
    const capacity = this.snapshot(parentSessionId)
    if (!this.canAdmit(capacity, parentSessionId, count, true)) {
      if (count === 1 && !capacity.byParent.has(parentSessionId) && capacity.ready.has(parentSessionId)) {
        this.waitingParents.add(parentSessionId)
        for (const [id, n] of capacity.byParent) {
          if (n >= MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY) this.filledParents.add(id)
        }
      }
      return undefined
    }
    if (this.waitingParents.delete(parentSessionId) && !this.waitingParents.size) this.resetTurns()
    else if (this.waitingParents.size &&
      (capacity.byParent.get(parentSessionId) ?? 0) + count >= MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY) {
      this.filledParents.add(parentSessionId)
    }
    const generation = this.generation
    this.directReservations.set(parentSessionId, (this.directReservations.get(parentSessionId) ?? 0) + count)
    let remaining = count
    return (requested = remaining): void => {
      if (generation !== this.generation || !Number.isSafeInteger(requested) || requested <= 0) return
      const released = Math.min(remaining, requested)
      if (released === 0) return
      remaining -= released
      this.releaseDirect(parentSessionId, released)
    }
  }

  reserveDirect(parentSessionId: string, count: number): AgentCapacityRelease {
    const release = this.tryReserve(parentSessionId, count)
    if (!release) {
      throw new Error(
        `Agent 活跃席位已满（${MAX_ACTIVE_PRIMARY_AGENTS} 个主 Agent + ` +
        `${MAX_ACTIVE_CHILD_AGENTS} 个子 Agent = ${MAX_ACTIVE_AGENT_COUNT} 个）；` +
        '更多任务请使用 DAG 排队'
      )
    }
    return release
  }

  private releaseDirect(parentSessionId: string, count: number): void {
    if (count <= 0) return
    const next = Math.max(0, (this.directReservations.get(parentSessionId) ?? 0) - count)
    if (next === 0) this.directReservations.delete(parentSessionId)
    else this.directReservations.set(parentSessionId, next)
  }

  /** Resume independent parents concurrently. A second notification while a
   * parent is awaiting I/O schedules one more scan of its current queue. Actual
   * slot admission remains synchronous in tryReserve, including after awaits. */
  async scheduleDrain(): Promise<void> {
    try {
      const parents = new Set<string>()
      for (const scheduler of this.dependencies.schedulers()) {
        parents.add(scheduler.parentSessionId ?? scheduler.view().parentSessionId)
      }
      // Probe the oldest queued parents first, even after registry reordering.
      // This is only a wake order. Every reservation rechecks live capacity.
      const ordered = new Set([...this.waitingParents].filter(id => parents.has(id)))
      for (const parent of parents) ordered.add(parent)
      await Promise.all([...ordered].map((parent) => this.wakeParent(parent)))
    } catch (error) {
      // Status notifications are fire-and-forget. Never infer spare capacity
      // from an incomplete snapshot. The next event starts a fresh scan.
      console.error('[caogen] queued DAG capacity snapshot failed:', error)
    }
  }

  private wakeParent(parent: string): Promise<void> {
    const active = this.drains.get(parent)
    if (active) {
      active.requested = true
      return active.finished
    }
    const scan: ParentDrain = { requested: true, finished: Promise.resolve() }
    this.drains.set(parent, scan)
    scan.finished = Promise.resolve().then(async () => {
      try {
        while (scan.requested && this.drains.get(parent) === scan) {
          scan.requested = false
          // Re-read membership after every await. A scheduler can be removed by
          // completion, recovery, or closing its parent during the previous resume.
          const group = [...this.dependencies.schedulers()].filter(
            (s) => (s.parentSessionId ?? s.view().parentSessionId) === parent
          )
          for (const scheduler of group) {
            // A readiness probe must not designate a yielding parent. Only
            // an actual attempt to refill a child slot may start that turn.
            if (this.drains.get(parent) !== scan || !this.hasSlots(this.snapshot(), parent, 1)) break
            if (![...this.dependencies.schedulers()].includes(scheduler)) continue
            try {
              if (scheduler.wakeForCapacity) await scheduler.wakeForCapacity()
              else await scheduler.resume()
            } catch (error) {
              console.error('[caogen] queued DAG capacity drain failed:', error)
            }
          }
        }
      } finally {
        if (this.drains.get(parent) === scan) this.drains.delete(parent)
      }
    })
    return scan.finished
  }

  clear(): void {
    this.generation++
    this.directReservations.clear()
    this.drains.clear()
    this.resetTurns()
  }

  private snapshot(admissionFor?: string): AgentCapacitySnapshot {
    const owners = new Map<string, string>()
    const ready = new Set<string>()
    const add = (key: string, parentSessionId: string): void => {
      if (!owners.has(key)) owners.set(key, parentSessionId)
    }

    for (const scheduler of this.dependencies.schedulers()) {
      const execution = scheduler.view()
      // Read all relevant parents in this synchronous pass. Never carry the
      // readiness result across an await or treat a blocked sibling as a veto.
      const parent = execution.parentSessionId
      if (admissionFor !== undefined && !ready.has(parent) &&
        (parent === admissionFor || parent === this.yieldingParent || this.waitingParents.has(parent)) &&
        scheduler.canClaimCapacity?.()) ready.add(parent)
      for (const task of execution.tasks) {
        if (task.status !== 'running') continue
        const sessionId = task.sessionIds[task.sessionIds.length - 1]
        add(sessionId ? `session:${sessionId}` : `dag:${execution.id}:${task.task.id}`, execution.parentSessionId)
      }
    }
    for (const state of this.dependencies.orchestrations()) {
      for (const sessionId of state.pending) add(`session:${sessionId}`, state.parentSessionId)
    }
    for (const session of this.dependencies.sessions()) {
      if (!session.parentSessionId || (session.status !== 'starting' && session.status !== 'running')) continue
      add(`session:${session.id}`, session.parentSessionId)
    }

    const byParent = new Map<string, number>()
    for (const parentSessionId of owners.values()) {
      byParent.set(parentSessionId, (byParent.get(parentSessionId) ?? 0) + 1)
    }
    let total = owners.size
    for (const [parentSessionId, count] of this.directReservations) {
      total += count
      byParent.set(parentSessionId, (byParent.get(parentSessionId) ?? 0) + count)
    }
    return { total, byParent, ready, owners }
  }
}
