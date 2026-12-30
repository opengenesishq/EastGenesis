import { useT } from '../../../i18n'
import { DisclosureSummary } from '../../DisclosureSummary'
import type { RoutingRulePreviewResult, RoutingRuleSource } from '../../../../../shared/routing-policy-types'

interface Props {
  preview: Pick<RoutingRulePreviewResult, 'matchedRules' | 'diagnostics'>
  rules?: readonly { id: string; name: string }[]
}

/** Source is main-owned evidence. A first migration preview cannot yet identify
 * which legacy disposition will assign the saved source. Never infer it here. */
export default function RoutingPreviewRuleSources({ preview, rules = [] }: Props): React.JSX.Element {
  const t = useT()
  const migrationPending = preview.diagnostics.some((item) => item.code === 'LEGACY_REVIEW_REQUIRED'
    && item.path === '$.migration' && item.severity === 'info')
  return <section data-routing-preview-rule-sources aria-label={t('rrMatchedSources')}>
    <h4>{t('rrMatched')}</h4>
    <ul>{preview.matchedRules.map((rule, index) => <li key={rule.id} data-routing-preview-source-rule={rule.id}>
      <strong>{rules.find((item) => item.id === rule.id)?.name || t('rrRuleNumber', { n: index + 1 })}</strong>
      <p data-routing-preview-source-label>{sourceLabel(rule.source, migrationPending, t)}</p>
      {rule.source.kind === 'legacy_settings' && <LegacySourceRecord source={rule.source} />}
    </li>)}</ul>
    {!preview.matchedRules.length && <p>{t('rrNoMatches')}</p>}
  </section>
}
function sourceLabel(source: RoutingRuleSource, migrationPending: boolean, t: ReturnType<typeof useT>): string {
  if (source.kind === 'legacy_settings') return t('rrLegacyNumber', { n: source.legacyIndex + 1 })
  return migrationPending ? t('rrPendingMigration') : t('rrManual')
}
function LegacySourceRecord({ source }: { source: Extract<RoutingRuleSource, { kind: 'legacy_settings' }> }): React.JSX.Element {
  const t = useT()
  return <details data-routing-preview-source-record><DisclosureSummary>{t('rrSourceRecord')}</DisclosureSummary>
    <dl><dt>{t('rrDigest')}</dt><dd>{source.legacyDigest}</dd><dt>{t('rrIndex')}</dt><dd>{source.legacyIndex + 1}</dd>
      {source.legacyId && <><dt>{t('rrRuleId')}</dt><dd>{source.legacyId}</dd></>}
    </dl>
  </details>
}
