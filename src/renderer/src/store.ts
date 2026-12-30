import { create } from 'zustand'
import { useLocalSitesNavigation } from './store/local-sites-navigation'
import { useActivityStore } from './store/activity-store'
import { interruptSession } from './store/session-interrupt'
import { createDesktopNotificationNavigation } from './store/desktop-notification-navigation'
import { clearDeletedTaskLocalData } from './store/task-local-data-cleanup'
import { COMPOSER_DRAFTS_DELETED_EVENT, isDeletedComposerDraft } from './store/composer-draft-persistence'
import { AUTO_MODEL, CAOGEN_DRIVE_POLICIES } from '../../shared/types'
import { DIRECT_SUBAGENT_LIMIT_MESSAGE, MAX_DIRECT_SUBAGENT_TASKS } from '../../shared/agent-capacity-policy'
import {
  reduceProviderFailover,
  type ProviderKeyFailoverChatItem,
  type ProviderModelFailoverChatItem,
  type ProviderProtocolFailoverChatItem,
  type ProviderRecoveryExhaustedChatItem
} from './store/provider-failover'
// ART-005: store 层派生交付判定(纯函数,唯一真相源;不新增状态字段,不改既有 API)
export { deriveDeliveryVerdict, canMarkGoalComplete } from './store/delivery-verdict'
export type { DeliveryVerdict, DeliveryVerdictDetail } from './store/delivery-verdict'
import type {
  AgentEvent,
  AppSettings,
  AssistantBlock,
  McpProbeResult,
  BrowserAnnotation,
  BrowserBounds,
  BrowserEvent,
  BrowserViewState,
  CheckpointRestoreMode,
  CheckpointRestoreResult,
  CreateSessionOptions,
  DispatchSubagentsInput,
  EffectStatus,
  GitCommitResult,
  GitOperationResult,
  GitStatus,
  SubagentDispatchResult,
  SubagentResult,
  TaskDagDispatchResult,
  TaskDagExecutionView,
  HistoryEntry,
  MemorySuggestionEvent,
  ModelRoutingDecisionView,
  ModelRoutePlanView,
  PermissionModeId,
  PluginRegistryItem,
  PluginRegistryView,
  ProjectFileEntry,
  ProjectDiagnostic,
  ProjectTextSearchMatch,
  OfficeVisualPreview,
  PreparedPreview,
  PreviewAnnotation,
  PreviewAnnotationLocator,
  ProviderView,
  Routine,
  RoutineRunRecord,
  WriteTextFileResult,
  SchedulerStrategy,
  SendMessagePayload,
  SessionMeta,
  StartSuggestion,
  TaskSnapshotRecord,
  UserMessageAttachmentView,
  TranscriptEntry,
  TranscriptSearchResult,
  TerminalEvent,
  TerminalInfo,
  UsageTotals,
  WorkspaceDiff,
  WorkspaceHunkResult,
  WorktreeApplyCheckResult,
  WorktreeApplyResult,
  WorktreeConflictFilesResult,
  WorktreeMergeReceipt,
  WorktreeMergeSummary,
  WorktreePatchResult,
  WorktreePullRequestResult,
  WorktreeRemoveResult,
  WorktreeSummary
} from '../../shared/types'
import { createProviderProfileStoreActions, type ProviderProfileStoreActions } from './store/provider-profile-actions'
import { createTaskRecoveryActions, refreshTaskRecoveryAfterEvent, type TaskRecoveryActions } from './store/task-recovery-actions'
import { createPluginRegistryActions, type PluginRegistryActions } from './store/plugin-registry-actions'
import { createExperienceModeSlice, type ExperienceModeSlice } from './store/experience-mode'
import { createBusinessLineSlice, businessLineCreateOptions, businessLineSessionSettings, type BusinessLineSlice } from './store/business-line-slice'
import { createTaskPlanSlice, type TaskPlanSlice } from './store/task-plan-slice'
import {
  createProjectWorkspaceStoreSlice, nextStudioSessionNonce,
  type ProjectWorkspaceStoreSlice
} from './store/project-workspace-actions'
import { captureClosingSession, removeClosingSession, restoreClosingSession } from './store/session-close-state'
import type { PanelId, PanelOpenContext } from './components/workbench/panel-types'
import { createSettingsNavigationSlice, type SettingsNavigationSlice } from './store/settings-navigation'
import { createWelcomeDraftSlice, welcomeForkSource, type WelcomeDraftSlice } from './store/welcome-draft'
import { createResourceCatalogSlice, type ResourceCatalogSlice } from './store/resource-catalog'
import { sendActiveSessionMessage } from './store/session-send'
import { discardComposerRecovery, settleComposerSend, type ComposerSendDraft } from './store/composer-send-recovery'
import { sendStartSuggestionMessage } from './store/start-suggestion-send'
import { SessionTranscriptHydrator } from './store/session-transcript-hydrator'
import {
  readSessionPermissions, reconcilePermissions,
  type PermissionProjection, type PermissionUpdates
} from './store/session-permission-sync'
import { createTerminalActions } from './store/terminal-actions'
import { canApplyWorktreeReview, matchingWorktreeReview } from './store/worktree-review'
import { historyResumeOptions, sessionExperienceMode, sessionProjectionPatch } from './store/session-experience'
import { invalidateProjectTestResult } from './store/project-test-review'
import { createBrowserActions } from './store/browser-actions'
import { sameBrowserSelection, targetForBrowserState } from './store/browser-tab-state'
import {
  activeFileTab,
  closeFileTabState,
  cycleFileTabState,
  markFileTabSaved,
  selectFileTab,
  tabsForSession,
  updateFileTabDraft,
  upsertFileTab,
  type FileEditorTab,
  type FileEditorTabsState
} from './store/file-editor-tabs'
import { ENABLE_PALACE_EXPERIENCE } from './brand'
let seq = 0
let fileRequestSeq = 0
let filesRequestSeq = 0
let fileSearchRequestSeq = 0
let fileDiagnosticsRequestSeq = 0
let previewRequestSeq = 0
let previewVisualRequestSeq = 0
let workspaceViewSeq = 0
let diffRequestSeq = 0
let gitRequestSeq = 0
let worktreeRequestSeq = 0
const genId = (): string => `it-${Date.now().toString(36)}-${seq++}`
function closeNativeBrowserView(sessionId: string | null | undefined): void {
  if (!sessionId) return
  void window.agentDesk.setBrowserContextVisible(sessionId, false).catch(() => undefined)
}

/**
 * createSession IPC 返回前主进程可能已开始广播该会话的事件(status/init),
 * 此时 store 里还没有对应条目;先缓存,注册时按序重放,避免丢 sdkSessionId 等状态。
 */
const pendingEvents = new Map<string, Array<{ seq: number; event: AgentEvent; eventId?: string; instanceId?: string }>>()
const appliedEventIds = new Map<string, string[]>()
const transcriptHydrator = new SessionTranscriptHydrator()
const PENDING_EVENTS_CAP = 200
const APPLIED_EVENT_IDS_CAP = 256

function stashPendingEvent(sessionId: string, seq: number, event: AgentEvent, eventId?: string, instanceId?: string): void {
  const queue = pendingEvents.get(sessionId) ?? []
  if (queue.length < PENDING_EVENTS_CAP) queue.push({ seq, event, eventId, instanceId })
  pendingEvents.set(sessionId, queue)
}

function drainPendingEvents(sessionId: string, state: SessionState): SessionState {
  const queue = pendingEvents.get(sessionId)
  if (!queue) return state
  pendingEvents.delete(sessionId)
  return queue.reduce((s, item) => applyLiveEvent(s, item.seq, item.event, item.eventId, item.instanceId), state)
}

function applyLiveEvent(
  session: SessionState, seq: number, event: AgentEvent, eventId?: string, instanceId?: string
): SessionState {
  const permission = event.kind === 'permission-request' || event.kind === 'permission-resolved'
  if (permission && instanceId && session.permissionInstanceId) {
    if (instanceId !== session.permissionInstanceId) return session
    // Already included in an atomic snapshot. A delayed request cannot
    // resurrect a decision that has since been settled in another window.
    if (seq <= (session.permissionSnapshotSeq ?? 0)) {
      if (seq <= session.lastSeq) return session
      // This event is still part of the conversation cursor. Consume its ID
      // without touching the more recent approval projection.
      const next = applyEvent(session, seq, event, eventId)
      return { ...next, pendingPermissions: session.pendingPermissions }
    }
  }
  if (event.kind === 'permission-request' && session.permissionSettled?.includes(event.request.requestId)) return session
  let next = applyEvent(session, seq, event, eventId)
  if (event.kind === 'status' && next !== session) return settleHistoricalActivity(next)
  if (!permission) return next
  // Other messages can be delivered before a request. Independent requests
  // still belong in the queue without moving the transcript cursor backwards.
  if (next === session && seq <= session.lastSeq && event.kind === 'permission-request') {
    next = reduceSession(session, event)
  }
  const settled = session.permissionSettled ?? []
  return {
    ...next,
    permissionInstanceId: instanceId ?? session.permissionInstanceId,
    permissionEventSeq: Math.max(session.permissionEventSeq ?? 0, seq),
    permissionSettled: event.kind === 'permission-resolved' && !settled.includes(event.requestId)
      ? [...settled, event.requestId] : settled,
    permissionSync: session.permissionSync === 'syncing' || session.permissionSync === 'error'
      ? session.permissionSync : next.pendingPermissions.length ? 'pending' : 'empty'
  }
}

/** 应用单条事件(eventId + seq 去重 + reduce) */
function applyEvent(
  s: SessionState, seq: number, event: AgentEvent, eventId?: string, seen = appliedEventIds
): SessionState {
  // A closed task can be reopened with its original ID in this same window.
  if (s.firstSeq === undefined && s.lastSeq === 0) seen.delete(s.meta.id)
  const recent = seen.get(s.meta.id) ?? []
  if (eventId && recent.includes(eventId)) return s
  if (seq <= s.lastSeq) {
    // 别的请求或流式消息可先到。迟到的结算只撤下同一请求，不回退序号或回放其它事件。
    if (event.kind === 'permission-resolved' && s.pendingPermissions.some(p => p.requestId === event.requestId)) {
      return reduceSession(s, event)
    }
    return s
  }
  if (eventId) {
    recent.push(eventId)
    seen.set(s.meta.id, recent.slice(-APPLIED_EVENT_IDS_CAP))
  }
  const routeChanged = event.kind === 'routing' || event.kind === 'failover' ||
    event.kind === 'provider-key-failover' || event.kind === 'provider-model-failover' ||
    event.kind === 'provider-protocol-failover'
  return {
    ...reduceSession(s, event), firstSeq: s.firstSeq ?? seq, lastSeq: seq,
    ...(routeChanged ? { lastRouteSeq: seq } : {})
  }
}

// A transcript can contain a previous process's closing status, old strategy
// and routing metadata, or even the parent of a fork. Only a live event or
// the current session list may replace the active engine's metadata.
function applyTranscriptEntry(
  state: SessionState, entry: TranscriptEntry, seen = appliedEventIds
): SessionState {
  const next = applyEvent(state, entry.seq, entry.event, entry.eventId, seen)
  return next.meta === state.meta ? next : { ...next, meta: state.meta }
}

function settleHistoricalActivity(state: SessionState): SessionState {
  if (state.meta.status === 'running' || state.meta.status === 'starting') return state
  return clearRetiredActivity(state)
}

function clearRetiredActivity(state: SessionState): SessionState {
  if (!state.streamText && !state.streamThinking && !Object.keys(state.runningTools).length) return state
  return { ...state, streamText: '', streamThinking: '', runningTools: {} }
}

// init、状态或流式消息可能先于历史抵达。只回填缺少的历史前缀，保留实时状态和输入流。
function replayTranscript(s: SessionState, entries: TranscriptEntry[]): SessionState {
  if (!entries.length) return s
  const sorted = [...entries].sort((a, b) => a.seq - b.seq)
  const start = s.firstSeq
  let current = s
  if (start !== undefined && sorted[0].seq < start) {
    const seen = new Map<string, string[]>()
    let prefix = newSessionState(s.meta)
    for (const item of sorted) {
      if (item.seq >= start) break
      prefix = applyTranscriptEntry(prefix, item, seen)
    }
    current = {
      ...s,
      firstSeq: prefix.firstSeq ?? start,
      hasContextCompression: s.hasContextCompression || prefix.hasContextCompression,
      lastRouteSeq: s.lastRouteSeq ?? prefix.lastRouteSeq,
      items: [...prefix.items, ...s.items],
      toolResults: { ...prefix.toolResults, ...s.toolResults },
      childResults: { ...prefix.childResults, ...s.childResults }
    }
  }
  const next = sorted.reduce((state, entry) => applyTranscriptEntry(state, entry), current)
  // A prefix-only or duplicate read has no authority over newer IPC activity.
  // The cached list can still say idle while the first live frame is painting.
  return next.lastSeq === s.lastSeq && s.meta.status === 'idle' ? next : settleHistoricalActivity(next)
}

// A read triggered by a restore can already contain the following turn result
// and status. Historical replay deliberately ignores their live metadata, but
// advancing lastSeq past them would discard the real IPC events as duplicates.
// Anchor the replacement at the observed audit, then use the live tail only.
type CheckpointView = { entries: TranscriptEntry[]; liveFrom?: number }

function checkpointEntries(entries: TranscriptEntry[], tail: TranscriptEntry[]): CheckpointView {
  const first = tail[0]
  if (!first) return { entries }
  const prefix = entries.filter(entry => entry.seq < first.seq && (!first.eventId || entry.eventId !== first.eventId))
  return { entries: [...prefix, ...tail], liveFrom: first.seq }
}

function replaceTranscript(s: SessionState, entries: TranscriptEntry[], liveFrom?: number): SessionState {
  // 检查点是一次完整替换，旧视图里的事件 ID 不能用于过滤新视图。
  const seen = new Map<string, string[]>()
  let next = newSessionState(s.meta)
  for (const entry of [...entries].sort((a, b) => a.seq - b.seq)) {
    // Clear retired activity before applying the observed IPC tail, never after it.
    if (entry.seq === liveFrom && next.lastSeq < liveFrom) next = clearRetiredActivity(next)
    next = applyTranscriptEntry(next, entry, seen)
    if (liveFrom !== undefined && entry.seq >= liveFrom && entry.event.kind === 'status' &&
        entry.event.status !== 'running' && entry.event.status !== 'starting') {
      next = clearRetiredActivity(next)
    }
  }
  appliedEventIds.set(s.meta.id, seen.get(s.meta.id) ?? [])
  return liveFrom === undefined ? settleHistoricalActivity(next) : next
}

interface StreamDeltaBuffer {
  firstSeq: number
  text: string
  thinking: string
  maxSeq: number
  frame: number | null
}

const streamDeltaBuffers = new Map<string, StreamDeltaBuffer>()

// 会话全文搜索:防抖定时器 + 递增令牌(丢弃乱序返回的过期结果)
let transcriptSearchTimer: number | null = null
let transcriptSearchToken = 0

function isStreamDelta(event: AgentEvent): event is Extract<AgentEvent, { kind: 'text-delta' | 'thinking-delta' }> {
  return event.kind === 'text-delta' || event.kind === 'thinking-delta'
}

function requestStreamFrame(cb: () => void): number {
  return typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(cb)
    : window.setTimeout(cb, 16)
}

function cancelStreamFrame(frame: number): void {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
  else window.clearTimeout(frame)
}

export interface ToolResultInfo {
  content: string
  decisionText?: string
  isError: boolean
  effectStatus?: EffectStatus
  permissionOutcome?: Extract<AgentEvent, { kind: 'tool-result' }>['permissionOutcome']
}

export type ChatItem =
  | {
      id: string
      kind: 'user'
      localOnly?: true
      text: string
      /** 主进程回传的权威消息 id;乐观追加时为空,user-message 事件到达后补上 */
      messageId?: string
      checkpointId?: string
      checkpointScope?: 'chat' | 'both'
      attachments?: UserMessageAttachmentView[]
    }
  | { id: string; kind: 'assistant'; blocks: AssistantBlock[]; localOnly?: true }
  | {
      id: string
      kind: 'turn-result'
      localOnly?: true
      overflow?: import('../../shared/types').ContextOverflow
      compressionFailure?: string
      fileReceipt?: import('../../shared/file-turn-receipt').FileTurnReceipt
      desktopReceipt?: import('../../shared/desktop-assist-types').DesktopReceipt
      subtype: string
      isError: boolean
      costUsd?: number
      usage?: UsageTotals
      durationMs?: number
      resultText?: string
    }
  | {
      id: string
      kind: 'routing'
      providerId: string
      providerName?: string
      model: string
      reason: string
      decision?: ModelRoutingDecisionView
      crossValidationPlan?: ModelRoutePlanView
    }
  | {
      id: string
      kind: 'failover'
      fromName: string
      toName: string
      model?: string
      reason: string
    }
  | ProviderKeyFailoverChatItem
  | ProviderModelFailoverChatItem
  | ProviderProtocolFailoverChatItem
  | ProviderRecoveryExhaustedChatItem
  | {
      id: string
      kind: 'workspace'
      event: 'checkpoint-restore'
      filesChanged: string[]
      insertions?: number
      deletions?: number
      note?: string
    }
  | { id: string; kind: 'notice'; level: 'info' | 'error'; text: string; english?: string; contextKind?: 'warning' | 'failure' }

export interface SessionState extends PermissionProjection {
  meta: SessionMeta
  items: ChatItem[]
  streamText: string
  streamThinking: string
  toolResults: Record<string, ToolResultInfo>
  runningTools: Record<string, true>
  childResults: Record<string, SubagentResult>
  taskDagExecution?: TaskDagExecutionView
  effectiveModel?: string
  /** Recorded by the engine. Never infer a compression from free-form notice text. */
  hasContextCompression?: boolean
  /** Also changes when fallback switches providers without changing the model name. */
  lastRouteSeq?: number
  tools?: string[]
  /** 首次接收的序号，用于回填更早的历史。 */
  firstSeq?: number
  /** 已处理的最大 seq,供去重(转录回放 + 实时事件) */
  lastSeq: number
}

function newSessionState(meta: SessionMeta): SessionState {
  return {
    meta,
    items: [],
    streamText: '',
    streamThinking: '',
    toolResults: {},
    runningTools: {},
    pendingPermissions: [],
    childResults: {},
    taskDagExecution: undefined,
    lastSeq: 0
  }
}

function reduceSession(s: SessionState, ev: AgentEvent): SessionState {
  const providerFailover = reduceProviderFailover(s, ev, genId)
  if (providerFailover) return providerFailover
  switch (ev.kind) {
    case 'user-message': {
      // 去重:sendMessage 已乐观追加一条 user 项(pending);此事件是主进程回传的
      // 权威副本。若末尾是尚未确认(无 messageId)且文本一致的 user 项,就"确认"它
      // (补上 messageId),而非再追加一条 —— 否则聊天流出现重复气泡。
      // 重载转录回放时没有乐观项,走正常追加分支。
      const last = s.items[s.items.length - 1]
      if (
        last &&
        last.kind === 'user' &&
        !last.messageId &&
        last.text === ev.text
      ) {
        const items = s.items.slice()
        items[items.length - 1] = {
          ...last,
          ...(ev.localOnly ? { localOnly: true as const } : {}),
          messageId: ev.messageId,
          attachments: last.attachments ?? ev.attachments
        }
        return { ...s, items }
      }
      return {
        ...s,
        items: [
          ...s.items,
          {
            id: ev.messageId ?? genId(),
            kind: 'user',
            ...(ev.localOnly ? { localOnly: true as const } : {}),
            messageId: ev.messageId,
            text: ev.text,
            attachments: ev.attachments
          }
        ]
      }
    }
    case 'checkpoint': {
      // 新事件按本地用户消息 id 精确绑定;旧转录没有 userMessageId 时才回退到邻近匹配。
      const items = [...s.items]
      if (ev.userMessageId) {
        const idx = items.findIndex((it) => it.kind === 'user' && it.id === ev.userMessageId)
        if (idx >= 0) {
          const it = items[idx]
          if (it.kind === 'user') {
            items[idx] = { ...it, checkpointId: ev.messageId, checkpointScope: ev.scope }
          }
          return { ...s, items }
        }
      }
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]
        if (it.kind === 'user' && !it.checkpointId) {
          items[i] = { ...it, checkpointId: ev.messageId, checkpointScope: ev.scope }
          break
        }
      }
      return { ...s, items }
    }
    case 'checkpoint-restore': {
      // Other windows see the audit event before the replacement transcript.
      // Remove the retired turn immediately so it can no longer be forked.
      if (ev.mode === 'chat') {
        if (ev.revertedRevision && ev.interruptedRevision && ev.note) {
          return { ...s, items: [...s.items, { id: genId(), kind: 'notice', level: 'info', text: ev.note }] }
        }
        const index = s.items.findIndex(item => item.kind === 'user' && item.checkpointId === ev.messageId)
        return index < 0 ? s : { ...s, items: s.items.slice(0, index) }
      }
      const count = ev.filesChanged.length
      return {
        ...s,
        items: [
          ...s.items,
          {
            id: genId(),
            kind: 'workspace',
            event: 'checkpoint-restore',
            filesChanged: ev.filesChanged,
            insertions: ev.insertions,
            deletions: ev.deletions,
            note: ev.note
          },
          {
            id: genId(),
            kind: 'notice',
            level: 'info',
            text:
              count > 0
                ? `已回退 ${count} 个文件 (+${ev.insertions ?? 0}/-${ev.deletions ?? 0})`
                : '已执行回退,没有文件需要恢复'
          }
        ]
      }
    }
    case 'routing':
      return {
        ...s,
        items: [
          ...s.items,
          {
            id: genId(),
            kind: 'routing',
            providerId: ev.providerId,
            providerName: ev.providerName,
            model: ev.model,
            reason: ev.reason,
            decision: ev.decision,
            crossValidationPlan: ev.crossValidationPlan
          }
        ],
        effectiveModel: ev.model
      }
    case 'failover':
      return {
        ...s,
        // 切换即换厂商:清掉进行中的流式/工具状态(旧引擎已终止)
        streamText: '',
        streamThinking: '',
        runningTools: {},
        effectiveModel: ev.model ?? s.effectiveModel,
        items: [
          ...s.items,
          {
            id: genId(),
            kind: 'failover',
            fromName: ev.fromName,
            toName: ev.toName,
            model: ev.model,
            reason: ev.reason
          }
        ]
      }
    case 'status': {
      const meta = { ...s.meta, status: ev.status, lastError: ev.error ?? s.meta.lastError }
      let items = s.items
      const last = items.at(-1)
      const duplicate = last?.kind === 'turn-result' && last.overflow && last.resultText === ev.error
      if (ev.error && ev.status !== 'closed' && !duplicate) {
        items = [...items, { id: genId(), kind: 'notice', level: 'error', text: ev.error }]
      }
      return { ...s, meta, items }
    }
    case 'init':
      return {
        ...s,
        meta: { ...s.meta, sdkSessionId: ev.sdkSessionId },
        effectiveModel: ev.model ?? s.effectiveModel,
        tools: ev.tools ?? s.tools
      }
    case 'meta':
      return { ...s, meta: ev.meta }
    case 'text-delta':
      return { ...s, streamText: s.streamText + ev.text }
    case 'thinking-delta':
      return { ...s, streamThinking: s.streamThinking + ev.text }
    case 'tool-start':
      return { ...s, runningTools: { ...s.runningTools, [ev.toolUseId]: true } }
    case 'assistant-message': {
      const runningTools = { ...s.runningTools }
      for (const b of ev.blocks) {
        if (b.type === 'tool_use' && !(b.id in s.toolResults)) runningTools[b.id] = true
      }
      return {
        ...s,
        items: [...s.items, { id: genId(), kind: 'assistant', blocks: ev.blocks, ...(ev.localOnly ? { localOnly: true as const } : {}) }],
        streamText: '',
        streamThinking: '',
        runningTools
      }
    }
    case 'tool-result': {
      const runningTools = { ...s.runningTools }
      delete runningTools[ev.toolUseId]
      return {
        ...s,
        toolResults: {
          ...s.toolResults,
          [ev.toolUseId]: {
            content: ev.content,
            ...(ev.decisionText ? {decisionText:ev.decisionText} : {}),
            isError: ev.isError,
            effectStatus: ev.effectStatus,
            permissionOutcome: ev.permissionOutcome
          }
        },
        runningTools
      }
    }
    case 'permission-request':
      if (s.pendingPermissions.some((p) => p.requestId === ev.request.requestId)) return s
      return { ...s, pendingPermissions: [...s.pendingPermissions, ev.request] }
    case 'permission-resolved':
      return {
        ...s,
        pendingPermissions: s.pendingPermissions.filter((p) => p.requestId !== ev.requestId)
      }
    case 'turn-result': {
      const meta = { ...s.meta }
      if (ev.costUsd !== undefined) meta.costUsd = ev.costUsd
      if (ev.usage) {
        meta.usage = ev.usage
        // An engine capacity event already includes a matching usage, window
        // and pressure. Per-turn billing can cover several model calls.
        if (!meta.contextWindowTokens) meta.contextTokens = ev.usage.input + ev.usage.cacheRead + ev.usage.cacheCreation
      }
      const overflow = ev.isError && ev.contextOverflow && ev.messageId && ev.messageId === ev.contextOverflow.messageId
        ? ev.contextOverflow : undefined
      let items = s.items
      let compressionFailure: string | undefined
      if (overflow) {
        let end = items.length
        while (end > 0) {
          const prior = items[end - 1]
          if (prior.kind !== 'notice' || !prior.contextKind) break
          if (prior.contextKind === 'failure') compressionFailure ??= prior.text
          end--
        }
        if (end < items.length) items = items.slice(0, end)
      }
      return {
        ...s,
        meta,
        streamText: '',
        streamThinking: '',
        runningTools: {},
        items: [
          ...items,
          {
            id: genId(),
            kind: 'turn-result',
            ...(ev.localOnly ? { localOnly: true as const } : {}),
            ...(overflow ? { overflow, compressionFailure } : {}),
            ...(ev.fileReceipt ? {fileReceipt:ev.fileReceipt} : {}),
            ...(ev.desktopReceipt ? {desktopReceipt:ev.desktopReceipt} : {}),
            subtype: ev.subtype,
            isError: ev.isError,
            costUsd: ev.costUsd,
            usage: ev.usage,
            durationMs: ev.durationMs,
            resultText: ev.isError ? ev.resultText : undefined
          }
        ]
      }
    }
    case 'subagent-result': {
      const key = ev.childTaskId || ev.childSessionId
      return {
        ...s,
        childResults: {
          ...s.childResults,
          [key]: {
            orchestrationId: ev.orchestrationId,
            childTaskId: ev.childTaskId,
            childSessionId: ev.childSessionId,
            childRole: ev.childRole,
            status: ev.status,
            resultText: ev.resultText,
            costUsd: ev.costUsd,
            durationMs: ev.durationMs
          }
        }
      }
    }
    case 'task-dag-update':
      return { ...s, taskDagExecution: ev.execution }
    case 'hook-event': {
      // 只把"有信息量"的钩子进时间线:配置了 shell 的(有命令输出/结果),
      // 或失败的;纯 post-edit 标记事件不刷屏。
      if (!ev.shellCommand) {
        if (ev.event === 'quoted-id-status' && ev.detail) {
          return { ...s, items: [...s.items, { id: genId(), kind: 'notice', level: 'info',
            text: '已按你原文中的已办、待办状态交换两个编号。来源序号、摘录句序与模型原值 ' + ev.detail,
            english: 'Swapped two IDs to match the completed and pending records in your message. Source, quote positions and original model values ' + ev.detail
          }] }
        }
        const ready = ev.event === 'draft-resend-ready'
        const failed = ev.event === 'context-compression-skipped' && ev.detail?.startsWith('未能生成摘要')
        const compressed = ev.event === 'context-compressed'
        const warning = ev.event === 'context-warning'
        if (!ready && !failed && !warning && !compressed) return s
        // A pressure notice is provisional. Replace only the adjacent warning
        // when this same turn successfully compacts, keeping older turns intact.
        let end = s.items.length
        if (compressed || warning) while (end > 0) {
          const previous = s.items[end - 1]
          if (previous.kind !== 'notice' || previous.contextKind !== 'warning') break
          end--
        }
        const sizes = compressed ? /(\d+)\s*→\s*(\d+)\s*tokens/.exec(ev.detail ?? '') : null
        const english = compressed ? (sizes ? `History compressed. Estimated size ${sizes[1]} → ${sizes[2]} tokens.` : 'Conversation history compressed.') :
          warning ? 'The context window is nearly full. Older turns may need to be summarized.' :
          ready ? 'Input restored. Review your draft and send manually. The app did not resend it.' :
          'Could not summarize the history. The original conversation is preserved. Check any unresolved charges before retrying.'
        return {
          ...s,
          hasContextCompression: s.hasContextCompression || compressed,
          items: [
            ...s.items.slice(0, end),
            {
              id: genId(),
              kind: 'notice',
              level: ev.event === 'context-warning' || failed ? 'error' : 'info',
              text: ev.detail ?? ev.event,
              ...(ev.event === 'context-warning' ? { contextKind: 'warning' as const } : failed ? { contextKind: 'failure' as const } : {}),
              english
            }
          ]
        }
      }
      const text = [
        `钩子 ${ev.event}${ev.toolName ? `(${ev.toolName})` : ''}: ${ev.shellCommand}`,
        ev.shellOutput ? ev.shellOutput : ''
      ]
        .filter(Boolean)
        .join('\n')
      return {
        ...s,
        items: [
          ...s.items,
          { id: genId(), kind: 'notice', level: ev.shellOk === false ? 'error' : 'info', text }
        ]
      }
    }
    default:
      return s
  }
}

export type AppView = 'list' | 'office'

export interface WorkbenchState {
  /** 当前活动面板 ID，null 表示无面板打开 */
  activePanelId: PanelId | null
  /** Bottom terminal visibility is independent of the selected right-hand panel. */
  terminalDockOpen?: boolean
  terminalScope?: 'task' | 'workspace'
  /** 已挂载面板集合（keep-alive）。面板首次激活时加入，closePanel 不移除 */
  mountedPanels: Set<PanelId>
  diffLoading: boolean
  diff?: WorkspaceDiff
  diffError?: string
  diffMessage?: string
  hunkBusyKey?: string
  gitStatus?: GitStatus
  gitLoading: boolean
  gitBusy: boolean
  gitMessage?: string
  gitError?: string
  worktreeLoading: boolean
  worktree?: WorktreeSummary
  worktreeMergeSummary?: WorktreeMergeSummary
  worktreeMergePatch?: WorktreePatchResult
  worktreeApplyCheck?: WorktreeApplyCheckResult
  worktreeApplyResult?: WorktreeApplyResult
  worktreePrResult?: WorktreePullRequestResult
  /** 冲突三栏数据(apply-check 被拒时按需加载) */
  worktreeConflictFiles?: WorktreeConflictFilesResult
  worktreeConflictLoading: boolean
  /** 当前会话最近一条合并回执("上次合并"验收展示) */
  worktreeLastReceipt?: WorktreeMergeReceipt
  worktreeMergeInspecting: boolean
  worktreeApplying: boolean
  worktreeCreatingPr: boolean
  worktreeMessage?: string
  worktreeError?: string
  terminalLoading: boolean
  terminal?: TerminalInfo
  terminalBuffer: string
  terminalError?: string
  filesLoading: boolean
  fileEntries: ProjectFileEntry[]
  filesRoot?: string
  filesTruncated?: boolean
  filesError?: string
  fileSearchLoading: boolean
  fileSearchQuery: string
  fileSearchMatches: ProjectTextSearchMatch[]
  fileSearchFilesScanned?: number
  fileSearchFilesMatched?: number
  fileSearchTruncated?: boolean
  fileSearchError?: string
  fileDiagnosticsLoading: boolean
  fileDiagnostics: ProjectDiagnostic[]
  fileDiagnosticsAnalyzedFiles?: number
  fileDiagnosticsSupportedFiles?: number
  fileDiagnosticsTruncated?: boolean
  fileDiagnosticsError?: string
  fileLoading: boolean
  fileSaving: boolean
  fileSessionId?: string
  fileTabs: FileEditorTab[]
  activeFileTabBySession: Record<string, string>
  currentFilePath?: string
  currentFileContent: string
  savedFileContent: string
  currentFileBytes?: number
  currentFileMtimeMs?: number
  fileMessage?: string
  fileError?: string
  browserLoading: boolean
  browserState?: BrowserViewState
  browserUrlDraft: string
  browserAnnotations: BrowserAnnotation[]
  browserError?: string
  browserMessage?: string
  /** DOM 圈选进行中(拾取器已注入,等用户点选) */
  browserPicking?: boolean
  previewLoading: boolean
  preview?: PreparedPreview
  previewPath?: string
  previewAnnotations: PreviewAnnotation[]
  previewError?: string
  previewVisualLoading: boolean
  previewVisual?: OfficeVisualPreview
  previewVisualError?: string
  pluginRegistryLoading: boolean
  pluginRegistry?: PluginRegistryView
  pluginRegistryError?: string
  pluginRegistryMessage?: string
  selectedPluginRegistryItemId?: string
  /** MCP 运行态探测:id → 结果;probing = 进行中 */
  mcpProbeResults: Record<string, McpProbeResult>
  mcpProbing: boolean
  subagentBusy: boolean
  subagentError?: string
  subagentMessage?: string
  lastSubagentDispatch?: SubagentDispatchResult
  routineLoading: boolean
  routines: Routine[]
  routineRuns: RoutineRunRecord[]
  routineError?: string
  routineMessage?: string
  selectedRoutineId?: string | null
  memorySuggestion?: MemorySuggestionEvent
  memoryInitialForm?: { kind: string; title: string; body: string; reason: string }
  memoryInitialScope?: 'task' | 'project'
  startSuggestions: StartSuggestion[]
  startSuggestionsLoading: boolean
  startSuggestionsError?: string
  ignoredStartSuggestions: Record<string, true>
  laterStartSuggestions: Record<string, number>
}

function projectActiveFileTab(
  workbench: WorkbenchState,
  tabsState: FileEditorTabsState,
  sessionId: string
): WorkbenchState {
  const tab = activeFileTab(tabsState, sessionId)
  return {
    ...workbench,
    ...tabsState,
    fileSessionId: sessionId,
    currentFilePath: tab?.path,
    currentFileContent: tab?.content ?? '',
    savedFileContent: tab?.savedContent ?? '',
    currentFileBytes: tab?.bytes,
    currentFileMtimeMs: tab?.mtimeMs
  }
}

export interface RewindPanelState {
  open: boolean
  messageId?: string
  sourceText?: string
  reason?: 'button' | 'shortcut' | 'command'
}

export interface AppStore extends BusinessLineSlice, ExperienceModeSlice, SettingsNavigationSlice, TaskRecoveryActions, WelcomeDraftSlice, ResourceCatalogSlice, ProviderProfileStoreActions, PluginRegistryActions, TaskPlanSlice, ProjectWorkspaceStoreSlice {
  ready: boolean
  hydrated: boolean
  sessions: Record<string, SessionState>
  order: string[]
  activeId: string | null
  history: HistoryEntry[]
  settings: AppSettings
  taskSnapshots: TaskSnapshotRecord[]
  taskSnapshotsLoading: boolean
  taskSnapshotsError?: string
  view: AppView
  workbench: WorkbenchState
  rewindPanel: RewindPanelState
  showNewSession: boolean
  newSessionProjectId: string | null
  showCommandPalette: boolean
  showTaskRecovery: boolean
  sidebarQuery: string
  /** 会话全文搜索结果(随 sidebarQuery 防抖刷新;<2 字符时为空) */
  transcriptSearchResults: TranscriptSearchResult[]
  transcriptSearchLoading: boolean
  init(): Promise<void>
  handleEvent(sessionId: string, event: AgentEvent, seq: number, eventId?: string, instanceId?: string): void
  handleMemorySuggestion(event: MemorySuggestionEvent): void
  handleTerminalEvent(event: TerminalEvent): void
  handleBrowserEvent(event: BrowserEvent): void
  createSession(opts: CreateSessionOptions, options?: { activate?: boolean }): Promise<string>
  syncSession(sessionId: string, options?: { reopen?: boolean }): Promise<boolean>
  /** 建会话并立即发送首条消息(首屏"打开即输入"用) */
  startSessionWithPrompt(opts: CreateSessionOptions, prompt: string): Promise<string>
  recoverTaskSnapshot(snapshotId: string, options?: { activate?: boolean }): Promise<void>
  dispatchSubagents(input: DispatchSubagentsInput): Promise<SubagentDispatchResult | undefined>
  decomposeAndDispatchTaskDag(
    request: string,
    options?: { autoMerge?: boolean; verificationCommand?: string }
  ): Promise<TaskDagDispatchResult | undefined>
  resumeFromHistory(entry: HistoryEntry, isCurrent?: () => boolean): Promise<void>
  forkFromHistory(entry: HistoryEntry): void
  forkFromCheckpoint(checkpointId: string, sourceText: string): void
  selectSession(id: string): void
  sendMessage(input: string | SendMessagePayload, sessionId?: string, draft?: ComposerSendDraft,
    revision?: import('../../shared/types').ChatRevisionRequest): Promise<void>
  interrupt(sessionId?: string): Promise<void>
  closeSession(id: string): Promise<void>
  respondPermission(sessionId: string, requestId: string, allow: boolean, message?: string): Promise<void>
  refreshPermissions(sessionId: string): Promise<boolean>
  restoreCheckpoint(
    messageId: string,
    mode: CheckpointRestoreMode,
    dryRun: boolean,
    previewToken?: string
  ): Promise<CheckpointRestoreResult | undefined>
  setPermissionMode(mode: PermissionModeId): Promise<void>
  setModel(model: string): Promise<void>
  renameSession(id: string, title: string): Promise<void>
  archiveHistory(id: string, archived: boolean): Promise<void>
  pinHistory(id: string, pinned: boolean): Promise<void>
  renameHistoryEntry(id: string, title: string): Promise<void>
  deleteHistoryEntry(id: string): Promise<void>
  setSidebarQuery(q: string): void
  /** 打开全文搜索命中的会话:已打开则切换,否则按 sdkSessionId 从历史恢复 */
  openTranscriptSearchHit(result: TranscriptSearchResult, isCurrent?: () => boolean): Promise<void>
  updateSettings(patch: Partial<AppSettings>): Promise<void>
  setView(view: AppView): void
  openPanel(id: PanelId, context?: PanelOpenContext): void
  closePanel(): void
  togglePanel(id: PanelId, context?: PanelOpenContext): void
  unmountPanel(id: PanelId): void
  /** @deprecated 使用 openPanel('diff') 代替 */
  openDiffPanel(): Promise<void>
  /** @deprecated 使用 closePanel() 代替 */
  closeDiffPanel(): void
  refreshDiffPanel(): Promise<void>
  refreshGitStatus(): Promise<void>
  applyWorkspaceHunk(filePath: string, hunkPatch: string, hunkKey: string, reviewDigest?: string): Promise<WorkspaceHunkResult | undefined>
  discardWorkspaceHunk(filePath: string, hunkPatch: string, hunkKey: string, reviewDigest?: string): Promise<WorkspaceHunkResult | undefined>
  stageGitFiles(paths: string[]): Promise<GitOperationResult | undefined>
  stageAllGitFiles(): Promise<GitOperationResult | undefined>
  unstageGitFiles(paths: string[]): Promise<GitOperationResult | undefined>
  commitGit(message: string): Promise<GitCommitResult | undefined>
  /** @deprecated 使用 openPanel('worktree') 代替 */
  openWorktreePanel(): Promise<void>
  /** @deprecated 使用 closePanel() 代替 */
  closeWorktreePanel(): void
  refreshWorktreePanel(): Promise<void>
  exportWorktreePatch(): Promise<WorktreePatchResult | undefined>
  inspectWorktreeMerge(): Promise<void>
  applyWorktreePatch(): Promise<WorktreeApplyResult | undefined>
  /** 冲突三栏:拉取冲突文件的 基线/worktree/主工作区 三份内容 */
  loadWorktreeConflictFiles(): Promise<void>
  /** 刷新当前会话最近一条合并回执 */
  refreshWorktreeMergeReceipt(): Promise<void>
  createWorktreePullRequest(): Promise<WorktreePullRequestResult | undefined>
  removeWorktree(opts?: { deleteBranch?: boolean; force?: boolean }): Promise<WorktreeRemoveResult | undefined>
  /** @deprecated 使用 openPanel('terminal') 代替 */
  openTerminalPanel(): Promise<void>
  /** @deprecated 使用 closePanel() 代替 */
  closeTerminalPanel(): void
  startTerminal(): Promise<void>
  sendTerminalInput(text: string): Promise<void>
  closeTerminal(): Promise<void>
  /** @deprecated 使用 openPanel('files') 代替 */
  openFilesPanel(): Promise<void>
  /** @deprecated 使用 closePanel() 代替 */
  closeFilesPanel(): void
  refreshFilesPanel(): Promise<void>
  searchProjectFiles(query: string): Promise<void>
  clearProjectFileSearch(): void
  refreshProjectDiagnostics(): Promise<void>
  openFile(path: string): Promise<void>
  activateFileTab(path: string): void
  closeFileTab(path: string): void
  cycleFileTab(direction: -1 | 1): void
  updateFileDraft(content: string): void
  saveOpenFile(): Promise<WriteTextFileResult | undefined>
  /** @deprecated 使用 openPanel('preview', { path }) 代替 */
  openPreviewPanel(path?: string): Promise<void>
  /** @deprecated 使用 closePanel() 代替 */
  closePreviewPanel(): void
  refreshPreviewPanel(): Promise<void>
  savePreviewAnnotation(note: string, locator?: PreviewAnnotationLocator): Promise<void>
  refreshPreviewAnnotations(): Promise<void>
  /** @deprecated 使用 openPanel('browser', { url }) 代替 */
  openBrowserPanel(url?: string): Promise<void>
  /** @deprecated 使用 closePanel() 代替 */
  closeBrowserPanel(): Promise<void>
  navigateBrowser(url: string): Promise<void>
  browserGoBack(): Promise<void>
  browserGoForward(): Promise<void>
  reloadBrowser(): Promise<void>
  setBrowserBounds(bounds: BrowserBounds): Promise<void>
  captureBrowserAnnotation(note: string): Promise<void>
  refreshBrowserAnnotations(): Promise<void>
  /** DOM 圈选:注入拾取器→用户点选→截图落批注 */
  pickBrowserElementAnnotation(note: string): Promise<void>
  /** 只读观测当前页面并发给 Agent 复验 */
  observeBrowserForAgent(): Promise<void>
  /** @deprecated 使用 openPanel('subagent') 代替 */
  openSubagentPanel(): void
  /** @deprecated 使用 closePanel() 代替 */
  closeSubagentPanel(): void
  dispatchSubagentText(tasksText: string): Promise<SubagentDispatchResult | undefined>
  /** @deprecated 使用 openPanel('routine') 代替 */
  openRoutinePanel(): Promise<void>
  /** @deprecated 使用 closePanel() 代替 */
  closeRoutinePanel(): void
  refreshRoutinePanel(quiet?: boolean): Promise<void>
  selectRoutine(id: string | null): void
  toggleRoutine(id: string, enabled: boolean): Promise<void>
  markRoutineRun(id: string): Promise<void>
  deleteRoutine(id: string): Promise<void>
  refreshStartSuggestions(): Promise<void>
  sendStartSuggestion(suggestion: StartSuggestion): Promise<void>
  ignoreStartSuggestion(id: string): void
  laterStartSuggestion(id: string): void
  visibleStartSuggestions(): StartSuggestion[]
  refreshTaskSnapshots(): Promise<void>
  deleteTaskSnapshot(snapshotId: string): Promise<void>
  /** @deprecated 使用 openPanel('memory') 代替 */
  openMemoryPanel(): void
  acceptMemorySuggestion(): void
  dismissMemorySuggestion(): void
  /** @deprecated 使用 closePanel() 代替 */
  closeMemoryPanel(): void
  openRewindPanel(messageId: string, sourceText?: string, reason?: RewindPanelState['reason']): void
  openLatestRewindPanel(reason?: RewindPanelState['reason']): void
  closeRewindPanel(): void
  refreshProjects(): Promise<void>
  archiveProject(id: string, archived: boolean): Promise<void>
  deleteProject(id: string): Promise<void>
  setShowNewSession(v: boolean, projectId?: string): void
  setShowCommandPalette(v: boolean): void
  setShowTaskRecovery(v: boolean): void
}

function browserEventMatchesActiveSession(event: BrowserEvent, activeId: string | null): boolean {
  if (!activeId) return false
  if (event.kind === 'error') return event.sessionId === activeId
  return event.sessionId === activeId
}

function reduceBrowserEvent(state: AppStore, event: BrowserEvent): AppStore {
  if (state.showNewSession) return state
  if (!browserEventMatchesActiveSession(event, state.activeId)) return state
  switch (event.kind) {
    case 'state':
      if (state.workbench.browserState?.contextEpoch === event.state.contextEpoch &&
        (state.workbench.browserState?.selectionRevision ?? -1) > (event.state.selectionRevision ?? -1)) return state
      return {
        ...state,
        workbench: {
          ...state.workbench,
          browserState: event.state,
          browserUrlDraft: event.state.url,
          browserLoading: event.state.loading,
          browserPicking: state.workbench.browserState?.selectionRevision === event.state.selectionRevision ? state.workbench.browserPicking : false,
          browserError: undefined
        }
      }
    case 'annotation': {
      const known = new Set(state.workbench.browserAnnotations.map((item) => item.id))
      return {
        ...state,
        workbench: {
          ...state.workbench,
          browserAnnotations: known.has(event.annotation.id)
            ? state.workbench.browserAnnotations
            : [event.annotation, ...state.workbench.browserAnnotations],
          browserMessage: '已保存网页批注'
        }
      }
    }
    case 'closed':
      return {
        ...state,
        workbench: {
          ...state.workbench,
          activePanelId: state.workbench.activePanelId === 'browser' ? null : state.workbench.activePanelId,
          browserState: undefined,
          browserLoading: false
        }
      }
    case 'error':
      return {
        ...state,
        workbench: { ...state.workbench, browserError: event.message, browserLoading: false }
      }
  }
}
export const useStore = create<AppStore>((set, get) => {
  async function changeReviewedHunk(
    action: 'stage' | 'discard', filePath: string, patch: string, key: string, reviewDigest?: string
  ): Promise<WorkspaceHunkResult | undefined> {
    const { activeId: id, workbench, showNewSession, settings } = get()
    if (!id || showNewSession || workbench.hunkBusyKey || workbench.gitBusy || workbench.diffLoading ||
      !reviewDigest || !workbench.diff?.files.some(f => f.reviewDigest === reviewDigest && f.hunks.some(h => h.patch === patch))) return
    const view = workspaceViewSeq
    const zh = settings.language === 'zh'
    set(s => ({ workbench: { ...s.workbench, hunkBusyKey:key, diffError:undefined, diffMessage:undefined,
      gitError:undefined, gitMessage:undefined } }))
    let result: WorkspaceHunkResult
    try {
      result = action === 'stage'
        ? await window.agentDesk.applyWorkspaceHunk(id, filePath, patch, reviewDigest)
        : await window.agentDesk.discardWorkspaceHunk(id, filePath, patch, reviewDigest)
    } catch {
      result = { ok:false, error: zh ? '没有收到操作回执，请核对当前差异，避免重复操作。'
        : 'Action receipt unavailable. Check the current diff before retrying.' }
    }
    invalidateProjectTestResult(id)
    const active = () => get().activeId === id && workspaceViewSeq === view
    const pending = result.effectStatus === 'waiting_reconciliation' || Boolean(result.snapshotId)
    if (pending) void get().refreshTaskSnapshots().catch(() => undefined)
    if (!active()) return result
    await Promise.all([get().refreshDiffPanel(), get().refreshGitStatus()])
    if (!active()) return result
    const success = action === 'stage' ? (zh ? '已暂存这段改动' : 'Hunk staged') :
      (zh ? '已撤回这段改动，请重新测试。' : 'Change reverted. Run tests again.')
    const failure = result.ok ? undefined : result.effectStatus === 'confirmed'
      ? (zh ? '改动已生效，但验收记录待核对。请查看当前差异，不要重复操作。'
        : 'Change applied. Review the current diff and the pending record before any further action.')
      : result.error.startsWith('差异已变化') && !zh ? 'The diff changed. Nothing was applied. Review the refreshed version.' : result.error
    set(s => ({ workbench: { ...s.workbench, hunkBusyKey:undefined, diffMessage: result.ok ? success : undefined,
      diffError: failure ?? s.workbench.diffError } }))
    return result
  }

  // Invalidate both reads and mutation receipts before exposing another
  // workspace. A -> B -> A must also reject the first visit's late replies.
  function sessionView(state: AppStore, patch: Partial<AppStore>, reopen = false): Partial<AppStore> {
    const id = patch.activeId
    if (id === undefined || (id === state.activeId && !reopen)) return patch
    workspaceViewSeq++
    filesRequestSeq++
    fileRequestSeq++
    fileSearchRequestSeq++
    fileDiagnosticsRequestSeq++
    previewRequestSeq++
    previewVisualRequestSeq++
    diffRequestSeq++
    gitRequestSeq++
    const workbench = patch.workbench ?? state.workbench
    return {
      ...patch,
      workbench: {
        ...projectActiveFileTab(workbench, workbench, id ?? ''),
        fileSessionId: id ?? undefined,
        fileEntries: [], filesRoot: undefined, filesTruncated: undefined,
        filesLoading: false, filesError: undefined, fileMessage: undefined,
        fileLoading: false, fileSaving: false, fileError: undefined,
        fileSearchLoading: false, fileSearchQuery: '', fileSearchMatches: [], fileSearchError: undefined,
        fileSearchFilesScanned: undefined, fileSearchFilesMatched: undefined, fileSearchTruncated: undefined,
        fileDiagnosticsLoading: false, fileDiagnostics: [], fileDiagnosticsError: undefined,
        fileDiagnosticsAnalyzedFiles: undefined, fileDiagnosticsSupportedFiles: undefined, fileDiagnosticsTruncated: undefined,
        activePanelId: workbench.activePanelId === 'preview' ? null : workbench.activePanelId,
        previewPath: undefined, preview: undefined, previewAnnotations: [],
        previewLoading: false, previewError: undefined, previewVisual: undefined,
        previewVisualLoading: false, previewVisualError: undefined,
        diff: undefined, diffError: undefined, diffMessage: undefined, diffLoading: false,
        hunkBusyKey: undefined, gitStatus: undefined, gitError: undefined,
        gitMessage: undefined, gitLoading: false, gitBusy: false
      }
    }
  }
  // 审批核对可以单独重试，不能取消同一轮还未返回的聊天记录。
  const permissionReads = new Map<string, PermissionUpdates>()
  const transcriptReads = new Map<string, symbol>()
  const checkpointReads = new Map<string, { localId?: string; tail: TranscriptEntry[] }>()
  const historyOpens = new Map<string, Promise<string>>()
  function invalidateSessionView(id: string): void {
    permissionReads.delete(id)
    transcriptReads.delete(id)
    checkpointReads.delete(id)
    transcriptHydrator.invalidate(id)
  }
  function activateSession(id: string): boolean {
    const session = get().sessions[id]
    if (!session || session.meta.status === 'closed') return false
    useLocalSitesNavigation.getState().setVisible(false)
    useActivityStore.getState().setVisible(false)
    const previousId = get().activeId
    if (previousId && previousId !== id) closeNativeBrowserView(previousId)
    set((s) => sessionView(s, {
      activeId: id, settings: businessLineSessionSettings(s.settings, session.meta),
      ...sessionProjectionPatch(s.studioSessionNavigationNonce, session.meta),
      showNewSession: false,
      newSessionProjectId: null,
      workbench: previousId && previousId !== id
        ? {
            ...s.workbench,
            browserState: undefined,
            browserAnnotations: [],
            browserLoading: false,
            browserError: undefined,
            browserMessage: undefined
          } : s.workbench
    }))
    return true
  }
  async function refreshPermissions(id: string, seed?: PermissionUpdates): Promise<boolean> {
    const initial = get().sessions[id]
    if (!initial || initial.meta.status === 'closed') return false
    const changes: PermissionUpdates = new Map(seed)
    changes.baseInstance = initial.permissionInstanceId
    changes.baseSeq = initial.permissionEventSeq
    permissionReads.set(id, changes)
    set(s => {
      const session = s.sessions[id]
      if (!session || session.permissionSync === 'syncing') return s
      return { sessions: { ...s.sessions, [id]: { ...session, permissionSync: 'syncing' } } }
    })
    try {
      const observation = await readSessionPermissions(id).catch(() => undefined)
      if (permissionReads.get(id) !== changes) return false
      set(s => {
        const session = s.sessions[id]
        if (!session || session.meta.status === 'closed') return s
        const permissions = reconcilePermissions(session, changes, observation)
        return { sessions: { ...s.sessions, [id]: { ...session, ...permissions } } }
      })
      const status = get().sessions[id]?.permissionSync
      return status === 'empty' || status === 'pending'
    } finally {
      if (permissionReads.get(id) === changes) permissionReads.delete(id)
    }
  }

  async function restoreSessionView(id: string, checkpoint?: CheckpointView, seed?: PermissionUpdates): Promise<void> {
    if (!get().sessions[id]) return
    const read = Symbol()
    transcriptReads.set(id, read)
    const permissions = refreshPermissions(id, seed)
    try {
      const transcript = checkpoint?.entries ?? await transcriptHydrator.load(id)
      if (transcriptReads.get(id) !== read || (!transcript.length && !checkpoint)) return
      set(s => {
        const session = s.sessions[id]
        if (!session) return s
        const next = checkpoint ? replaceTranscript(session, transcript, checkpoint.liveFrom) : replayTranscript(session, transcript)
        // History may prove settlement on older builds with no cursor. A
        // replayed request alone can never become an actionable approval.
        let settled = session.permissionSettled
        let pending = session.pendingPermissions
        if (!window.agentDesk.getPermissionSnapshot) {
          const closed = new Set(settled)
          for (const { event } of transcript) if (event.kind === 'permission-resolved') closed.add(event.requestId)
          settled = [...closed]
          pending = pending.filter(item => !closed.has(item.requestId))
        }
        return { sessions: { ...s.sessions, [id]: {
          ...next, pendingPermissions: pending, permissionSettled: settled,
          permissionSync: session.permissionSync === 'pending' && !pending.length ? 'empty' : session.permissionSync,
          permissionInstanceId: session.permissionInstanceId,
          permissionEventSeq: session.permissionEventSeq,
          permissionSnapshotSeq: session.permissionSnapshotSeq
        } } }
      })
    } finally {
      if (transcriptReads.get(id) === read) transcriptReads.delete(id)
      await permissions
    }
  }
  const clearStreamBuffer = (sessionId: string): void => {
    const buffer = streamDeltaBuffers.get(sessionId)
    if (!buffer) return
    if (buffer.frame !== null) cancelStreamFrame(buffer.frame)
    streamDeltaBuffers.delete(sessionId)
  }
  const flushStreamBuffer = (sessionId: string): void => {
    const buffer = streamDeltaBuffers.get(sessionId)
    if (!buffer) return
    if (buffer.frame !== null) cancelStreamFrame(buffer.frame)
    streamDeltaBuffers.delete(sessionId)
    if (!buffer.text && !buffer.thinking) return
    set((s) => {
      const session = s.sessions[sessionId]
      if (!session || buffer.maxSeq <= session.lastSeq) return s
      return {
        sessions: {
          ...s.sessions,
          [sessionId]: {
            ...session,
            streamText: session.streamText + buffer.text,
            streamThinking: session.streamThinking + buffer.thinking,
            firstSeq: session.firstSeq ?? buffer.firstSeq,
            lastSeq: Math.max(session.lastSeq, buffer.maxSeq)
          }
        }
      }
    })
  }
  const queueStreamDelta = (
    sessionId: string,
    seq: number,
    event: Extract<AgentEvent, { kind: 'text-delta' | 'thinking-delta' }>
  ): void => {
    const session = get().sessions[sessionId]
    if (!session) {
      stashPendingEvent(sessionId, seq, event)
      return
    }
    const current = streamDeltaBuffers.get(sessionId)
    if (seq <= Math.max(session.lastSeq, current?.maxSeq ?? 0)) return
    const buffer = current ?? { firstSeq: seq, text: '', thinking: '', maxSeq: 0, frame: null }
    if (event.kind === 'text-delta') buffer.text += event.text
    else buffer.thinking += event.text
    buffer.maxSeq = Math.max(buffer.maxSeq, seq)
    if (buffer.frame === null) {
      buffer.frame = requestStreamFrame(() => {
        const scheduled = streamDeltaBuffers.get(sessionId)
        if (scheduled) scheduled.frame = null
        flushStreamBuffer(sessionId)
      })
    }
    streamDeltaBuffers.set(sessionId, buffer)
  }
  type PanelActivator = (context?: PanelOpenContext) => void
  const panelActivators: Record<PanelId, PanelActivator> = {
    execution: () => {},
    sources: () => {},
    // Knowledge panel mounts by id; this hook is only an activation-side-effect
    // slot (e.g. pre-seeding the memory scope). No-op by default, like sources.
    knowledge: () => {},
    diff: () => {
      void get().refreshDiffPanel()
      void get().refreshGitStatus()
    },
    terminal: () => {
      void get().startTerminal()
    },
    browser: (ctx) => {
      const id = get().activeId
      if (!id) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          browserLoading: true,
          browserError: undefined,
          browserMessage: undefined
        }
      }))
      void (async () => {
        try {
          const result = await window.agentDesk.openBrowser(id, ctx?.url)
          if (result.effectStatus === 'waiting_reconciliation') await get().refreshTaskSnapshots()
          if (!result.ok) throw new Error(result.error)
          const state = result.state
          const annotations = await window.agentDesk
            .listBrowserAnnotations(id)
            .catch(() => [])
          set((s) => ({
            workbench: {
              ...s.workbench,
              browserLoading: state.loading,
              browserState: state,
              browserUrlDraft: state.url,
              browserAnnotations: annotations,
              browserError: undefined
            }
          }))
        } catch (err) {
          set((s) => ({
            workbench: {
              ...s.workbench,
              browserLoading: false,
              browserError: err instanceof Error ? err.message : String(err)
            }
          }))
        }
      })()
    },
    files: () => {
      void get().refreshFilesPanel()
    },
    preview: (ctx) => {
      const { activeId, workbench } = get()
      const nextPath = ctx?.path ?? workbench.previewPath ??
        (workbench.fileSessionId === activeId ? workbench.currentFilePath : undefined)
      const pathChanged = Boolean(nextPath && nextPath !== get().workbench.previewPath)
      if (pathChanged) {
        previewRequestSeq += 1
        previewVisualRequestSeq += 1
      }
      set((s) => ({
        workbench: {
          ...s.workbench,
          previewPath: nextPath,
          previewError: undefined,
          ...(pathChanged
            ? {
                preview: undefined,
                previewAnnotations: [],
                previewLoading: false,
                previewVisual: undefined,
                previewVisualLoading: false,
                previewVisualError: undefined
              }
            : {})
        }
      }))
      void get().refreshPreviewPanel()
    },
    worktree: () => {
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktreeMergeSummary: undefined,
          worktreeMergePatch: undefined,
          worktreeApplyCheck: undefined,
          worktreeApplyResult: undefined,
          worktreePrResult: undefined,
          worktreeConflictFiles: undefined,
          worktreeConflictLoading: false,
          worktreeLastReceipt: undefined,
          worktreeMergeInspecting: false,
          worktreeApplying: false,
          worktreeCreatingPr: false
        }
      }))
      void get().refreshWorktreePanel()
    },
    pluginRegistry: () => {
      set((s) => ({
        workbench: {
          ...s.workbench,
          pluginRegistryError: undefined,
          pluginRegistryMessage: undefined
        }
      }))
      void get().refreshPluginRegistryPanel()
    },
    subagent: () => {
      set((s) => ({
        workbench: {
          ...s.workbench,
          subagentError: undefined,
          subagentMessage: undefined
        }
      }))
    },
    sidechat: () => {},
    routine: () => {
      set((s) => ({
        workbench: {
          ...s.workbench,
          routineError: undefined,
          routineMessage: undefined
        }
      }))
      void get().refreshRoutinePanel()
    },
    memory: (context) => {
      set((s) => ({
        workbench: { ...s.workbench, memoryInitialForm: undefined, memoryInitialScope: context?.memoryScope }
      }))
    },
    result: () => {
      // StudioResultPanel 内部 useStudioResult 自动拉取数据，无需激活副作用
    }
  }
  return {
  ready: false,
  hydrated: false,
  sessions: {},
  order: [],
  activeId: null,
  history: [],
  settings: {
    driveMode: 'core',
    defaultTaskStrategy: 'execute',
    experienceMode: 'assistant',
    experienceRecommendationDismissedId: '',
    defaultModel: '',
    /** DriveMode 风险偏好描述,不再作为会话 permissionMode 默认值;会话 permissionMode 由 taskStrategy 派生。 */
    defaultPermissionMode: 'default',
    defaultProviderId: '',
    fallbackProviderId: '',
    fallbackModel: '',
    lowCostProviderId: '',
    lowCostModel: '',
    strongReasoningProviderId: '',
    strongReasoningModel: '',
    reviewProviderId: '',
    reviewModel: '',
    researchProviderId: '',
    researchModel: '',
    planningProviderId: '',
    planningModel: '',
    codingProviderId: '',
    codingModel: '',
    testingProviderId: '',
    testingModel: '',
    documentationProviderId: '',
    documentationModel: '',
    schedulerStrategy: 'balanced',
    modelRoutingRules: [],
    smartModelRoutingEnabled: false,
    modelCrossValidationAutoRunEnabled: false,
    routingExpertPolicy: { allowedProviderIds: [], locality: 'any' },
    budgetUsdPerSession: 0,
    budgetUsdPerMonth: 0,
    failoverEnabled: true,
    providerCircuitBreaker: {
      failureThreshold: 4,
      successThreshold: 2,
      timeoutSeconds: 60,
      errorRateThreshold: 0.6,
      minRequests: 10
    },
    language: 'zh',
    theme: 'light',
    persona: '',
    allowedTools: '',
    disallowedTools: '',
    sandboxMode: 'restrictedLocal',
    chinaEcosystemMirrorEnabled: false,
    chinaNpmRegistry: '',
    chinaPipIndexUrl: '',
    permissionAllowlist: '',
    permissionDenylist: '',
    permissionTemporaryAllowlist: '',
    permissionRulesVersion: 2,
    permissionRules: [],
    limitedFileExecutionEnabled: false,
    guiAutomationEnabled: false,
    guiAutomationTemporaryGrantUntil: 0,
    notificationsEnabled: true,
    preventDisplaySleep: true,
    autoSkillLearningEnabled: false,
    office: {
      qualityMode: 'auto', showBadges: true, liveliness: 1, catEars: false,
      spaceTheme: 'control-room', outfitPalette: 'role-default', hairStyle: 'role-default', teamLayout: 'grid'
    },
    layout: {
      sidebarDesignVersion: 2,
      sidebarCollapsed: false,
      sidebarWidth: 228,
      workbenchSideWidth: 400,
      workbenchDockHeight: 340,
      chatScale: 1,
      chatDensity: 'comfortable'
    }
  },
  taskSnapshots: [],
  taskSnapshotsLoading: false,
  view: 'list',
  ...createExperienceModeSlice(
    (update) => set({ ...update, ...(update.experienceMode ? { settings: { ...get().settings, selectedBusinessLineId: update.experienceMode } } : {}) }),
    async (experienceMode) => {
      set({ settings: await window.agentDesk.updateSettings({ experienceMode, selectedBusinessLineId: experienceMode }) })
    }
  ),
  ...createBusinessLineSlice(set, get),
  ...createProviderProfileStoreActions(set, get),
  ...createPluginRegistryActions(set, get),
  ...createTaskPlanSlice((update) => set(update), () => get()),
  ...createProjectWorkspaceStoreSlice(set, get),
  ...createSettingsNavigationSlice((update) => set(update)),
  ...createWelcomeDraftSlice((update) => set(update)),
  ...createResourceCatalogSlice((update) => set(update), get),
  sidebarQuery: '',
  transcriptSearchResults: [],
  transcriptSearchLoading: false,
  workbench: {
    activePanelId: null,
    terminalDockOpen: false,
    terminalScope: 'task',
    mountedPanels: new Set<PanelId>(),
    diffLoading: false,
    gitLoading: false,
    gitBusy: false,
    worktreeLoading: false,
    worktreeConflictLoading: false,
    worktreeMergeInspecting: false,
    worktreeApplying: false,
    worktreeCreatingPr: false,
    terminalLoading: false,
    terminalBuffer: '',
    filesLoading: false,
    fileEntries: [],
    fileSearchLoading: false,
    fileSearchQuery: '',
    fileSearchMatches: [],
    fileDiagnosticsLoading: false,
    fileDiagnostics: [],
    fileLoading: false,
    fileSaving: false,
    fileTabs: [],
    activeFileTabBySession: {},
    currentFileContent: '',
    savedFileContent: '',
    browserLoading: false,
    browserUrlDraft: '',
    browserAnnotations: [],
    previewLoading: false,
    previewAnnotations: [],
    previewVisualLoading: false,
    pluginRegistryLoading: false,
    mcpProbeResults: {},
    mcpProbing: false,
    subagentBusy: false,
    routineLoading: false,
    routines: [],
    routineRuns: [],
    selectedRoutineId: null,
    startSuggestions: [],
    startSuggestionsLoading: false,
    ignoredStartSuggestions: {},
    laterStartSuggestions: {}
  },
  rewindPanel: { open: false },
  showNewSession: false,
  newSessionProjectId: null,
  showCommandPalette: false,
  showTaskRecovery: false,
  async init() {
    if (get().ready) return
    set({ ready: true })
    // 加载期间(注册→转录回放结束)单独收集审批的实时处理/拒绝变化,避免旧快照或后到事件让已审批请求重现。
    let collecting = true
    const livePermissionChanges = new Map<string, PermissionUpdates>()
    window.agentDesk.onSessionEvent((sessionId, event, seq, eventId, _occurredAt, instanceId) => {
      if (collecting && (event.kind === 'permission-request' || event.kind === 'permission-resolved')) {
        const updates = livePermissionChanges.get(sessionId) ?? new Map()
        const request = event.kind === 'permission-request' ? event.request : undefined
        const key = event.kind === 'permission-resolved' ? event.requestId : event.request.requestId
        if (!updates.has(key) || seq > updates.get(key).seq) updates.set(key, { seq, request, instanceId })
        livePermissionChanges.set(sessionId, updates)
      }
      get().handleEvent(sessionId, event, seq, eventId, instanceId)
    })
    window.agentDesk.onMemorySuggestion((event) => get().handleMemorySuggestion(event))
    window.agentDesk.onTerminalEvent((event) => get().handleTerminalEvent(event))
    window.agentDesk.onBrowserEvent((event) => get().handleBrowserEvent(event))
    let settingsRefresh = 0
    window.agentDesk.onSettingsChanged(() => {
      const request = ++settingsRefresh
      void window.agentDesk.getSettings().then(settings => {
        if (request === settingsRefresh) set({ settings })
      }).catch(() => console.warn('设置已保存，当前窗口等待重新同步。'))
    })
    // Sessions and persisted Office quality define the first usable workspace frame.
    // Secondary panels hydrate independently so they cannot block navigation or transcript recovery.
    const [metas, settings] = await Promise.all([
      window.agentDesk.listSessions(),
      window.agentDesk.getSettings()
    ])
    const initialActiveId = get().activeId ?? metas[0]?.id ?? null
    const activeMeta = metas.find((meta) => meta.id === initialActiveId)
    const restoredProjection = activeMeta && settings.experienceMode !== 'video' && sessionExperienceMode(activeMeta) === settings.experienceMode
      ? sessionProjectionPatch(get().studioSessionNavigationNonce, activeMeta)
      : { experienceMode: settings.experienceMode, studioSessionNavigationNonce: get().studioSessionNavigationNonce }
    set((s) => {
      const sessions = { ...s.sessions }
      const order = [...s.order]
      for (const meta of metas) {
        if (!sessions[meta.id]) {
          sessions[meta.id] = drainPendingEvents(meta.id, newSessionState(meta))
          order.push(meta.id)
        }
      }
      const activeId = s.activeId ?? initialActiveId ?? order[0] ?? null
      return {
        hydrated: true,
        sessions,
        order,
        settings,
        ...restoredProjection,
        activeId
      }
    })
    const openNotification = createDesktopNotificationNavigation({
      hasSession: (id) => Boolean(get().sessions[id] && get().sessions[id].meta.status !== 'closed'),
      listSessions: () => window.agentDesk.listSessions(),
      adoptSessions: (metas) => set((s) => {
        const sessions = { ...s.sessions }, order = [...s.order]
        for (const meta of metas) {
          if (meta.status === 'closed') continue
          sessions[meta.id] = sessions[meta.id] && sessions[meta.id].meta.status !== 'closed'
            ? { ...sessions[meta.id], meta }
            : drainPendingEvents(meta.id, newSessionState(meta))
          if (!order.includes(meta.id)) order.push(meta.id)
        }
        return { sessions, order }
      }),
      navigationKey: () => {
        const s = get()
        return JSON.stringify([s.activeId, s.view, s.experienceMode, s.showSettings, s.showTaskRecovery,
          s.showNewSession, s.studioSessionNavigationNonce])
      },
      openSession: (id) => {
        set({ showSettings: false, settingsContext: null, showTaskRecovery: false, showCommandPalette: false, view: 'list' })
        get().selectSession(id)
      },
      openRecovery: () => {
        set({ showSettings: false, settingsContext: null, showNewSession: false, showCommandPalette: false, showTaskRecovery: true })
        void get().hydrateTaskRecoveryCandidates().catch((error) => console.warn('Failed to refresh notification recovery destination', error))
      }
    })
    window.agentDesk.onDesktopNotification((sessionId) => { void openNotification(sessionId) })
    // 渲染进程重载会丢掉未决权限请求 + 聊天记录;从主进程补回
    const transcriptHydration = transcriptHydrator.hydrateEager(metas, initialActiveId,
      id => restoreSessionView(id, undefined, livePermissionChanges.get(id)))
    const secondaryLabels = ['history', 'providers', 'projects', 'canonical projects', 'task recovery', 'workflow attention']
    const secondaryResults = await Promise.allSettled([
      window.agentDesk.listHistory().then((history) => set({ history })),
      get().refreshProviders(),
      get().refreshProjects(),
      get().refreshProjectWorkspaces(),
      get().hydrateTaskRecoveryCandidates(),
      get().refreshWorkflowAttention()
    ])
    secondaryResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.warn(`Failed to hydrate ${secondaryLabels[index]}`, result.reason)
      }
    })
    try {
      await transcriptHydration
    } finally {
      collecting = false
      livePermissionChanges.clear()
    }
  },
  handleEvent(sessionId, event, seq, eventId, instanceId) {
    const checkpoint = checkpointReads.get(sessionId)
    if (seq > (get().sessions[sessionId]?.lastSeq ?? 0)) {
      if (event.kind === 'checkpoint-restore' && event.mode !== 'code') {
        // The engine emits this audit entry before replying to the caller.
        // Older in-flight transcript reads must not put the removed turn back.
        transcriptReads.delete(sessionId)
        transcriptHydrator.invalidate(sessionId)
        if (checkpoint && checkpoint.localId === event.messageId) {
          checkpoint.tail = [{ seq, event, eventId }]
        } else if (get().sessions[sessionId]) {
          // A second window has no IPC receipt. Read the committed transcript
          // and merge only events observed since the restore, including deltas.
          const remote = { tail: [{ seq, event, eventId }] }
          checkpointReads.set(sessionId, remote)
          void transcriptHydrator.load(sessionId).then(entries => {
            if (checkpointReads.get(sessionId) !== remote) return
            flushStreamBuffer(sessionId)
            return restoreSessionView(sessionId, checkpointEntries(entries, remote.tail))
          }).catch(() => undefined).finally(() => {
            if (checkpointReads.get(sessionId) === remote) checkpointReads.delete(sessionId)
          })
        }
      } else if (checkpoint) checkpoint.tail.push({ seq, event, eventId })
    }
    const changes = permissionReads.get(sessionId)
    if (changes && (event.kind === 'permission-request' || event.kind === 'permission-resolved')) {
      const id = event.kind === 'permission-request' ? event.request.requestId : event.requestId
      const previous = changes.get(id)
      if (!previous || seq > previous.seq) {
        changes.set(id, { seq, instanceId, request: event.kind === 'permission-request' ? event.request : undefined })
      }
    }
    if (event.kind === 'subagent-result' || event.kind === 'task-dag-update') {
      flushStreamBuffer(sessionId)
      set((s) => {
        const session = s.sessions[sessionId]
        if (!session) return s
        return { sessions: { ...s.sessions, [sessionId]: applyEvent(session, seq, event, eventId) } }
      })
      if (event.kind === 'task-dag-update') {
        void window.agentDesk.listSessions().then((metas) => {
          set((s) => {
            const sessions = { ...s.sessions }
            const order = [...s.order]
            for (const meta of metas) {
              sessions[meta.id] = sessions[meta.id]
                ? { ...sessions[meta.id], meta }
                : drainPendingEvents(meta.id, newSessionState(meta))
              if (!order.includes(meta.id)) order.push(meta.id)
            }
            return { sessions, order }
          })
        })
      }
      return
    }
    if (isStreamDelta(event)) {
      queueStreamDelta(sessionId, seq, event)
      return
    }
    flushStreamBuffer(sessionId)
    let applied = false
    set((s) => {
      const session = s.sessions[sessionId]
      if (!session) {
        stashPendingEvent(sessionId, seq, event, eventId, instanceId)
        return s
      }
      const next = applyLiveEvent(session, seq, event, eventId, instanceId)
      if (next === session) return s
      applied = true
      return { sessions: { ...s.sessions, [sessionId]: next } }
    })
    if (applied && event.kind === 'turn-result') {
      if (event.fileReceipt?.confirmed || event.fileReceipt?.pending) invalidateProjectTestResult(sessionId)
      const optimisticId = settleComposerSend(sessionId, event)
      if (optimisticId) set(s => {
        const session = s.sessions[sessionId]
        if (!session) return s
        const items = session.items.filter(item => item.id !== optimisticId || item.kind !== 'user' || item.messageId)
        return items.length === session.items.length ? s : { sessions: { ...s.sessions, [sessionId]: { ...session, items } } }
      })
    }
    // init 到达意味着 sdkSessionId 已确定,转录文件已可读;触发回放(仅 resume 会话需要)
    if (event.kind === 'init' && event.sdkSessionId) {
      void restoreSessionView(sessionId).catch(() => undefined)
    } else if (event.kind === 'permission-request' || event.kind === 'permission-resolved') {
      const current = get().sessions[sessionId]
      if (current && instanceId && current.permissionInstanceId !== instanceId) {
        void get().refreshPermissions(sessionId)
      }
    }
    if (event.kind === 'turn-result' || event.kind === 'init') {
      void window.agentDesk.listHistory().then((history) => set({ history }))
    }
    refreshTaskRecoveryAfterEvent(event, get().hydrateTaskRecoveryCandidates)
    if (
      event.kind === 'assistant-message' ||
      event.kind === 'turn-result' ||
      (event.kind === 'status' && (event.status === 'error' || event.status === 'closed'))
    ) {
      clearStreamBuffer(sessionId)
    }
  },
  handleMemorySuggestion(event) {
    set((s) => {
      const current = s.workbench.memorySuggestion
      if (current?.sessionId === event.sessionId && current.text === event.text) return s
      return {
        workbench: {
          ...s.workbench,
          memorySuggestion: event
        }
      }
    })
  },
  handleTerminalEvent(event) {
    set((s) => {
      const current = s.workbench.terminal
      if (event.kind === 'started') {
        // Standalone terminals are adopted by their guarded start response.
        // A delayed process event cannot select a former welcome-page directory.
        if (s.workbench.terminalScope === 'workspace' || event.terminal.sessionId !== s.activeId) return s
        return {
          workbench: {
            ...s.workbench,
            terminal: event.terminal,
            terminalBuffer: current?.id === event.terminal.id ? s.workbench.terminalBuffer : '',
            terminalLoading: false,
            terminalError: undefined
          }
        }
      }
      if (event.kind === 'output') {
        if (!current || current.id !== event.id) return s
        const next = `${s.workbench.terminalBuffer}${event.data}`
        return {
          workbench: {
            ...s.workbench,
            terminalBuffer: next.length > 80_000 ? next.slice(next.length - 80_000) : next
          }
        }
      }
      if (event.kind === 'exit') {
        if (!current || current.id !== event.id) return s
        return {
          workbench: {
            ...s.workbench,
            terminal: current ? { ...current, exit: event.exit } : current,
            terminalError: event.exit.reason ? `终端已退出:${event.exit.reason}` : undefined
          }
        }
      }
      if (event.kind === 'error') {
        if (event.id && (!current || current.id !== event.id)) return s
        return { workbench: { ...s.workbench, terminalError: event.message } }
      }
      return s
    })
  },
  handleBrowserEvent(event) {
    set((state) => reduceBrowserEvent(state, event))
  },
  async createSession(opts, options) {
    const meta = await window.agentDesk.createSession(businessLineCreateOptions(opts, get().settings))
    const closed = get().sessions[meta.id]?.meta.status === 'closed'
    if (closed) invalidateSessionView(meta.id)
    set((s) => sessionView(s, {
      sessions: {
        ...s.sessions,
        [meta.id]: drainPendingEvents(meta.id, !closed && s.sessions[meta.id] ? s.sessions[meta.id] : newSessionState(meta))
      },
      order: s.order.includes(meta.id) ? s.order : [...s.order, meta.id],
      ...(options?.activate === false ? {} : {
        activeId: meta.id, settings: businessLineSessionSettings(s.settings, meta),
        ...sessionProjectionPatch(s.studioSessionNavigationNonce, meta),
        showNewSession: false,
        newSessionProjectId: null
      })
    }))
    // M2 缺陷修复:resume 会话的 init 事件先于本 IPC 返回抵达,被 stash 后
    // drain 只做 reduce,不会触发 handleEvent 里的 init→转录回放副作用,
    // 导致恢复的会话聊天记录空白。此处注册完成后主动补拉一次转录。
    if (opts.resumeSdkSessionId || opts.forkFromSdkSessionId) {
      await restoreSessionView(meta.id)
    }
    void get().refreshProjects() // 新会话的 cwd 已被主进程收藏,刷新项目列表
    return meta.id
  },
  async syncSession(sessionId, options) {
    const meta = (await window.agentDesk.listSessions()).find((candidate) => candidate.id === sessionId)
    if (!meta || meta.status === 'closed') return false
    const reset = options?.reopen || get().sessions[sessionId]?.meta.status === 'closed'
    if (reset) invalidateSessionView(sessionId)
    set((state) => sessionView(state, {
      ...(reset && state.activeId === sessionId ? { activeId: sessionId } : {}),
      sessions: {
        ...state.sessions,
        [meta.id]: drainPendingEvents(
          meta.id,
          !reset && state.sessions[meta.id] ? { ...state.sessions[meta.id], meta } : newSessionState(meta)
        )
      },
      order: state.order.includes(meta.id) ? state.order : [...state.order, meta.id]
    }, reset))
    return true
  },
  async startSessionWithPrompt(opts, prompt) {
    const text = prompt.trim()
    const draft = get().welcomeDraft
    const confirm = opts.forkFromSdkSessionId && draft.forkFromSdkSessionId === opts.forkFromSdkSessionId &&
      draft.forkCheckpointId === opts.forkCheckpointId && draft.text.trim() === text &&
      (draft.cwd ?? '').trim() === (opts.cwd ?? '').trim() ? get().captureWelcomeForkReceipt(draft) : undefined
    const sessionId = await get().createSession(opts)
    if (text) {
      await get().sendMessage(text, sessionId)
      confirm?.()
    }
    return sessionId
  },

  async recoverTaskSnapshot(snapshotId, options) {
    const activate = options?.activate !== false
    set({ taskSnapshotsLoading: true, taskSnapshotsError: undefined })
    try {
      const previousId = get().activeId
      const meta = await window.agentDesk.recoverTaskSnapshot(snapshotId)
      if (activate && previousId && previousId !== meta.id) closeNativeBrowserView(previousId)
      set((s) => {
        const current = s.sessions[meta.id]
        const base = current ? { ...current, meta } : newSessionState(meta)
        return sessionView(s, {
          sessions: {
            ...s.sessions,
            [meta.id]: drainPendingEvents(meta.id, base)
          },
          order: s.order.includes(meta.id) ? s.order : [...s.order, meta.id],
          ...(activate ? {
            activeId: meta.id,
            showNewSession: false,
            newSessionProjectId: null,
            ...sessionProjectionPatch(s.studioSessionNavigationNonce, meta)
          } : {})
        })
      })
      await restoreSessionView(meta.id)
      const [history, projects, taskSnapshots] = await Promise.all([
        window.agentDesk.listHistory(),
        window.agentDesk.listProjects(),
        window.agentDesk.listTaskSnapshots()
      ])
      set({ history, projects, taskSnapshots, taskSnapshotsLoading: false, taskSnapshotsError: undefined })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      set({
        taskSnapshotsLoading: false,
        taskSnapshotsError: message
      })
      // Recovery is a command boundary. Preserve the failure for the UI while
      // propagating it to the owning action so callers cannot report success.
      throw err instanceof Error ? err : new Error(message)
    }
  },
  ...createTaskRecoveryActions((update) => set(update), get),

  async dispatchSubagents(input) {
    const parentId = get().activeId
    if (!parentId) return undefined
    const result = await window.agentDesk.dispatchSubagents(parentId, input)
    set((s) => {
      const sessions = { ...s.sessions }
      const order = [...s.order]
      for (const child of result.children) {
        sessions[child.meta.id] = drainPendingEvents(
          child.meta.id,
          sessions[child.meta.id] ?? newSessionState(child.meta)
        )
        if (!order.includes(child.meta.id)) order.push(child.meta.id)
      }
      return { sessions, order }
    })
    void get().refreshProjects()
    return result
  },

  async decomposeAndDispatchTaskDag(request, options) {
    const parentId = get().activeId
    const text = request.trim()
    if (!parentId || !text) return undefined
    set((s) => ({
      workbench: {
        ...s.workbench,
        subagentBusy: true,
        subagentError: undefined,
        subagentMessage: undefined
      }
    }))
    try {
      const decompose = await window.agentDesk.decomposeTask(parentId, { request: text })
      const verificationCommand = options?.verificationCommand?.trim()
      const result = await window.agentDesk.dispatchTaskDag(parentId, {
        dag: decompose.dag,
        autoMerge: options?.autoMerge === true,
        ...(verificationCommand ? { verificationCommand } : {})
      })
      set((s) => {
        const sessions = { ...s.sessions }
        const order = [...s.order]
        for (const child of result.children) {
          sessions[child.meta.id] = drainPendingEvents(
            child.meta.id,
            sessions[child.meta.id] ?? newSessionState(child.meta)
          )
          if (!order.includes(child.meta.id)) order.push(child.meta.id)
        }
        if (sessions[parentId]) {
          sessions[parentId] = {
            ...sessions[parentId],
            taskDagExecution: result.execution
          }
        }
        return {
          sessions,
          order,
          workbench: {
            ...s.workbench,
            subagentBusy: false,
            subagentMessage: `已拆解为 ${result.execution.tasks.length} 个 DAG 子任务`,
            subagentError: undefined
          }
        }
      })
      void get().refreshProjects()
      return result
    } catch (err) {
      set((s) => ({
        workbench: {
          ...s.workbench,
          subagentBusy: false,
          subagentError: err instanceof Error ? err.message : String(err)
        }
      }))
      return undefined
    }
  },
  async resumeFromHistory(entry, isCurrent = () => true) {
    if (!isCurrent()) return
    if (!entry.sdkSessionId?.trim()) throw new Error('这条历史缺少会话标识，已保留原记录。')
    // A slow creation can finish after a newer click. Registering its engine
    // must not take the user back to the old conversation or clear a draft.
    const key = JSON.stringify([entry.id, entry.sdkSessionId])
    let opening = historyOpens.get(key)
    if (!opening) {
      opening = get().createSession(historyResumeOptions(entry), { activate: false })
      historyOpens.set(key, opening)
    }
    try {
      const id = await opening
      if (isCurrent() && !activateSession(id)) throw new Error('这条会话已关闭，请从历史记录重试。')
    } finally {
      if (historyOpens.get(key) === opening) historyOpens.delete(key)
    }
  },

  forkFromHistory(entry) {
    const state = get()
    // A menu may have stayed open across a deletion, archive or import.
    const source = welcomeForkSource(entry)
    const matches = state.history.filter(item => item.id === entry.id)
    if (matches.length !== 1 || !entry.sdkSessionId?.trim() || isDeletedComposerDraft(entry.id) ||
        welcomeForkSource(matches[0]).binding !== source.binding) return
    entry = matches[0]
    const projectExists = Boolean(entry.projectId && state.projects.some((project) => project.id === entry.projectId))
    const projectChoice = projectExists
      ? entry.projectId!
      : entry.unassigned
        ? '__unassigned__'
        : '__new_project__'
    const routingMode = entry.routingScope === 'global' || entry.routingScope === 'provider'
      ? entry.routingScope
      : 'fixed'
    state.openWelcomeFork(source,{
      text: '',
      projectChoice,
      cwd: entry.cwd,
      driveMode: entry.driveMode ?? state.settings.driveMode,
      computeSelectionSource: 'user',
      routingMode,
      providerId: entry.providerId,
      model: entry.model,
      permissionMode: null,
      taskStrategy: entry.taskStrategy ?? 'execute',
      forkFromSdkSessionId: entry.sdkSessionId.trim(),
      forkCheckpointId: undefined,
      forkSourceTitle: entry.title
    })
    set((current) => ({
      showNewSession: true,
      newSessionProjectId: null,
      showSettings: false,
      showTaskRecovery: false,
      view: 'list',
      studioSessionNavigationNonce: nextStudioSessionNonce(
        current.studioSessionNavigationNonce,
        current.experienceMode,
        true
      )
    }))
  },

  selectSession(id) {
    if (activateSession(id)) void restoreSessionView(id).catch(() => undefined)
  },

  async sendMessage(input, sessionId, draft, revision) {
    const id = sessionId ?? get().activeId
    await sendActiveSessionMessage({
      getState: () => {
        const state = get()
        return id ? { ...state, activeId: id } : state
      },
      setState: set,
      nextId: genId
    }, input, draft, revision)
  },

  async interrupt(sessionId) {
    await interruptSession({ getState: get, setState: set }, sessionId, (id) => {
      closeNativeBrowserView(id)
      pendingEvents.delete(id)
    })
  },

  async closeSession(id) {
    discardComposerRecovery(id)
    closeNativeBrowserView(id)
    pendingEvents.delete(id)
    invalidateSessionView(id)
    const closing = captureClosingSession(get(), id)
    set((s) => sessionView(s, removeClosingSession(s, id, closing.wasActive)))
    await window.agentDesk.closeSession(id).catch((error) => {
      set((s) => sessionView(s, restoreClosingSession(s, id, closing, drainPendingEvents)))
      void restoreSessionView(id).catch(() => undefined)
      throw error
    })
    pendingEvents.delete(id)
    appliedEventIds.delete(id)
    clearStreamBuffer(id)
    const [historyResult, taskSnapshotsResult] = await Promise.allSettled([
      window.agentDesk.listHistory(),
      window.agentDesk.listTaskSnapshots()
    ])
    set((s) => {
      return {
        history: historyResult.status === 'fulfilled' ? historyResult.value : s.history,
        taskSnapshots: taskSnapshotsResult.status === 'fulfilled' ? taskSnapshotsResult.value : s.taskSnapshots,
        taskSnapshotsLoading: false,
        taskSnapshotsError:
          taskSnapshotsResult.status === 'rejected'
            ? taskSnapshotsResult.reason instanceof Error
              ? taskSnapshotsResult.reason.message
              : String(taskSnapshotsResult.reason)
            : undefined,
        showTaskRecovery: closing.wasActive ? false : s.showTaskRecovery
      }
    })
  },

  refreshPermissions,

  async respondPermission(sessionId, requestId, allow, message) {
    const current = get().sessions[sessionId]
    if (!current || current.permissionSync === 'syncing' || current.permissionSync === 'error' ||
      !current.pendingPermissions.some(item => item.requestId === requestId)) throw new Error('请先核对审批状态')
    const api = window.agentDesk
    if (api.submitPermissionDecision) {
      if (!current.permissionInstanceId) throw new Error('请先核对当前任务的审批状态')
      const receipt = await api.submitPermissionDecision(sessionId, current.permissionInstanceId, requestId, allow, message)
      if (receipt.status !== 'submitted') await get().refreshPermissions(sessionId)
      return
    }
    // Older preload versions cannot bind a choice to an engine instance.
    // Confirm the exact live request before forwarding the user's decision.
    if (!await get().refreshPermissions(sessionId)) throw new Error('暂时无法确认审批状态')
    if (!get().sessions[sessionId]?.pendingPermissions.some(item => item.requestId === requestId)) return
    await api.respondPermission(sessionId, requestId, allow, message)
  },

  forkFromCheckpoint(checkpointId, sourceText) {
    const state = get()
    const session = state.activeId ? state.sessions[state.activeId] : undefined
    const sourceSdkSessionId = session?.meta.sdkSessionId?.trim()
    const normalizedCheckpointId = checkpointId.trim()
    if (!session || !sourceSdkSessionId || !normalizedCheckpointId || isDeletedComposerDraft(session.meta.id)) return
    const projectExists = Boolean(
      session.meta.projectId && state.projects.some((project) => project.id === session.meta.projectId)
    )
    const projectChoice = projectExists
      ? session.meta.projectId!
      : session.meta.unassigned
        ? '__unassigned__'
        : '__new_project__'
    const routingMode = session.meta.routingScope === 'global' || session.meta.routingScope === 'provider'
      ? session.meta.routingScope
      : 'fixed'
    state.openWelcomeFork(welcomeForkSource(session.meta,normalizedCheckpointId),{
      text: sourceText,
      projectChoice,
      cwd: session.meta.cwd,
      driveMode: session.meta.driveMode ?? state.settings.driveMode,
      computeSelectionSource: 'user',
      routingMode,
      providerId: session.meta.providerId,
      model: session.meta.model,
      permissionMode: null,
      taskStrategy: session.meta.taskStrategy,
      forkFromSdkSessionId: sourceSdkSessionId,
      forkCheckpointId: normalizedCheckpointId,
      forkSourceTitle: session.meta.title
    })
    set((current) => ({
      showNewSession: true,
      newSessionProjectId: null,
      showSettings: false,
      showTaskRecovery: false,
      view: 'list',
      studioSessionNavigationNonce: nextStudioSessionNonce(
        current.studioSessionNavigationNonce,
        current.experienceMode,
        true
      )
    }))
  },

  async restoreCheckpoint(messageId, mode, dryRun, previewToken) {
    const id = get().activeId
    if (!id) return undefined
    if (dryRun) return window.agentDesk.restoreCheckpoint(id, messageId, mode, true)
    if (checkpointReads.get(id)?.localId) return undefined
    const pending = { localId: messageId, tail: [] as TranscriptEntry[] }
    checkpointReads.set(id, pending)
    try {
      const result = await window.agentDesk.restoreCheckpoint(id, messageId, mode, false, previewToken)
      if (checkpointReads.get(id) !== pending) return undefined
      if (!result.error && result.applied && mode !== 'chat') invalidateProjectTestResult(id)
      if (!result.error && result.applied !== false && result.transcript) {
        flushStreamBuffer(id)
        transcriptHydrator.invalidate(id)
        // A restore replaces the entire history, even when the audit event
        // advanced lastSeq. Replay new output without reusing the old items.
        let entries = result.transcript
        if (pending.tail.length && pending.tail[0].event.kind !== 'checkpoint-restore') {
          // Older bridges can deliver a stale receipt without the audit. Read
          // the committed prefix again. Never borrow state from a reopened ID.
          try { entries = await transcriptHydrator.load(id) } catch { /* use the receipt */ }
          if (checkpointReads.get(id) !== pending) return undefined
          flushStreamBuffer(id)
        }
        await restoreSessionView(id, checkpointEntries(entries, pending.tail))
      }
      return checkpointReads.get(id) === pending ? result : undefined
    } finally {
      if (checkpointReads.get(id) === pending) checkpointReads.delete(id)
    }
  },

  async setPermissionMode(mode) {
    // P0 收编: setPermissionMode 已废弃,会话 permissionMode 由 taskStrategy 派生。
    // 保留为空操作 + console.warn 以防外部插件/扩展调用时报错。
    console.warn('[deprecated] setPermissionMode is no-op, use setTaskStrategy instead')
    void mode
  },

  async setModel(model) {
    const id = get().activeId
    if (id) await window.agentDesk.setModel(id, model)
  },

  async renameSession(id, title) {
    const t = title.trim()
    if (!t) return
    // 本地即时更新 + 主进程持久化
    set((s) => {
      const session = s.sessions[id]
      if (!session) return s
      return {
        sessions: { ...s.sessions, [id]: { ...session, meta: { ...session.meta, title: t } } }
      }
    })
    await window.agentDesk.renameSession(id, t)
  },

  async archiveHistory(id, archived) {
    await window.agentDesk.setHistoryArchived(id, archived)
    if (archived) get().forgetWelcomeForks(source => source.id === id)
    const history = await window.agentDesk.listHistory()
    set({ history })
  },

  async pinHistory(id, pinned) {
    await window.agentDesk.setHistoryPinned(id, pinned)
    const history = await window.agentDesk.listHistory()
    set({ history })
  },

  async renameHistoryEntry(id, title) {
    const t = title.trim()
    if (!t) return
    await window.agentDesk.renameHistory(id, t)
    const history = await window.agentDesk.listHistory()
    set({ history })
  },

  async deleteHistoryEntry(id) {
    const deleted = await window.agentDesk.deleteHistory(id)
    if (deleted) clearDeletedTaskLocalData([id])
    const history = await window.agentDesk.listHistory()
    set({ history })
  },

  setSidebarQuery(q) {
    set({ sidebarQuery: q })
    // 全文搜索防抖 300ms;<2 字符不搜,直接清空结果
    if (transcriptSearchTimer !== null) window.clearTimeout(transcriptSearchTimer)
    transcriptSearchTimer = null
    const trimmed = q.trim()
    if (trimmed.length < 2) {
      set({ transcriptSearchResults: [], transcriptSearchLoading: false })
      return
    }
    set({ transcriptSearchLoading: true })
    const token = ++transcriptSearchToken
    transcriptSearchTimer = window.setTimeout(() => {
      transcriptSearchTimer = null
      void window.agentDesk
        .searchTranscripts(trimmed)
        .then((results) => {
          if (token !== transcriptSearchToken) return // 已有更新的搜索,丢弃过期结果
          set({ transcriptSearchResults: results, transcriptSearchLoading: false })
        })
        .catch(() => {
          if (token !== transcriptSearchToken) return
          set({ transcriptSearchResults: [], transcriptSearchLoading: false })
        })
    }, 300)
  },

  async openTranscriptSearchHit(result, isCurrent = () => true) {
    // Search results only carry an SDK ID. Do not guess among multiple
    // live conversations or trust a stale local cache after restart.
    const sdk = result.sdkSessionId?.trim()
    if (!sdk || !isCurrent()) return
    const live = (await window.agentDesk.listSessions())
      .filter(meta => meta.status !== 'closed' && meta.sdkSessionId === sdk)
    if (!isCurrent()) return
    if (live.length > 1) throw new Error('这条记录对应多个运行，请从活动中心选择具体任务。')
    if (live.length === 1 && await get().syncSession(live[0].id)) {
      if (isCurrent()) get().selectSession(live[0].id)
      return
    }
    if (!isCurrent()) return
    const entries = (await window.agentDesk.listHistory()).filter(item => item.sdkSessionId === sdk)
    if (!isCurrent()) return
    if (entries.length > 1) throw new Error('这条记录对应多个历史任务，请从历史记录选择具体任务。')
    if (entries[0]) await get().resumeFromHistory(entries[0], isCurrent)
  },

  async updateSettings(patch) {
    const settings = await window.agentDesk.updateSettings(patch)
    set({ settings })
  },

  setView(view) {
    // Palace entrypoints remain callable for compatibility, but cannot become a
    // dead-end route while the current product is the workbench.
    if (view === 'office' && !ENABLE_PALACE_EXPERIENCE) {
      set({ view: 'list' })
      return
    }
    set({ view, ...(view === 'office' ? { showTaskRecovery: false } : {}) })
  },

  openPanel(id, context) {
    if (id === 'terminal') {
      void get().openTerminalPanel()
      return
    }
    closeNativeBrowserView(get().activeId)
    set((s) => ({
      workbench: {
        ...s.workbench,
        activePanelId: id,
        mountedPanels: new Set(s.workbench.mountedPanels).add(id)
      }
    }))
    panelActivators[id]?.(context)
  },

  closePanel() {
    if (get().workbench.activePanelId === 'terminal') {
      get().closeTerminalPanel()
      return
    }
    closeNativeBrowserView(get().activeId)
    set((s) => ({ workbench: { ...s.workbench, activePanelId: null } }))
  },

  togglePanel(id, context) {
    if (id === 'terminal') {
      if (get().workbench.terminalDockOpen || get().workbench.activePanelId === 'terminal') get().closeTerminalPanel()
      else void get().openTerminalPanel()
      return
    }
    const current = get().workbench.activePanelId
    if (current === id) {
      get().closePanel()
    } else {
      get().openPanel(id, context)
    }
  },

  unmountPanel(id) {
    set((s) => {
      const next = new Set(s.workbench.mountedPanels)
      next.delete(id)
      return {
        workbench: {
          ...s.workbench,
          mountedPanels: next,
          ...(id === 'terminal' ? { terminalDockOpen: false } : {}),
          activePanelId: s.workbench.activePanelId === id ? null : s.workbench.activePanelId
        }
      }
    })
  },

  async openDiffPanel() {
    get().openPanel('diff')
  },

  closeDiffPanel() {
    get().closePanel()
  },

  async refreshDiffPanel() {
    const id = get().activeId
    if (!id) return
    const request = ++diffRequestSeq
    set((s) => ({ workbench: { ...s.workbench, diffLoading: true, diffError: undefined } }))
    try {
      const diff = await window.agentDesk.getWorkspaceDiff(id)
      if (get().activeId !== id || request !== diffRequestSeq) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          diff,
          diffLoading: false,
          diffError: diff.ok ? undefined : diff.error
        }
      }))
    } catch (err) {
      if (get().activeId !== id || request !== diffRequestSeq) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          diffLoading: false,
          diffError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async refreshGitStatus() {
    const id = get().activeId
    if (!id) return
    const request = ++gitRequestSeq
    set((s) => ({ workbench: { ...s.workbench, gitLoading: true, gitError: undefined } }))
    try {
      const status = await window.agentDesk.gitStatus(id)
      if (get().activeId !== id || request !== gitRequestSeq) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          gitStatus: status,
          gitLoading: false,
          gitError: status.ok ? undefined : status.error
        }
      }))
    } catch (err) {
      if (get().activeId !== id || request !== gitRequestSeq) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          gitLoading: false,
          gitError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async applyWorkspaceHunk(filePath, hunkPatch, hunkKey, reviewDigest) {
    return changeReviewedHunk('stage', filePath, hunkPatch, hunkKey, reviewDigest)
  },

  async discardWorkspaceHunk(filePath, hunkPatch, hunkKey, reviewDigest) {
    return changeReviewedHunk('discard', filePath, hunkPatch, hunkKey, reviewDigest)
  },

  async stageGitFiles(paths) {
    const id = get().activeId
    if (!id) return undefined
    set((s) => ({ workbench: { ...s.workbench, gitBusy: true, gitError: undefined, gitMessage: undefined } }))
    const view = workspaceViewSeq
    const result = await window.agentDesk.stageFiles(id, paths)
    if (result.ok) invalidateProjectTestResult(id)
    if (get().activeId !== id || view !== workspaceViewSeq) {
      return result
    }
    set((s) => ({
      workbench: {
        ...s.workbench,
        gitBusy: false,
        gitMessage: result.ok ? (s.settings.language === 'zh' ? '已暂存选中文件' : 'Selected files staged') : undefined,
        gitError: result.ok ? undefined : result.error
      }
    }))
    await Promise.all([get().refreshGitStatus(), get().refreshDiffPanel()])
    return result
  },

  async stageAllGitFiles() {
    const id = get().activeId
    if (!id) return undefined
    set((s) => ({ workbench: { ...s.workbench, gitBusy: true, gitError: undefined, gitMessage: undefined } }))
    const view = workspaceViewSeq
    const result = await window.agentDesk.stageAll(id)
    if (result.ok) invalidateProjectTestResult(id)
    if (get().activeId !== id || view !== workspaceViewSeq) {
      return result
    }
    set((s) => ({
      workbench: {
        ...s.workbench,
        gitBusy: false,
        gitMessage: result.ok ? (s.settings.language === 'zh' ? '已暂存全部改动' : 'All changes staged') : undefined,
        gitError: result.ok ? undefined : result.error
      }
    }))
    await Promise.all([get().refreshGitStatus(), get().refreshDiffPanel()])
    return result
  },

  async unstageGitFiles(paths) {
    const id = get().activeId
    if (!id) return undefined
    set((s) => ({ workbench: { ...s.workbench, gitBusy: true, gitError: undefined, gitMessage: undefined } }))
    const view = workspaceViewSeq
    const result = await window.agentDesk.unstageFiles(id, paths)
    if (result.ok) invalidateProjectTestResult(id)
    if (get().activeId !== id || view !== workspaceViewSeq) {
      return result
    }
    set((s) => ({
      workbench: {
        ...s.workbench,
        gitBusy: false,
        gitMessage: result.ok ? (s.settings.language === 'zh' ? '已取消暂存选中文件' : 'Selected files unstaged') : undefined,
        gitError: result.ok ? undefined : result.error
      }
    }))
    await Promise.all([get().refreshGitStatus(), get().refreshDiffPanel()])
    return result
  },

  async commitGit(message) {
    const id = get().activeId
    if (!id) return undefined
    set((s) => ({ workbench: { ...s.workbench, gitBusy: true, gitError: undefined, gitMessage: undefined } }))
    const view = workspaceViewSeq
    const result = await window.agentDesk.gitCommit(id, message)
    if (get().activeId !== id || view !== workspaceViewSeq) {
      return result
    }
    set((s) => ({
      workbench: {
        ...s.workbench,
        gitBusy: false,
        gitMessage: result.ok ? `${s.settings.language === 'zh' ? '已提交' : 'Committed'} ${result.sha.slice(0, 8)}` : undefined,
        gitError: result.ok ? undefined : result.error
      }
    }))
    await Promise.all([get().refreshGitStatus(), get().refreshDiffPanel()])
    return result
  },

  async openWorktreePanel() {
    get().openPanel('worktree')
  },

  closeWorktreePanel() {
    get().closePanel()
  },

  async refreshWorktreePanel() {
    const id = get().activeId
    if (!id) return
    const request = ++worktreeRequestSeq
    const current = (): boolean => get().activeId === id && request === worktreeRequestSeq
    set((s) => ({
      workbench: {
        ...s.workbench,
        ...(s.workbench.worktree?.record?.sessionId !== id ? {
          worktree: undefined, worktreeLastReceipt: undefined, worktreePrResult: undefined,
          worktreeApplying: false, worktreeCreatingPr: false
        } : {}),
        worktreeLoading: true,
        worktreeMergeSummary: undefined,
        worktreeMergePatch: undefined,
        worktreeApplyCheck: undefined,
        worktreeMergeInspecting: false,
        worktreeConflictLoading: false,
        worktreeConflictFiles: undefined,
        worktreeApplyResult: undefined,
        worktreeError: undefined,
        worktreeMessage: undefined
      }
    }))
    try {
      const worktree = await window.agentDesk.getWorktreeSummary(id)
      if (!current()) return
      if (worktree.record && worktree.record.sessionId !== id) {
        throw new Error(get().settings.language === 'zh' ? '工作树所属会话已变化，请刷新。' : 'The worktree session changed. Refresh to continue.')
      }
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktree,
          worktreeLoading: false,
          worktreeError: worktree.ok ? undefined : worktree.error
        }
      }))
      // 顺带刷新最近一条合并回执(失败静默,不影响面板主数据)。
      await get().refreshWorktreeMergeReceipt()
    } catch (err) {
      if (!current()) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktree: undefined,
          worktreeLoading: false,
          worktreeError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async exportWorktreePatch() {
    const id = get().activeId
    const record = get().workbench.worktree?.record
    if (!id || record?.sessionId !== id || record.state !== 'active' || get().workbench.worktreeLoading) return undefined
    const result = await window.agentDesk.exportWorktreePatch(id)
    if (get().activeId !== id || get().workbench.worktree?.record !== record) return result
    set((s) => ({
      workbench: {
        ...s.workbench,
        worktreeMessage: result.ok ? `${s.settings.language === 'zh' ? '补丁已导出' : 'Patch exported'} · ${result.path}` : undefined,
        worktreeError: result.ok ? undefined : result.error
      }
    }))
    return result
  },

  async inspectWorktreeMerge() {
    const id = get().activeId
    const state = get().workbench
    const record = state.worktree?.record
    if (!id || record?.sessionId !== id || record.state !== 'active' || state.worktreeLoading ||
      state.worktreeMergeInspecting || state.worktreeApplying) return
    const request = worktreeRequestSeq
    const current = (): boolean => get().activeId === id && get().workbench.worktree?.record === record && request === worktreeRequestSeq
    set((s) => ({
      workbench: {
        ...s.workbench,
        worktreeMergeInspecting: true,
        worktreeMergeSummary: undefined,
        worktreeMergePatch: undefined,
        worktreeApplyCheck: undefined,
        worktreeApplyResult: undefined,
        worktreeConflictFiles: undefined,
        worktreeConflictLoading: false,
        worktreeError: undefined,
        worktreeMessage: undefined
      }
    }))
    try {
      const [summary, patch, applyCheck] = await Promise.all([
        window.agentDesk.inspectWorktreeMerge(id),
        window.agentDesk.createWorktreeMergePatch(id),
        window.agentDesk.checkWorktreeApply(id)
      ])
      if (!current()) return
      if (summary.ok && patch.ok && !matchingWorktreeReview(record, summary, patch)) {
        throw new Error(get().settings.language === 'zh' ? '工作树在检查时已变化，请重新检查。' : 'The worktree changed during inspection. Inspect it again.')
      }
      const firstError =
        !summary.ok
          ? summary.error
          : !patch.ok
            ? patch.error
            : !applyCheck.ok
              ? applyCheck.error
              : !applyCheck.canApply
                ? applyCheck.error
                : undefined
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktreeMergeSummary: summary,
          worktreeMergePatch: patch,
          worktreeApplyCheck: applyCheck,
          worktreeMergeInspecting: false,
          worktreeError: firstError,
          worktreeMessage: firstError ? undefined : s.settings.language === 'zh'
            ? '合并检查通过，可应用到主工作区' : 'Merge check passed. The patch can be applied to the main workspace.'
        }
      }))
    } catch (err) {
      if (!current()) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktreeMergeInspecting: false,
          worktreeError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async applyWorktreePatch() {
    const id = get().activeId
    const state = get().workbench
    const record = state.worktree?.record
    if (!id || record?.sessionId !== id || state.worktreeApplying || state.worktreeLoading ||
      state.worktreeMergeInspecting || state.worktreeApplyResult?.ok ||
      !canApplyWorktreeReview(record, state.worktreeMergeSummary, state.worktreeMergePatch, state.worktreeApplyCheck)) return undefined
    set((s) => ({
      workbench: {
        ...s.workbench,
        worktreeApplying: true,
        worktreeApplyResult: undefined,
        worktreeError: undefined,
        worktreeMessage: undefined
      }
    }))
    try {
      const result = await window.agentDesk.applyWorktreePatch(id)
      if (get().activeId !== id) return result
      const worktree = await window.agentDesk.getWorktreeSummary(id).catch(() => undefined)
      if (get().activeId !== id) return result
      set((s) => ({
        workbench: {
          ...s.workbench,
          ...(worktree?.record?.sessionId === id ? { worktree } : {}),
          worktreeApplyCheck: undefined,
          worktreeApplyResult: result,
          worktreeApplying: false,
          worktreeError: result.ok ? undefined : result.error,
          worktreeMessage: result.ok
            ? result.applied
              ? s.settings.language === 'zh' ? `已应用 ${result.changedFiles} 个文件到主工作区` : `Applied changes to ${result.changedFiles} files in the main workspace.`
              : s.settings.language === 'zh' ? '没有需要应用的改动' : 'No changes to apply.'
            : undefined
        }
      }))
      // 合并成功会写回执,刷新"上次合并"展示。
      if (result.ok) await get().refreshWorktreeMergeReceipt()
      return result
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (get().activeId !== id) return { ok: false, error: message }
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktreeApplyCheck: undefined,
          worktreeApplying: false,
          worktreeError: message
        }
      }))
      return { ok: false, error: message }
    }
  },

  async loadWorktreeConflictFiles() {
    const id = get().activeId
    const check = get().workbench.worktreeApplyCheck
    if (!id || get().workbench.worktree?.record?.sessionId !== id || !check?.ok || check.canApply) return
    const current = (): boolean => get().activeId === id && get().workbench.worktreeApplyCheck === check
    set((s) => ({
      workbench: { ...s.workbench, worktreeConflictLoading: true, worktreeConflictFiles: undefined }
    }))
    try {
      const result = await window.agentDesk.getWorktreeConflictFiles(id)
      if (!current()) return
      set((s) => ({
        workbench: { ...s.workbench, worktreeConflictFiles: result, worktreeConflictLoading: false }
      }))
    } catch (err) {
      if (!current()) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktreeConflictFiles: { ok: false, error: err instanceof Error ? err.message : String(err) },
          worktreeConflictLoading: false
        }
      }))
    }
  },

  async refreshWorktreeMergeReceipt() {
    const id = get().activeId
    if (!id) return
    const request = worktreeRequestSeq
    try {
      const receipts = await window.agentDesk.listWorktreeMergeReceipts()
      if (get().activeId !== id || request !== worktreeRequestSeq) return
      // 回执按 mergedAt 倒序返回,取当前会话最近一条。
      const last = receipts.find((item) => item.sessionId === id)
      set((s) => ({ workbench: { ...s.workbench, worktreeLastReceipt: last } }))
    } catch {
      // 回执是附加验收信息,拉取失败静默即可。
    }
  },

  async createWorktreePullRequest() {
    const id = get().activeId
    if (!id) return undefined
    set((s) => ({
      workbench: {
        ...s.workbench,
        worktreeCreatingPr: true,
        worktreePrResult: undefined,
        worktreeError: undefined,
        worktreeMessage: undefined
      }
    }))
    try {
      const result = await window.agentDesk.createWorktreePullRequest(id)
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktreePrResult: result,
          worktreeCreatingPr: false,
          worktreeError: result.ok ? undefined : result.error,
          worktreeMessage: result.ok
            ? result.created
              ? `已创建 PR: ${result.url}`
              : result.message
            : undefined
        }
      }))
      return result
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      set((s) => ({
        workbench: {
          ...s.workbench,
          worktreeCreatingPr: false,
          worktreeError: message
        }
      }))
      return { ok: false, error: message }
    }
  },

  async removeWorktree(opts) {
    const id = get().activeId
    const state = get().workbench
    const record = state.worktree?.record
    if (!id || record?.sessionId !== id || record.state !== 'active' ||
      state.worktreeLoading || state.worktreeApplying || state.worktreeMergeInspecting) return undefined
    const result = await window.agentDesk.removeWorktree(id, opts)
    set((s) => {
      const session = s.sessions[id]
      return {
        sessions:
          session && result.ok
            ? {
                ...s.sessions,
                [id]: {
                  ...session,
                  meta: {
                    ...session.meta,
                    worktreeState: result.record?.state ?? 'removed'
                  }
                }
              }
            : s.sessions,
        workbench: s.activeId !== id || s.workbench.worktree?.record !== record ? s.workbench : {
          ...s.workbench,
          worktreeApplyCheck: undefined,
          worktree: result.ok
            ? s.workbench.worktree
              ? { ...s.workbench.worktree, record: result.record, dirty: false }
              : s.workbench.worktree
            : s.workbench.worktree,
          worktreeMessage: result.ok ? (s.settings.language === 'zh' ? '隔离工作树已丢弃' : 'Worktree discarded') : undefined,
          worktreeError: result.ok ? undefined : result.error
        }
      }
    })
    return result
  },

  ...createTerminalActions(set, get, closeNativeBrowserView),

  async openFilesPanel() {
    get().openPanel('files')
  },

  closeFilesPanel() {
    get().closePanel()
  },

  async refreshFilesPanel() {
    const id = get().activeId
    if (!id) return
    const requestId = ++filesRequestSeq
    fileRequestSeq += 1
    set((s) => ({
      workbench: {
        ...projectActiveFileTab(s.workbench, s.workbench, id),
        filesLoading: true,
        fileLoading: false,
        fileSaving: false,
        filesError: undefined,
        fileMessage: undefined
      }
    }))
    try {
      const result = await window.agentDesk.listProjectFiles(id)
      set((s) => requestId === filesRequestSeq && s.activeId === id ? ({
        workbench: {
          ...projectActiveFileTab(s.workbench, s.workbench, id),
          filesLoading: false,
          fileEntries: result.ok ? result.entries : s.workbench.fileEntries,
          filesRoot: result.ok ? result.root : s.workbench.filesRoot,
          filesTruncated: result.truncated,
          filesError: result.ok ? undefined : result.error
        }
      }) : s)
    } catch (err) {
      set((s) => requestId === filesRequestSeq && s.activeId === id ? ({
        workbench: {
          ...s.workbench,
          filesLoading: false,
          filesError: err instanceof Error ? err.message : String(err)
        }
      }) : s)
    }
  },

  async searchProjectFiles(queryValue) {
    const id = get().activeId
    const query = queryValue.trim()
    if (!id || !query) {
      get().clearProjectFileSearch()
      return
    }
    const requestId = ++fileSearchRequestSeq
    set((s) => ({
      workbench: {
        ...s.workbench,
        fileSearchLoading: true,
        fileSearchQuery: query,
        fileSearchMatches: [],
        fileSearchFilesScanned: undefined,
        fileSearchFilesMatched: undefined,
        fileSearchTruncated: undefined,
        fileSearchError: undefined
      }
    }))
    try {
      const result = await window.agentDesk.searchProjectText(id, query)
      set((s) => requestId === fileSearchRequestSeq && s.activeId === id ? ({
        workbench: {
          ...s.workbench,
          fileSearchLoading: false,
          fileSearchQuery: query,
          fileSearchMatches: result.ok ? result.matches : [],
          fileSearchFilesScanned: result.filesScanned,
          fileSearchFilesMatched: result.filesMatched,
          fileSearchTruncated: result.truncated,
          fileSearchError: result.ok ? undefined : result.error
        }
      }) : s)
    } catch (err) {
      set((s) => requestId === fileSearchRequestSeq && s.activeId === id ? ({
        workbench: {
          ...s.workbench,
          fileSearchLoading: false,
          fileSearchMatches: [],
          fileSearchError: err instanceof Error ? err.message : String(err)
        }
      }) : s)
    }
  },

  clearProjectFileSearch() {
    fileSearchRequestSeq += 1
    set((s) => ({
      workbench: {
        ...s.workbench,
        fileSearchLoading: false,
        fileSearchQuery: '',
        fileSearchMatches: [],
        fileSearchFilesScanned: undefined,
        fileSearchFilesMatched: undefined,
        fileSearchTruncated: undefined,
        fileSearchError: undefined
      }
    }))
  },

  async refreshProjectDiagnostics() {
    const id = get().activeId
    if (!id) return
    const requestId = ++fileDiagnosticsRequestSeq
    set((s) => ({ workbench: { ...s.workbench, fileDiagnosticsLoading: true, fileDiagnosticsError: undefined } }))
    try {
      const result = await window.agentDesk.listProjectDiagnostics(id)
      set((s) => requestId === fileDiagnosticsRequestSeq && s.activeId === id ? ({
        workbench: {
          ...s.workbench,
          fileDiagnosticsLoading: false,
          fileDiagnostics: result.ok ? result.diagnostics : [],
          fileDiagnosticsAnalyzedFiles: result.analyzedFiles,
          fileDiagnosticsSupportedFiles: result.supportedFiles,
          fileDiagnosticsTruncated: result.truncated,
          fileDiagnosticsError: result.ok ? undefined : result.error
        }
      }) : s)
    } catch (err) {
      set((s) => requestId === fileDiagnosticsRequestSeq && s.activeId === id ? ({
        workbench: {
          ...s.workbench,
          fileDiagnosticsLoading: false,
          fileDiagnostics: [],
          fileDiagnosticsError: err instanceof Error ? err.message : String(err)
        }
      }) : s)
    }
  },

  async openFile(path) {
    const id = get().activeId
    if (!id) return
    const existing = tabsForSession(get().workbench, id).find((tab) => tab.path === path)
    if (existing) {
      set((s) => ({
        workbench: {
          ...projectActiveFileTab(s.workbench, selectFileTab(s.workbench, id, path), id),
          activePanelId: 'files',
          mountedPanels: new Set(s.workbench.mountedPanels).add('files'),
          fileError: undefined,
          fileMessage: undefined
        }
      }))
      return
    }
    const requestId = ++fileRequestSeq
    set((s) => ({
      workbench: {
        ...projectActiveFileTab(s.workbench, s.workbench, id),
        activePanelId: 'files',
        mountedPanels: new Set(s.workbench.mountedPanels).add('files'),
        fileLoading: true,
        fileError: undefined,
        fileMessage: undefined
      }
    }))
    try {
      const result = await window.agentDesk.readTextFile(id, path)
      set((s) => {
        if (requestId !== fileRequestSeq || s.activeId !== id) return s
        if (!result.ok || !result.path) {
          return { workbench: { ...s.workbench, fileLoading: false, fileError: result.error } }
        }
        const tabsState = upsertFileTab(s.workbench, {
          sessionId: id,
          path: result.path,
          content: result.content ?? '',
          savedContent: result.content ?? '',
          bytes: result.bytes,
          mtimeMs: result.mtimeMs
        })
        return {
          workbench: {
            ...projectActiveFileTab(s.workbench, tabsState, id),
            fileLoading: false,
            fileError: undefined
          }
        }
      })
    } catch (err) {
      set((s) => requestId === fileRequestSeq && s.activeId === id ? ({
        workbench: {
          ...s.workbench,
          fileLoading: false,
          fileError: err instanceof Error ? err.message : String(err)
        }
      }) : s)
    }
  },

  activateFileTab(path) {
    const id = get().activeId
    if (!id) return
    set((s) => ({
      workbench: projectActiveFileTab(s.workbench, selectFileTab(s.workbench, id, path), id)
    }))
  },

  closeFileTab(path) {
    const id = get().activeId
    if (!id) return
    set((s) => ({
      workbench: {
        ...projectActiveFileTab(s.workbench, closeFileTabState(s.workbench, id, path), id),
        fileMessage: undefined,
        fileError: undefined
      }
    }))
  },

  cycleFileTab(direction) {
    const id = get().activeId
    if (!id) return
    set((s) => ({
      workbench: projectActiveFileTab(s.workbench, cycleFileTabState(s.workbench, id, direction), id)
    }))
  },

  updateFileDraft(content) {
    const id = get().activeId
    const path = get().workbench.currentFilePath
    if (!id || !path) return
    set((s) => ({
      workbench: {
        ...projectActiveFileTab(
          s.workbench,
          updateFileTabDraft(s.workbench, id, path, content),
          id
        ),
        fileMessage: undefined
      }
    }))
  },

  async saveOpenFile() {
    const id = get().activeId
    const { currentFilePath, currentFileContent } = get().workbench
    if (!id || !currentFilePath) return undefined
    set((s) => ({
      workbench: {
        ...s.workbench,
        fileSaving: true,
        fileError: undefined,
        fileMessage: undefined
      }
    }))
    try {
      const result = await window.agentDesk.writeTextFile(id, currentFilePath, currentFileContent)
      if (result.ok) invalidateProjectTestResult(id)
      set((s) => {
        if (!result.ok) {
          return s.activeId === id
            ? { workbench: { ...s.workbench, fileSaving: false, fileError: result.error } }
            : s
        }
        const tabsState = markFileTabSaved(
          s.workbench,
          id,
          currentFilePath,
          currentFileContent,
          result.bytes,
          result.mtimeMs
        )
        const viewSessionId = s.workbench.fileSessionId ?? s.activeId ?? id
        return {
          workbench: {
            ...projectActiveFileTab(s.workbench, tabsState, viewSessionId),
            fileSaving: false,
            fileMessage: s.activeId === id ? `已保存 ${result.path ?? currentFilePath}` : s.workbench.fileMessage,
            fileError: undefined
          }
        }
      })
      if (result.ok && get().activeId === id) {
        void get().refreshFilesPanel()
        if (get().workbench.fileDiagnosticsSupportedFiles !== undefined) void get().refreshProjectDiagnostics()
      }
      return result
    } catch (err) {
      set((s) => ({
        workbench: {
          ...s.workbench,
          fileSaving: false,
          fileError: err instanceof Error ? err.message : String(err)
        }
      }))
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  },

  async openPreviewPanel(path) {
    get().openPanel('preview', path ? { path } : undefined)
  },

  closePreviewPanel() {
    previewRequestSeq += 1
    previewVisualRequestSeq += 1
    get().closePanel()
    set((s) => ({
      workbench: {
        ...s.workbench,
        previewLoading: false,
        previewVisualLoading: false
      }
    }))
  },

  async refreshPreviewPanel() {
    const id = get().activeId
    const path = get().workbench.previewPath
    if (!id || !path) return
    const requestId = ++previewRequestSeq
    const visualRequestId = ++previewVisualRequestSeq
    set((s) => ({
      workbench: {
        ...s.workbench,
        previewLoading: true,
        previewError: undefined,
        previewVisual: undefined,
        previewVisualLoading: false,
        previewVisualError: undefined
      }
    }))
    const annotationsPromise = window.agentDesk.listPreviewAnnotations(id, path).catch(() => [])
    try {
      const preview = await window.agentDesk.preparePreview(id, path)
      if (
        requestId !== previewRequestSeq ||
        get().activeId !== id ||
        get().workbench.previewPath !== path
      ) {
        return
      }
      const shouldPrepareVisual = preview.ok && preview.type === 'office'
      set((s) => ({
        workbench: {
          ...s.workbench,
          preview,
          previewLoading: false,
          previewError: preview.ok ? undefined : preview.error,
          previewVisualLoading: shouldPrepareVisual
        }
      }))

      if (shouldPrepareVisual) {
        void window.agentDesk
          .preparePreviewVisual(id, path)
          .then((visual) => {
            if (
              visualRequestId !== previewVisualRequestSeq ||
              get().activeId !== id ||
              get().workbench.previewPath !== path
            ) {
              return
            }
            set((s) => ({
              workbench: {
                ...s.workbench,
                previewVisual: visual.ok ? visual : undefined,
                previewVisualLoading: false,
                previewVisualError: visual.ok ? undefined : visual.error
              }
            }))
          })
          .catch((error) => {
            if (
              visualRequestId !== previewVisualRequestSeq ||
              get().activeId !== id ||
              get().workbench.previewPath !== path
            ) {
              return
            }
            set((s) => ({
              workbench: {
                ...s.workbench,
                previewVisualLoading: false,
                previewVisualError: error instanceof Error ? error.message : String(error)
              }
            }))
          })
      }

      const annotations = await annotationsPromise
      if (
        requestId === previewRequestSeq &&
        get().activeId === id &&
        get().workbench.previewPath === path
      ) {
        set((s) => ({ workbench: { ...s.workbench, previewAnnotations: annotations } }))
      }
    } catch (err) {
      if (
        requestId !== previewRequestSeq ||
        get().activeId !== id ||
        get().workbench.previewPath !== path
      ) {
        return
      }
      set((s) => ({
        workbench: {
          ...s.workbench,
          previewLoading: false,
          previewVisualLoading: false,
          previewError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async savePreviewAnnotation(note, locator) {
    const id = get().activeId
    const { preview, previewPath } = get().workbench
    const cleanNote = note.trim()
    const path = preview?.path ?? previewPath
    if (!id || !path || !cleanNote) return
    const request = previewRequestSeq
    const current = (): boolean => get().activeId === id && get().workbench.previewPath === previewPath && request === previewRequestSeq
    try {
      const annotation = await window.agentDesk.savePreviewAnnotation(id, {
        sessionId: id,
        path,
        type: preview?.type ?? null,
        mime: preview?.mime ?? null,
        note: cleanNote,
        locator: locator ?? null
      })
      if (!current()) return
      set((s) => {
        const known = new Set(s.workbench.previewAnnotations.map((item) => item.id))
        return {
          workbench: {
            ...s.workbench,
            previewAnnotations: known.has(annotation.id)
              ? s.workbench.previewAnnotations
              : [annotation, ...s.workbench.previewAnnotations],
            previewError: undefined
          }
        }
      })
    } catch (err) {
      if (!current()) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          previewError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async refreshPreviewAnnotations() {
    const id = get().activeId
    const path = get().workbench.previewPath
    if (!id || !path) return
    const request = previewRequestSeq
    const annotations = await window.agentDesk.listPreviewAnnotations(id, path)
    if (request !== previewRequestSeq || get().activeId !== id || get().workbench.previewPath !== path) return
    set((s) => ({ workbench: { ...s.workbench, previewAnnotations: annotations } }))
  },

  ...createBrowserActions(set, get),

  async captureBrowserAnnotation(note) {
    const id = get().activeId
    const target = targetForBrowserState(get().workbench.browserState)
    if (!id || !target || get().showNewSession) return
    const current = (): boolean => get().activeId === id && !get().showNewSession && sameBrowserSelection(get().workbench.browserState, target)
    set((s) => ({ workbench: { ...s.workbench, browserError: undefined, browserMessage: undefined } }))
    try {
      const annotation = await window.agentDesk.captureBrowserAnnotation(id, note, target)
      if (!current()) return
      set((s) => {
        const known = new Set(s.workbench.browserAnnotations.map((item) => item.id))
        return {
          workbench: {
            ...s.workbench,
            browserAnnotations: known.has(annotation.id)
              ? s.workbench.browserAnnotations
              : [annotation, ...s.workbench.browserAnnotations],
            browserMessage: '已保存网页批注'
          }
        }
      })
    } catch (err) {
      if (!current()) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          browserError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async refreshBrowserAnnotations() {
    const id = get().activeId
    const target = targetForBrowserState(get().workbench.browserState)
    if (!id || !target || get().showNewSession) return
    const current = (): boolean => get().activeId === id && !get().showNewSession && sameBrowserSelection(get().workbench.browserState, target)
    const annotations = await window.agentDesk.listBrowserAnnotations(id)
    if (!current()) return
    set((s) => ({ workbench: { ...s.workbench, browserAnnotations: annotations } }))
  },

  async pickBrowserElementAnnotation(note) {
    const id = get().activeId
    const target = targetForBrowserState(get().workbench.browserState)
    if (!id || !target || get().showNewSession) return
    const current = (): boolean => get().activeId === id && !get().showNewSession && sameBrowserSelection(get().workbench.browserState, target)
    set((s) => ({
      workbench: {
        ...s.workbench,
        browserError: undefined,
        browserMessage: '圈选中:在页面上点击目标元素(Esc 取消)',
        browserPicking: true
      }
    }))
    try {
      const pick = await window.agentDesk.pickBrowserElement(id, target)
      if (!current()) return
      if (pick.cancelled) {
        set((s) => ({
          workbench: { ...s.workbench, browserPicking: false, browserMessage: '已取消圈选' }
        }))
        return
      }
      const annotation = await window.agentDesk.captureBrowserElementAnnotation(id, pick, note, target)
      if (!current()) return
      set((s) => {
        const known = new Set(s.workbench.browserAnnotations.map((item) => item.id))
        return {
          workbench: {
            ...s.workbench,
            browserPicking: false,
            browserAnnotations: known.has(annotation.id)
              ? s.workbench.browserAnnotations
              : [annotation, ...s.workbench.browserAnnotations],
            browserMessage: '已保存 DOM 圈选批注(含截图)'
          }
        }
      })
    } catch (err) {
      if (!current()) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          browserPicking: false,
          browserError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async observeBrowserForAgent() {
    const id = get().activeId
    const target = targetForBrowserState(get().workbench.browserState)
    if (!id || !target || get().showNewSession) return
    const current = (): boolean => get().activeId === id && !get().showNewSession && sameBrowserSelection(get().workbench.browserState, target)
    try {
      const obs = await window.agentDesk.observeBrowser(id, target)
      const lines = [
        '以下是内置浏览器当前页面的只读观测快照(未做任何交互):',
        '',
        `URL: ${obs.url}`,
        `标题: ${obs.title}`,
        obs.pageTextSnippet ? `\n页面文本摘要:\n${obs.pageTextSnippet.slice(0, 2000)}` : '',
        obs.consoleErrors.length ? `\n控制台错误(${obs.consoleErrors.length}):\n${obs.consoleErrors.join('\n')}` : '\n控制台错误: 无',
        obs.networkFailures.length ? `\n网络失败(${obs.networkFailures.length}):\n${obs.networkFailures.join('\n')}` : '网络失败: 无',
        '',
        '请基于该快照复验/诊断当前页面。'
      ]
        .filter(Boolean)
        .join('\n')
      if (!current()) return
      await get().sendMessage(lines)
      if (!current()) return
      set((s) => ({ workbench: { ...s.workbench, browserMessage: '页面观测已发给 Agent' } }))
    } catch (err) {
      if (!current()) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          browserError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  openSubagentPanel() {
    get().openPanel('subagent')
  },

  closeSubagentPanel() {
    get().closePanel()
  },

  async dispatchSubagentText(tasksText) {
    const tasks = tasksText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, index) => {
        const match = /^([A-Za-z0-9._-]{1,40})\s*:\s*(.+)$/.exec(line)
        return match
          ? { id: match[1], role: match[1], title: match[1], prompt: match[2].trim() }
          : { id: `task-${index + 1}`, prompt: line }
      })
    if (tasks.length === 0) return undefined
    if (tasks.length > MAX_DIRECT_SUBAGENT_TASKS) {
      set((s) => ({
        workbench: { ...s.workbench, subagentError: DIRECT_SUBAGENT_LIMIT_MESSAGE }
      }))
      return undefined
    }
    set((s) => ({ workbench: { ...s.workbench, subagentBusy: true, subagentError: undefined, subagentMessage: undefined } }))
    try {
      const result = await get().dispatchSubagents({ tasks })
      set((s) => ({
        workbench: {
          ...s.workbench,
          subagentBusy: false,
          lastSubagentDispatch: result ?? s.workbench.lastSubagentDispatch,
          subagentMessage: result ? `已派发 ${result.children.length} 个子 Agent` : undefined
        }
      }))
      return result
    } catch (err) {
      set((s) => ({
        workbench: {
          ...s.workbench,
          subagentBusy: false,
          subagentError: err instanceof Error ? err.message : String(err)
        }
      }))
      return undefined
    }
  },

  async openRoutinePanel() {
    get().openPanel('routine')
  },

  closeRoutinePanel() {
    get().closePanel()
  },

  async refreshRoutinePanel(quiet = false) {
    if (!quiet) set((s) => ({
      workbench: {
        ...s.workbench,
        routineLoading: true,
        routineError: undefined,
        routineMessage: undefined
      }
    }))
    try {
      const [routines, routineRuns] = await Promise.all([
        window.agentDesk.listRoutines(),
        window.agentDesk.listRoutineRuns()
      ])
      set((s) => ({
        workbench: {
          ...s.workbench,
          routines,
          routineRuns,
          routineLoading: false,
          routineError: undefined,
          selectedRoutineId:
            s.workbench.selectedRoutineId && routines.some((routine) => routine.id === s.workbench.selectedRoutineId)
              ? s.workbench.selectedRoutineId
              : null
        }
      }))
    } catch (err) {
      set((s) => ({
        workbench: {
          ...s.workbench,
          routineLoading: false,
          routineError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  selectRoutine(id) {
    set((s) => ({ workbench: { ...s.workbench, selectedRoutineId: id } }))
  },

  async toggleRoutine(id, enabled) {
    set((s) => ({ workbench: { ...s.workbench, routineError: undefined, routineMessage: undefined } }))
    try {
      const routine = await window.agentDesk.updateRoutine(id, { enabled })
      set((s) => ({
        workbench: {
          ...s.workbench,
          routines: routine
            ? s.workbench.routines.map((item) => (item.id === id ? routine : item))
            : s.workbench.routines,
          routineError: routine ? undefined : '未找到 Routine',
          routineMessage: routine ? `${routine.name} 已${routine.enabled ? '启用' : '停用'}` : undefined
        }
      }))
    } catch (err) {
      set((s) => ({
        workbench: {
          ...s.workbench,
          routineError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async markRoutineRun(id) {
    set((s) => ({ workbench: { ...s.workbench, routineError: undefined, routineMessage: undefined } }))
    try {
      const run = await window.agentDesk.runRoutineNow(id)
      const [routines, routineRuns] = await Promise.all([
        window.agentDesk.listRoutines(),
        window.agentDesk.listRoutineRuns()
      ])
      set((s) => ({
        workbench: {
          ...s.workbench,
          routines,
          routineRuns,
          routineError: run ? undefined : '未找到 Routine',
          routineMessage: run ? `${run.routineName} ${run.heartbeat?.phase === 'needs_reconciliation' ? '已暂停，提交结果待核对' : run.status === 'queued' ? '已排队，等待原任务空闲' : run.status === 'failed' ? '执行失败，请查看记录' : run.status === 'succeeded' ? '已完成' : '已启动手动运行'}` : undefined
        }
      }))
    } catch (err) {
      set((s) => ({
        workbench: {
          ...s.workbench,
          routineError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async deleteRoutine(id) {
    set((s) => ({ workbench: { ...s.workbench, routineError: undefined, routineMessage: undefined } }))
    try {
      const routineName = get().workbench.routines.find((routine) => routine.id === id)?.name ?? 'Routine'
      const ok = await window.agentDesk.deleteRoutine(id)
      set((s) => ({
        workbench: ok
          ? {
              ...s.workbench,
              routines: s.workbench.routines.filter((routine) => routine.id !== id),
              selectedRoutineId:
                s.workbench.selectedRoutineId === id
                  ? null
                  : s.workbench.selectedRoutineId,
              routineMessage: `${routineName} 已删除`,
              routineError: undefined
            }
          : {
              ...s.workbench,
              routineError: '未找到 Routine'
            }
      }))
    } catch (err) {
      set((s) => ({
        workbench: {
          ...s.workbench,
          routineError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async refreshStartSuggestions() {
    const id = get().activeId
    if (!id || get().settings.suggestedPrompts?.contextual === false) return
    set((s) => ({
      workbench: {
        ...s.workbench,
        startSuggestions: [],
        startSuggestionsLoading: true,
        startSuggestionsError: undefined
      }
    }))
    try {
      const suggestions = await window.agentDesk.getStartSuggestions(id)
      if (get().activeId !== id || get().settings.suggestedPrompts?.contextual === false) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          startSuggestions: suggestions,
          startSuggestionsLoading: false,
          startSuggestionsError: undefined
        }
      }))
    } catch (err) {
      if (get().activeId !== id) return
      set((s) => ({
        workbench: {
          ...s.workbench,
          startSuggestionsLoading: false,
          startSuggestionsError: err instanceof Error ? err.message : String(err)
        }
      }))
    }
  },

  async sendStartSuggestion(suggestion) {
    await sendStartSuggestionMessage({ getState: get, setState: set }, suggestion)
  },

  ignoreStartSuggestion(id) {
    const activeId = get().activeId
    if (!activeId) return
    const key = `${activeId}:${id}`
    set((s) => ({
      workbench: {
        ...s.workbench,
        ignoredStartSuggestions: { ...s.workbench.ignoredStartSuggestions, [key]: true }
      }
    }))
  },

  laterStartSuggestion(id) {
    const activeId = get().activeId
    if (!activeId) return
    const key = `${activeId}:${id}`
    set((s) => ({
      workbench: {
        ...s.workbench,
        laterStartSuggestions: { ...s.workbench.laterStartSuggestions, [key]: Date.now() + 30 * 60 * 1000 }
      }
    }))
  },

  visibleStartSuggestions() {
    const activeId = get().activeId
    if (!activeId) return []
    const now = Date.now()
    const { ignoredStartSuggestions, laterStartSuggestions, startSuggestions } = get().workbench
    return startSuggestions.filter((suggestion) => {
      const key = `${activeId}:${suggestion.id}`
      return !ignoredStartSuggestions[key] && (laterStartSuggestions[key] ?? 0) <= now
    })
  },

  async refreshTaskSnapshots() {
    await get().hydrateTaskRecoveryCandidates()
  },

  async deleteTaskSnapshot(snapshotId) {
    set({ taskSnapshotsLoading: true, taskSnapshotsError: undefined })
    try {
      const ok = await window.agentDesk.deleteTaskSnapshot(snapshotId)
      set((s) => ({
        taskSnapshots: ok
          ? s.taskSnapshots.filter((snapshot) => snapshot.id !== snapshotId)
          : s.taskSnapshots,
        taskSnapshotsLoading: false,
        taskSnapshotsError: ok ? undefined : '未找到任务快照'
      }))
    } catch (err) {
      set({
        taskSnapshotsLoading: false,
        taskSnapshotsError: err instanceof Error ? err.message : String(err)
      })
    }
  },

  openMemoryPanel() {
    get().openPanel('memory')
  },

  acceptMemorySuggestion() {
    const suggestion = get().workbench.memorySuggestion
    if (!suggestion) return
    const text = suggestion.text.trim()
    const title = text.length > 28 ? `${text.slice(0, 28)}...` : text || '用户约定'
    closeNativeBrowserView(get().activeId)
    set((s) => sessionView(s, {
      activeId: suggestion.sessionId,
      workbench: {
        ...s.workbench,
        activePanelId: 'memory',
        mountedPanels: new Set(s.workbench.mountedPanels).add('memory'),
        memorySuggestion: undefined,
        memoryInitialForm: {
          kind: 'convention',
          title,
          body: text,
          reason: '用户输入包含长期约定关键词'
        }
      }
    }))
  },

  dismissMemorySuggestion() {
    set((s) => ({ workbench: { ...s.workbench, memorySuggestion: undefined } }))
  },

  closeMemoryPanel() {
    get().closePanel()
    set((s) => ({ workbench: { ...s.workbench, memoryInitialForm: undefined } }))
  },

  openRewindPanel(messageId, sourceText, reason = 'button') {
    set({ rewindPanel: { open: true, messageId, sourceText, reason } })
  },

  openLatestRewindPanel(reason = 'shortcut') {
    const id = get().activeId
    const session = id ? get().sessions[id] : undefined
    const latest = session?.items
      .slice()
      .reverse()
      .find((item) => item.kind === 'user' && item.checkpointId)
    if (latest?.kind === 'user' && latest.checkpointId) {
      set({
        rewindPanel: {
          open: true,
          messageId: latest.checkpointId,
          sourceText: latest.text,
          reason
        }
      })
      return
    }
    if (id && session) {
      const notice: ChatItem = {
        id: genId(),
        kind: 'notice',
        level: 'info',
        text: '当前会话还没有可回退的检查点'
      }
      set((s) => ({
        sessions: { ...s.sessions, [id]: { ...session, items: [...session.items, notice] } }
      }))
    }
  },

  closeRewindPanel() {
    set({ rewindPanel: { open: false } })
  },
  setShowNewSession(v, projectId) {
    if (v) { useLocalSitesNavigation.getState().setVisible(false); useActivityStore.getState().setVisible(false) }
    if (v) get().leaveWelcomeFork()
    set((s) => ({
      showNewSession: v, studioSessionNavigationNonce: nextStudioSessionNonce(s.studioSessionNavigationNonce, s.experienceMode, v),
      experienceMode: v ? (projectId ? 'studio' : 'assistant') : s.experienceMode,
      newSessionProjectId: v ? projectId ?? null : null,
      showSettings: v ? false : s.showSettings,
      settingsContext: v ? null : s.settingsContext,
      showTaskRecovery: v ? false : s.showTaskRecovery,
      view: v ? 'list' : s.view
    }))
  },

  setShowCommandPalette(v) {
    set({ showCommandPalette: v })
  },

  setShowTaskRecovery(v) {
    set({ showTaskRecovery: v })
  }
  }
})

// History can be refreshed outside the sidebar (archive settings, retention,
// restore and import). Do not retain private branch text across a removed or
// replaced source.
useStore.subscribe((state, previous) => {
  if (state.history === previous.history) return
  state.reconcileWelcomeForks(state.history,previous.history)
})
if (typeof window !== 'undefined') window.addEventListener(COMPOSER_DRAFTS_DELETED_EVENT, () => {
  useStore.getState().forgetWelcomeForks(source => isDeletedComposerDraft(source.id))
})

/** 全局只定义调度哨兵;真实模型必须来自当前 Provider。 */
export const MODEL_OPTIONS: Array<{ value: string; label: string }> = [
  { value: AUTO_MODEL, label: '🧭 自动调度' }
]

export function modelOptionsForProvider(
  providers: ProviderView[],
  providerId: string,
  autoLabel = MODEL_OPTIONS[0].label,
  currentModel = ''
): Array<{ value: string; label: string }> {
  const options: Array<{ value: string; label: string }> = [
    { value: AUTO_MODEL, label: autoLabel }
  ]
  const seen = new Set([AUTO_MODEL])
  const provider = providers.find((item) => item.id === providerId)
  for (const model of provider?.models ?? []) {
    const value = model.trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    options.push({ value, label: value })
  }
  const current = currentModel.trim()
  if (current && !seen.has(current)) options.push({ value: current, label: current })
  return options
}

export const DRIVE_MODE_OPTIONS = CAOGEN_DRIVE_POLICIES.map((policy) => ({
  value: policy.mode,
  label: `${policy.label} · ${policy.zhLabel}`,
  summary: policy.summary,
  budgetUsd: policy.sessionBudgetUsd,
  defaultModel: policy.defaultModel,
  defaultPermissionMode: policy.defaultPermissionMode,
  validationDepth: policy.validationDepth,
  toolPolicySummary: policy.toolPolicySummary
}))

export const STRATEGY_OPTIONS: Array<{ value: SchedulerStrategy; label: string }> = [
  { value: 'balanced', label: '均衡' },
  { value: 'speed', label: '速度优先' },
  { value: 'quality', label: '质量优先' },
  { value: 'cost', label: '成本优先' }
]

/** 仅供 RoutineEditor 使用,会话控制面不再引用。收编后会话 permissionMode 由 taskStrategy 派生。 */
export const PERMISSION_OPTIONS: Array<{ value: PermissionModeId; label: string }> = [
  { value: 'default', label: '默认(询问)' },
  { value: 'acceptEdits', label: '自动接受编辑' },
  { value: 'plan', label: '规划模式' },
  { value: 'bypassPermissions', label: '跳过权限' }
]

export { PROVIDER_PRESETS, findProviderPresetForConnection } from '../../shared/provider-presets'
export type { ProviderPreset } from '../../shared/provider-presets'
