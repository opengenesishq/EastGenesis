import { PROVIDER_PRESETS, type ProviderPreset } from '../../../shared/provider-presets'
import type { AppLanguage } from '../../../shared/types'

type PresetText = Pick<ProviderPreset, 'label' | 'hint'>

// Keep connection data and authored names separate from the built-in catalog copy.
const english: Record<string, { label?: string; hint: string }> = {
  'caogen-relay': {
    label: 'EastGenesis Relay',
    hint: 'Enter your API key to load available models. The endpoint and protocol are already set.'
  },
  openai: { hint: 'Use the Responses API. Enter your API key to load available models.' },
  anthropic: { hint: 'Use the Messages API. Enter your API key to load available models.' },
  gemini: { hint: 'Use the native Gemini API. Enter your Google AI Studio API key to load available models.' },
  'deepseek-chat': { hint: 'Use the OpenAI-compatible API. Enter your DeepSeek API key to load available models.' },
  deepseek: {
    label: 'DeepSeek · Anthropic compatible',
    hint: 'Use the Anthropic-compatible endpoint with your DeepSeek API key.'
  },
  kimi: {
    label: 'Kimi / Moonshot',
    hint: 'Use the Anthropic-compatible endpoint with your Moonshot API key.'
  },
  glm: {
    label: 'Zhipu GLM',
    hint: 'Use the Anthropic-compatible endpoint. Your Zhipu account determines model access.'
  },
  'glm-global': {
    label: 'Z.AI / GLM · Global',
    hint: 'Enter your Z.AI global API key. Accounts and quotas are separate from the China platform.'
  },
  qwen: {
    label: 'Qwen / Alibaba Cloud Model Studio',
    hint: 'Use a Beijing API key. You can change the endpoint for a specific workspace in connection details.'
  },
  'qwen-global': {
    label: 'Qwen / Model Studio · Global',
    hint: 'Use a Singapore API key. Beijing keys are separate. You can change your workspace endpoint in connection details.'
  },
  minimax: {
    label: 'MiniMax · China',
    hint: 'Use a MiniMax China API key. A fallback model is available if discovery fails. Your account determines the quota.'
  },
  'minimax-global': {
    label: 'MiniMax · Global',
    hint: 'Use a MiniMax global API key. Keys and balances are separate from the China platform.'
  },
  doubao: {
    label: 'Doubao / Volcengine Ark',
    hint: 'Enter your Ark API key and an enabled model ID or endpoint ID. The address and protocol are already set.'
  },
  grok: { hint: 'Enter your xAI API key to load the models available to your account.' },
  openrouter: { hint: 'Enter your OpenRouter API key to discover models from multiple providers.' },
  siliconflow: {
    label: 'SiliconFlow · China',
    hint: 'Enter your SiliconFlow China API key to load available models.'
  },
  'siliconflow-global': {
    label: 'SiliconFlow · Global',
    hint: 'Use a SiliconFlow global API key. Accounts and model catalogs may differ from the China platform.'
  },
  groq: { hint: 'Enter your Groq API key to load available models. Your account determines rate limits and quotas.' },
  mistral: { hint: 'Enter your Mistral API key to load the models available to your account.' },
  together: { hint: 'Enter your Together AI API key to load the model catalog.' },
  fireworks: { hint: 'Use your Fireworks AI API key and the model or deployment ID from your console.' },
  perplexity: {
    hint: 'Enter your Sonar API key. The default model is sonar. You can select another supported Sonar model in connection details.'
  },
  baichuan: { label: 'Baichuan AI', hint: 'Use your Baichuan API key and a model ID from your console.' },
  'azure-openai': { hint: 'Enter the /openai/v1 URL, API key and deployment name for your own Azure resource.' },
  ollama: {
    label: 'Ollama · Local',
    hint: 'No API key required. Start Ollama and install a model before fetching the local model list.'
  },
  lmstudio: {
    label: 'LM Studio · Local',
    hint: 'Start the local server and load a model. If authentication is enabled, switch to API key mode.'
  },
  'local-openai': {
    label: 'Local or self-hosted OpenAI API',
    hint: 'Enter your local endpoint, such as vLLM, to load models. Keyless connections require a loopback address.'
  },
  oneapi: {
    label: 'New API / One API Gateway',
    hint: 'Enter the gateway URL and token to load available models. Chat is the default protocol.'
  },
  litellm: {
    label: 'LiteLLM Gateway',
    hint: 'Enter the LiteLLM gateway URL and virtual key to load the models you can access.'
  },
  custom: {
    label: 'Custom service',
    hint: 'Enter the endpoint and credentials, then choose the OpenAI, Anthropic or Gemini protocol specified by your provider.'
  }
}

export function providerPresetText(preset: ProviderPreset, language: AppLanguage): PresetText {
  if (language !== 'en' || !PROVIDER_PRESETS.includes(preset)) return preset
  const text = english[preset.key]
  return text ? { label: text.label ?? preset.label, hint: text.hint } : preset
}
