import type { RoutingLegacyResolution, RoutingLegacyTransition, RoutingPreviewContext, RoutingRuleDraftV1, RoutingRuleFields } from '../../../../../shared/routing-policy-types'
import type { RoutingComparisonResolution, RoutingControllerState } from './routing-controller-types'
import type { useT } from '../../../i18n'
import { FAILURE_LABELS, RISK_LABELS, SELECTION_LABELS, STRATEGY_LABELS, TASK_LABELS } from './routing-form-options'

export function initialRoutingPreviewContext(sessionId: string | undefined, businessLineId: string, prompt = ''): RoutingPreviewContext {
  return sessionId ? { kind: 'session', sessionId, prompt }
    : { kind: 'new_task', businessLineId, prompt, routingIntent: { kind: 'global' } }
}

export function resolvePanelLegacy(state: RoutingControllerState, resolution: RoutingLegacyResolution): RoutingLegacyTransition | undefined {
  if (state.read?.mode !== 'legacy_active') return undefined
  return { legacyDigest: state.read.legacyDigest,
    resolutions: [...(state.migration?.resolutions ?? []).filter((item) => item.legacyIndex !== resolution.legacyIndex), resolution] }
}

/** Only the explicit review action adopts current versions. Retired identities never become new rules. */
export function reviewedPanelDraft(state: RoutingControllerState, t: ReturnType<typeof useT>): { resolution?: RoutingComparisonResolution; reason?: string } {
  const current = state.comparison?.current
  if (!current || !state.draft) return { reason: t('rrNoComparison') }
  if (current.mode === 'invalid_v1') return { reason: t('rrReviewInvalid') }
  if (current.mode === 'legacy_active') {
    if (state.read?.mode !== 'legacy_active' || current.legacyDigest !== state.read.legacyDigest) {
      return { reason: t('rrReviewChanged') }
    }
    return { resolution: { kind: 'use_reviewed_draft', draft: state.draft, migration: state.migration } }
  }
  const rules: RoutingRuleDraftV1[] = []
  for (const rule of state.draft.rules) {
    const saved = current.ruleSet.rules.find((item) => item.id === rule.id)
    if (current.ruleSet.retiredIdentities.some((item) => item.id === rule.id) || (!saved && rule.expectedVersion !== null)) {
      return { reason: t('rrReviewDeleted', { name: rule.name || t('rrUntitled') }) }
    }
    if (saved && rule.expectedVersion === null) return { reason: t('rrReviewConflict', { name: rule.name || t('rrUntitled') }) }
    rules.push({ ...rule, expectedVersion: saved?.version ?? null })
  }
  return { resolution: { kind: 'use_reviewed_draft', draft: { ...state.draft, rules } } }
}

export function summarizeRoutingRule(rule: RoutingRuleFields, providerName: (id: string) => string, lineName: (id: string) => string, t: ReturnType<typeof useT>): string[] {
  const target = (item: { providerId: string; model: string }): string => `${providerName(item.providerId)} / ${item.model}`
  const selection = rule.selection
  const separator = t('rrListSeparator')
  let selectionText = t(SELECTION_LABELS[selection.kind])
  if (selection.kind === 'fixed') selectionText += ` · ${target(selection.target)}`
  if (selection.kind === 'provider_auto') selectionText += ` · ${providerName(selection.providerId)}`
  if (selection.kind === 'preferred') {
    const ordered = selection.alternativesOrder === 'configured'
    const alternatives = selection.alternatives.map(target).join(ordered ? ' → ' : separator) || t('rrNone')
    selectionText += ` · ${t('rrPrimary')} ${target(selection.primary)} · ${t(ordered ? 'rrOrderConfigured' : 'rrOrderScore')} ${alternatives}`
  }
  if (selection.kind === 'candidate_set') selectionText += ` · ${selection.targets.map(target).join(separator)}`
  const when = rule.when, conditions: string[] = []
  if (when.keywords) conditions.push(`${t(when.keywords.mode === 'all' ? 'rrContainsAll' : 'rrContainsAny')} ${when.keywords.values.join(separator)}`)
  if (when.taskKinds) conditions.push(t('rrTaskList', { types: when.taskKinds.map((kind) => t(TASK_LABELS[kind])).join(separator) }))
  if (when.minRiskLevel) conditions.push(`${t('rrMinRisk')} ${t(RISK_LABELS[when.minRiskLevel])}`)
  if (when.whenStrategy) conditions.push(`${t('rrTaskPreference')} ${t(STRATEGY_LABELS[when.whenStrategy])}`)
  const failure = rule.failure
  const status = [t(rule.enabled ? 'rrEnabled' : 'rrDisabled'), rule.scope.kind === 'global' ? t('rrGlobal') : lineName(rule.scope.businessLineId), t('rrRank', { n: rule.priority })]
  const policy = [t(FAILURE_LABELS[failure.kind])]
  if (failure.kind !== 'pause') policy.push(t('rrUpTo', { n: failure.maxAdditionalAttempts }),
    failure.retryOn.map((reason) => t(reason === 'rate_limited' ? 'rrRateLimited' : 'rrAuthFailed')).join(separator))
  return [rule.name || t('rrUntitled'), status.join(' · '), conditions.join(' · ') || t('rrAllTasks'),
    selectionText, t(STRATEGY_LABELS[rule.strategy]), policy.join(' · ')]
}
