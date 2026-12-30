import type { CreateSessionOptions, SessionMeta } from '../shared/types'
import { prepareSessionCreationDraft, type SessionCreationDraft } from './session-create-lifecycle'

interface SessionCreationIdentityInput {
  options: CreateSessionOptions
  parentMeta?: SessionMeta
  reservedSessionId?: string
  localPlanOnly?: true
  hasSession(id: string): boolean
}

/** Reserved identity is a main-only lifecycle capability, never a renderer Session option. */
export function prepareIdentifiedSessionDraft(input: SessionCreationIdentityInput): SessionCreationDraft {
  if (input.localPlanOnly && !input.reservedSessionId) throw new Error('本地规划缺少预留任务身份')
  const draft = prepareSessionCreationDraft(input.options, input.parentMeta, input.localPlanOnly)
  if (input.reservedSessionId !== undefined) {
    if (!/^[a-f0-9-]{36}$/.test(input.reservedSessionId) || input.options.resumeSdkSessionId || input.options.forkFromSdkSessionId) {
      throw new Error('预留 Session 身份不能用于恢复或分叉请求')
    }
    draft.baseMeta.id = input.reservedSessionId
  }
  if (input.hasSession(draft.baseMeta.id)) throw new Error(`会话已在运行:${draft.baseMeta.id}`)
  return draft
}
