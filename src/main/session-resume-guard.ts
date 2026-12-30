import type { CreateSessionOptions, HistoryEntry, SessionMeta } from '../shared/types'
import {
  assertSelectedSessionConversation, parseSessionConversationSource, resolveSessionConversationHistory
} from './session-conversation-source'

/**
 * Claim a conversation before archive restore, placement or journal writes.
 *
 * On restart the main process already holds a restored conversation. A resume
 * request for that same SDK session must surface the existing identity so the
 * caller/UI opens it instead of spawning a duplicate (the renderer selects it).
 * A resume for a session that is mid-recovery is blocked until that recovery
 * finishes, so two concurrent resumes cannot both create.
 */
export class SessionResumeCreationGuard {
  private readonly pending = new Set<string>()

  constructor(
    private readonly activeSessions: () => Iterable<SessionMeta>,
    private readonly history?: () => HistoryEntry[]
  ) {}

  async run(options: CreateSessionOptions, create: () => Promise<SessionMeta>): Promise<SessionMeta> {
    const source = parseSessionConversationSource(options)
    if (source?.mode !== 'resume') return create()
    const { sdkSessionId } = source
    // A partially installed session may still be rolled back by its creator.
    if (this.pending.has(sdkSessionId)) throw new Error('该会话正在恢复，请等待当前恢复完成')
    // A resume that targets a session already live must surface that existing
    // identity so the caller/UI opens it instead of spawning a duplicate. This
    // is what lets a restored conversation be re-opened on restart (the main
    // process already holds it) and resolves the simultaneous-create race by
    // returning the existing session's id for the renderer to select.
    const active = [...this.activeSessions()].filter((meta) => meta.status !== 'closed' && meta.sdkSessionId === sdkSessionId)
    if (active.length > 1) throw new Error('该历史会话有多个活动任务，请从任务列表选择具体任务')
    if (active.length === 1) {
      if (options.conversationSource && this.history) resolveSessionConversationHistory(options, this.history)
      assertSelectedSessionConversation(options, active[0])
      return { ...active[0] }
    }
    this.pending.add(sdkSessionId)
    try { return await create() }
    finally { this.pending.delete(sdkSessionId) }
  }
}

