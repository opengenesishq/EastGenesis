import { useCallback, useImperativeHandle, type Ref } from 'react'
import { useT } from '../i18n'

export type ProviderExitGuard = () => boolean

/** Only the mounted form owns its draft. A route or Esc cannot silently skip the form's guard. */
export function useProviderExit(ref: Ref<ProviderExitGuard> | undefined, dirty: boolean, saving: boolean): ProviderExitGuard {
  const t = useT()
  const canLeave = useCallback(() => !saving && (!dirty || window.confirm(t('providerDiscardDraft'))), [dirty, saving, t])
  useImperativeHandle(ref, () => canLeave, [canLeave])
  return canLeave
}
