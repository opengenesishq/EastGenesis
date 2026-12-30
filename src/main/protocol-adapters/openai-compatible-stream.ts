import type { UsageTotals } from '../../shared/types'
import type { ModelAttemptUsage } from '../../shared/model-attempt-types'
import { messageUsage, usageTotals } from '../model/provider-token-usage'
import { consumeOpenAISse } from './openai-sse'

export interface OpenAIChatToolCall {
  id: string
  name: string
  argsText: string
}

export interface OpenAIResponsesToolCall {
  callId: string
  name: string
  argsText: string
}

interface OpenAIStreamCallbacks {
  appendText(text: string): void
  recordUsage(usage: UsageTotals, reported: ModelAttemptUsage): void
}

interface OpenAIResponsesStreamCallbacks extends OpenAIStreamCallbacks {
  hasAssistantText(text: string): boolean
  rememberResponse(responseId: string): void
}

export async function consumeOpenAIChatResponse(
  response: Response,
  toolCalls: OpenAIChatToolCall[],
  callbacks: OpenAIStreamCallbacks
): Promise<void> {
  const pending = new Map<number, OpenAIChatToolCall>()
  let finish: unknown
  let finishError: Error | undefined
  let hasText = false
  const json = isJson(response)
  const consume = (record: Record<string, unknown>): void => {
    // A failed finish can precede the provider's separate usage-only frame.
    // Keep the failure final and drain only counters, never more text or tools.
    if (finishError) {
      if (record.choices == null || (Array.isArray(record.choices) && !record.choices.length)) {
        recordUsage(record.usage, callbacks)
      }
      return
    }
    recordUsage(record.usage, callbacks)
    if (record.error || record.type === 'error') {
      throw new Error(openAIErrorMessage(record.error ?? record) || 'Chat Completions 返回错误')
    }
    const choice = Array.isArray(record.choices) ? asRecord(record.choices[0]) : null
    if (!choice) return // A final usage-only chunk has no choices.
    const delta = asRecord(json ? choice.message : choice.delta)
    const text = delta?.content ?? delta?.refusal
    if (finish != null && (text || delta?.tool_calls)) throw new Error('Chat Completions 结束后仍有输出')
    if (typeof text === 'string' && text) {
      callbacks.appendText(text)
      hasText = true
    }
    if (Array.isArray(delta?.tool_calls)) {
      for (const [position, raw] of delta.tool_calls.entries()) {
        const call = asRecord(raw)
        if (!call) throw new Error('Chat Completions 工具调用格式错误')
        const slot = ensureSlot(pending, call.index ?? position, () => ({ id: '', name: '', argsText: '' }))
        if (typeof call.id === 'string' && call.id) {
          if (slot.id && slot.id !== call.id) throw new Error('Chat Completions 工具调用标识发生变化')
          slot.id = call.id
        }
        const fn = asRecord(call.function)
        if (typeof fn?.name === 'string') slot.name += fn.name
        if (typeof fn?.arguments === 'string') slot.argsText += fn.arguments
      }
    }
    if (choice.finish_reason != null) {
      finish = choice.finish_reason
      if (finish === 'length') finishError = new Error('模型输出达到长度上限，回复不完整。请缩短问题或分步重试。')
      else if (finish === 'content_filter') finishError = new Error('模型回复被内容过滤，未完整生成。')
      else if (finish !== 'stop' && finish !== 'tool_calls' && finish !== 'function_call') {
        finishError = new Error('Chat Completions 未正常结束，请重试。')
      }
    }
  }
  let done = false
  if (json) consume(await readJson(response))
  else {
    if (!response.body) throw new Error('Chat Completions 响应为空')
    done = await consumeOpenAISse(response.body, consume)
  }
  if (finishError) throw finishError
  // Some compatible servers only send [DONE], others only finish_reason.
  // Transport EOF on its own never certifies text or authorizes a tool call.
  if (!done && finish == null) throw new Error('Chat Completions 回复提前结束，未收到完成标记。请重试。')
  if (!pending.size && (!hasText || finish === 'tool_calls' || finish === 'function_call')) {
    throw new Error('Chat Completions 缺少完整的回复或工具调用')
  }
  toolCalls.push(...validatedCalls(pending))
}

export async function consumeOpenAIResponsesResponse(
  response: Response,
  toolCalls: OpenAIResponsesToolCall[],
  callbacks: OpenAIResponsesStreamCallbacks
): Promise<void> {
  const pending = new Map<number, OpenAIResponsesToolCall>()
  let completed: Record<string, unknown> | null = null
  let streamedText = ''
  if (isJson(response)) completed = await readJson(response)
  else {
    if (!response.body) throw new Error('Responses 响应为空')
    await consumeOpenAISse(response.body, record => {
      const type = record.type
      if (type === 'error' || type === 'response.failed' || type === 'response.incomplete' ||
          type === 'response.cancelled' || type === 'response.canceled' || record.error) {
        const failed = asRecord(record.response)
        recordUsage(failed?.usage ?? record.usage, callbacks)
        throw new Error(openAIErrorMessage(failed?.error ?? record.error ?? record) || 'Responses 回复未完成，请重试。')
      }
      if (completed) throw new Error('Responses 结束后仍有输出')
      if (type === 'response.completed') {
        completed = asRecord(record.response)
        if (!completed) throw new Error('Responses 缺少完整的结束事件')
      } else if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
        if (typeof record.delta === 'string' && record.delta) {
          streamedText += record.delta
          callbacks.appendText(record.delta)
        }
      } else if (type === 'response.function_call_arguments.delta' || type === 'response.function_call_arguments.done') {
        const slot = responseToolSlot(pending, record.output_index)
        if (typeof record.delta === 'string') slot.argsText += record.delta
        if (typeof record.arguments === 'string') slot.argsText = record.arguments
      } else if (type === 'response.output_item.added' || type === 'response.output_item.done') {
        applyResponseToolItem(pending, record.output_index, asRecord(record.item), type === 'response.output_item.done')
      }
    })
  }
  // Neither [DONE] nor EOF can replace the Responses completion event. Keep
  // tools and the continuation cursor private until the entire turn validates.
  if (!completed) throw new Error('Responses 回复提前结束，未收到 response.completed。请重试。')
  recordUsage(completed.usage, callbacks)
  if (completed.error || (completed.status != null && completed.status !== 'completed')) {
    throw new Error(openAIErrorMessage(completed.error) || 'Responses 回复未完成，请重试。')
  }
  if (Array.isArray(completed.output)) {
    for (const [index, item] of completed.output.entries()) applyResponseToolItem(pending, index, asRecord(item))
  }
  const calls = validatedCalls(pending)
  const text = extractOpenAIResponseText(completed)
  if (text && !callbacks.hasAssistantText(text)) {
    callbacks.appendText(text.startsWith(streamedText) ? text.slice(streamedText.length) : text)
  }
  if (!streamedText && !text && !calls.length && !completed.id) throw new Error('Responses 缺少完整的回复或工具调用')
  if (typeof completed.id === 'string' && completed.id) callbacks.rememberResponse(completed.id)
  toolCalls.push(...calls)
}

function responseToolSlot(calls: Map<number, OpenAIResponsesToolCall>, index: unknown): OpenAIResponsesToolCall {
  return ensureSlot(calls, index ?? 0, () => ({ callId: '', name: '', argsText: '' }))
}

function applyResponseToolItem(
  calls: Map<number, OpenAIResponsesToolCall>,
  index: unknown,
  item: Record<string, unknown> | null,
  final = true
): void {
  if (item?.type !== 'function_call') return
  if (item.status != null && item.status !== 'completed' && (final || item.status !== 'in_progress')) {
    throw new Error('Responses 工具调用不完整')
  }
  const slot = responseToolSlot(calls, index)
  if (typeof item.call_id === 'string') {
    if (slot.callId && slot.callId !== item.call_id) throw new Error('Responses 工具调用标识发生变化')
    slot.callId = item.call_id
  }
  if (typeof item.name === 'string') {
    if (slot.name && slot.name !== item.name) throw new Error('Responses 工具名称发生变化')
    slot.name = item.name
  }
  if (typeof item.arguments === 'string' && item.arguments) slot.argsText = item.arguments
}

function isJson(response: Response): boolean {
  return /^application\/(?:[^;\s]+\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const record = asRecord(await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw new Error('OpenAI JSON 响应不完整或格式错误')
    throw error
  }))
  if (!record) throw new Error('OpenAI JSON 响应格式错误')
  return record
}

function ensureSlot<T>(calls: Map<number, T>, index: unknown, create: () => T): T {
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) {
    throw new Error('OpenAI 工具调用序号错误')
  }
  const slot = calls.get(index) ?? create()
  calls.set(index, slot)
  return slot
}

function validatedCalls<T extends OpenAIChatToolCall | OpenAIResponsesToolCall>(calls: Map<number, T>): T[] {
  const ids = new Set<string>()
  return [...calls].sort(([a], [b]) => a - b).map(([, call]) => {
    const id = ('callId' in call ? call.callId : call.id).trim()
    if (!call.name.trim() || ('callId' in call && !id)) throw new Error('OpenAI 工具调用缺少名称或标识')
    if (id && ids.has(id)) throw new Error('OpenAI 工具调用标识重复，本次未执行。')
    if (id) ids.add(id)
    let args: unknown
    try { args = JSON.parse(call.argsText) } catch { /* Invalid fragments must never become a call with {}. */ }
    if (!asRecord(args)) throw new Error('工具参数不完整或格式错误，本次未执行。请重试。')
    return call
  })
}

function recordUsage(value: unknown, callbacks: OpenAIStreamCallbacks): void {
  const reported = messageUsage(value)
  if (reported) callbacks.recordUsage(usageTotals(reported), reported)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function openAIErrorMessage(error: unknown): string {
  if (!error) return ''
  if (typeof error === 'string') return error
  if (typeof error !== 'object') return String(error)
  const record = error as Record<string, unknown>
  return typeof record.message === 'string' ? record.message : ''
}

function extractOpenAIResponseText(value: unknown): string {
  const record = asRecord(value)
  if (!record) return ''
  if (typeof record.output_text === 'string') return record.output_text
  const output = Array.isArray(record.output) ? record.output : []
  return output.map((item) => {
    const content = asRecord(item)?.content
    if (!Array.isArray(content)) return ''
    return content.map((part) => {
      const block = asRecord(part)
      return typeof block?.text === 'string' ? block.text : ''
    }).join('')
  }).join('')
}
