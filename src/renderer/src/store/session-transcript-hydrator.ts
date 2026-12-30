import type { SessionMeta, TranscriptEntry } from '../../../shared/types'

export class SessionTranscriptHydrator {
  private readonly requests = new Map<string, Promise<TranscriptEntry[]>>()

  // A reopened session may reuse the ID, but never a previous engine's read.
  invalidate(sessionId: string): void {
    this.requests.delete(sessionId)
  }

  load(sessionId: string): Promise<TranscriptEntry[]> {
    const existing = this.requests.get(sessionId)
    if (existing) return existing
    let timer: ReturnType<typeof setTimeout> | undefined
    const request = Promise.race([
      window.agentDesk.getTranscript(sessionId),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('聊天记录暂时无法加载，请重试。')), 15000)
      })
    ]).finally(() => clearTimeout(timer))
    this.requests.set(sessionId, request)
    void request.then(
      () => { if (this.requests.get(sessionId) === request) this.requests.delete(sessionId) },
      () => { if (this.requests.get(sessionId) === request) this.requests.delete(sessionId) }
    )
    return request
  }

  hydrateEager(
    metas: readonly SessionMeta[],
    initialActiveId: string | null,
    restore: (sessionId: string) => Promise<void>
  ): Promise<void> {
    const eagerMetas = metas.filter((meta) =>
      meta.id === initialActiveId || meta.status === 'running' || meta.status === 'starting'
    )
    return Promise.all(eagerMetas.map(async (meta) => {
      try { await restore(meta.id) }
      catch (error) { console.warn(`Failed to restore transcript for ${meta.id}`, error) }
    })).then(() => undefined)
  }
}
