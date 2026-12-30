import { createHash } from 'node:crypto'
import type {
  OutboundContextItemView,
  OutboundContextManifest,
  OutboundContextReceiverView,
  ProviderView,
  SendMessagePayload,
  SessionMeta
} from '../../shared/types'
import { getProviderConnectionIdentity, listProviders } from '../providers'
import { documentAttachmentsToPrompt, readVerifiedImageAttachment, sessionImageAttachmentsRoot } from '../attachmentOps'
import { resolveProviderRuntimeTarget } from '../provider/providerRuntimeTarget'
import { getSettings } from '../settings'
import {
  buildProjectResourceContext,
  projectResourcePolicyDigest,
  type ProjectResourceContext
} from './resource-context'
import { openProjectWorkspaceStore } from './store'
import { frozenSideChatResourceContext } from '../side-chat/side-chat-policy'
import { desktopTools } from '../desktop-assist/runtime'
import { verifiedResourceDigest, type VerifiedProjectInput } from '../stable-message-payload'

export type OutboundContextPolicyErrorCode =
  | 'OUTBOUND_CONTEXT_DENIED'
  | 'OUTBOUND_CONTEXT_STALE'

export class OutboundContextPolicyError extends Error {
  readonly name = 'OutboundContextPolicyError'

  constructor(readonly code: OutboundContextPolicyErrorCode, message: string) {
    super(message)
  }
}

export interface PreparedOutboundContext {
  resourceContext: ProjectResourceContext
  manifest: OutboundContextManifest
}

interface PrepareOutboundContextInput {
  meta: Pick<SessionMeta, 'id' | 'projectId' | 'workspaceId' | 'providerId' | 'model' | 'engine' | 'routingScope'> & Partial<SessionMeta>
  rootDir: string
  payload: Pick<SendMessagePayload, 'text' | 'images' | 'documents'> & VerifiedProjectInput
  providerId?: string
  model?: string
  /** The DAG adapter has its own app binding. Native requests use the engine. */
  endpointAppId?: 'caogen'
  bindDraft?: boolean
  additionalItems?: OutboundContextItemView[]
  now?: number
}

async function readResources(meta: PrepareOutboundContextInput['meta'], rootDir: string, scoped: boolean): Promise<ProjectResourceContext> {
  if (scoped) return { prompt: '', items: [] }
  return await frozenSideChatResourceContext(meta as SessionMeta, rootDir) ?? await buildProjectResourceContext(meta, rootDir)
}

function resourceDigest(context: ProjectResourceContext): string {
  if (!context.projectId && !context.prompt && !context.items.length) return 'empty'
  // A side chat is a frozen snapshot, including its original retrieval time.
  const content = context.items.some(item => item.kind === 'conversation_context')
    ? context.promptDigest : context.sourceContentDigest ?? context.promptDigest
  return 'sha256:' + createHash('sha256').update(JSON.stringify([
    context.projectId, context.projectPolicyDigest, content, context.items
  ])).digest('hex')
}

/** Bind the queued draft to what the user previewed before starting a Run. */
export async function verifyOutboundDraft(
  meta: PrepareOutboundContextInput['meta'], rootDir: string, payload: SendMessagePayload
): Promise<string | undefined> {
  if (payload.outboundPreviewDigest === undefined) return
  const current = resourceDigest(await readResources(meta, rootDir, desktopTools(meta.id) !== undefined))
  assertOutboundDraftCurrent(meta, payload, current)
  return current
}

export async function prepareOutboundContext(
  input: PrepareOutboundContextInput
): Promise<PreparedOutboundContext> {
  const scoped = desktopTools(input.meta.id) !== undefined
  const resourceContext = await readResources(input.meta, input.rootDir, scoped)
  const verified = input.payload[verifiedResourceDigest]
  if (verified !== undefined && verified !== resourceDigest(resourceContext)) {
    throw new OutboundContextPolicyError('OUTBOUND_CONTEXT_STALE', '项目资料已变化，请重新核对外发内容后发送。')
  }
  // Resolve the receiver and the click binding from the same snapshot after
  // resource reads. Do not await a second lookup between these two decisions.
  const providerId = (input.providerId ?? input.meta.providerId)?.trim() ?? ''
  const provider = listProviders().find(candidate => candidate.id === providerId)
  const receiver = outboundReceiver(provider, providerId, input.model ?? input.meta.model, input.meta.engine, input.endpointAppId)
  const connectionDigest = connectionStamp(provider)
  const items = [
    ...messageContextItems(input.payload),
    ...resourceContext.items,
    ...(input.additionalItems ?? [])
  ]
  const evaluation = evaluateOutboundContextPolicy(items, receiver)
  const generatedAt = input.now ?? Date.now()
  const routingMayChangeReceiver = !scoped && (
    input.meta.routingScope === 'global' ||
    input.meta.routingScope === 'provider' ||
    getSettings().failoverEnabled)
  const body = {
    schemaVersion: 1 as const,
    generatedAt,
    sessionId: input.meta.id,
    ...(connectionDigest ? { connectionDigest } : {}),
    ...(input.bindDraft ? { outboundPreviewDigest: draftDigest(input.meta, input.payload, provider, connectionDigest, resourceDigest(resourceContext)) } : {}),
    ...(resourceContext.projectId ? { projectId: resourceContext.projectId } : {}),
    ...(resourceContext.projectRevision !== undefined
      ? { projectRevision: resourceContext.projectRevision }
      : {}),
    ...(resourceContext.projectPolicyDigest
      ? { projectPolicyDigest: resourceContext.projectPolicyDigest }
      : {}),
    ...(resourceContext.promptDigest
      ? { resourceContextDigest: resourceContext.promptDigest }
      : {}),
    receiver,
    dataClasses: [...new Set(items.filter((item) => item.decision === 'included').map((item) => item.dataClass))]
      .sort(),
    items,
    scopeCompleteness: 'partial' as const,
    blocked: evaluation.blockReasons.length > 0,
    blockReasons: evaluation.blockReasons,
    failoverAllowed: evaluation.failoverAllowed,
    routingMayChangeReceiver
  }
  return {
    resourceContext,
    manifest: {
      ...body,
      manifestDigest: digestManifestBody(body)
    }
  }
}

export async function previewOutboundContext(
  meta: PrepareOutboundContextInput['meta'],
  rootDir: string,
  payload: Pick<SendMessagePayload, 'text' | 'images' | 'documents'>
): Promise<OutboundContextManifest> {
  return (await prepareOutboundContext({ meta, rootDir, payload, bindDraft: true })).manifest
}

// Freeze the configured connection across the asynchronous policy checks.
// A route change to a different provider still requires its own routing and
// egress decision. Never derive this stamp from credential bytes.
function connectionStamp(provider: ProviderView | undefined): string | undefined {
  if (!provider) return
  const identity = getProviderConnectionIdentity(provider.id)
  if (!identity) return
  return 'sha256:' + createHash('sha256').update(JSON.stringify([
    provider.id, identity.generationId, identity.revision,
    provider.configuredKeyId, provider.authorization?.accountId, provider.engine, provider.openaiProtocol
  ])).digest('hex')
}

export function assertAttemptConnection(manifest: OutboundContextManifest, providerId: string): void {
  if (manifest.receiver.providerId !== providerId || !manifest.connectionDigest) return
  const provider = listProviders().find(entry => entry.id === providerId)
  if (connectionStamp(provider) !== manifest.connectionDigest) {
    throw new OutboundContextPolicyError('OUTBOUND_CONTEXT_STALE', '接收方连接或账户已变化，请重新核对后发送。')
  }
}

// Bind the selected route and the exact draft independently of generatedAt,
// dynamic resource retrieval times and engine-owned history. Only the digest
// crosses IPC. A match does not replace the per-attempt egress policy check.
function draftDigest(
  meta: PrepareOutboundContextInput['meta'], payload: PrepareOutboundContextInput['payload'],
  provider: ProviderView | undefined, connectionDigest: string | undefined, resources = 'empty'
): string {
  let target
  try {
    if (provider) target = resolveProviderRuntimeTarget(provider, { appId: provider.engine, model: meta.model })
  } catch {
    // Disabled bindings produce a blocked, unknown receiver in the preview.
  }
  const values = [
    meta.id, meta.createdAt, meta.projectId, meta.workspaceId, meta.providerId, meta.engine, meta.model,
    // A completed automatic turn may update the route decision while a follow-up
    // waits. Bind the selected policy and connection, not the last turn's result.
    meta.routingScope, meta.routingControl, meta.modelChange?.digest, connectionDigest,
    getSettings().failoverEnabled, provider?.engine, provider?.name, target,
    payload.text.trim(),
    (payload.images ?? []).map(item => [item.id, item.hash, item.mime, item.bytes]),
    (payload.documents ?? []).map(item => [item.id, item.hash, item.mime, item.bytes, item.name, item.dataClass]),
    ...(resources === 'empty' ? [] : [resources])
  ]
  return `sha256:${createHash('sha256').update(JSON.stringify(values)).digest('hex')}`
}

/** Check the click again inside the session queue, including queued follow-ups. */
export function assertOutboundDraftCurrent(meta: PrepareOutboundContextInput['meta'], payload: SendMessagePayload, resources?: string): void {
  if (payload.outboundPreviewDigest === undefined) return
  const provider = listProviders().find(item => item.id === meta.providerId?.trim())
  if (payload.outboundPreviewDigest !== draftDigest(meta, payload, provider, connectionStamp(provider), resources)) {
    throw new OutboundContextPolicyError('OUTBOUND_CONTEXT_STALE', '草稿、项目资料或接收方已变化，请重新核对后发送。')
  }
}

/** Fail before accepting the draft. Native serializers verify the bytes again when reading them. */
export function assertOutboundAttachmentsCurrent(sessionId: string, rootDir: string, payload: PrepareOutboundContextInput['payload']): void {
  if (!payload.images?.length && !payload.documents?.length) return
  if (payload.documents?.some(item => item.dataClass === 'S3')) {
    throw new OutboundContextPolicyError('OUTBOUND_CONTEXT_DENIED', '受限文档禁止外发，请移除后发送。')
  }
  try {
    const root = sessionImageAttachmentsRoot(rootDir, sessionId)
    for (const image of payload.images ?? []) readVerifiedImageAttachment(image, root)
    documentAttachmentsToPrompt(payload.documents ?? [], root)
  } catch {
    throw new OutboundContextPolicyError('OUTBOUND_CONTEXT_STALE', '附件已变化或无法读取，请移除后重新添加。')
  }
}

/** Revalidates the frozen resource policy immediately before a Provider attempt. */
export async function assertOutboundContextAllowed(input: {
  manifest: OutboundContextManifest
  rootDir: string
  providerId: string
  model: string
  engine?: SessionMeta['engine']
  endpointAppId?: 'caogen'
  /** Compare with the actual transport URL without retaining paths or queries. */
  endpoint?: string
}): Promise<void> {
  assertManifestDigest(input.manifest)
  await assertProjectPolicyIsCurrent(input.manifest, input.rootDir)
  const receiver = resolveOutboundContextReceiver(input.providerId, input.model, input.engine, input.endpointAppId)
  const sameProvider = receiver.providerId === input.manifest.receiver.providerId
  const sameOrigin = receiver.endpointOrigin === input.manifest.receiver.endpointOrigin
  if (!input.manifest.failoverAllowed && (!sameProvider || !sameOrigin)) {
    throw new OutboundContextPolicyError(
      'OUTBOUND_CONTEXT_DENIED',
      `外发策略已冻结接收方 ${input.manifest.receiver.providerName}，禁止自动切换到 ${receiver.providerName}`
    )
  }
  // A frozen recipient change remains a policy denial, even if its profile also changed.
  assertAttemptConnection(input.manifest, input.providerId)
  if ((sameProvider && !sameOrigin) || (input.endpoint !== undefined && endpointOrigin(input.endpoint) !== receiver.endpointOrigin)) {
    throw new OutboundContextPolicyError('OUTBOUND_CONTEXT_STALE', '实际接收地址与本轮确认的连接不一致，请重新核对连接后发送。')
  }
  const evaluation = evaluateOutboundContextPolicy(input.manifest.items, receiver)
  if (evaluation.blockReasons.length > 0) {
    throw new OutboundContextPolicyError(
      'OUTBOUND_CONTEXT_DENIED',
      `外发策略拒绝向 ${receiver.providerName} 发送上下文: ${evaluation.blockReasons.join('；')}`
    )
  }
}

/** Main-only additions. Keep existing resource and egress constraints. The
 * transport observations are integrity-protected separately from policy items. */
export function appendOutboundContextItems(
  manifest: OutboundContextManifest,
  additional: OutboundContextItemView[],
  requestSources?: OutboundContextManifest['requestSources']
): OutboundContextManifest {
  assertManifestDigest(manifest)
  const { manifestDigest: _previousDigest, ...prior } = manifest
  if (requestSources) prior.requestSources = requestSources
  if (!additional.length) return { ...prior, manifestDigest: digestManifestBody(prior) }
  for (const item of additional) {
    const prior = manifest.items.find(candidate => candidate.id === item.id)
    if (prior && (prior.kind !== item.kind || prior.dataClass !== item.dataClass || prior.egressPolicy !== item.egressPolicy || prior.decision !== item.decision)) {
      throw new OutboundContextPolicyError('OUTBOUND_CONTEXT_DENIED', '恢复上下文不得覆盖已有资料的外发限制')
    }
  }
  const replacementIds = new Set(additional.map(item => item.id))
  const items = [...manifest.items.filter(item => !replacementIds.has(item.id)), ...additional]
  const evaluation = evaluateOutboundContextPolicy(items, manifest.receiver)
  const body = { ...prior, items,
    dataClasses: [...new Set(items.filter(item => item.decision === 'included').map(item => item.dataClass))].sort(),
    blocked: evaluation.blockReasons.length > 0, blockReasons: evaluation.blockReasons,
    failoverAllowed: manifest.failoverAllowed && evaluation.failoverAllowed }
  return { ...body, manifestDigest: digestManifestBody(body) }
}

export function providerAllowedByOutboundContext(
  manifest: OutboundContextManifest | undefined,
  provider: ProviderView,
  model: string
): boolean {
  if (!manifest) return true
  if (provider.id === manifest.receiver.providerId && manifest.connectionDigest &&
    connectionStamp(provider) !== manifest.connectionDigest) return false
  const receiver = receiverFromProvider(provider, model)
  if (!manifest.failoverAllowed && provider.id !== manifest.receiver.providerId) return false
  if (provider.id === manifest.receiver.providerId && receiver.endpointOrigin !== manifest.receiver.endpointOrigin) return false
  return evaluateOutboundContextPolicy(manifest.items, receiver).blockReasons.length === 0
}

export function resolveOutboundContextReceiver(
  providerId: string | undefined,
  model: string | undefined,
  engine?: SessionMeta['engine'],
  endpointAppId?: 'caogen'
): OutboundContextReceiverView {
  const normalizedProviderId = providerId?.trim() ?? ''
  const provider = listProviders().find((candidate) => candidate.id === normalizedProviderId)
  return outboundReceiver(provider, normalizedProviderId, model, engine, endpointAppId)
}

function outboundReceiver(
  provider: ProviderView | undefined,
  normalizedProviderId: string,
  model?: string,
  engine?: SessionMeta['engine'],
  endpointAppId?: 'caogen'
): OutboundContextReceiverView {
  if (provider) return receiverFromProvider(provider, model ?? '', endpointAppId)
  return {
    providerId: normalizedProviderId || 'unknown',
    providerName: normalizedProviderId || 'Unknown Provider',
    engine: engine ?? 'unknown',
    model: model?.trim() || 'unknown',
    endpointOrigin: defaultEndpointOrigin(engine),
    locality: 'unknown'
  }
}

function receiverFromProvider(provider: ProviderView, model: string, endpointAppId?: 'caogen'): OutboundContextReceiverView {
  const endpointOrigin = endpointOriginForProvider(provider, model, endpointAppId)
  return {
    providerId: provider.id,
    providerName: provider.name,
    engine: provider.engine,
    model: model.trim() || 'unknown',
    endpointOrigin,
    locality: endpointLocality(endpointOrigin)
  }
}

function evaluateOutboundContextPolicy(
  items: readonly OutboundContextItemView[],
  receiver: OutboundContextReceiverView
): { blockReasons: string[]; failoverAllowed: boolean } {
  const included = items.filter((item) => item.decision === 'included')
  const blockReasons: string[] = []
  if (receiver.locality === 'unknown') blockReasons.push('Provider 接收方未知')
  const s3 = included.find((item) => item.dataClass === 'S3')
  if (s3) blockReasons.push(`${s3.label} 属于 S3，禁止进入 Provider 请求`)
  const denied = included.find(item => item.egressPolicy === 'deny')
  if (denied) blockReasons.push(`${denied.label} 禁止外发`)
  const localOnly = included.find((item) => item.egressPolicy === 'local_only')
  if (localOnly && receiver.locality !== 'local') {
    blockReasons.push(`${localOnly.label} 仅允许发送到本机回环 Provider`)
  }
  return {
    blockReasons: [...new Set(blockReasons)],
    failoverAllowed: !included.some((item) => item.egressPolicy === 'local_only')
  }
}

async function assertProjectPolicyIsCurrent(
  manifest: OutboundContextManifest,
  rootDir: string
): Promise<void> {
  if (!manifest.projectId) return
  const workspace = await (await openProjectWorkspaceStore(rootDir)).getWorkspace(manifest.projectId)
  if (!workspace || workspace.status !== 'active') {
    throw new OutboundContextPolicyError(
      'OUTBOUND_CONTEXT_STALE',
      '项目已不存在或不再处于活动状态，已阻止使用旧外发上下文'
    )
  }
  const digest = projectResourcePolicyDigest(workspace)
  if (
    workspace.revision !== manifest.projectRevision ||
    digest !== manifest.projectPolicyDigest
  ) {
    throw new OutboundContextPolicyError(
      'OUTBOUND_CONTEXT_STALE',
      '项目资源或外发策略已变化，已阻止使用旧外发上下文；请重新发送'
    )
  }
}

function assertManifestDigest(manifest: OutboundContextManifest): void {
  const { manifestDigest, ...body } = manifest
  if (digestManifestBody(body) !== manifestDigest) {
    throw new OutboundContextPolicyError(
      'OUTBOUND_CONTEXT_STALE',
      '外发上下文清单摘要不匹配，已阻止发送'
    )
  }
}

function messageContextItems(
  payload: Pick<SendMessagePayload, 'text' | 'images' | 'documents'>
): OutboundContextItemView[] {
  const items: OutboundContextItemView[] = []
  if (payload.text.trim()) {
    items.push({
      id: 'message:user-prompt',
      kind: 'user_prompt',
      label: 'User prompt',
      dataClass: 'S2',
      egressPolicy: 'allow',
      decision: 'included',
      bytes: Buffer.byteLength(payload.text, 'utf8'),
      digest: `sha256:${createHash('sha256').update(payload.text).digest('hex')}`
    })
  }
  for (const [index, image] of (payload.images ?? []).entries()) {
    items.push({
      id: `message:image:${image.id}`,
      kind: 'image_attachment',
      label: `Image attachment ${index + 1}`,
      dataClass: 'S2',
      egressPolicy: 'allow',
      decision: 'included',
      bytes: image.bytes,
      digest: image.hash ? `sha256:${image.hash}` : undefined
    })
  }
  for (const [index, document] of (payload.documents ?? []).entries()) {
    items.push({
      id: `message:document:${document.id}`,
      kind: 'document_attachment',
      label: `Document attachment ${index + 1}`,
      dataClass: document.dataClass,
      egressPolicy: document.dataClass === 'S3' ? 'deny' : 'allow',
      decision: 'included',
      bytes: document.bytes,
      digest: document.hash ? `sha256:${document.hash}` : undefined
    })
  }
  return items
}

function endpointOriginForProvider(provider: ProviderView, model: string, endpointAppId?: 'caogen'): string {
  try {
    const target = resolveProviderRuntimeTarget(provider, { appId: endpointAppId ?? provider.engine, model })
    return endpointOrigin(target.baseUrl.trim() || defaultEndpointOrigin(provider.engine))
  } catch {
    return 'unknown'
  }
}

function endpointOrigin(raw: string): string {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : 'unknown'
  } catch {
    return 'unknown'
  }
}

function defaultEndpointOrigin(engine: SessionMeta['engine'] | undefined): string {
  if (engine === 'anthropic') return 'https://api.anthropic.com'
  if (engine === 'gemini') return 'https://generativelanguage.googleapis.com'
  if (engine === 'openai') return 'https://api.openai.com'
  return 'unknown'
}

function endpointLocality(origin: string): OutboundContextReceiverView['locality'] {
  try {
    const hostname = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
      ? 'local'
      : 'remote'
  } catch {
    return 'unknown'
  }
}

function digestManifestBody(value: Omit<OutboundContextManifest, 'manifestDigest'>): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`
}
