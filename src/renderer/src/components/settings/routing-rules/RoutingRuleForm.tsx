import { useRoutingReport } from './routing-report'
import { useT } from '../../../i18n'
import { DisclosureSummary } from '../../DisclosureSummary'
import { EGCheck, EGInput, EGSelect } from '../../../design-system'
import { useId } from 'react'
import type { RoutingRuleFormProps } from './routing-ui-props'
import { hasFixedCrossTargetRetry } from './routing-form-state'
import { options, STRATEGY_LABELS } from './routing-form-options'
import RoutingConditionFields from './RoutingConditionFields'
import RoutingSelectionFields from './RoutingSelectionFields'
import RoutingFailureFields from './RoutingFailureFields'
import './routing-rule-form.css'

/** Draft-only surface. Version/source, migration, CAS, validation and execution belong to the outer editor/main. */
export default function RoutingRuleForm(props: RoutingRuleFormProps): React.JSX.Element {
  const t = useT()
  const { draft, onChange, limits, disabled } = props
  const id = useId()
  return <section className="rr-form" data-routing-rule-form={draft.id}>
    <h3>{t('rrEdit')}</h3><p className="rr-hint">{t('rrEditHelp')}</p>
    <fieldset className="rr-body" disabled={disabled}>
      <legend className="rr-sr-only">{t('rrDraft')}</legend>
      <label htmlFor={`${id}-name`}>{t('rrName')}<EGInput bare id={`${id}-name`} data-routing-rule-name value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} /></label>
      <label className="rr-check"><EGCheck bare data-routing-rule-enabled checked={draft.enabled} onChange={(event) => onChange({ ...draft, enabled: event.target.checked })} />{t('rrEnable')}</label>
      <ScopeFields />
      <RoutingConditionFields value={draft.when} maxKeywords={limits.keywords} onChange={(when) => onChange({ ...draft, when })} />
      <RoutingSelectionFields value={draft.selection} providers={props.providers} maxTargets={limits.targets} onChange={(selection) => onChange({ ...draft, selection })} />
      <SelectionPreference {...props} />
      <RoutingFailureFields value={draft.failure} fixed={draft.selection.kind === 'fixed'} maxRetries={limits.retries} onChange={(failure) => onChange({ ...draft, failure })} />
      <AdvancedPreferences {...props} />
    </fieldset>
    <RuleDiagnostics {...props} />
  </section>
}
function AdvancedPreferences({ draft, onChange, limits }: RoutingRuleFormProps): React.JSX.Element {
  const t = useT()
  const id = useId()
  return <details className="rr-advanced" data-routing-advanced-preferences><DisclosureSummary>{t('rrPriorityAdvanced')}</DisclosureSummary>
      <label htmlFor={`${id}-priority`}>{t('rrPriority')}<EGInput bare id={`${id}-priority`} type="number" min={0} max={limits.maxPriority} step={1}
        data-routing-rule-priority value={Number.isNaN(draft.priority) ? '' : draft.priority} onChange={(event) => onChange({ ...draft, priority: event.target.valueAsNumber })} /></label>
      <p className="rr-hint">{t('rrPriorityHelp')}</p>
  </details>
}
function SelectionPreference({ draft, onChange }: RoutingRuleFormProps): React.JSX.Element {
  const t = useT()
  const id = useId()
  return <section className="rr-section" data-routing-selection-preference>
      <h4>{t('rrPreference')}</h4>
      <label htmlFor={`${id}-strategy`}>{t('rrPrefer')}<EGSelect native id={`${id}-strategy`} data-routing-rule-strategy value={draft.strategy}
        onChange={(event) => onChange({ ...draft, strategy: event.target.value as typeof draft.strategy })}>
        {options(STRATEGY_LABELS).map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
      </EGSelect></label>
      {draft.selection.kind === 'fixed' && <p className="rr-hint">{t('rrFixedHelp')}</p>}
      {draft.selection.kind === 'preferred' && <p className="rr-hint">{draft.selection.alternativesOrder === 'configured'
        ? t('rrOrderHelp')
        : t('rrScoreOrderHelp')}</p>}
  </section>
}
function ScopeFields(): React.JSX.Element {
  const t = useT()
  return <p className="rr-hint" data-routing-rule-scope>{t('rrScopeAll')}</p>
}
function RuleDiagnostics({ draft, diagnostics = [] }: RoutingRuleFormProps): React.JSX.Element {
  const t = useT()
  const { diagnostic } = useRoutingReport()
  const relevant = diagnostics.filter((item) => !item.ruleId || item.ruleId === draft.id || item.relatedRuleIds?.includes(draft.id))
  return <div className="rr-diagnostics" data-routing-rule-diagnostics>
    {hasFixedCrossTargetRetry(draft) && <p className="rr-error" role="alert" data-routing-compatibility-error>
      {t('rrFixedWarning')}
    </p>}
    {relevant.map((item, index) => <p key={`${item.code}:${item.path}:${index}`} className={`rr-diagnostic rr-${item.severity}`}
      role={item.severity === 'error' ? 'alert' : 'status'} data-routing-rule-diagnostic={item.code} data-routing-diagnostic-path={item.path}>{diagnostic(item)}</p>)}
  </div>
}
