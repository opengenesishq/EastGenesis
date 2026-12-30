import type { ProviderConnectionIdentity } from '../../shared/provider-connection-identity'
import { sessionRoutingControl, sessionRoutingIntent } from '../../shared/session-routing-control-types'
import type { ProviderView, SessionMeta, TaskPlanApprovalEvent, TaskPlanApprovalInput, TaskPlanVersion } from '../../shared/types'
import { resolveProviderRuntimeTarget } from '../provider/providerRuntimeTarget'
import { digest } from './workflow-ledger-canonical'

export interface TaskPlanConnections {
  list(): ProviderView[]
  identities(ids: readonly string[]): ReadonlyMap<string, ProviderConnectionIdentity>
}

const changed = '任务归属或模型接收方已变化。请撤销原批准，核对连接后重新审批。'

/** Store only the digest. Neither a credential nor the renderer supplies a connection identity. */
export function taskPlanRecipientDigest(meta: SessionMeta, version: TaskPlanVersion, connections?: TaskPlanConnections): string {
  const binding = version.binding
  if (binding.sessionId !== meta.id || binding.workspaceId !== meta.workspaceId ||
      binding.goalId !== meta.goalId || binding.workItemId !== meta.workItemId) throw new Error(changed)
  const control = sessionRoutingControl(meta)
  if (control.kind === 'locked' && (control.target.model !== meta.model || control.target.providerId !== meta.providerId)) {
    throw new Error(changed)
  }
  const intent = sessionRoutingIntent(meta)
  const automatic = control.kind === 'preferred' || (control.kind === 'auto' && intent.kind === 'global')
  // Automatic routing can adopt a physical Provider during an approved Run.
  // Bind the eligible configuration, not the previous turn's health or choice.
  const recipient = {
    schemaVersion: 1, binding, createdAt: meta.createdAt, projectId: meta.projectId,
    parentSessionId: meta.parentSessionId, businessLineId: meta.businessLineId,
    orchestrationId: meta.orchestrationId, childTaskId: meta.childTaskId, childRole: meta.childRole,
    routingScope: meta.routingScope, control, model: meta.model, modelChange: meta.modelChange?.digest,
    provider: automatic && meta.providerId !== '' ? undefined : meta.providerId,
    engine: automatic ? undefined : meta.engine
  }
  // A local plan may be approved for review before any connection exists.
  // Store-only tools have no catalogue. Their stamp is distinct from an app
  // review and can never be replayed in a connected SessionManager.
  if (meta.providerId === '' || !connections) return 'sha256:' + digest(recipient)
  try {
    const available = connections.list()
    const catalog = new Map(available.map(provider => [provider.id, provider]))
    const targets = control.kind === 'preferred' ? [control.primary, ...control.alternatives]
      : control.kind === 'locked' ? [control.target]
        : intent.kind === 'provider' ? [{ providerId: intent.providerId, model: 'auto' }]
          : available.filter(view => view.ready).map(view => view.id).sort().map(providerId => ({ providerId, model: 'auto' }))
    if (!targets.length) throw new Error(changed)
    const identities = connections.identities([...new Set(targets.map(target => target.providerId))])
    const selection = targets.map(({ providerId, model }) => {
      const provider = catalog.get(providerId)
      const identity = identities.get(providerId)
      if (!provider || !identity) throw new Error(changed)
      return {
        providerId, generation: identity.generationId, revision: identity.revision,
        key: provider.configuredKeyId, account: provider.authorization?.accountId, engine: provider.engine,
        protocol: provider.openaiProtocol, models: model === 'auto' ? provider.models : undefined,
        target: resolveProviderRuntimeTarget(provider, { appId: provider.engine, model })
      }
    })
    return 'sha256:' + digest({ ...recipient, selection })
  } catch {
    throw new Error('无法核对计划的模型连接。请检查接收方后重新审批。')
  }
}

export function assertApprovedRecipient(event: TaskPlanApprovalEvent | undefined, stamp: string): asserts event is TaskPlanApprovalEvent {
  if (event?.kind !== 'approved') throw new Error('当前计划尚未批准，请刷新后重新核对。')
  if (!event.recipientDigest) throw new Error('旧批准缺少接收方记录。请先撤销旧批准，核对连接后重新审批。')
  if (event.recipientDigest !== stamp) throw new Error(changed)
}

export function assertApprovalEvent(input: TaskPlanApprovalInput, event: TaskPlanApprovalEvent | undefined): void {
  if (input.expectedApprovalEventId !== undefined && input.expectedApprovalEventId !== (event?.id ?? null)) {
    throw new Error('计划审批记录已变化，请刷新后核对最新决定。')
  }
}
