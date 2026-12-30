import { useT } from '../../../i18n'
import { DisclosureSummary } from '../../DisclosureSummary'
import { EGCheck } from '../../../design-system'
import type { RoutingTargetRef } from '../../../../../shared/routing-policy-types'
import type { RoutingProviderOption } from './routing-ui-props'

interface Props {
  values: readonly RoutingTargetRef[]
  providers: readonly RoutingProviderOption[]
  max: number
  primary?: RoutingTargetRef
  onChange(values: RoutingTargetRef[]): void
}

/** Edits the existing explicit target list. Unchecked models never become fallback candidates. */
export default function RoutingCandidateChecklist({ values, providers, max, primary, onChange }: Props): React.JSX.Element {
  const t = useT()
  const isSame = (left: RoutingTargetRef, right: RoutingTargetRef): boolean => left.providerId === right.providerId && left.model === right.model
  return <details className="rr-candidate-checklist" open data-routing-candidate-checklist>
    <DisclosureSummary>{t(primary ? 'rrSelectFallbacks' : 'rrSelectCandidates', { n: values.length, max })}</DisclosureSummary>
    <p className="rr-hint">{primary ? t('rrFallbackHelp')
      : t('rrCandidateHelp')}{t('rrAddNewModels')}</p>
    {!providers.some((provider) => provider.models.length) && <p className="rr-hint">{t('rrConfigureModels')}</p>}
    {providers.map((provider) => <fieldset key={provider.id}>
      <legend>{provider.name}{provider.available ? '' : t('rrConnectionOffline')}</legend>
      {provider.models.map((model) => {
        const target = { providerId: provider.id, model: model.model }
        const selected = values.some((value) => isSame(value, target))
        const isPrimary = primary ? isSame(primary, target) : false
        const unavailable = !provider.available || !model.available
        return <label key={model.model} className="rr-check" title={model.reason}>
          <EGCheck bare checked={selected} data-routing-candidate-provider={provider.id} data-routing-candidate-model={model.model}
            disabled={!selected && (unavailable || isPrimary || values.length >= max)}
            onChange={(event) => {
              if (!event.target.checked) onChange(values.filter((value) => !isSame(value, target)))
              else if (!selected && !unavailable && !isPrimary && values.length < max) onChange([...values, target])
            }} />
          <span>{model.displayName ?? model.model}{model.displayName && model.displayName !== model.model && <small> {model.model}</small>}
            {isPrimary ? t('rrAlreadyPrimary') : unavailable ? t('rrUnavailable') : ''}</span>
        </label>
      })}
      {!provider.models.length && <p className="rr-hint">{t('rrNoModels')}</p>}
    </fieldset>)}
  </details>
}
