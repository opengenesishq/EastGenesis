import { useT } from '../../../i18n'
import { EGSelect } from '../../../design-system'
import { useId } from 'react'
import type { RoutingProviderOption, RoutingTargetPickerProps } from './routing-ui-props'
import { changeTargetProvider } from './routing-form-state'

/** Fully controlled editor: catalog refreshes never replace the caller's target. */
export default function RoutingTargetPicker({ value, providers, label, disabled, onChange }: RoutingTargetPickerProps): React.JSX.Element {
  const t = useT()
  const id = useId()
  const provider = providers.find((item) => item.id === value.providerId)
  const model = provider?.models.find((item) => item.model === value.model)
  const missingProvider = Boolean(value.providerId && !provider)
  const missingModel = Boolean(value.model && !model)
  return <fieldset className="rr-target" disabled={disabled} data-routing-target-picker>
    <legend>{label}</legend>
    <div className="rr-grid">
      <label htmlFor={`${id}-provider`}>{t('rrProvider')}<EGSelect native id={`${id}-provider`} value={value.providerId}
        data-routing-target-provider onChange={(event) => onChange(changeTargetProvider(value, event.target.value))}>
        <option value="">{t('rrChooseProvider')}</option>
        {missingProvider && <option value={value.providerId} disabled>{t('rrRemovedProvider')}</option>}
        {providers.map((item) => <option key={item.id} value={item.id} disabled={!item.available}>
          {item.name}{item.available ? '' : t('rrUnavailable')}
        </option>)}
      </EGSelect></label>
      <label htmlFor={`${id}-model`}>{t('rrModel')}<EGSelect native id={`${id}-model`} value={value.model}
        disabled={!provider?.available} data-routing-target-model onChange={(event) => onChange({ ...value, model: event.target.value })}>
        <option value="">{t('rrChooseModel')}</option>
        {missingModel && <option value={value.model} disabled>{value.model}{t('rrRemovedModel')}</option>}
        {(provider?.models ?? []).map((item) => <option key={item.model} value={item.model} disabled={!item.available}>
          {item.displayName ?? item.model}{item.available ? '' : t('rrUnavailable')}
        </option>)}
      </EGSelect></label>
    </div>
    <TargetStatus provider={provider} model={model} missingProvider={missingProvider} missingModel={missingModel} />
  </fieldset>
}
function TargetStatus({ provider, model, missingProvider, missingModel }: {
  provider?: RoutingProviderOption; model?: RoutingProviderOption['models'][number]
  missingProvider: boolean; missingModel: boolean
}): React.JSX.Element {
  const t = useT()
  return <>
    <p className="rr-hint" data-routing-target-summary>{provider?.name ?? t('rrPendingProvider')} · {model?.displayName ?? model?.model ?? t('rrPendingModel')}</p>
    {missingProvider && <p className="rr-error" role="alert">{t('rrReplaceProvider')}</p>}
    {missingModel && <p className="rr-error" role="alert">{t('rrReplaceModel')}</p>}
    {provider && !provider.available && <p className="rr-error" role="alert">{t('rrProviderOffline')}</p>}
    {model && !model.available && <p className="rr-error" role="alert">{model.reason ?? t('rrModelOffline')}</p>}
  </>
}
