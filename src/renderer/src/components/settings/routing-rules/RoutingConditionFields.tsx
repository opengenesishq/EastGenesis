import { useT } from '../../../i18n'
import { DisclosureSummary } from '../../DisclosureSummary'
import { EGButton, EGCheck, EGInput, EGSelect } from '../../../design-system'
import { useId } from 'react'
import type { RoutingRuleCondition } from '../../../../../shared/routing-policy-types'
import { conditionWithMode, toggleValue, withoutConditionField } from './routing-form-state'
import { options, RISK_LABELS, STRATEGY_LABELS, TASK_LABELS } from './routing-form-options'

interface Props { value: RoutingRuleCondition; maxKeywords: number; onChange(value: RoutingRuleCondition): void }
export default function RoutingConditionFields(props: Props): React.JSX.Element {
  const t = useT()
  const id = useId(), all = !Object.keys(props.value).length
  return <section className="rr-section">
    <h4>{t('rrWhen')}</h4>
    <label htmlFor={id}>{t('rrConditions')}<EGSelect native id={id} data-routing-condition-mode value={all ? 'all' : 'conditions'}
      onChange={(event) => props.onChange(conditionWithMode(props.value, event.target.value as 'all' | 'conditions'))}>
      <option value="conditions">{t('rrMatchConditions')}</option><option value="all">{t('rrAllInScope')}</option>
    </EGSelect></label>
    {all && <p className="rr-hint">{t('rrAllInScopeHelp')}</p>}
    <TaskKindFields value={props.value} onChange={props.onChange} />
    {!all && <>
      <KeywordFields {...props} />
      <AdvancedConditions value={props.value} onChange={props.onChange} />
    </>}
  </section>
}
function KeywordFields({ value, maxKeywords, onChange }: Props): React.JSX.Element {
  const t = useT()
  const keyword = value.keywords
  const values = keyword?.values ?? []
  const setValues = (next: string[]): void => onChange({ ...value, keywords: { mode: keyword?.mode ?? 'any', values: next } })
  return <fieldset className="rr-keywords"><legend>{t('rrKeywords')}</legend>
    <label>{t('rrMatching')}<EGSelect native data-routing-keyword-mode value={keyword?.mode ?? 'any'}
      onChange={(event) => onChange({ ...value, keywords: { mode: event.target.value as 'any' | 'all', values } })}>
      <option value="any">{t('rrAnyKeyword')}</option><option value="all">{t('rrAllKeywords')}</option>
    </EGSelect></label>
    {values.map((text, index) => <div className="rr-keyword-row" key={index}>
      <EGInput bare data-routing-keyword={index} aria-label={t('rrKeyword', { n: index + 1 })} value={text} onChange={(event) => setValues(values.map((item, at) => at === index ? event.target.value : item))} />
      <EGButton variant="secondary" size="sm" type="button" aria-label={t('rrRemoveKeyword', { n: index + 1 })} onClick={() => setValues(values.filter((_, at) => at !== index))}>{t('rrRemove')}</EGButton>
    </div>)}
    <EGButton variant="secondary" size="sm" type="button" data-routing-add-keyword disabled={values.length >= maxKeywords} onClick={() => setValues([...values, ''])}>{t('rrAddKeyword')}</EGButton>
    {keyword && !values.length && <p className="rr-error">{t('rrMissingKeyword')}</p>}
    {keyword && <EGButton variant="secondary" size="sm" type="button" data-routing-remove-keywords onClick={() => onChange(withoutConditionField(value, 'keywords'))}>{t('rrRemoveKeywords')}</EGButton>}
  </fieldset>
}
function AdvancedConditions({ value, onChange }: Pick<Props, 'value' | 'onChange'>): React.JSX.Element {
  const t = useT()
  const id = useId()
  return <details className="rr-advanced" data-routing-advanced-conditions><DisclosureSummary>{t('rrMoreConditions')}</DisclosureSummary>
    <label htmlFor={`${id}-risk`}>{t('rrMinRisk')}<EGSelect native id={`${id}-risk`} data-routing-min-risk value={value.minRiskLevel ?? ''}
      onChange={(event) => onChange(event.target.value ? { ...value, minRiskLevel: event.target.value as RoutingRuleCondition['minRiskLevel'] } : withoutConditionField(value, 'minRiskLevel'))}>
      <option value="">{t('rrAny')}</option>{options(RISK_LABELS).map((item) => <option key={item.value} value={item.value}>{t(item.label)}</option>)}
    </EGSelect></label>
    <label htmlFor={`${id}-strategy`}>{t('rrOriginalPreference')}<EGSelect native id={`${id}-strategy`} data-routing-when-strategy value={value.whenStrategy ?? ''}
      onChange={(event) => onChange(event.target.value ? { ...value, whenStrategy: event.target.value as RoutingRuleCondition['whenStrategy'] } : withoutConditionField(value, 'whenStrategy'))}>
      <option value="">{t('rrAny')}</option>{options(STRATEGY_LABELS).map((item) => <option key={item.value} value={item.value}>{t(item.label)}</option>)}
    </EGSelect></label>
    <p className="rr-hint">{t('rrConditionsHelp')}</p>
  </details>
}
function TaskKindFields({ value, onChange }: Pick<Props, 'value' | 'onChange'>): React.JSX.Element {
  const t = useT()
  return <fieldset data-routing-task-kinds><legend>{t('rrTaskTypes')}</legend>
    <div className="rr-checks">{options(TASK_LABELS).map((option) => <label key={option.value}>
      <EGCheck bare data-routing-task-kind={option.value} checked={value.taskKinds?.includes(option.value) ?? false}
        onChange={(event) => { const kinds = toggleValue(value.taskKinds ?? [], option.value, event.target.checked)
          onChange(kinds.length ? { ...value, taskKinds: kinds } : withoutConditionField(value, 'taskKinds')) }} />{t(option.label)}
    </label>)}</div>
    <p className="rr-hint">{t('rrTaskTypesHelp')}</p>
  </fieldset>
}
