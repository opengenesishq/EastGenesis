import type { RoutingFailurePolicy, RoutingRetryReason, RoutingRuleCondition, RoutingRuleDraftV1, RoutingSelection } from '../../../../../shared/routing-policy-types'

// Presentation dictionaries only. The shared parser remains the sole schema validator.
export const SELECTION_LABELS: Record<RoutingSelection['kind'], string> = {
  global_auto: 'rrPickGlobal', provider_auto: 'rrPickProvider',
  candidate_set: 'rrPickCandidates', preferred: 'rrPickPreferred', fixed: 'rrPickFixed'
}
export const STRATEGY_LABELS: Record<RoutingRuleDraftV1['strategy'], string> = {
  balanced: 'rrBalanced', quality: 'rrQuality', cost: 'rrCost', speed: 'rrSpeed'
}
export const FAILURE_LABELS: Record<RoutingFailurePolicy['kind'], string> = {
  pause: 'rrPause', retry_same_target: 'rrRetrySame', retry_allowed_targets: 'rrRetryAllowed'
}
export const RETRY_LABELS: Record<RoutingRetryReason, string> = {
  rate_limited: 'rrRateRejected', auth_failed: 'rrAuthRejected'
}
export const TASK_LABELS: Record<NonNullable<RoutingRuleCondition['taskKinds']>[number], string> = {
  chat: 'rrChat', coding: 'rrCoding', reasoning: 'rrReasoning', vision: 'rrVision', toolUse: 'rrToolUse',
  longContext: 'rrLongContext', review: 'rrReview', summarization: 'rrSummarize', research: 'rrResearch', planning: 'rrPlanning',
  testing: 'rrTesting', documentation: 'rrDocs'
}
export const RISK_LABELS: Record<NonNullable<RoutingRuleCondition['minRiskLevel']>, string> = {
  low: 'rrLow', medium: 'rrMedium', high: 'rrHigh'
}
export function options<T extends string>(labels: Record<T, string>): Array<{ value: T; label: string }> {
  return (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }))
}
