import type { ProviderModelProfile } from '../../../shared/types'
import { useT } from '../i18n'
import { EGButton, EGCheck } from '../design-system'
import ProviderMediaModelFields from './ProviderMediaModelFields'

export default function ProviderSetupModelCapabilities({ profile, disabled, dirty, onChange, onSave, onReset }: {
  profile: ProviderModelProfile
  disabled: boolean
  dirty: boolean
  onChange: (patch: Partial<ProviderModelProfile>) => void
  onSave: () => void
  onReset: () => void
}): React.JSX.Element {
  const t = useT()
  return <fieldset className="provider-advanced-section" data-provider-setup-capabilities disabled={disabled}>
    <legend>{t('providerSetupModelCapabilities')}</legend>
    <p className="field-hint">{t('providerSetupDeclareHint')}</p>
    <div className="provider-advanced-row">
      {(['text', 'tools', 'vision'] as const).map((capability) => <label key={capability}>
        <EGCheck bare data-provider-setup-capability={capability}
          checked={(profile.capabilities ?? []).some((value) => value.trim().toLowerCase() === capability)}
          onChange={(event) => onChange({ capabilities: [
            ...(profile.capabilities ?? []).filter((value) => value.trim().toLowerCase() !== capability),
            ...(event.target.checked ? [capability] : [])
          ] })} />{t(`providerCapability_${capability}`)}
      </label>)}
    </div>
    <ProviderMediaModelFields key={profile.model} model={profile} onChange={onChange} />
    <div className="provider-model-actions">
      <EGButton variant="primary" size="sm" type="button" data-provider-setup-action="save-capabilities" disabled={!dirty} onClick={onSave}>{t('providerSetupSaveCapabilities')}</EGButton>
      <EGButton variant="ghost" size="sm" type="button" data-provider-setup-action="reset-capabilities" disabled={!dirty} onClick={onReset}>{t('providerSetupResetCapabilities')}</EGButton>
    </div>
    {dirty && <p className="field-hint" role="status">{t('providerSetupCapabilitiesUnsaved')}</p>}
  </fieldset>
}
