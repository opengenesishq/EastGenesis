import { assertNativeRequestContext, estimateNativeRequestUpperCost } from './native-request-cost'
export { estimateNativeRequestUpperCost } from './native-request-cost'
import { app } from 'electron'
import type { AppSettings, HistoryEntry, SessionMeta, ProviderModelProfile } from '../../shared/types'
import type { ModelAttemptUsage } from '../../shared/model-attempt-types'
import { estimateProviderCostUsd } from '../provider/providerAdvancedConfig'
import { usageForPricing } from './provider-token-usage'
import { ModelRouteError } from './model-route-error'
import { monthlyObservations } from '../budget/monthly-request-usage'
import { earlierBillingDeadline } from '../../shared/goal-billing-deadline'
import { getSettings } from '../settings'
import { goalChargeNotice } from '../../shared/task-charge-types'
import { listHistory } from '../history'
import { listProviders } from '../providers'
import { readRequestBudgetSnapshot } from '../budget/request-budget-store'
import type { RequestBudgetScope } from '../budget/request-budget-types'
import { settingsForCaoGenDrive } from './drive'
import { findConfiguredModelProfile } from './configured-model-profile'
import { councilBudgetConstraints } from '../council/council-request-guard'
import { canonicalRequestBudgets } from '../budget/canonical-request-budget'

export interface NativeRequestBudgetInput {
  rootDir: string
  scope: RequestBudgetScope
  /** Main-only, never serialized into the attempt or its receipts. */
  refreshScope?: () => RequestBudgetScope
  assertWire?: (body: unknown) => void
  priceUsage?: (usage: ModelAttemptUsage, protocol: string) => number | undefined
  target?: { providerId: string; model: string }
  estimatedUsd?: number
}
type BudgetMeta = Pick<SessionMeta, 'id' | 'sdkSessionId' | 'createdAt' | 'costUsd' | 'budgetUsd' | 'providerId' | 'driveMode' | 'goalId' | 'workspaceId' | 'workItemId'>

/** Call from the actual native request boundary, after the wire model/body is
 * fixed. All identity, budget and price inputs come from main-process state. */
export function nativeRequestBudgetInput(input: {
  meta: BudgetMeta; providerId: string; model: string; body: unknown; rootDir?: string
}): NativeRequestBudgetInput {
  const { providerId, model } = input
  const provider = listProviders().find((item) => item.id === providerId)
  const profile = findConfiguredModelProfile(model, provider?.advancedConfig?.modelProfiles)
  const pricing = profile?.pricing && { ...profile.pricing }
  const terms = billingTerms(profile)
  const body = serializedBody(input.body)
  assertNativeRequestContext(input.body, profile?.contextWindow)
  const rootDir = input.rootDir ?? app.getPath('userData')
  const owner = input.meta
  const meta = { ...owner }
  const scope = nativeBudgetScope(meta, { providerBudgetUsd: provider?.budgetUsd, rootDir })
  let deadline = scope.billingDeadlineAt
  return {
    rootDir, scope, target: { providerId, model },
    refreshScope: () => {
      const current = listProviders().find(item => item.id === providerId)
      if ((provider && !current) || billingTerms(findConfiguredModelProfile(model, current?.advancedConfig?.modelProfiles)) !== terms) {
        throw new ModelRouteError('ROUTING_INVALID_BUDGET', '模型价格或窗口在排队期间发生变化，请重新核对后再试。')
      }
      // Keep the admitted owner and the stricter limit. A budget edit during
      // an asynchronous ledger write must take effect before the next send.
      if (owner.id !== meta.id || owner.createdAt !== meta.createdAt || owner.sdkSessionId !== meta.sdkSessionId ||
          owner.workspaceId !== meta.workspaceId || owner.goalId !== meta.goalId || owner.workItemId !== meta.workItemId ||
          owner.providerId !== meta.providerId || owner.driveMode !== meta.driveMode) {
        throw new ModelRouteError('ROUTING_INVALID_BUDGET', '请求等待期间预算归属发生变化，未发送新请求。')
      }
      const refreshed = nativeBudgetScope({
        ...meta, budgetUsd: owner.budgetUsd, costUsd: Math.max(nonnegative(meta.costUsd), nonnegative(owner.costUsd))
      }, { providerBudgetUsd: current?.budgetUsd, rootDir })
      deadline = earlierBillingDeadline(deadline, refreshed.billingDeadlineAt)
      if (deadline !== undefined) refreshed.billingDeadlineAt = deadline
      return refreshed
    },
    assertWire: wire => {
      if (serializedBody(wire) !== body) throw new ModelRouteError('ROUTING_INVALID_BUDGET', '实际请求与费用预留不一致，已暂停发送。')
    },
    priceUsage: (usage, protocol) => {
      const measured = usageForPricing(usage, protocol)
      return measured ? estimateProviderCostUsd(pricing, measured) : undefined
    },
    estimatedUsd: estimateNativeRequestUpperCost(input.body, pricing)
  }
}

function serializedBody(body: unknown) {
  return typeof body === 'string' ? body : JSON.stringify(body)
}

function billingTerms(profile: ProviderModelProfile | undefined): string {
  const price = profile?.pricing
  return JSON.stringify([profile?.contextWindow, price?.currency, price?.inputPerMillion, price?.outputPerMillion,
    price?.cacheReadPerMillion, price?.cacheWritePerMillion])
}

export function nativeBudgetScope(meta: BudgetMeta, input: {
  settings?: AppSettings; history?: HistoryEntry[]; providerBudgetUsd?: number; rootDir?: string
} = {}): RequestBudgetScope {
  const settings = settingsForCaoGenDrive(input.settings ?? getSettings(), meta.driveMode)
  const history = input.history ?? listHistory()
  const current = { ...meta, costUsd: nonnegative(meta.costUsd) }
  const council = councilBudgetConstraints(meta, history)
  const canonical = canonicalRequestBudgets(meta, history, input.rootDir ?? app.getPath('userData'))
  const aggregates = [...canonical.budgets, ...council.budgets]
  return {
    ...(canonical.goal?.billingDeadlineAt === undefined ? {} : { billingDeadlineAt: canonical.goal.billingDeadlineAt }),
    ...(canonical.ids.length ? { aggregateBudgetIds: canonical.ids } : {}),
    ...(aggregates.length ? { aggregateBudgets: aggregates } : {}),
    sessionId: meta.id || 'session-creation-preview', sdkSessionId: meta.sdkSessionId,
    ...(meta.workspaceId && meta.goalId && meta.workItemId && Number.isSafeInteger(meta.createdAt) ? {
      taskOwner: { projectId: meta.workspaceId, goalId: meta.goalId, workItemId: meta.workItemId, createdAt: meta.createdAt }
    } : {}),
    sessionTextCostUsd: current.costUsd,
    sessionLimitUsd: positive(meta.budgetUsd) ?? positive(input.providerBudgetUsd) ?? positive(settings.budgetUsdPerSession),
    monthlyLimitUsd: positive(settings.budgetUsdPerMonth), monthlyTextSpentUsd: 0,
    monthlyObservations: monthlyObservations(history, [current]),
    observedSessions: [...history.map((entry) => ({ id: entry.id, sdkSessionId: entry.sdkSessionId, costUsd: nonnegative(entry.costUsd) })), ...council.observed,
      { id: current.id, sdkSessionId: current.sdkSessionId, costUsd: current.costUsd }].filter((entry) => entry.id)
  }
}

/** Early feedback only. The durable reservation and final wire checks stay authoritative. */
export function pendingGoalChargeNotice(meta: BudgetMeta | undefined, action: 'send' | 'switch'): string | undefined {
  if (!meta?.workspaceId || !meta.goalId || !meta.workItemId) return
  const settings = getSettings()
  let snapshot: ReturnType<typeof nativeBudgetSnapshot>
  try { snapshot = nativeBudgetSnapshot(meta, { settings }) }
  catch {
    return settings.language === 'zh'
      ? '无法读取目标预算。请先核对本机账本和任务状态。'
      : 'Unable to read the goal budget. Check the local ledger and task status before retrying.'
  }
  const goal = snapshot.aggregateUsage?.find(row => row.id === 'goal:' + meta.workspaceId + ':' + meta.goalId)
  if (!goal?.admissionBlocked || !goal.uncertainCount) return
  // An in-flight request without a known upper bound also blocks a limited
  // goal. It has no reviewable receipt and must not prompt manual settlement.
  return goalChargeNotice(action, settings.language === 'zh', goal.uncertainCount > goal.unpricedReservedCount)
}

export function nativeBudgetSnapshot(meta: BudgetMeta, input: Parameters<typeof nativeBudgetScope>[1] = {}, rootDir = app.getPath('userData')) {
  return readRequestBudgetSnapshot(rootDir, nativeBudgetScope(meta, { ...input, rootDir }))
}


function positive(value: unknown): number | undefined { return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined }
function nonnegative(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0 }
