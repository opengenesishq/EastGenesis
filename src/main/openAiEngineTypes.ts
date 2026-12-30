import type { OpenAIProtocol, ResponsesConversationContext } from '../shared/types'
import type { ProviderConnectionIdentity } from '../shared/provider-connection-identity'

export type ChatContent = string | Array<Record<string, unknown>>

export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool' | 'system'
  content: ChatContent | null
  tool_calls?: Array<Record<string, unknown>>
  tool_call_id?: string
}

export interface PendingToolCall {
  id: string
  name: string
  argsText: string
}

export interface TurnToolFailure {
  toolName: string
  toolUseId: string
  detail: string
}

export interface OpenAIErrorContext {
  providerId: string
  providerName: string
  baseUrl: string
  model: string
  protocol: OpenAIProtocol
}

export function isOpenAIConnectionIdentity(value: unknown): value is ProviderConnectionIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { generationId, revision } = value as Record<string, unknown>
  return typeof generationId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(generationId) &&
    typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0
}

export function isResponsesConversationContext(value: unknown): value is ResponsesConversationContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (!isNonEmptyString(record.responseId)) return false
  if (!isNonEmptyString(record.providerId)) return false
  if (!isNonEmptyString(record.model)) return false
  if (record.protocol !== 'responses') return false
  if (record.keyId !== undefined && !isNonEmptyString(record.keyId)) return false
  if (record.userMessageId !== undefined && !isNonEmptyString(record.userMessageId)) return false
  if (record.connectionIdentity !== undefined && !isOpenAIConnectionIdentity(record.connectionIdentity)) return false
  if (!isPositiveInteger(record.generation)) return false
  return typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim())
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

export function formatProviderErrorContext(context: OpenAIErrorContext): string {
  return `Provider: ${context.providerName} (${context.providerId}); baseUrl: ${context.baseUrl}; model: ${context.model}; protocol: ${context.protocol}`
}
