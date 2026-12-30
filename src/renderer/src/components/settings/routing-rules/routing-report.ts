import { useStore } from '../../../store'
import { ROUTING_RULE_TRANSLATIONS as labels } from '../../../i18n/routingRuleTranslations'
import type { RoutingDiagnostic } from '../../../../../shared/routing-policy-types'

// Some older IPC fields contain rendered text, not message codes. Translate only
// known system messages for display. Never infer routing decisions from prose.
const generatedMessages = new Map(Object.entries(labels)
  .filter(([key]) => key.startsWith('rrMessage'))
  .map(([, text]) => [text.zh, text.en]))
generatedMessages.set('旧规则已变化或尚未检查，请先完成逐条处理。', labels.rrReviewLegacyChanged.en)
generatedMessages.set('请为每条旧规则选择唯一替换规则或停用；失效和重复的选择需要修复。', labels.rrReviewLegacyUnresolved.en)
generatedMessages.set('规则要求先使用首选模型，备选仅在允许的失败条件下参与。模型切换遵循你设置的备选顺序；下一目标不合格时暂停。',
  'Try the primary model first. On an allowed failure, follow your fallback order. Pause if the next model is ineligible.')
generatedMessages.set('规则要求先使用首选模型，备选仅在允许的失败条件下参与。备选由系统评分选择。',
  'Try the primary model first. On an allowed failure, choose a fallback by score.')

const strategies = new Map([labels.rrBalanced, labels.rrQuality, labels.rrCostTemplate, labels.rrSpeed].map(text => [text.zh, text.en]))
function englishMessage(value: string): string {
  const exact = generatedMessages.get(value)
  if (exact) return exact
  const ranked = /^通过本次约束检查的 (\d+) 个模型，按“(.+)”排序后选择此目标。$/.exec(value)
  if (ranked) return `Ranked ${ranked[1]} eligible models using “${strategies.get(ranked[2]) ?? ranked[2]}” and chose this model.`
  return value
    .replace(/^目标不可用：(.+)$/, 'Target unavailable · $1')
    .replace(/^能力 ([\d.]+)$/, 'Capability $1')
    .replace(/^质量 ([\d.]+)（可靠性 ([\d.]+)）$/, 'Quality $1 (reliability $2)')
    .replace(/^验收质量 ([\d.]+)（(\d+) 个终态样本）$/, 'Acceptance $1 ($2 completed samples)')
    .replace(/^速度 ([\d.]+)（延迟档 (.+)）$/, 'Speed $1 (latency class $2)')
    .replace(/^成本 ([\d.]+)（估算 (\$[\d.]+)）$/, 'Cost $1 (estimated $2)')
    .replace(/^健康 ([\d.]+)$/, 'Health $1')
    .replace(/^历史延迟 EMA ([\d.]+)ms$/, 'Historical latency EMA $1 ms')
}

export function useRoutingReport() {
  const language = useStore((state) => state.settings.language)
  const message = language === 'en' ? englishMessage : (value: string) => value
  const diagnostic = (item: RoutingDiagnostic): string => {
    const translated = message(item.message)
    const isChinese = /[\u4e00-\u9fff]/.test(translated)
    if (translated !== item.message || isChinese === (language === 'zh')) return translated
    const key = `rrDiagnostic_${item.code}` as const
    const summary = labels[key]?.[language]
    return summary ? [summary, item.path].filter(Boolean).join(' · ') : item.message
  }
  return { message, diagnostic }
}
