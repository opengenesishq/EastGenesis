import type { StoreApi } from 'zustand'
import type { ChatRevisionRequest, SendMessagePayload } from '../../../shared/types'
import { projectUserMessageImageAttachments } from '../../../shared/attachment-types'
import type { AppStore } from '../store'
import { ComposerOverflowError, composerOverflow, trackComposerSend, type ComposerSendDraft } from './composer-send-recovery'

type StoreAccess = Pick<StoreApi<AppStore>, 'getState' | 'setState'> & { nextId(): string }

export async function sendActiveSessionMessage(
  store: StoreAccess,
  input: string | SendMessagePayload,
  draft?: ComposerSendDraft,
  revision?: ChatRevisionRequest
): Promise<void> {
  const id = store.getState().activeId
  if (!id) throw new Error('请先选择当前任务')
  const payload: SendMessagePayload = typeof input === 'string'
    ? { text: input.trim() }
    : { text: input.text.trim(), images: input.images, documents: input.documents, officeRevisionIntent: input.officeRevisionIntent,
        ...(input.outboundPreviewDigest !== undefined ? { outboundPreviewDigest: input.outboundPreviewDigest } : {}) }
  const displayText = payload.text ||
    (payload.images?.length ? `图片输入 (${payload.images.length} 张)` : '') ||
    (payload.documents?.length ? `文档输入 (${payload.documents.length} 个)` : '')
  if (!displayText && !payload.images?.length && !payload.documents?.length) return
  const previousStatus = store.getState().sessions[id]?.meta.status
  if (!previousStatus) throw new Error('当前任务已关闭，未发送消息。')
  const optimisticId = store.nextId()
  // An accepted revision arrives as a replacement transcript. Until then,
  // retain the original message, editor and draft in the issuing window.
  if (revision && (!window.agentDesk.sendMessageWithReceipt || !draft)) throw new Error('当前版本不支持安全编辑。')
  if (!revision) store.setState((state) => {
    const session = state.sessions[id]
    if (!session) return state
    return {
      sessions: {
        ...state.sessions,
        [id]: {
          ...session,
          items: [...session.items, {
            id: optimisticId,
            kind: 'user',
            text: displayText,
            attachments: projectUserMessageImageAttachments(payload.images)
          }],
          meta: { ...session.meta, status: 'running' }
        }
      }
    }
  })
  let error: unknown
  let tracker: ReturnType<typeof trackComposerSend> | undefined
  try {
    if (draft && window.agentDesk.sendMessageWithReceipt) {
      tracker = trackComposerSend(id, draft, optimisticId)
      const reply = await window.agentDesk.sendMessageWithReceipt(id, payload, revision)
      if (reply.accepted) {
        if (reply.sessionId !== id || !reply.messageId) throw new Error('消息回执与当前任务不一致，请核对执行记录。')
        if (!tracker.accept(reply.messageId)) {
          if (composerOverflow(id)?.detail?.messageId === reply.messageId) {
            throw new ComposerOverflowError(store.getState().settings.language === 'zh'
              ? '已超出模型上限，请缩短草稿或更换模型。'
              : 'Context limit exceeded. Shorten your draft or choose another model.')
          }
          throw new Error(store.getState().settings.language === 'zh'
            ? '模型路由未通过，已保留草稿。' : 'Model routing failed. Your draft is still here.')
        }
        return
      }
      if (reply.reason) error = new Error(reply.reason)
    } else if (await window.agentDesk.sendMessage(id, payload)) return
  } catch (cause) {
    error = cause
  }
  tracker?.cancel()
  if (revision) throw error ?? new Error(store.getState().sessions[id]?.meta.lastError ||
    (store.getState().settings.language === 'zh'
      ? '编辑未发送。请核对最新对话，重新预览后再提交。'
      : 'Edit not sent. Review the latest messages and preview again before submitting.'))
  store.setState((state) => {
    const session = state.sessions[id]
    if (!session) return state
    // A lost IPC reply must not erase the authoritative user-message event.
    if (session.items.some(item => item.id === optimisticId && item.kind === 'user' && item.messageId)) return state
    const meta = session.meta.status === 'running' && previousStatus !== 'running'
      ? { ...session.meta, status: previousStatus }
      : session.meta
    return { sessions: { ...state.sessions, [id]: {
      ...session,
      items: session.items.filter((item) => item.id !== optimisticId),
      meta
    } } }
  })
  if (error) throw error
  throw new Error('消息未被执行引擎接受,请根据会话中的错误提示修复后重试。')
}
