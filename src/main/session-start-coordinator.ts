import type { SessionMeta } from '../shared/types'
import type { Engine } from './engine'

type SessionLookup = (sessionId: string) => Engine | undefined

/** Keeps restored idle sessions dormant until a user operation needs the runtime. */
export class SessionStartCoordinator {
  private readonly deferred = new Map<string, Engine>()
  private readonly starts = new Map<string, { engine: Engine; promise: Promise<void> }>()

  constructor(private readonly lookup: SessionLookup) {}

  restore(record: SessionMeta, engine: Engine): void | Promise<void> {
    if (this.lookup(record.id) !== engine || engine.meta.status === 'closed') return
    this.deferred.set(record.id, engine)
    if (record.status !== 'idle' && record.status !== 'error') return this.ensure(record.id, engine)
    engine.meta.status = record.status
  }

  ensure(id: string, session: Engine): Promise<void> {
    // Another operation must wait for the same startup, including the period
    // after the deferred marker has been consumed and before start resolves.
    const existing = this.starts.get(id)
    if (existing?.engine === session) return existing.promise
    if (this.deferred.get(id) !== session) return Promise.resolve()
    this.deferred.delete(id)
    const start = Promise.resolve()
      .then(() => {
        if (this.lookup(id) !== session || session.meta.status === 'closed') return
        return session.start()
      })
      .then(() => undefined)
      .catch((error) => {
        if (this.starts.get(id)?.promise === start && this.lookup(id) === session &&
          session.meta.status !== 'closed') this.deferred.set(id, session)
        throw error
      })
      .finally(() => {
        if (this.starts.get(id)?.promise === start) this.starts.delete(id)
      })
    this.starts.set(id, { engine: session, promise: start })
    return start
  }

  forget(id: string): void {
    this.deferred.delete(id)
    this.starts.delete(id)
  }

  clear(): void {
    this.deferred.clear()
    this.starts.clear()
  }
}
