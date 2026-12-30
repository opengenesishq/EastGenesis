import type { AppLanguage, ProviderHealthView } from '../../../shared/types'
import { translateControlCenter } from '../i18n/controlCenterTranslations'

/** One local file backs the whole list. Keep this separate from server or key errors. */
export function ProviderHealthStorageNotice({ health, language }: {
  health: ProviderHealthView[]
  language: AppLanguage
}): React.JSX.Element | null {
  const issue = health.find(row => row.storageIssue)?.storageIssue
  if (!issue) return null
  const key = issue === 'read' ? 'healthHistoryRead'
    : issue === 'changed' ? 'healthHistoryChanged' : 'healthHistoryWrite'
  return (
    <div className="provider-probe-message" role="status" data-health-history={issue}
      style={{ color: 'var(--warning, #9a6500)', fontSize: 12, whiteSpace: 'normal' }}>
      {translateControlCenter(language, key)}
    </div>
  )
}
