import type { CreateSessionOptions, HistoryEntry, SessionMeta } from '../shared/types'
import {
  matchesSessionConversationSource, sessionConversationSource, SESSION_SOURCE_CHANGED
} from '../shared/session-conversation-source'

type SourceRequest = Pick<CreateSessionOptions,
  'resumeSdkSessionId' | 'forkFromSdkSessionId' | 'forkCheckpointId' | 'conversationSource'>

function changed(): Error {
  return new Error(`${SESSION_SOURCE_CHANGED} 所选历史会话、工作区或检查点已变更，请核对原任务后重试。`)
}

/** Validate before any canonical task or Session creation can publish records. */
export function parseSessionConversationSource(
  options: SourceRequest
): { mode: 'resume' | 'fork'; sdkSessionId: string } | undefined {
  if (options.resumeSdkSessionId !== undefined && options.forkFromSdkSessionId !== undefined) {
    throw new Error('恢复会话与分叉会话不能同时指定')
  }
  if (options.forkCheckpointId !== undefined && options.forkFromSdkSessionId === undefined) {
    throw new Error('消息级分叉必须同时指定来源 sdkSessionId')
  }
  if (options.forkCheckpointId !== undefined &&
    (typeof options.forkCheckpointId !== 'string' || !options.forkCheckpointId.trim())) {
    throw new Error('分叉 checkpointId 不能为空')
  }
  const mode = options.forkFromSdkSessionId !== undefined ? 'fork' : 'resume'
  const raw = mode === 'fork' ? options.forkFromSdkSessionId : options.resumeSdkSessionId
  if (raw === undefined) {
    if (options.conversationSource !== undefined) throw changed()
    return undefined
  }
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`${mode === 'fork' ? '分叉来源' : '历史会话'} sdkSessionId 不能为空`)
  }
  const expected = options.conversationSource
  if (expected !== undefined && (!expected || typeof expected !== 'object' || Array.isArray(expected) ||
      expected.sdkSessionId !== raw.trim() || expected.checkpointId !== options.forkCheckpointId)) throw changed()
  return { mode, sdkSessionId: raw.trim() }
}

export function assertSelectedSessionConversation(options: SourceRequest, entry: HistoryEntry | SessionMeta): void {
  if (options.conversationSource !== undefined &&
      !matchesSessionConversationSource(options.conversationSource, entry, options.forkCheckpointId)) throw changed()
}

/** The ledger is indexed by SDK id alone. A client-supplied local id cannot disambiguate a shared ledger. */
export function resolveSessionConversationHistory(
  options: SourceRequest, list: () => HistoryEntry[]
): { history: HistoryEntry; mode: 'resume' | 'fork' } | undefined {
  const source = parseSessionConversationSource(options)
  if (!source) return undefined
  const { mode, sdkSessionId } = source
  const entries = list()
  const matches = entries.filter(entry => typeof entry.sdkSessionId === 'string' && entry.sdkSessionId.trim() === sdkSessionId)
  const history = matches[0]
  if (!history) throw new Error(`${SESSION_SOURCE_CHANGED} 未找到 sdkSessionId 对应的历史会话:${sdkSessionId}`)
  if (history.sdkSessionId !== sdkSessionId || matches.length !== 1 ||
      entries.some(entry => entry !== history && entry.id === history.id)) {
    throw new Error(`${SESSION_SOURCE_CHANGED} 历史会话身份有冲突，请在恢复中心核对原任务记录。`)
  }
  if (typeof history.id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(history.id) ||
      !Number.isFinite(history.createdAt)) {
    throw new Error(`${SESSION_SOURCE_CHANGED} 历史会话身份或创建时间无效，请在恢复中心核对原任务记录。`)
  }
  assertSelectedSessionConversation(options, history)
  return { history, mode }
}

/** Capture the authoritative identity before the first await, including for unique legacy SDK-only requests. */
export function pinSessionConversationSource(
  options: CreateSessionOptions, list: () => HistoryEntry[]
): CreateSessionOptions {
  const source = resolveSessionConversationHistory(options, list)
  return source ? {
    ...options, conversationSource: sessionConversationSource(source.history, options.forkCheckpointId)
  } : options
}
