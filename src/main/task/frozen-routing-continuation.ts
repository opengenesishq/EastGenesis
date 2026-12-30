import type { AppSettings, ProviderView, SessionMeta, TaskRunRecord } from '../../shared/types'
import type { FrozenNativeTarget, FrozenRunRoutingPolicyV1 } from '../../shared/frozen-routing-types'
import type { ModelAttemptRecord } from '../../shared/model-attempt-types'
import { sessionRoutingIntent } from '../../shared/session-routing-control-types'
import type { queryPersistedModelAttempts } from './model-attempt-api'
import { hasUnresolvedEffects } from './effect-ledger'
import { assertFrozenRunRequestTarget } from './frozen-routing-policy'
import { getProvider, getProviderConnectionIdentity, selectProviderCredential } from '../providers'
import { resolveProviderRuntimeTarget } from '../provider/providerRuntimeTarget'
import { resolveNativeExecutorProtocol } from '../model/executor-compatibility'
import { providerAllowedByRoutingExpertPolicy } from '../model/routing-expert-policy'

/** Only a completed run that actually changed providers needs the extra ledger read.
 * SessionMeta is a display projection. A selected provider alone is not evidence
 * that the provider accepted the previous message. */
export async function lastSuccessfulContinuationAttempt(meta: SessionMeta, previous: TaskRunRecord | undefined,
  query: typeof queryPersistedModelAttempts) {
  const policy = previous?.routingPolicy
  if (previous?.status !== 'completed' || !policy || meta.providerId === policy.initialTarget.providerId ||
      policy.effectivePolicy.failure.kind !== 'retry_allowed_targets' || sessionRoutingIntent(meta).kind !== 'global' ||
      selectProviderCredential(getProvider(policy.initialTarget.providerId)).blockedCode !== 'cooldown') return
  const page = await query({ runId: previous.id, limit: 500 })
  if (page.hasMore) return
  // Events are in ledger sequence. The attempts array is grouped by request ID.
  const terminal = page.events.at(-1)
  if (terminal?.kind !== 'model_attempt.succeeded') return
  return page.attempts.find(attempt => attempt.id === terminal.attemptId && attempt.runId === previous.id &&
    attempt.status === 'succeeded' && attempt.outcome === 'success' &&
    attempt.executorReceipt?.component !== 'model_dag_decomposer')
}

/** During a proven HTTP cooldown a new user message may continue on the
 * successful backup from this same task. Never expand or rewrite the policy
 * and never send a request just because a cooldown elapsed. */
export function frozenContinuationTarget(input: {
  meta: SessionMeta
  previous: TaskRunRecord
  policy: FrozenRunRoutingPolicyV1
  providers: ProviderView[]
  settings: AppSettings
  previousSuccess?: ModelAttemptRecord
}): FrozenNativeTarget {
  const { meta, previous, policy, providers, settings, previousSuccess } = input
  const initial = policy.initialTarget
  const failure = policy.effectivePolicy.failure
  if (!previousSuccess || previousSuccess.runId !== previous.id || previous.status !== 'completed' ||
      policy.owner.workItemId !== meta.workItemId || policy.owner.businessLineId !== meta.businessLineId ||
      previousSuccess.workItemId !== meta.workItemId || previousSuccess.providerId !== meta.providerId ||
      previousSuccess.status !== 'succeeded' || previousSuccess.outcome !== 'success' ||
      previous.sessionId !== meta.id || previous.pendingPermissionRequestId || hasUnresolvedEffects(previous) ||
      previous.toolExecutions?.some(tool => tool.status === 'unknown_outcome') ||
      meta.model !== 'auto' || meta.routingScope !== 'global' || sessionRoutingIntent(meta).kind !== 'global' ||
      policy.userIntent.kind !== 'global' || failure.kind !== 'retry_allowed_targets' || !failure.maxAdditionalAttempts) return initial

  const primary = getProvider(initial.providerId)
  const state = selectProviderCredential(primary)
  if (!primary || state.blockedCode !== 'cooldown' || !state.refusalOutcome || !failure.retryOn.includes(state.refusalOutcome) ||
      primary.credentialRoutingMode === 'manual' || primary.authorization?.status === 'authorized' ||
      !settings.failoverEnabled || primary.advancedConfig?.reliability?.failoverEnabled === false ||
      primary.advancedConfig?.reliability?.maxRetries === 0) return initial

  const target = policy.retryTargets.find(t => t.providerId !== initial.providerId &&
    t.providerId === previousSuccess.providerId && t.model === previousSuccess.model &&
    t.protocol === initial.protocol && t.protocol === previousSuccess.protocol)
  if (!target) return initial
  const control = meta.routingControl
  if (control?.kind === 'preferred' && (control.failure.kind !== 'retry_allowed_targets' ||
      !control.failure.retryOn.includes(state.refusalOutcome) ||
      !control.alternatives.some(item => item.providerId === target.providerId && item.model === target.model))) return initial

  const provider = providers.find(p => p.id === target.providerId)
  if (!provider || !provider.models.includes(target.model)) throw new Error('上次使用的备用模型已移除，请重新选择模型。')
  if (provider.credentialSelectable === false) throw new Error(provider.credentialRouteReason ?? '备用连接凭据暂不可用。')
  const runtime = resolveProviderRuntimeTarget(provider, { appId: provider.engine, model: target.model })
  if (resolveNativeExecutorProtocol(provider, target.model) !== target.protocol ||
      !providerAllowedByRoutingExpertPolicy(provider, policy.hardBounds, runtime) ||
      !providerAllowedByRoutingExpertPolicy(provider, settings.routingExpertPolicy, runtime)) {
    throw new Error('当前策略或协议不再允许上次的备用模型，请重新确认连接。')
  }
  for (const candidate of [initial, target]) {
    assertFrozenRunRequestTarget({ run: previous, ...candidate, connectionIdentity: getProviderConnectionIdentity(candidate.providerId) })
  }
  return target
}
