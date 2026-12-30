import { app } from 'electron'
import { getTaskHostExecutionGate, taskHostSubject } from './task-handoff/execution-gate'
import type { AgentEvent, AgentEventIdentity, SessionMeta } from '../shared/types'
import type { Engine, EngineEmit } from './engine'
import { createEngine } from './engine'
import {
  bindLegacyUnscopedSessionForRecovery,
  resolveDigitalWorkerSessionScope
} from './digital-worker/session-binding'

export interface PreparedActiveSession {
  record: SessionMeta
  meta: SessionMeta
  engine: Engine
  projectPath?: string
}

/** Constructors can emit synchronously. Hold one FIFO across the batch until
 * every engine owns its registry slot, including events raised while draining. */
export class RestoredSessionEvents {
  private pending: Array<() => void> | undefined = []
  private cancelled = false

  constructor(
    private readonly sessions: ReadonlyMap<string, Engine>,
    private readonly emit: (id: string, event: AgentEvent, seq: number, identity?: AgentEventIdentity) => void
  ) {}

  create(meta: SessionMeta, sdkSessionId: string | undefined): Engine {
    const id = meta.id
    let closed = false
    const forward: EngineEmit = (event, seq, identity) => {
      if (this.sessions.get(id) === engine) this.emit(id, event, seq, identity)
    }
    const engine = createEngine(meta.engine, meta, (event, seq, identity) => {
      if (closed || this.cancelled) return
      if (event.kind === 'status' && event.status === 'closed') closed = true
      if (this.pending) this.pending.push(() => forward(event, seq, identity))
      else forward(event, seq, identity)
    }, sdkSessionId)
    return engine
  }

  activate(): void {
    // Array iteration sees synchronous appends. Switching to live delivery
    // before this loop finishes would let a new event overtake a queued one.
    if (!this.pending) return
    for (const deliver of this.pending) deliver()
    this.pending = undefined
  }

  cancel(): void {
    this.cancelled = true
    this.pending = undefined
  }
}

export function prepareActiveSessionEngines(
  records: readonly SessionMeta[],
  prepared: PreparedActiveSession[],
  events: RestoredSessionEvents
): void {
  for (const record of records) {
    getTaskHostExecutionGate(app.getPath('userData')).assert(taskHostSubject(record))
    const meta = bindLegacyUnscopedSessionForRecovery(restoredSessionMeta(record))
    resolveDigitalWorkerSessionScope(meta, app.getPath('userData'))
    prepared.push({
      record,
      meta,
      projectPath: !meta.unassigned && !meta.workspaceId && !meta.projectId ? meta.sourceCwd ?? meta.cwd : undefined,
      engine: events.create(meta, record.sdkSessionId)
    })
  }
}

export function startActiveSessionEngines(
  prepared: readonly PreparedActiveSession[],
  sessions: ReadonlyMap<string, Engine>,
  startRestoredEngine?: (record: SessionMeta, engine: Engine) => void | Promise<void>
): void {
  for (const item of prepared) {
    void Promise.resolve().then(() => {
      if (sessions.get(item.meta.id) !== item.engine || item.meta.status === 'closed') return
      return startRestoredEngine ? startRestoredEngine(item.record, item.engine) : item.engine.start()
    }).catch((error) => {
      console.error(`[caogen] active session Engine 启动失败 (${item.meta.id}):`, error)
    })
  }
}

function restoredSessionMeta(record: SessionMeta): SessionMeta {
  return {
    ...record,
    status: 'starting',
    lastError: record.status === 'running' || record.status === 'starting'
      ? '应用上次退出时该任务尚未完成；会话已恢复，请确认当前文件状态后继续。'
      : record.lastError
  }
}
