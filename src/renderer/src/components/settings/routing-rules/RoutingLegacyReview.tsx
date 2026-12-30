import { useRoutingReport } from './routing-report'
import { useT } from '../../../i18n'
import { EGButton } from '../../../design-system'
import type { RoutingLegacyResolution, RoutingRuleReadResult, RoutingRuleSetDraftV1 } from '../../../../../shared/routing-policy-types'
import type { RoutingRuleEditorShellProps } from './routing-editor-props'
import { EditorDiagnostics } from './RoutingEditorFeedback'
import { editorLocked, legacyReviewProgress } from './routing-editor-state'

export default function LegacyReview(props: RoutingRuleEditorShellProps & { read: Extract<RoutingRuleReadResult, { mode: 'legacy_active' }> }): React.JSX.Element {
  const t = useT()
  const { message } = useRoutingReport()
  const progress = legacyReviewProgress(props), locked = editorLocked(props)
  return <section className="rr-legacy-review" data-routing-legacy-review>
    <h3>{t('rrReviewLegacy')}</h3><p>{t('rrLegacyHelp')}</p>
    <p data-routing-legacy-progress>{t('rrLegacyProgress', { n: progress.resolved, max: progress.total })}</p>
    {progress.reason && <p role="alert">{message(progress.reason)}</p>}
    {props.read.migration.map((entry) => <div key={entry.legacyIndex} data-routing-legacy-index={entry.legacyIndex}>
      <h4>{t('rrLegacyRule')} {entry.legacyIndex + 1}</h4>
      <p>{legacyResolutionLabel(props.migration?.resolutions.find((item) => item.legacyIndex === entry.legacyIndex), props.draft, t)}</p>
      <EditorDiagnostics diagnostics={entry.diagnostics} />
      <EGButton variant="secondary" size="sm" type="button" data-routing-legacy-replace={entry.legacyIndex} disabled={locked || !props.selectedRuleId}
        onClick={() => { if (!locked && props.selectedRuleId) props.onResolveLegacy({ kind: 'replace', legacyIndex: entry.legacyIndex, ruleId: props.selectedRuleId }) }}>{t('rrReplaceLegacy')}</EGButton>
      <EGButton variant="secondary" size="sm" type="button" data-routing-legacy-retire={entry.legacyIndex} disabled={locked}
        onClick={() => { if (!locked) props.onResolveLegacy({ kind: 'retire', legacyIndex: entry.legacyIndex }) }}>{t('rrRetireLegacy')}</EGButton>
    </div>)}
  </section>
}
function legacyResolutionLabel(resolution: RoutingLegacyResolution | undefined, draft: RoutingRuleSetDraftV1, t: ReturnType<typeof useT>): string {
  if (!resolution) return t('rrLegacyPending')
  if (resolution.kind === 'retire') return t('rrRetireOnSave')
  const rule = draft.rules.find((item) => item.id === resolution.ruleId)
  return rule ? t('rrLegacyReplaced', { name: rule.name || t('rrUntitled') }) : t('rrReplacementMissing')
}
