import { useT } from '../../../i18n'
import { EGButton, EGSelect } from '../../../design-system'
import { useId } from 'react'
import type { RoutingSelection, RoutingTargetRef } from '../../../../../shared/routing-policy-types'
import RoutingTargetPicker from './RoutingTargetPicker'
import RoutingCandidateChecklist from './RoutingCandidateChecklist'
import type { RoutingProviderOption } from './routing-ui-props'
import { emptyTarget, moveTarget, replaceTarget, selectionWithKind } from './routing-form-state'
import { options, SELECTION_LABELS } from './routing-form-options'

interface Props {
  value: RoutingSelection
  providers: readonly RoutingProviderOption[]
  maxTargets: number
  onChange(value: RoutingSelection): void
}
export default function RoutingSelectionFields(props: Props): React.JSX.Element {
  const t = useT()
  const id = useId()
  return <section className="rr-section">
    <h4>{t('rrUse')}</h4>
    <label htmlFor={id}>{t('rrScope')}<EGSelect native id={id} data-routing-rule-selection value={props.value.kind}
      onChange={(event) => props.onChange(selectionWithKind(props.value, event.target.value as RoutingSelection['kind']))}>
      {options(SELECTION_LABELS).map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
    </EGSelect></label>
    <SelectionTargets {...props} />
    <p className="rr-hint">{t('rrConstraints')}</p>
  </section>
}
function SelectionTargets({ value, providers, maxTargets, onChange }: Props): React.JSX.Element {
  const t = useT()
  switch (value.kind) {
    case 'global_auto': return <p>{t('rrAutomatic')}</p>
    case 'provider_auto': return <ProviderScope value={value.providerId} providers={providers} onChange={(providerId) => onChange({ ...value, providerId })} />
    case 'fixed': return <RoutingTargetPicker label={t('rrFixed')} value={value.target} providers={providers} onChange={(target) => onChange({ ...value, target })} />
    case 'candidate_set': return <>
      <p className="rr-hint">{t('rrCandidateRankHelp')}</p>
      <RoutingCandidateChecklist values={value.targets} max={maxTargets} providers={providers} onChange={(targets) => onChange({ ...value, targets })} />
      <TargetList title={t('rrCandidates')} values={value.targets} max={maxTargets} providers={providers} onChange={(targets) => onChange({ ...value, targets })} required />
    </>
    case 'preferred': return <>
      <RoutingTargetPicker label={t('rrPrimary')} value={value.primary} providers={providers} onChange={(primary) => onChange({ ...value, primary,
        alternatives: value.alternatives.filter((target) => target.providerId !== primary.providerId || target.model !== primary.model) })} />
      <label>{t('rrOrder')}<EGSelect native data-routing-alternatives-order value={value.alternativesOrder ?? 'score'} onChange={(event) => {
        const { alternativesOrder: _order, ...selection } = value
        onChange(event.target.value === 'configured' ? { ...selection, alternativesOrder: 'configured' } : selection)
      }}><option value="configured">{t('rrOrdered')}</option><option value="score">{t('rrRanked')}</option></EGSelect></label>
      <p className="rr-hint">{value.alternativesOrder === 'configured'
        ? t('rrOrderLimits')
        : t('rrRankedHelp')}</p>
      <RoutingCandidateChecklist values={value.alternatives} primary={value.primary} max={maxTargets - 1} providers={providers} onChange={(alternatives) => onChange({ ...value, alternatives })} />
      <TargetList title={t('rrAlternatives')} values={value.alternatives} max={maxTargets - 1} providers={providers} ordered={value.alternativesOrder === 'configured'} onChange={(alternatives) => onChange({ ...value, alternatives })} />
    </>
  }
}
function ProviderScope({ value, providers, onChange }: {
  value: string; providers: readonly RoutingProviderOption[]; onChange(id: string): void
}): React.JSX.Element {
  const t = useT()
  const id = useId(), provider = providers.find((item) => item.id === value)
  return <label htmlFor={id}>{t('rrProviderLimit')}<EGSelect native id={id} data-routing-provider-scope value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">{t('rrChooseProvider')}</option>
    {value && !provider && <option value={value} disabled>{t('rrMissingProvider')}</option>}
    {providers.map((item) => <option key={item.id} value={item.id} disabled={!item.available}>{item.name}{item.available ? '' : t('rrUnavailable')}</option>)}
  </EGSelect>{(!provider || !provider.available) && <span className="rr-error">{t('rrFixProvider')}</span>}</label>
}
function TargetList({ title, values, max, providers, required = false, ordered = false, onChange }: {
  title: string; values: readonly RoutingTargetRef[]; max: number; providers: readonly RoutingProviderOption[]
  required?: boolean; ordered?: boolean; onChange(values: RoutingTargetRef[]): void
}): React.JSX.Element {
  const t = useT()
  return <div className="rr-target-list" data-routing-target-list={required ? 'candidates' : 'alternatives'}>
    <h5>{title}</h5>
    {values.map((target, index) => <div key={index} className="rr-target-row" data-routing-target-index={index}>
      <RoutingTargetPicker label={`${title} ${index + 1}`} value={target} providers={providers} onChange={(next) => onChange(replaceTarget(values, index, next))} />
      {ordered && <span className="rr-target-order-actions">
        <EGButton variant="secondary" size="sm" type="button" data-routing-move-target="up" disabled={index === 0} aria-label={t('rrTargetUp', { target: title, n: index + 1 })} onClick={() => onChange(moveTarget(values, index, -1))}>{t('rrMoveUp')}</EGButton>
        <EGButton variant="secondary" size="sm" type="button" data-routing-move-target="down" disabled={index === values.length - 1} aria-label={t('rrTargetDown', { target: title, n: index + 1 })} onClick={() => onChange(moveTarget(values, index, 1))}>{t('rrMoveDown')}</EGButton>
      </span>}
      <EGButton variant="secondary" size="sm" type="button" data-routing-remove-target aria-label={t('rrRemoveTarget', { target: title, n: index + 1 })} onClick={() => onChange(values.filter((_, at) => at !== index))}>{t('rrRemove')}</EGButton>
    </div>)}
    {!values.length && <p className={required ? 'rr-error' : 'rr-hint'}>{required ? t('rrCandidateRequired') : t('rrNoFallback')}</p>}
    <EGButton variant="secondary" size="sm" type="button" data-routing-add-target disabled={values.length >= max} onClick={() => onChange([...values, emptyTarget()])}>{t(required ? 'rrAddCandidate' : 'rrAddFallback')}</EGButton>
  </div>
}
