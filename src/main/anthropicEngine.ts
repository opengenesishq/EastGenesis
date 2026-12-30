import { preparationPermissionSystemPrompt } from './permission/preparation-tool-scope'
import { taskExecutionAuthoritySystemPrompt } from './permission/task-execution-authority-prompt'
import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import { assertPersistedSessionExecutionAllowed } from './session-execution-ownership'
import { boundedSideChatBody } from './side-chat/side-chat-policy'
import {
  documentAttachmentsToPrompt,
  imageAttachmentRefToContentBlock,
  sessionImageAttachmentsRoot
} from './attachmentOps'
import {
  aggregateAnthropicUsage,
  appendMissingSuffix,
  anthropicErrorText,
  anthropicToolResultBlock,
  assistantEventBlocks,
  assistantHistoryContent,
  buildAnthropicUserContent,
  durableImageReferences,
  finalStopFailure,
  type AnthropicImageResolver
} from './anthropic-history'
import { rebuildSessionAnthropicHistory } from './session-anthropic-history'
import { runtimeContinuationContextItems } from './session-runtime-continuation-context'
import { nativeRequestBudgetInput } from './model/native-request-budget'
import { splitCachedInput } from './model/provider-token-usage'
import { boundedCouncilBody, claimCouncilPhysicalRequest } from './council/council-request-guard'
import {
  type AnthropicMessagesContentBlock,
  type AnthropicMessagesMessage,
  type AnthropicMessagesResult,
  type AnthropicMessagesTool,
  type AnthropicMessagesToolInputSchema,
  type AnthropicMessagesToolUseBlock
} from './anthropicMessagesAdapter'
import {
  createAnthropicEngineDependencies,
  type AnthropicEngineDependencies
} from './anthropic-engine-dependencies'
import { recordOutboundResponse } from './agent/outbound-response'
import { anthropicAdditionalContextItems, withNativeRequestSources } from './anthropic-outbound-context'
import { ChoiceToolBlocked, NativeToolRuntime, type NativeToolExecutionResult } from './native-tool-runtime'
import { augmentNativePayloadWithLayeredMemory } from './native-layered-prompt'
import { contextLimit } from './agent/context-compressor'
import { fitMessageTools } from './agent/message-tool-budget'
import { localDecisionReview } from './agent/context-decision'
import { SCOPED_FILE_INSTRUCTIONS, scopedFileTools } from './agent/scoped-file-tools'
import { OPENAI_CODING_TOOLS } from './openaiTools'
import { assertDesktopDestination, DesktopTurnStopped, DESKTOP_SYSTEM, desktopRequest, desktopTools } from './desktop-assist/runtime'
import { getProviderConnectionIdentity } from './providers'
import { buildProjectContextSystemAppendSync } from './agent/context-loader'
import type { AnthropicMessagesTarget } from './provider/anthropicMessagesTarget'
import { getSettings } from './settings'
import { resolveNativeSessionTarget, nativeModelProtocol, nativeModelErrorSubtype } from './model/native-session-target'
import { nativeSessionRecoveryContext, assertNativeSessionRecoveryTarget } from './model/native-recovery-session'
import { nativeHttpRefusalEvidence } from './model/native-http-refusal'
import { decisionAfterFailover } from './model/session-routing'
import { nativeTurnRejection } from './model/native-turn-rejection'
import { emitNativeUserMessage } from './native-user-message'
import { listHistory } from './history'
import { normalizeStableMessagePayload, type StableMessagePayload } from './stable-message-payload'
import {
  isModelAttemptOperationError, isModelAttemptPersistenceError, unwrapModelAttemptOperationError
} from './task/model-attempt-runtime'
import { runHasUnresolvedEffects } from './task/effect-runtime'
import { taskStrategySystemAppend, updateTaskStrategyMeta } from './task/task-strategy'
import { buildWorkflowStageHandoffPrompt } from './task/workflow-stage-handoff'
import { INLINE_VISUALIZATION_PROMPT } from '../shared/inline-visualization'
import { buildSessionRequirementContext } from './task/session-requirement-context'
import { nativeRecoveryHandoffPrompt } from './task/native-recovery-handoff'
import { sessionModelHandoffPrompt } from './agent/session-model-handoff'
import { buildUserRulesSystemAppendSync } from './user-rules'
import {
  assertAttemptConnection, assertOutboundContextAllowed,
  appendOutboundContextItems,
  OutboundContextPolicyError,
  prepareOutboundContext
} from './project-workspace/outbound-context-policy'
import { effectiveSessionModel } from './provider/engine-provider-utils'
import { estimateModelAttemptCostUsd } from './provider/modelAttemptCost'
import { buildProviderNeutralContextDigest } from './task/provider-neutral-context'
import { redactProviderCredentials } from './providerCredentialRuntime'
import { providerCredentialScopeForSession } from './providerRuntimeAuth'
import { dispatchNativeCredentialRequest } from './model/native-credential-dispatch'
import { ModelRouteError } from './model/model-route-error'
import { assertDigitalWorkerProviderDispatchAllowed } from './digital-worker/session-action-policy'
import { TranscriptWriter } from './transcript'
import {
  finishChatRevision,
  providerChatCheckpointId,
  restoreProviderChatCheckpoint
} from './provider-chat-checkpoint'
import {
  createAnthropicRecoveryState,
  isAnthropicRecoveryEnabled,
  recoverAnthropicTarget,
  rememberAnthropicRecoveryTarget
} from './provider/anthropicRecovery'
import { AUTO_MODEL } from '../shared/types'
import type { Engine, EngineEmit } from './engine'
import type {
  AgentEvent,
  CheckpointRestoreMode,
  CheckpointRestoreResult,
  ContextOverflow,
  OutboundContextManifest,
  PermissionModeId,
  PermissionRequestInfo,
  SendMessagePayload,
  SessionMeta,
  TranscriptEntry,
  UserMessageAttachmentView,
  UsageTotals
} from '../shared/types'
const DEFAULT_MAX_TOKENS = 8192
const MAX_MESSAGES_REQUESTS_PER_TURN = 40
/** Anthropic tool declarations derive from the shared native coding-tool source. */
export const ANTHROPIC_CODING_TOOLS: AnthropicMessagesTool[] = OPENAI_CODING_TOOLS.map((tool) => ({
  name: tool.function.name,
  description: tool.function.description,
  input_schema: tool.function.parameters as AnthropicMessagesToolInputSchema
}))
interface AnthropicAttemptLineage {
  requestId: string
  failoverFromAttemptId: string
  routeReason: string
}
interface AnthropicMessageResponse {
  offered: ReadonlySet<string>
  result: AnthropicMessagesResult
  target: AnthropicMessagesTarget
}

interface AnthropicRecoveryTarget {
  target: AnthropicMessagesTarget
  routeReason: string
}

/** Native Anthropic Messages engine registered under the distinct `anthropic` kind. */
export class AnthropicEngine implements Engine {
  readonly meta: SessionMeta
  private readonly transcript: TranscriptWriter
  private readonly emitRaw: (event: AgentEvent) => void
  private readonly dependencies: AnthropicEngineDependencies
  private readonly nativeToolRuntime: NativeToolRuntime
  private readonly historyImageResolver: AnthropicImageResolver
  private abort: AbortController | null = null
  private activeTurn: Promise<void> | null = null
  private activeOutboundContext?: OutboundContextManifest
  private turnHasIdeContext = false
  private disposePromise: Promise<void> | null = null
  private disposed = false
  private turnStartedAt = 0
  private activeMessageId?: string
  private turnRevisionEligible = false
  private rollbackRevision?: () => boolean
  private turnHadToolEvents = false
  private assistantText = ''
  private thinkingText = ''
  private turnUsage: UsageTotals | undefined
  private history: AnthropicMessagesMessage[] = []
  private resolvedModel?: string
  private recoveryState = createAnthropicRecoveryState()
  private recoveryExhaustedEmitted = false
  private forkBoundaryPending = false

  constructor(
    meta: SessionMeta,
    emit: EngineEmit,
    resumeSdkSessionId?: string,
    initialEventSeq = 0,
    dependencies: Partial<AnthropicEngineDependencies> = {}
  ) {
    this.meta = meta
    this.resolvedModel = meta.modelRoutingDecision?.providerId === meta.providerId ? meta.modelRoutingDecision.model : undefined
    this.transcript = new TranscriptWriter(resumeSdkSessionId, initialEventSeq)
    if (!resumeSdkSessionId && meta.conversationForkSourceSdkSessionId) {
      this.transcript.seedFrom(meta.conversationForkSourceSdkSessionId, meta.conversationForkCheckpointId)
      this.forkBoundaryPending = true
    }
    this.emitRaw = (event) => {
      const entry = this.transcript.nextEntry(event)
      emit(entry.event, entry.seq, entry)
    }
    this.dependencies = createAnthropicEngineDependencies(meta, dependencies)
    this.nativeToolRuntime = new NativeToolRuntime(this.meta, (event) => this.emit(event))
    const sourceSessionId = meta.conversationForkSourceSdkSessionId
      ? listHistory().find((entry) => entry.sdkSessionId === meta.conversationForkSourceSdkSessionId)?.id
      : undefined
    this.historyImageResolver = dependencies.resolveImageAttachment ?? ((reference: UserMessageAttachmentView) =>
      imageAttachmentRefToContentBlock(
        reference,
        sessionImageAttachmentsRoot(app.getPath('userData'), sourceSessionId ?? meta.id)
      ) as AnthropicMessagesContentBlock
    )
    this.history = rebuildSessionAnthropicHistory(meta, this.transcript.readAll(), this.historyImageResolver)
    if (resumeSdkSessionId && meta.runtimeContinuation?.state !== 'prepared') {
      this.meta.sdkSessionId = resumeSdkSessionId
      this.emit({ kind: 'init', sdkSessionId: resumeSdkSessionId, model: effectiveSessionModel(this.meta, this.resolvedModel) })
    }
  }

  async start(): Promise<void> {
    if (this.disposed) return
    this.setStatus('starting')
    try {
      const target = resolveNativeSessionTarget({ meta: this.meta, dependencies: this.dependencies, emit: (event) => this.emit(event) })
      this.resolvedModel = target.model
      if (!this.meta.sdkSessionId) {
        this.meta.sdkSessionId = `${this.dependencies.sessionIdPrefix}-${randomUUID()}`
        this.emit({ kind: 'init', sdkSessionId: this.meta.sdkSessionId, model: target.model })
      }
      if (this.forkBoundaryPending) {
        this.forkBoundaryPending = false
        this.emit({
          kind: 'hook-event',
          event: 'conversation-forked',
          detail: '已从本地会话账本创建独立会话；未复用来源 Provider 的服务端上下文。'
        })
      }
      this.setStatus('idle')
    } catch (error) {
      this.setStatus('error', anthropicErrorText(error))
    }
  }

  send(input: string | SendMessagePayload): boolean {
    return this.startMessage(input)
  }

  sendRevision(input: SendMessagePayload, checkpointId: string): CheckpointRestoreResult {
    const revision: { checkpointId: string; result?: CheckpointRestoreResult } = { checkpointId }
    if (this.startMessage(input, revision) && revision.result?.applied) return revision.result
    return revision.result ?? { mode: 'chat', checkpointId, canRewind: false, applied: false,
      error: this.meta.lastError || '消息未被接受，已保留原对话。' }
  }

  private startMessage(input: string | SendMessagePayload,
    revision?: { checkpointId: string; result?: CheckpointRestoreResult }): boolean {
    if (this.disposed) return false
    if (this.abort) {
      this.rejectSend('上一轮仍在运行,请等待完成或中断后再发送。')
      return false
    }
    const payload = normalizeStableMessagePayload(input)
    if (revision && (payload.images.length || payload.documents.length)) return false
    if (!payload.text && payload.images.length === 0 && payload.documents.length === 0) return false
    const messageId = payload.messageId || randomUUID()
    this.activeMessageId = messageId
    this.turnRevisionEligible = payload.images.length === 0 && payload.documents.length === 0
    this.turnHadToolEvents = false
    this.dependencies.modelAttempts.startTurn(messageId)
    try {
      durableImageReferences(payload.images)
    } catch (error) {
      this.rejectSend(anthropicErrorText(error))
      this.activeMessageId = undefined
      return false
    }
    if (revision) {
      const rollback = this.transcript.captureChatRevision(revision.checkpointId, messageId)
      revision.result = this.applyCheckpoint(revision.checkpointId, 'chat', false, messageId)
      if (!revision.result.applied) {
        this.activeMessageId = undefined
        return false
      }
      this.rollbackRevision = rollback
    }
    this.assistantText = ''
    this.thinkingText = ''
    this.turnUsage = undefined
    this.turnStartedAt = Date.now()
    this.recoveryExhaustedEmitted = false
    const controller = new AbortController()
    this.abort = controller
    this.nativeToolRuntime.beginFileTurn(payload.text,()=>this.transcript.readAll())
    emitNativeUserMessage({ meta: this.meta, payload, messageId, localOnly: this.nativeToolRuntime.needsUserChoice(), emit: (event) => this.emit(event) })
    this.setStatus('running')
    const turn = this.runTurn(payload, controller)
    this.activeTurn = turn
    void turn.finally(() => {
      if (this.activeTurn === turn) this.activeTurn = null
    })
    return true
  }

  rejectSend(message: string): void {
    this.setStatus(this.abort ? 'running' : 'error', message)
  }

  async interrupt(): Promise<void> {
    this.nativeToolRuntime.rejectAllPending('已中断')
    const activeTurn = this.activeTurn
    this.abort?.abort()
    if (!activeTurn) return
    await activeTurn.catch(() => undefined)
  }

  respondPermission(requestId: string, allow: boolean, message?: string): void {
    this.nativeToolRuntime.respondPermission(requestId, allow, message)
  }

  invalidateRevokedPermissions(revokedRevision: number): void {
    this.nativeToolRuntime.invalidateRevokedPermissions(revokedRevision)
  }

  pendingPermissions(): PermissionRequestInfo[] {
    return this.nativeToolRuntime.pendingPermissions()
  }

  getTranscript(): TranscriptEntry[] {
    return this.transcript.read()
  }

  async restoreCheckpoint(
    messageId: string,
    mode: CheckpointRestoreMode,
    dryRun: boolean
  ): Promise<CheckpointRestoreResult> {
    return this.applyCheckpoint(messageId, mode, dryRun)
  }

  private applyCheckpoint(messageId: string, mode: CheckpointRestoreMode, dryRun: boolean, replacementId?: string): CheckpointRestoreResult {
    if (this.abort) {
      return { mode, checkpointId: messageId, canRewind: false, applied: false, error: '会话仍在运行' }
    }
    let previousHead: string | undefined
    const result = restoreProviderChatCheckpoint(this.transcript, messageId, mode, dryRun, (entries, head) => {
      previousHead = head
      this.history = rebuildSessionAnthropicHistory(this.meta, entries, this.historyImageResolver)
    })
    if (result.applied) {
      this.emit({
        kind: 'checkpoint-restore',
        messageId,
        ...(replacementId && previousHead ? {
          pendingRevision: { sessionId: this.meta.id, messageId: replacementId, previousHead }
        } : {}),
        mode: 'chat',
        filesChanged: [],
        chatRemovedEntries: result.chatRemovedEntries,
        note: '已恢复到所选消息之前的聊天状态'
      })
    }
    return result
  }

  emitSyntheticEvent(event: AgentEvent): void {
    if (!this.disposed) this.emit(event)
  }

  async setPermissionMode(mode: PermissionModeId): Promise<void> {
    if (mode !== this.meta.permissionMode) this.nativeToolRuntime.rejectAllPending('权限模式已变更，原审批已作废', 'authorization-lost')
    this.meta.permissionMode = mode
    this.emit({ kind: 'meta', meta: { ...this.meta } })
  }

  async setTaskStrategy(strategy: SessionMeta['taskStrategy']): Promise<void> {
    this.nativeToolRuntime.rejectAllPending('任务策略已切换，原审批已作废', 'authorization-lost')
    updateTaskStrategyMeta(this.meta, strategy, (meta) => this.emit({ kind: 'meta', meta }))
  }

  async setModel(model: string, providerId?: string): Promise<void> {
    if (providerId !== undefined) this.meta.providerId = providerId
    this.meta.routingScope = model === AUTO_MODEL ? (this.meta.routingScope === 'global' ? 'global' : 'provider') : 'fixed'
    this.meta.model = model
    this.resolvedModel = model && model !== AUTO_MODEL ? model : undefined
    this.meta.modelRoutingDecision = undefined
    this.emit({ kind: 'meta', meta: { ...this.meta } })
  }

  rename(title: string): void {
    const value = title.trim()
    if (!value) return
    this.meta.title = value.slice(0, 60)
    this.emit({ kind: 'meta', meta: { ...this.meta } })
  }

  dispose(): Promise<void> {
    if (this.disposePromise) return this.disposePromise
    this.disposePromise = this.disposeAndWait()
    return this.disposePromise
  }

  async retireForContinuation(): Promise<void> {
    if (this.abort || this.pendingPermissions().length) throw new Error('执行中引擎不能交接')
    await this.activeTurn
    this.disposed = true
  }

  private async runTurn(payload: StableMessagePayload, controller: AbortController): Promise<void> {
    try {
      controller.signal.throwIfAborted()
      if (this.nativeToolRuntime.needsUserChoice()) {
        const { text, refs } = localDecisionReview(this.transcript.readAll(), this.activeMessageId, payload.text)
        this.emit({ kind:'hook-event', event:'decision-pending-local', detail:refs.map(seq=>'#'+seq).join(' ') || 'unavailable' })
        this.emit({kind:'assistant-message',localOnly:true,blocks:[{type:'text',text}]})
        this.finishTurn(false)
        return
      }
      const target = resolveNativeSessionTarget({ meta: this.meta, dependencies: this.dependencies, emit: (event) => this.emit(event), payload })
      controller.signal.throwIfAborted()
      // Auto-routing may have selected a different provider than the one
      // saved on the session. Only the admitted target has been tried.
      this.recoveryState = createAnthropicRecoveryState(target.providerId)
      rememberAnthropicRecoveryTarget(this.recoveryState, target)
      this.resolvedModel = target.model
      const desktop = desktopRequest(this.meta.id)
      if (desktop) {
        const outbound = await prepareOutboundContext({
          meta:this.meta, rootDir:app.getPath('userData'), payload, providerId:target.providerId,
          model:target.model, additionalItems:[desktop.item]
        })
        this.activeOutboundContext = outbound.manifest
        this.turnHasIdeContext = false
        const content = buildAnthropicUserContent({ ...payload, text:desktop.prompt }, this.dependencies.resolveImageAttachment)
        await this.runMessagesLoop(target, content, controller)
        return
      }
      const layered = await augmentNativePayloadWithLayeredMemory(payload, this.meta, app.getPath('userData'))
      const layeredPayload = layered.payload
      const handoff = await buildWorkflowStageHandoffPrompt(this.meta, app.getPath('userData'))
        .catch((error) => {
          console.error('[caogen] workflow stage handoff retrieval failed:', error)
          return ''
        })
      const modelHandoff = sessionModelHandoffPrompt(this.meta.modelChange?.handoff, this.meta, this.transcript.readAll())
      const requirements = await buildSessionRequirementContext(this.meta, app.getPath('userData'))
      const handoffContext = [modelHandoff, handoff, requirements].filter(Boolean).join('\n\n')
      const outbound = await prepareOutboundContext({
        meta: this.meta,
        rootDir: app.getPath('userData'),
        payload: layeredPayload,
        providerId: target.providerId,
        model: target.model,
        additionalItems: [...anthropicAdditionalContextItems(
          handoffContext,
          this.history.length > 0,
          layered.hasMemoryContext
        ), ...runtimeContinuationContextItems(this.meta, this.transcript.readAll())]
      })
      this.activeOutboundContext = outbound.manifest
      this.turnHasIdeContext = Boolean(layered.hasIdeContext)
      const projectResources = outbound.resourceContext.prompt
      const documentPrompt = documentAttachmentsToPrompt(
        payload.documents,
        sessionImageAttachmentsRoot(app.getPath('userData'), this.meta.id)
      )
      const compose = (text: string) => handoffContext || projectResources || documentPrompt
        ? [projectResources, handoffContext, documentPrompt, '## Current User Request', text].filter(Boolean).join('\n\n')
        : text
      const userContent = buildAnthropicUserContent({ ...layeredPayload, text: compose(layeredPayload.text) },
        this.dependencies.resolveImageAttachment)
      const retained = layered.historyText === undefined ? undefined : compose(layered.historyText)
      await this.runMessagesLoop(target, userContent, controller, retained)
    } catch (error) {
      this.finishTurnError(error, controller)
    } finally {
      if (this.abort === controller) this.abort = null
    }
  }

  private async runMessagesLoop(
    target: AnthropicMessagesTarget,
    userContent: AnthropicMessagesContentBlock[],
    controller: AbortController,
    historyText?: string
  ): Promise<void> {
    const turnMessages: AnthropicMessagesMessage[] = [{ role: 'user', content: userContent }]
    // Keep the original image blocks and the complete tool exchange. Only the
    // current request may carry the memory retrieved for this turn.
    const retained: AnthropicMessagesContentBlock[] | undefined = historyText === undefined ? undefined : [
      ...(historyText ? [{ type: 'text' as const, text: historyText }] : []),
      ...userContent.filter(block => block.type !== 'text')
    ]
    let activeTarget = target
    for (let requestIndex = 0; requestIndex < MAX_MESSAGES_REQUESTS_PER_TURN; requestIndex += 1) {
      if (controller.signal.aborted) throw new Error('已中断')
      const response = await this.requestMessage(activeTarget, turnMessages, controller)
      controller.signal.throwIfAborted()
      activeTarget = response.target
      const finished = await this.handleMessageResult(
        response.result,
        response.target,
        response.offered,
        requestIndex,
        turnMessages,
        controller,
        retained
      )
      if (finished) return
    }
    this.finishTurn(true, 'Anthropic Messages 工具循环异常退出', 'tool-loop-limit')
  }

  private async requestMessage(
    target: AnthropicMessagesTarget,
    turnMessages: AnthropicMessagesMessage[],
    controller: AbortController
  ): Promise<AnthropicMessageResponse> {
    const textOffset = this.assistantText.length
    const thinkingOffset = this.thinkingText.length
    let activeTarget = target
    let lineage: AnthropicAttemptLineage | undefined
    while (true) {
      controller.signal.throwIfAborted()
      const admission = {}
      if (!this.dependencies.acquireProviderRequest(activeTarget.providerId, undefined, admission)) {
        const recovery = this.recoverTarget(activeTarget, 'Provider circuit is open')
        if (!recovery) throw new Error('Provider circuit is open')
        activeTarget = recovery.target
        lineage = undefined
        continue
      }
      const attemptStartedAt = Date.now()
      try {
        const {result,offered} = await this.executeMessageAttempt(
          activeTarget,
          turnMessages,
          controller,
          lineage,
          admission
        )
        // A provider may finish after cancellation. Account for reported
        // usage once, but never append a late answer or dispatch its tools.
        this.recordUsage(result)
        controller.signal.throwIfAborted()
        this.recordAttemptSuccess(activeTarget, Date.now() - attemptStartedAt, admission)
        this.appendUnstreamedResult(result, textOffset, thinkingOffset)
        return { result, offered, target: activeTarget }
      } catch (error) {
        if (controller.signal.aborted || !isModelAttemptOperationError(error)) {
          this.dependencies.releaseProviderRequest(activeTarget.providerId, admission)
          throw error
        }
        const operationError = error.operationError
        const failureText = anthropicErrorText(operationError)
        this.dependencies.recordFailure(
          activeTarget.providerId,
          redactProviderCredentials(failureText),
          admission
        )
        if (!this.logicalRequestCanReplay(controller, textOffset, thinkingOffset)) throw error
        const recovery = this.recoverTarget(activeTarget, failureText, nativeHttpRefusalEvidence(operationError)?.outcome)
        if (!recovery) throw error
        lineage = {
          requestId: error.requestId,
          failoverFromAttemptId: error.attemptId,
          routeReason: recovery.routeReason
        }
        activeTarget = recovery.target
      }
    }
  }

  private async executeMessageAttempt(
    target: AnthropicMessagesTarget,
    turnMessages: AnthropicMessagesMessage[],
    controller: AbortController,
    lineage?: AnthropicAttemptLineage,
    admission?: object
  ): Promise<Pick<AnthropicMessageResponse,'result'|'offered'>> {
    // Refresh each request, including tool-loop successors after a successful failover.
    const recoveryHandoff = await nativeRecoveryHandoffPrompt(
      this.meta,
      this.dependencies.getRun(this.meta.id),
      app.getPath('userData')
    )
    controller.signal.throwIfAborted()
    if (recoveryHandoff) {
      if (!this.activeOutboundContext) throw new Error('模型恢复缺少外发上下文清单')
      const items = anthropicAdditionalContextItems(recoveryHandoff, false).map(item => ({ ...item, id: 'context:model-recovery', label: 'Persisted model recovery evidence' }))
      this.activeOutboundContext = appendOutboundContextItems(this.activeOutboundContext, items)
    }
    const scopedTools = desktopTools(this.meta.id)
    const projectContext = scopedTools ? '' : [buildUserRulesSystemAppendSync(), buildProjectContextSystemAppendSync(this.meta.sourceCwd ?? this.meta.cwd)].filter(Boolean).join('\n\n')
    const first = turnMessages.find(message=>message.role==='user')?.content
    const instruction = Array.isArray(first) ? first.map(part=>part.type==='text'?part.text:'').join(' ') : String(first??'')
    const selectRead = turnMessages.length===1 && this.nativeToolRuntime.selectingSource() && !this.meta.runtimeContinuation
    const fileTools = scopedTools ? undefined : scopedFileTools(this.dependencies.getSettings(),this.meta,OPENAI_CODING_TOOLS,instruction,this.nativeToolRuntime.hasReadCsv(),this.nativeToolRuntime.pendingSourcePages(),this.nativeToolRuntime.hasRepeatedCode(),this.nativeToolRuntime.pendingReview(),this.nativeToolRuntime.decisionCounts())
    const offeredTools = scopedTools ?? fileTools
    const choiceTools = this.nativeToolRuntime.choiceTools(offeredTools ?? OPENAI_CODING_TOOLS)
    const full = this.dependencies.applyRuntimeToRequest({
      model: target.model,
      maxTokens: DEFAULT_MAX_TOKENS,
      system: scopedTools ? taskStrategySystemAppend(this.meta.taskStrategy, DESKTOP_SYSTEM)
        : [taskStrategySystemAppend(this.meta.taskStrategy, projectContext, preparationPermissionSystemPrompt(this.meta, app.getPath('userData')), taskExecutionAuthoritySystemPrompt(this.meta, app.getPath('userData'))), fileTools ? this.nativeToolRuntime.rereadInstructions() ?? SCOPED_FILE_INSTRUCTIONS : INLINE_VISUALIZATION_PROMPT, recoveryHandoff].filter(Boolean).join('\n\n'),
      messages: selectRead ? [...turnMessages] : [...this.history, ...turnMessages],
      tools: choiceTools === OPENAI_CODING_TOOLS && !offeredTools ? ANTHROPIC_CODING_TOOLS : choiceTools.map(({function: fn}) => ({
        name: fn.name, description: fn.description, input_schema: fn.parameters as AnthropicMessagesToolInputSchema
      })),
      extraBody: target.credentialProvider.advancedConfig?.request?.body
    }, target.credentialProvider.advancedConfig?.runtime)
    const limit = contextLimit(target.model, target.credentialProvider.advancedConfig?.modelProfiles)
    const request = !scopedTools && fileTools && limit.declared
      ? fitMessageTools(full, instruction, limit.windowTokens, value=>this.dependencies.buildWireBody(value))
      : full
    const offered = new Set(request.tools?.map(tool=>tool.name))
    if (request!==full) {
      const count = offered.size + '/' + full.tools!.length
      this.emit({ kind:'hook-event', event:'provider-adapter', detail:getSettings().language==='zh'
        ? '保留完整对话和输出上限，本轮提供 '+count+' 个文件工具。'
        : 'Full history and output limit retained. File tools offered this turn: '+count+'.' })
    }
    rememberAnthropicRecoveryTarget(this.recoveryState, target)
    if (target.keyId) this.dependencies.markProviderKeyUsed(target.providerId, target.keyId, undefined, admission)
    const body = boundedSideChatBody(this.meta,
      boundedCouncilBody(this.meta, this.dependencies.buildWireBody(request), target.providerId, target.model, 'anthropic.messages'),
      app.getPath('userData')) as Record<string, unknown>
    if (this.activeOutboundContext) {
      this.activeOutboundContext = withNativeRequestSources(this.activeOutboundContext, {
        phase: 'turn', instructions: Boolean(request.system), editor: this.turnHasIdeContext,
        history: !selectRead && this.history.length > 0 ? 'inline' : 'none',
        toolResults: request.messages.some(message => Array.isArray(message.content) &&
          message.content.some(block => block.type === 'tool_result'))
      })
    }
    const assertPhysicalRequestAllowed = async (endpoint = target.endpoint): Promise<void> => {
      await assertPersistedSessionExecutionAllowed(this.meta, app.getPath('userData'))
      // The SDK may issue more than one physical request during a single
      // Messages attempt. Re-run the canonical route and outbound policy gate
      // for every such request, rather than relying only on the outer attempt
      // preflight.
      assertNativeSessionRecoveryTarget(this.meta, target, this.dependencies.listProviders(), this.dependencies.getSettings())
      assertDesktopDestination(this.meta, target.providerId, target.model, () => getProviderConnectionIdentity(target.providerId), endpoint)
      await assertDigitalWorkerProviderDispatchAllowed(this.meta, app.getPath('userData'), {
        providerId: target.providerId,
        model: target.model,
        protocol: nativeModelProtocol(this.dependencies.recoveryEngineKind)
      })
      const manifest = this.activeOutboundContext
      if (!manifest) {
        throw new OutboundContextPolicyError(
          'OUTBOUND_CONTEXT_STALE',
          '模型请求缺少外发上下文清单，已阻止发送'
        )
      }
      await assertOutboundContextAllowed({
        manifest,
        rootDir: app.getPath('userData'),
        providerId: target.providerId,
        model: target.model,
        endpoint,
        engine: this.meta.engine
      })
    }
    let receiving = false
    const current = () => receiving && !this.disposed && !controller.signal.aborted
    const stream: typeof this.dependencies.streamMessage = async input => {
      receiving = true
      try {
        return await this.dependencies.streamMessage(input)
      } finally {
        // SDK callbacks can outlive an attempt even within the same turn.
        receiving = false
      }
    }
    const result = await this.dependencies.modelAttempts.execute({
      run: this.dependencies.getRun(this.meta.id),
      providerId: target.providerId,
      model: target.model,
      routeReason: this.meta.modelRoutingDecision?.selectionReason,
      endpoint: target.endpoint,
      method: 'POST',
      body, budgetScope: nativeRequestBudgetInput({ meta: this.meta, providerId: target.providerId, model: target.model, body }),
      canonicalContextDigest: buildProviderNeutralContextDigest({
        entries: this.transcript.readAll(),
        outboundContext: this.activeOutboundContext,
        artifactContinuationDigest: this.meta.modelChange?.handoff.artifactContinuationDigest
      }),
      signal: controller.signal,
      auth: { keyId: target.keyId, keyLabel: target.keyLabel },
      estimateCost: (usage) => estimateModelAttemptCostUsd({
        providerId: target.providerId,
        model: target.model,
        protocol: nativeModelProtocol(this.dependencies.recoveryEngineKind)
      }, usage),
      preflight: async () => {
        await assertPhysicalRequestAllowed()
      },
      ...(lineage ?? {}),
      operation: (operationId, beforeTransport, prepare) => stream({
        endpoint: target.endpoint,
        headers: target.headers,
        timeouts: target.timeouts,
        request,
        signal: controller.signal,
        onText: (text) => { if (current()) this.appendText(text) },
        onThinking: (text) => { if (current()) this.appendThinking(text) },
        fetch: async (url, init = {}) => {
          // Retired SDK listeners must not re-enter a settled attempt.
          if (!receiving) throw new DOMException('Inactive stream', 'AbortError')
          return dispatchNativeCredentialRequest(prepare, target, async send => {
            if (!current()) throw new DOMException('Inactive stream', 'AbortError')
            const endpoint = typeof url === 'string' ? url : 'url' in url ? url.url : url.toString()
            await assertPhysicalRequestAllowed(endpoint)
            const wire = boundedSideChatBody(this.meta,
              boundedCouncilBody(this.meta, init.body, target.providerId, target.model, 'anthropic.messages'), app.getPath('userData'))
            await claimCouncilPhysicalRequest(this.meta, endpoint)
            if (!receiving) throw new DOMException('Inactive stream', 'AbortError')
            const manifest = this.activeOutboundContext
            if (manifest) assertAttemptConnection(manifest, target.providerId)
            const scope = providerCredentialScopeForSession(this.meta, target.providerId, operationId)
            const selection = target.issueCredentialLease(scope)
            if (!selection.available || (target.credentialProvider.authMode !== 'none' && !selection.lease)) {
              throw new ModelRouteError('ROUTING_MANUAL_TARGET_UNAVAILABLE', selection.blockedReason ?? '当前连接凭据不可用，请重新确认连接。')
            }
            beforeTransport(wire)
            if (manifest) assertAttemptConnection(manifest, target.providerId)
            assertNativeSessionRecoveryTarget(this.meta, target, this.dependencies.listProviders(), this.dependencies.getSettings())
            assertDesktopDestination(this.meta, target.providerId, target.model, () => getProviderConnectionIdentity(target.providerId), endpoint)
            return send({
              onTransportResult: (status,elapsedMs) => recordOutboundResponse(
                event => this.emit(event), manifest, target.providerId, target.model, endpoint, wire, status, operationId, elapsedMs
              ),
              provider: target.credentialProvider,
              lease: selection.lease,
              scope,
              url: endpoint,
              init: { ...init, body: wire as RequestInit['body'], headers: target.headers }
            })
          })
        }
      })
    })
    return { result, offered }
  }

  private logicalRequestCanReplay(
    controller: AbortController,
    textOffset: number,
    thinkingOffset: number
  ): boolean {
    return !this.disposed &&
      !controller.signal.aborted &&
      this.assistantText.length === textOffset &&
      this.thinkingText.length === thinkingOffset &&
      !runHasUnresolvedEffects(this.dependencies.getRun(this.meta.id))
  }

  private recoverTarget(
    current: AnthropicMessagesTarget,
    failureText: string,
    nativeRetryReason?: 'rate_limited' | 'auth_failed'
  ): AnthropicRecoveryTarget | undefined {
    const failure = this.dependencies.classifyFailure(failureText)
    const settings = this.dependencies.getSettings()
    const providers = this.dependencies.listProviders()
    let recordedFailure = false
    const recovery = recoverAnthropicTarget({
      recovery: nativeSessionRecoveryContext(this.meta, settings),
      current,
      failure,
      settings,
      providers,
      meta: this.meta,
      outboundContext: this.activeOutboundContext,
      state: this.recoveryState,
      resolveTarget: this.dependencies.resolveTarget,
      canRotateProviderKey: this.dependencies.canRotateProviderKey,
      rotateProviderKey: input => {
        recordedFailure = true
        return this.dependencies.rotateProviderKey(input)
      },
      pickFailoverTarget: this.dependencies.pickFailoverTarget,
      pickProviderModelFailoverTarget: this.dependencies.pickProviderModelFailoverTarget,
      engineKind: this.dependencies.recoveryEngineKind
      ,nativeRetryReason
    })
    // Same-target retry deliberately retains the key. In every other case a
    // transport-proven refusal is recorded once, even if no retry is allowed.
    if (!recordedFailure && recovery?.event.kind !== 'hook-event' &&
        nativeRetryReason && current.keyId && current.credentialProvider?.connectionIdentity) {
      this.dependencies.rotateProviderKey({ providerId: current.providerId, failedKeyId: current.keyId,
        expectedConnection: current.credentialProvider.connectionIdentity, recordOnly: true,
        refusalOutcome: nativeRetryReason, reason: failure.label })
    }
    if (!recovery) {
      if (!this.recoveryExhaustedEmitted
        && isAnthropicRecoveryEnabled(current.providerId, settings.failoverEnabled, providers) && failure.switchable) {
        this.recoveryExhaustedEmitted = true
        this.emit({
          kind: 'provider-recovery-exhausted',
          engine: this.dependencies.recoveryEngineKind,
          providerId: current.providerId,
          providerName: current.providerName,
          model: current.model,
          reason: failure.label
        })
      }
      return undefined
    }
    this.resolvedModel = recovery.target.model
    if (recovery.metaChanged && this.meta.modelRoutingDecision) {
      const { providerId, providerName, model } = recovery.target
      this.meta.modelRoutingDecision = decisionAfterFailover(this.meta.modelRoutingDecision,
        { providerId, providerName, model }, recovery.routeReason)
    }
    this.emit(recovery.event)
    if (recovery.metaChanged) this.emit({ kind: 'meta', meta: { ...this.meta } })
    return { target: recovery.target, routeReason: recovery.routeReason }
  }

  private recordAttemptSuccess(target: AnthropicMessagesTarget, latencyMs: number, admission: object): void {
    if (target.keyId) this.dependencies.recordProviderKeySuccess(target.providerId, target.keyId, undefined, admission)
    this.dependencies.recordSuccess(target.providerId, latencyMs, admission)
  }

  private async handleMessageResult(
    result: AnthropicMessagesResult,
    target: AnthropicMessagesTarget,
    offered: ReadonlySet<string>,
    requestIndex: number,
    turnMessages: AnthropicMessagesMessage[],
    controller: AbortController,
    retained?: AnthropicMessagesContentBlock[]
  ): Promise<boolean> {
    const assistantContent = assistantHistoryContent(result, this.dependencies.requiresThinkingSignature(target))
    const toolUses = assistantContent.filter(
      (block): block is AnthropicMessagesToolUseBlock => block.type === 'tool_use'
    )
    if (assistantContent.length > 0) turnMessages.push({ role: 'assistant', content: assistantContent })
    if (toolUses.length === 0) return this.completeFinalResponse(result, turnMessages, retained)
    if (result.stopReason !== 'tool_use') return this.rejectInvalidToolResponse(result, toolUses)
    if (requestIndex === MAX_MESSAGES_REQUESTS_PER_TURN - 1) {
      return this.rejectToolLoopLimit(result, toolUses)
    }
    this.nativeToolRuntime.checkChoiceBatch(toolUses)
    if(this.meta.desktopAssistMode)this.nativeToolRuntime.checkDesktopBatch(toolUses,
      desktopTools(this.meta.id)?.map(t=>t.function.name)??[])
    const toolResults = await this.executeToolBatch(result, toolUses, offered, controller)
    if (!toolResults) return true
    turnMessages.push({ role: 'user', content: toolResults })
    return false
  }

  private completeFinalResponse(
    result: AnthropicMessagesResult,
    turnMessages: AnthropicMessagesMessage[],
    retained?: AnthropicMessagesContentBlock[]
  ): true {
    this.emitAssistantResult(result)
    const stopFailure = finalStopFailure(result.stopReason)
    if (stopFailure) {
      this.finishTurn(true, stopFailure.message, stopFailure.subtype)
      return true
    }
    const fileProblem = this.nativeToolRuntime.fileReplyProblem()
    if (fileProblem) {
      this.finishTurn(true, fileProblem, 'tool-error')
      return true
    }
    if (retained) turnMessages[0] = { role: 'user', content: retained }
    this.history.push(...turnMessages)
    this.finishTurn(false, result.text || undefined, result.stopReason)
    return true
  }

  private rejectInvalidToolResponse(
    result: AnthropicMessagesResult,
    toolUses: AnthropicMessagesToolUseBlock[]
  ): true {
    this.emitAssistantResult(result)
    this.emitSkippedToolResults(toolUses, 0, `未执行:异常 stop_reason ${result.stopReason || 'missing'}`)
    this.finishTurn(true, 'Anthropic 工具响应的 stop_reason 无效', 'protocol-stop')
    return true
  }

  private rejectToolLoopLimit(
    result: AnthropicMessagesResult,
    toolUses: AnthropicMessagesToolUseBlock[]
  ): true {
    this.emitAssistantResult(result)
    this.emitSkippedToolResults(toolUses, 0, '未执行:单轮 Messages 请求已达上限')
    this.finishTurn(
      true,
      `已达单轮 Messages 请求上限 ${MAX_MESSAGES_REQUESTS_PER_TURN} 次,未执行无法回灌结果的工具调用`,
      'tool-loop-limit'
    )
    return true
  }

  private async executeToolBatch(
    result: AnthropicMessagesResult,
    toolUses: AnthropicMessagesToolUseBlock[],
    offered: ReadonlySet<string>,
    controller: AbortController
  ): Promise<AnthropicMessagesContentBlock[] | undefined> {
    const toolResults: AnthropicMessagesContentBlock[] = []
    let emittedAssistantResult = false
    for (let toolIndex = 0; toolIndex < toolUses.length; toolIndex += 1) {
      const toolUse = toolUses[toolIndex]
      if (controller.signal.aborted) {
        if (!emittedAssistantResult) this.emitAssistantResult(result)
        this.emitSkippedToolResults(toolUses, toolIndex, '未执行:本轮已中断')
        throw new Error('已中断')
      }
      if (!offered.has(toolUse.name)) {
        this.nativeToolRuntime.noteRejectedFileCall()
        if (!emittedAssistantResult) {
          this.emitAssistantResult(result)
          emittedAssistantResult = true
        }
        const content = getSettings().language==='zh' ? '本轮未提供此工具，未执行。' : 'This tool was not offered. Nothing ran.'
        this.emit({ kind:'tool-result', toolUseId:toolUse.id, content, isError:true })
        toolResults.push({ type:'tool_result', tool_use_id:toolUse.id, content, is_error:true })
        continue
      }
      this.emit({ kind: 'tool-start', toolUseId: toolUse.id, name: toolUse.name })
      if (!emittedAssistantResult) {
        this.emitAssistantResult(result)
        emittedAssistantResult = true
      }
      const execution = await this.executeNativeTool(toolUse, toolUses, toolIndex, controller)
      if(this.meta.desktopAssistMode)this.nativeToolRuntime.endDesktopOnFailure(execution)
      if (this.effectIsUnresolved(execution)) {
        this.emitSkippedToolResults(toolUses, toolIndex + 1, '未执行:前序工具效果状态未知')
        this.finishTurn(
          true,
          `工具效果状态未知,需先完成对账:${toolUse.name}(${toolUse.id})`,
          'effect-unknown'
        )
        return undefined
      }
      if (controller.signal.aborted) {
        this.emitSkippedToolResults(toolUses, toolIndex + 1, '未执行:本轮已中断')
        throw new Error('已中断')
      }
      toolResults.push(anthropicToolResultBlock(toolUse, execution))
    }
    return toolResults
  }

  private async executeNativeTool(
    toolUse: AnthropicMessagesToolUseBlock,
    toolUses: AnthropicMessagesToolUseBlock[],
    toolIndex: number,
    controller: AbortController
  ): Promise<NativeToolExecutionResult> {
    try {
      const execution = await this.nativeToolRuntime.executeToolWithPermission(
        toolUse.name,
        toolUse.input,
        toolUse.id,
        controller.signal
      )
      this.emitToolResult(toolUse.id, execution)
      return execution
    } catch (error) {
      this.emit({
        kind: 'tool-result',
        toolUseId: toolUse.id,
        content: `工具运行时异常:${anthropicErrorText(error)}`,
        isError: true
      })
      this.emitSkippedToolResults(toolUses, toolIndex + 1, '未执行:前序工具运行时异常')
      throw error
    }
  }
  private emitToolResult(toolUseId: string, execution: NativeToolExecutionResult): void {
    this.emit({
      kind: 'tool-result',
      toolUseId,
      content: execution.output,
      isError: !execution.ok,
      ...(execution.exitCode === undefined ? {} : { exitCode: execution.exitCode }),
      ...(execution.commandTermination ? { commandTermination: execution.commandTermination } : {}),
      ...(execution.decisionText ? {decisionText:execution.decisionText} : {}),
      ...(execution.codeEdit ? { codeEdit: execution.codeEdit } : {}),
      permissionOutcome: execution.permissionOutcome,
      effectStatus: execution.effectStatus
    })
  }
  private effectIsUnresolved(execution: NativeToolExecutionResult): boolean {
    return execution.effectStatus === 'waiting_reconciliation' ||
      runHasUnresolvedEffects(this.dependencies.getRun(this.meta.id))
  }

  private finishTurnError(error: unknown, controller: AbortController): void {
    if(error instanceof ChoiceToolBlocked || error instanceof DesktopTurnStopped){
      this.finishTurn(true,error.message,error.subtype)
      return
    }
    const rejection = nativeTurnRejection(error, this.activeMessageId, this.turnHadToolEvents)
    if (rejection) {
      this.finishTurn(true, rejection.message, rejection.subtype, rejection.contextOverflow, rejection.cancelledAttemptId)
      return
    }
    if (isModelAttemptPersistenceError(error)) {
      const phase = error.phase === 'start' ? '启动' : '完成'
      this.finishTurn(
        true,
        redactProviderCredentials(`模型请求账本${phase}落盘失败:${error.message}`),
        'ledger-error'
      )
      return
    }
    if (controller.signal.aborted) {
      this.finishTurn(true, '已中断', 'interrupted')
      return
    }
    const operation = unwrapModelAttemptOperationError(error)
    const text = anthropicErrorText(operation)
    const provider = nativeHttpRefusalEvidence(operation)
      ? this.dependencies.listProviders().find(item => item.id === this.meta.providerId)
      : undefined
    const reason = provider?.credentialSelectable === false && provider.credentialRouteReason
    this.finishTurn(true, redactProviderCredentials(reason ? reason + '。\n' + text : text), nativeModelErrorSubtype(error))
  }

  private appendText(text: string): void {
    if (!text || this.disposed || this.abort?.signal.aborted) return
    if (this.nativeToolRuntime.unverifiedFileReply()) return
    this.assistantText += text
    if (!this.nativeToolRuntime.holdChoiceText()) this.emit({ kind: 'text-delta', text })
  }

  private appendThinking(text: string): void {
    if (!text || this.disposed || this.abort?.signal.aborted) return
    this.thinkingText += text
    this.emit({ kind: 'thinking-delta', text })
  }

  private appendUnstreamedResult(
    result: AnthropicMessagesResult,
    textOffset: number,
    thinkingOffset: number
  ): void {
    appendMissingSuffix(result.text, this.assistantText.slice(textOffset), (text) => this.appendText(text))
    appendMissingSuffix(
      result.thinking,
      this.thinkingText.slice(thinkingOffset),
      (text) => this.appendThinking(text)
    )
  }

  private recordUsage(result: AnthropicMessagesResult): void {
    if (result.reportedUsage === null) return
    const gemini = this.dependencies.recoveryEngineKind === 'gemini'
    this.turnUsage = aggregateAnthropicUsage(this.turnUsage,
      gemini ? { ...result, usage: splitCachedInput(result.usage, result.reportedUsage) } : result)
    this.meta.usage = this.turnUsage
    if (result.reportedUsage && result.reportedUsage.inputTokens === undefined) return
    // Gemini's prompt count already includes cached content. Anthropic separates those counters.
    this.meta.contextTokens = gemini
      ? result.usage.input : result.usage.input + result.usage.cacheRead + result.usage.cacheCreation
  }

  private emitSkippedToolResults(
    toolUses: AnthropicMessagesToolUseBlock[],
    startIndex: number,
    reason: string
  ): void {
    for (const toolUse of toolUses.slice(startIndex)) {
      this.emit({
        kind: 'tool-result',
        toolUseId: toolUse.id,
        content: reason,
        isError: true
      })
    }
  }

  private emitAssistantResult(result: AnthropicMessagesResult): void {
    const blocks = assistantEventBlocks(result).filter(block=>block.type!=='text' || !this.nativeToolRuntime.unverifiedFileReply())
    if (blocks.length > 0) this.emit({ kind: 'assistant-message', blocks })
  }

  private finishTurn(isError: boolean, resultText?: string, subtype = 'success', contextOverflow?: ContextOverflow, cancelledAttemptId?: string): void {
    if (this.disposed) return
    const revisionNotice = finishChatRevision(this.rollbackRevision, isError, this.activeMessageId, this.turnHadToolEvents,
      () => { this.history = rebuildSessionAnthropicHistory(this.meta, this.transcript.readAll(), this.historyImageResolver) }, event => this.emit(event))
    this.rollbackRevision = undefined
    if (revisionNotice) {
      this.turnRevisionEligible = false
      resultText = [revisionNotice, resultText].filter(Boolean).join(' ')
    }
    this.emit({
      kind: 'turn-result',
      ...this.nativeToolRuntime.turnReceipts(),
      ...(this.nativeToolRuntime.needsUserChoice() ? { localOnly:true } : {}),
      ...(subtype === 'routing-blocked' && !this.turnHadToolEvents ? { messageId: this.activeMessageId } : {}),
      ...(contextOverflow ? { contextOverflow } : {}),
      ...(cancelledAttemptId ? { cancelledAttemptId } : {}),
      subtype: isError ? subtype : 'success',
      isError,
      durationMs: this.turnStartedAt ? Date.now() - this.turnStartedAt : undefined,
      resultText: isError ? resultText : this.nativeToolRuntime.needsUserChoice() ? undefined : this.assistantText.trim() || resultText,
      usage: this.turnUsage
    })
    if (this.activeMessageId && this.turnRevisionEligible && !this.turnHadToolEvents) {
      this.emit({
        kind: 'checkpoint',
        ...(this.nativeToolRuntime.needsUserChoice() ? { localOnly:true } : {}),
        messageId: providerChatCheckpointId(this.activeMessageId),
        userMessageId: this.activeMessageId,
        scope: 'chat'
      })
    }
    this.activeMessageId = undefined
    this.turnRevisionEligible = false
    this.turnHadToolEvents = false
    if (isError && !(this.meta.desktopAssistMode && subtype==='cancelled')) this.setStatus('error', resultText)
    else this.setStatus('idle')
  }
  private emit(event: AgentEvent): void {
    if (event.kind === 'tool-start' || event.kind === 'tool-result' ||
        event.kind === 'permission-request' || event.kind === 'permission-resolved') {
      this.turnHadToolEvents = true
    }
    this.emitRaw(event)
  }

  private setStatus(status: SessionMeta['status'], error?: string): void {
    this.meta.status = status
    if (error) this.meta.lastError = error
    this.emit({ kind: 'status', status, error })
  }

  private async disposeAndWait(): Promise<void> {
    this.disposed = true
    this.nativeToolRuntime.rejectAllPending('会话已关闭')
    this.abort?.abort()
    const activeTurn = this.activeTurn
    if (activeTurn) await activeTurn.catch(() => undefined)
    this.abort = null
    this.setStatus('closed')
  }
}
