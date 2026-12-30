import type { ModelAttemptUsage } from '../../shared/model-attempt-types'
import { usageForPricing } from '../model/provider-token-usage'
import { getProvider } from '../providers'
import {
  builtinOpenAiPricingForModel,
  estimateProviderCostUsd,
  providerPricingForModel
} from './providerAdvancedConfig'

export interface ModelAttemptCostIdentity {
  providerId: string
  model: string
  protocol: string
}

export function canEstimateModelAttemptCost(input: ModelAttemptCostIdentity): boolean {
  return pricingForAttempt(input) !== undefined
}

export function estimateModelAttemptCostUsd(
  input: ModelAttemptCostIdentity,
  usage: ModelAttemptUsage | undefined
): number | undefined {
  const measured = usageForPricing(usage, input.protocol)
  return measured ? estimateProviderCostUsd(pricingForAttempt(input), measured) : undefined
}

function pricingForAttempt(input: ModelAttemptCostIdentity) {
  const provider = input.providerId.trim() ? getProvider(input.providerId) : undefined
  const configured = providerPricingForModel(provider?.advancedConfig, input.model)
  if (configured) return configured
  if (input.protocol.startsWith('openai.')) return builtinOpenAiPricingForModel(input.model)
  return undefined
}
