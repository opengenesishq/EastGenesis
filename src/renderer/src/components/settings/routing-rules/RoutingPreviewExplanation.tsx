import { useRoutingReport } from './routing-report'
import { useT } from '../../../i18n'
import { DisclosureSummary } from '../../DisclosureSummary'
import type { RoutingRulePreviewResult, RoutingTargetRef } from '../../../../../shared/routing-policy-types'
import { FAILURE_LABELS, SELECTION_LABELS, STRATEGY_LABELS, TASK_LABELS } from './routing-form-options'

export default function RoutingPreviewExplanation({ preview, providerName }: {
  preview: RoutingRulePreviewResult
  providerName(id: string): string
}): React.JSX.Element {
  const t = useT()
  const { diagnostic: diagnosticText, message } = useRoutingReport()
  const targetName = (target: RoutingTargetRef): string => `${providerName(target.providerId)} / ${target.model}`
  const policy = preview.effectivePolicy
  return <section className="rr-preview-explanation" data-routing-preview-explanation>
    <h4>{t('rrExplain')}</h4>
    {policy && <dl className="rr-preview-policy">
      <dt>{t('rrScope')}</dt><dd>{t(SELECTION_LABELS[policy.selection.kind])}</dd>
      <dt>{t('rrPreference')}</dt><dd>{t(STRATEGY_LABELS[policy.strategy])}</dd>
      <dt>{t('rrOnFailure')}</dt><dd>{t(FAILURE_LABELS[policy.failure.kind])}</dd>
    </dl>}
    {preview.explanation && <>
      <p data-routing-preview-selection-reason>{message(preview.explanation.selectionReason)}</p>
      <p>{t('rrTaskList', { types: preview.explanation.taskKinds.map((kind) => t(TASK_LABELS[kind])).join(t('rrListSeparator')) || t('rrGeneralTask') })}</p>
      {preview.explanation.warnings.map((warning, index) => <p key={index} role="status">{message(warning)}</p>)}
      <details data-routing-preview-candidate-evidence>
        <DisclosureSummary>{t('rrScoring', { n: preview.explanation.candidates.length })}</DisclosureSummary>
        <p className="rr-hint">{t('rrScoreHelp')}</p>
        <ul>{preview.explanation.candidates.map((candidate) => <li key={`${candidate.target.providerId}:${candidate.target.model}`}>
          <strong>{targetName(candidate.target)}{candidate.selected ? t('rrChosen') : ''}</strong>
          <p>{candidate.reasons.map(message).join(' · ')}</p>
          <p className="rr-hint">{candidate.pricingBasis === 'declared' ? t('rrPriceConfigured') : t('rrPriceEstimated')}
            {candidate.acceptanceSamples === 0 ? t('rrNoSamples') : t('rrSamples', { n: candidate.acceptanceSamples })}</p>
        </li>)}</ul>
      </details>
    </>}
    <h4>{t('rrAllowedFallbacks')}</h4>
    {preview.allowedAlternatives.length ? <>
      <p className="rr-hint">{policy?.selection.kind === 'preferred' && policy.selection.alternativesOrder === 'configured'
        ? t('rrInOrder') : t('rrByScore')}{t('rrFallbackHelpLimits')}</p>
      <ol data-routing-preview-alternatives>{preview.allowedAlternatives.map((target) => <li key={`${target.providerId}:${target.model}`}>{targetName(target)}</li>)}</ol>
    </> : <p data-routing-preview-no-alternatives>{policy?.failure.kind === 'retry_same_target' ? t('rrSameOnly')
      : policy?.failure.kind === 'pause' ? t('rrNoAutomatic') : t('rrNoAllowed')}</p>}
    {preview.excludedTargets.length > 0 && <details data-routing-preview-excluded>
      <DisclosureSummary>{t('rrExcluded', { n: preview.excludedTargets.length })}</DisclosureSummary>
      <ul>{preview.excludedTargets.map(({ target, diagnostics }, index) => <li key={`${target.providerId}:${target.model}:${index}`}>
        <strong>{targetName(target)}</strong>
        {diagnostics.map((diagnostic, at) => <p key={at}>{diagnostic.path === '$.selection' && diagnostic.code === 'HARD_CONSTRAINT_EXCLUDED'
          ? t('rrOutsideScope') : diagnostic.code === 'TARGET_UNAVAILABLE'
            ? t('rrTargetRemoved') : diagnosticText(diagnostic)}</p>)}
      </li>)}</ul>
    </details>}
  </section>
}
