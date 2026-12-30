import { ROUTING_RULE_TRANSLATIONS } from '../../../i18n/routingRuleTranslations'
import type { AppLanguage } from '../../../../../shared/types'
import type { RoutingRuleDraftV1 } from '../../../../../shared/routing-policy-types'
import { ROUTING_RULE_LIMITS } from '../../../../../shared/routing-policy-parser'

export const ROUTING_RULE_TEMPLATES = [
  { id: 'balanced', label: 'rrBalancedTemplate', description: 'rrBalancedDescription', strategy: 'balanced', when: {} },
  { id: 'quality', label: 'rrQuality', description: 'rrQualityDescription', strategy: 'quality', when: {} },
  { id: 'cost', label: 'rrCostTemplate', description: 'rrCostDescription', strategy: 'cost', when: {} },
  { id: 'speed', label: 'rrSpeed', description: 'rrSpeedDescription', strategy: 'speed', when: {} },
  { id: 'coding', label: 'rrCodingTemplate', description: 'rrCodingDescription', strategy: 'quality', when: { taskKinds: ['coding', 'testing', 'review'] } },
  { id: 'research', label: 'rrResearchTemplate', description: 'rrResearchDescription', strategy: 'balanced', when: { taskKinds: ['research', 'summarization', 'documentation'] } }
] as const satisfies readonly { id: string; label: string; description: string; strategy: RoutingRuleDraftV1['strategy']; when: RoutingRuleDraftV1['when'] }[]

export type RoutingRuleTemplateId = typeof ROUTING_RULE_TEMPLATES[number]['id']

/** Templates create ordinary editable drafts. They never persist or bypass routing constraints. */
export function createRoutingRuleDraft(rules: readonly RoutingRuleDraftV1[], templateId?: RoutingRuleTemplateId, language: AppLanguage = 'zh'): RoutingRuleDraftV1 {
  const template = ROUTING_RULE_TEMPLATES.find(item => item.id === templateId) ?? ROUTING_RULE_TEMPLATES[0]
  const baseName = ROUTING_RULE_TRANSLATIONS[templateId ? template.label : 'rrCustomRule'][language]
  let name = baseName, suffix = 2
  while (rules.some(rule => rule.name === name)) name = `${baseName} ${suffix++}`
  return {
    id: `route-${crypto.randomUUID()}`, name, enabled: true,
    priority: Math.min(ROUTING_RULE_LIMITS.maxPriority, Math.max(-1, ...rules.map(rule => rule.priority)) + 1),
    scope: { kind: 'global' }, when: JSON.parse(JSON.stringify(template.when)) as RoutingRuleDraftV1['when'],
    selection: { kind: 'global_auto' }, strategy: template.strategy, failure: { kind: 'pause' }, expectedVersion: null
  }
}
