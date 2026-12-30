import { ROUTING_RULE_TRANSLATIONS } from '../../../i18n/routingRuleTranslations'
import type { AppLanguage, ProviderView } from '../../../../../shared/types'
import type { RoutingProviderOption } from './routing-ui-props'

/**
 * Build the editor catalog from the same persisted model evidence used by the
 * main-process router.  Unknown declarations stay selectable (the router can
 * still validate them at preview time); an explicitly failed probe is shown
 * as unavailable so a user cannot pin a known-bad model by accident.
 */
export function routingProviderOptions(providers: readonly ProviderView[], language: AppLanguage = 'zh'): RoutingProviderOption[] {
  return providers.map((provider) => {
    const modelProfiles = provider.advancedConfig?.modelProfiles ?? []
    const models = provider.models.map((model) => {
      const profile = modelProfiles.find((candidate) => candidate.model.toLowerCase() === model.toLowerCase()
        || candidate.aliases?.some((alias) => alias.toLowerCase() === model.toLowerCase()))
      const failed = profile?.verification?.generation === 'failed'
      return {
        model,
        displayName: profile?.displayName,
        available: !failed,
        ...(failed ? { reason: ROUTING_RULE_TRANSLATIONS.rrFailedProbe[language] } : {})
      }
    })
    return {
      id: provider.id,
      name: provider.name,
      available: Boolean(provider.ready),
      models
    }
  })
}
