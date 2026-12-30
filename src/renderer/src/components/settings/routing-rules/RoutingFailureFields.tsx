import { useT } from '../../../i18n'
import { EGCheck, EGInput, EGSelect } from '../../../design-system'
import { useId } from 'react'
import type { RoutingFailurePolicy } from '../../../../../shared/routing-policy-types'
import { failureWithKind, toggleValue } from './routing-form-state'
import { FAILURE_LABELS, options, RETRY_LABELS } from './routing-form-options'

export default function RoutingFailureFields({ value, fixed, maxRetries, onChange }: {
  value: RoutingFailurePolicy; fixed: boolean; maxRetries: number; onChange(value: RoutingFailurePolicy): void
}): React.JSX.Element {
  const t = useT()
  const id = useId()
  return <section className="rr-section">
    <h4>{t('rrAfterFailure')}</h4>
    <label htmlFor={id}>{t('rrAction')}<EGSelect native id={id} data-routing-failure-kind value={value.kind}
      onChange={(event) => onChange(failureWithKind(value, event.target.value as RoutingFailurePolicy['kind']))}>
      {options(FAILURE_LABELS).map((option) => <option key={option.value} value={option.value}
        disabled={fixed && option.value === 'retry_allowed_targets'}>{t(option.label)}{fixed && option.value === 'retry_allowed_targets' ? t('rrFixedNoChange') : ''}</option>)}
    </EGSelect></label>
    {value.kind !== 'pause' && <RetryFields value={value} maxRetries={maxRetries} onChange={onChange} />}
    <p className="rr-hint">{t('rrRetryHelp')}</p>
  </section>
}
function RetryFields({ value, maxRetries, onChange }: {
  value: Exclude<RoutingFailurePolicy, { kind: 'pause' }>; maxRetries: number; onChange(value: RoutingFailurePolicy): void
}): React.JSX.Element {
  const t = useT()
  return <>
    <label>{t('rrExtraAttempts')}<EGInput bare data-routing-retry-count type="number" min={1} max={maxRetries} step={1}
      value={Number.isNaN(value.maxAdditionalAttempts) ? '' : value.maxAdditionalAttempts}
      onChange={(event) => onChange({ ...value, maxAdditionalAttempts: event.target.valueAsNumber })} /></label>
    <fieldset><legend>{t('rrRetryReasons')}</legend>{options(RETRY_LABELS).map((option) => <label className="rr-check" key={option.value}>
      <EGCheck bare data-routing-retry-reason={option.value} checked={value.retryOn.includes(option.value)}
        onChange={(event) => onChange({ ...value, retryOn: toggleValue(value.retryOn, option.value, event.target.checked) })} />{t(option.label)}
    </label>)}</fieldset>
    {!value.retryOn.length && <p className="rr-error">{t('rrChooseReason')}</p>}
  </>
}
