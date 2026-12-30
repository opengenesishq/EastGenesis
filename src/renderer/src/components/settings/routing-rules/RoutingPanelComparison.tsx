import { useT } from '../../../i18n'
import { EGButton } from '../../../design-system'
import type { RoutingControllerState } from './routing-controller-types'
import { reviewedPanelDraft, summarizeRoutingRule } from './routing-panel-state'

export default function RoutingPanelComparison({ state, providerName, lineName, onAdopt, onKeepDraft, onReread }: {
  state: RoutingControllerState
  providerName(id: string): string
  lineName(id: string): string
  onAdopt(): void
  onKeepDraft(): void
  onReread(): void
}): React.JSX.Element | null {
  const t = useT()
  const current = state.comparison?.current
  if (!current) return null
  const reviewed = reviewedPanelDraft(state, t)
  const local = state.draft?.rules ?? []
  const saved = current.mode === 'v1_active' ? current.ruleSet.rules : []
  const ids = [...new Set([...local.map((rule) => rule.id), ...saved.map((rule) => rule.id)])]
  const format = (rule: (typeof local)[number] | (typeof saved)[number] | undefined): React.JSX.Element => rule
    ? <ul>{summarizeRoutingRule(rule, providerName, lineName, t).map((value, index) => <li key={index}>{value}</li>)}</ul>
    : <span>{t('rrAbsent')}</span>
  return <section className="rr-panel-comparison" data-routing-comparison aria-label={t('rrCompareLabel')}>
    <h3>{t('rrCompare')}</h3>
    {current.mode === 'v1_active' && <p>{t('rrSavedVersion')} {current.ruleSet.revision}</p>}
    {current.mode === 'legacy_active' && <p>{t('rrLegacyCount', { n: current.legacyCount })}</p>}
    {current.mode === 'invalid_v1' && <p role="alert">{t('rrUnreadableDraft')}</p>}
    {ids.map((id) => <div className="rr-panel-comparison-row" data-routing-comparison-rule={id} key={id}>
      <div><h4>{t('rrLocalDraft')}</h4>{format(local.find((rule) => rule.id === id))}</div>
      <div><h4>{t('rrSavedRules')}</h4>{format(saved.find((rule) => rule.id === id))}</div>
    </div>)}
    {reviewed.reason && <p role="alert">{reviewed.reason}</p>}
    <div className="rr-editor-actions">
      <EGButton variant="secondary" size="sm" type="button" data-routing-comparison-keep disabled={Boolean(state.pending) || !reviewed.resolution} onClick={onKeepDraft}>{t('rrKeepDraft')}</EGButton>
      <EGButton variant="danger" size="sm" type="button" data-routing-comparison-adopt disabled={Boolean(state.pending) || current.mode === 'invalid_v1'} onClick={onAdopt}>{t('rrDiscardDraft')}</EGButton>
      <EGButton variant="secondary" size="sm" type="button" data-routing-comparison-reread disabled={Boolean(state.pending)} onClick={onReread}>{t('rrReload')}</EGButton>
    </div>
  </section>
}
