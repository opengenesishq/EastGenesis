// In-memory provider responses. No network requests, profile, credentials or tool execution.
// node --import tsx scripts/openai-stream-termination-required.ts
import assert from 'node:assert/strict'
import type { ServerResponse } from 'node:http'
import { test } from 'node:test'
import type { ModelAttemptUsage } from '../src/shared/model-attempt-types'
import {
  consumeOpenAIChatResponse,
  consumeOpenAIResponsesResponse,
  type OpenAIChatToolCall,
  type OpenAIResponsesToolCall
} from '../src/main/protocol-adapters/openai-compatible-stream'
import { consumeOpenAISse } from '../src/main/protocol-adapters/openai-sse'
import {
  AnthropicOpenAiGatewayError,
  forwardAnthropicMessagesResponse,
  translateOpenAiChatResponse
} from '../src/main/provider/anthropicOpenAiGateway'

const event = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n'
const done = 'data: [DONE]\n\n'
const chat = (delta: unknown, finish_reason: string | null = null) => event({ choices: [{ delta, finish_reason }] })
const text = chat({ content: '你好' })
const stop = chat({}, 'stop')
const call = (index: number, args: string) => ({
  id: 'test-' + index, index, type: 'function', function: { name: 'fixture', arguments: args }
})
const use = chat({ tool_calls: [call(0, '{}')] })
const toolEnd = chat({}, 'tool_calls')
const rText = event({ type: 'response.output_text.delta', delta: '你好' })
const tool = { type: 'function_call', name: 'fixture', call_id: 'call-1', arguments: '{}' }
const rUse = event({ type: 'response.output_item.done', output_index: 1, item: tool })
const complete = (extra: object = {}) => event({ type: 'response.completed', response: { status: 'completed', id: 'fixture', ...extra } })
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json; charset=UTF-8' } })
const usage = { prompt_tokens: 7, completion_tokens: 0 }

function probe(kind: 'chat' | 'responses', wire: string | Response) {
  const response = typeof wire === 'string' ? new Response(wire, { headers: { 'content-type': 'text/event-stream' } }) : wire
  const state = {
    text: '', usage: [] as ModelAttemptUsage[], cursors: [] as string[],
    chat: [] as OpenAIChatToolCall[], responses: [] as OpenAIResponsesToolCall[]
  }
  const callbacks = {
    appendText: (chunk: string) => { state.text += chunk },
    hasAssistantText: (fragment: string) => state.text.includes(fragment),
    rememberResponse: (id: string) => state.cursors.push(id),
    recordUsage: (_totals: unknown, reported: ModelAttemptUsage) => state.usage.push(reported)
  }
  const operation = kind === 'chat' ? consumeOpenAIChatResponse(response, state.chat, callbacks)
    : consumeOpenAIResponsesResponse(response, state.responses, callbacks)
  return { state, operation }
}

async function reject(kind: 'chat' | 'responses', wire: string | Response, expected: RegExp) {
  const { state, operation } = probe(kind, wire)
  await assert.rejects(operation, expected)
  assert.deepEqual(state.chat, [])
  assert.deepEqual(state.responses, [])
  assert.deepEqual(state.cursors, [])
  return state
}

for (const [name, wire] of [
  ['only finish_reason', text + stop],
  ['only [DONE]', text + done],
  ['final event without blank line', text + stop.trimEnd()],
  ['adjacent data lines', text.trimEnd() + '\n' + done],
  ['multiline JSON and comments', ': ping\n\ndata: {"choices":[\ndata: {"delta":{"content":"你好"}}]}\n\n' + done]
]) {
  test('chat accepts ' + name, async () => {
    const { state, operation } = probe('chat', wire)
    await operation
    assert.equal(state.text, '你好')
  })
}

test('chat preserves a split UTF-8 code point, CRLF and usage after finish_reason', async () => {
  const wire = (text + stop + event({ choices: [], usage }) + done).replaceAll('\n', '\r\n')
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of Buffer.from(wire)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    }
  }))
  const { state, operation } = probe('chat', response)
  await operation
  assert.equal(state.text, '你好')
  assert.deepEqual(state.usage, [{ inputTokens: 7, outputTokens: 0 }])
})

test('chat accepts split arguments and stable call order, including sparse indices', async () => {
  const wire = chat({ tool_calls: [call(5, '{'), call(2, '{"p":1}')] }) +
    chat({ tool_calls: [{ index: 5, function: { arguments: '}' } }] }) + toolEnd + done
  const { state, operation } = probe('chat', wire)
  await operation
  assert.deepEqual(state.chat, [
    { id: 'test-2', name: 'fixture', argsText: '{"p":1}' }, { id: 'test-5', name: 'fixture', argsText: '{}' }
  ])
})

test('chat application/json can return a message and complete tools', async () => {
  const { state, operation } = probe('chat', json({
    choices: [{ message: { content: '完整', tool_calls: [call(0, '{}')] }, finish_reason: 'tool_calls' }], usage
  }))
  await operation
  assert.equal(state.text, '完整')
  assert.equal(state.chat.length, 1)
  assert.deepEqual(state.usage, [{ inputTokens: 7, outputTokens: 0 }])
})

const badChat: Array<[string, string | Response, RegExp]> = [
  ['empty', new Response(null), /为空/],
  ['partial EOF', text, /提前结束/],
  ['empty [DONE]', done, /缺少/],
  ['partial tool EOF', use, /提前结束/],
  ['tool and length', use + chat({}, 'length') + done, /长度上限/],
  ['no tool before tool_calls', text + toolEnd, /缺少/],
  ['content filter', text + chat({}, 'content_filter') + done, /过滤/],
  ['unknown termination', text + chat({}, 'error') + done, /未正常结束/],
  ['truncated JSON', text + 'data: {"choices":\n\n' + done, /JSON/],
  ['invalid JSON object', text + 'data: null\n\n' + done, /有效事件/],
  ['tool before malformed sibling', chat({ tool_calls: [call(0, '{}'), call(1, '{')] }) + done, /参数/],
  ['array arguments', chat({ tool_calls: [call(1, '[]')] }) + done, /参数/],
  ['invalid tool index', chat({ tool_calls: [call(-1, '{}')] }) + done, /序号/],
  ['post-finish content', text + stop + text + done, /结束后仍有输出/],
  ['duplicate tool id', chat({ tool_calls: [call(0, '{}'), { ...call(1, '{}'), id: 'test-0' }] }) + done, /标识重复/],
  ['tool id changed', use + chat({ tool_calls: [{ index: 0, id: 'other' }] }) + done, /标识发生变化/],
  ['event-name error', text + 'event: error\n' + event({ type: 'provider_error', message: 'failed' }) + done, /failed/],
  ['unparseable JSON', new Response('fixture-private-part', { headers: { 'content-type': 'application/json' } }), /响应不完整/],
  ['JSON error', json({ error: { message: 'fixture failure' } }), /fixture failure/]
]
for (const [name, wire, error] of badChat) {
  test('chat rejects ' + name + ' without committing tools', async () => { await reject('chat', wire, error) })
}

test('chat in-band error keeps reported counters, never commits tools', async () => {
  const state = await reject('chat', use + event({ error: { message: 'failed' }, usage }) + done, /failed/)
  assert.deepEqual(state.usage, [{ inputTokens: 7, outputTokens: 0 }])
})

for (const [reason, expected] of [['length', /长度上限/], ['content_filter', /过滤/], ['unknown', /未正常结束/]] as const) {
  test('chat reads trailing usage after ' + reason + ' without reviving tools', async () => {
    const tail = event({ choices: [], usage: { prompt_tokens: 15, completion_tokens: 8 } })
    const state = await reject('chat', use + chat({}, reason) + tail + done, expected)
    assert.deepEqual(state.usage, [{ inputTokens: 15, outputTokens: 8 }])
  })
}

test('a later stop cannot undo truncation or commit its tool call', async () => {
  const state = await reject('chat', use + chat({}, 'length') + stop + done, /长度上限/)
  assert.deepEqual(state.usage, [])
})

test('truncation never displays trailing output or consumes bytes after [DONE]', async () => {
  const state = await reject('chat', text + chat({}, 'length') + text + use + done + event({ usage }), /长度上限/)
  assert.equal(state.text, '你好')
  assert.deepEqual(state.usage, [])
})

test('transport error after a tool fragment is propagated', async () => {
  let first = true
  const response = new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!first) return controller.error(new Error('simulated connection loss'))
      first = false
      controller.enqueue(Buffer.from(use))
    }
  }))
  await reject('chat', response, /connection loss/)
})

test('SSE cancels an open reader after [DONE]', async () => {
  let cancelled = false
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(Buffer.from(text + done)) },
    cancel() { cancelled = true }
  }))
  await probe('chat', response).operation
  assert(cancelled)
  assert.equal(response.body?.locked, false)
})

test('SSE abort interrupts an outstanding read and releases the provider', { timeout: 1000 }, async () => {
  let cancelled = false
  const controller = new AbortController()
  const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true } })
  const reading = consumeOpenAISse(stream, () => {}, { signal: controller.signal })
  controller.abort(new Error('fixture interruption'))
  await assert.rejects(reading, /fixture interruption/)
  assert(cancelled)
  assert.equal(stream.locked, false)
})

test('SSE preserves per-event and total size bounds', async () => {
  await assert.rejects(consumeOpenAISse(new Response(text).body!, () => {}, { maxEventBytes: 8 }), /事件超过/)
  await assert.rejects(consumeOpenAISse(new Response(text).body!, () => {}, { maxBytes: 8 }), /响应超过/)
})

test('Responses completed cursor, usage and final suffix are applied once', async () => {
  const wire = rText + complete({ output_text: '你好世界', usage: { input_tokens: 7, output_tokens: 0 } }) + done
  const { state, operation } = probe('responses', wire)
  await operation
  assert.equal(state.text, '你好世界')
  assert.deepEqual(state.usage, [{ inputTokens: 7, outputTokens: 0 }])
  assert.deepEqual(state.cursors, ['fixture'])
})

test('Responses accepts a completed stream without a cursor or [DONE]', async () => {
  const { state, operation } = probe('responses', rText + event({ type: 'response.completed', response: { output_text: '你好' } }))
  await operation
  assert.equal(state.text, '你好')
  assert.deepEqual(state.cursors, [])
})

test('Responses fragmented tool and completed output produce a single call', async () => {
  const wire = event({ type: 'response.output_item.added', output_index: 1, item: { ...tool, arguments: '' } }) +
    event({ type: 'response.function_call_arguments.delta', output_index: 1, delta: '{' }) +
    event({ type: 'response.function_call_arguments.done', output_index: 1, arguments: '{}' }) +
    rUse + complete({ output: [{ type: 'reasoning' }, tool] })
  const { state, operation } = probe('responses', wire)
  await operation
  assert.deepEqual(state.responses, [{ name: 'fixture', callId: 'call-1', argsText: '{}' }])
  assert.deepEqual(state.cursors, ['fixture'])
})

test('Responses application/json accepts complete text and tools', async () => {
  const { state, operation } = probe('responses', json({ id: 'fixture', status: 'completed', output: [
    { type: 'message', content: [{ type: 'output_text', text: '完整' }] }, tool
  ] }))
  await operation
  assert.equal(state.text, '完整')
  assert.equal(state.responses.length, 1)
  assert.deepEqual(state.cursors, ['fixture'])
})

const badResponses: Array<[string, string | Response, RegExp]> = [
  ['partial EOF', rText, /提前结束/],
  ['missing completion with [DONE]', rText + rUse + done, /提前结束/],
  ['incomplete', rUse + event({ type: 'response.incomplete', response: { id: 'unused' } }) + done, /未完成/],
  ['cancelled', rUse + event({ type: 'response.cancelled' }), /未完成/],
  ['failed', rUse + event({ type: 'response.failed', response: { error: { message: 'failure' } } }), /failure/],
  ['in-band error', rUse + event({ type: 'error', message: 'failure' }) + done, /failure/],
  ['error after completion', rUse + complete() + event({ error: { message: 'failure' } }), /failure/],
  ['completion with error status', rUse + complete({ status: 'incomplete' }), /未完成/],
  ['invalid arguments', complete({ output: [{ ...tool, arguments: '{' }] }), /参数/],
  ['invalid call identity', complete({ output: [{ ...tool, call_id: '' }] }), /标识/],
  ['invalid completed record', event({ type: 'response.completed' }), /缺少/],
  ['in-progress final tool', complete({ output: [{ ...tool, status: 'in_progress' }] }), /工具调用不完整/],
  ['duplicate tool id', complete({ output: [tool, tool] }), /标识重复/],
  ['changed tool id', rUse + complete({ output: [{ type: 'reasoning' }, { ...tool, call_id: 'other' }] }), /标识发生变化/],
  ['changed tool name', rUse + complete({ output: [{ type: 'reasoning' }, { ...tool, name: 'other' }] }), /工具名称发生变化/],
  ['malformed final frame', rUse + complete() + 'data: {"type":', /JSON/],
  ['JSON incomplete', json({ status: 'incomplete', id: 'unused', output: [tool] }), /未完成/]
]
for (const [name, wire, error] of badResponses) {
  test('Responses rejects ' + name + ' without committing cursor or tools', async () => { await reject('responses', wire, error) })
}

test('Responses error frames preserve measured usage', async () => {
  const state = await reject('responses', event({ type: 'response.incomplete', response: { usage } }), /未完成/)
  assert.deepEqual(state.usage, [{ inputTokens: 7, outputTokens: 0 }])
})

function gateway(wire: string) {
  const output = { bytes: '', ended: false }
  const response = {
    setHeader() {},
    write(data: string) { output.bytes += data; return true },
    end() { output.ended = true }
  } as unknown as ServerResponse
  const operation = forwardAnthropicMessagesResponse(new Response(wire), response, new AbortController().signal, 'fixture', true)
  return { output, operation }
}

for (const [name, wire] of [
  ['text EOF', text], ['tool EOF', use], ['empty [DONE]', done],
  ['truncated tool arguments', chat({ tool_calls: [call(0, '{')] }) + done],
  ['incomplete tools', use + chat({}, 'length') + done],
  ['duplicate tool id', chat({ tool_calls: [call(0, '{}'), { ...call(1, '{}'), id: 'test-0' }] }) + done],
  ['malformed JSON', text + 'data: {"x":'], ['error', use + event({ error: 'failure' }) + done]
]) {
  test('gateway rejects ' + name + ' without synthesizing message_stop or tool_use', async () => {
    const { output, operation } = gateway(wire)
    await assert.rejects(operation, e => e instanceof AnthropicOpenAiGatewayError && e.status === 502)
    assert.equal(output.ended, false)
    assert.doesNotMatch(output.bytes, /message_stop|"tool_use"/)
  })
}

test('gateway preserves translated text, trailing usage and a single message_stop', async () => {
  const { output, operation } = gateway(text + stop + event({ usage }) + done)
  assert.deepEqual(await operation, { inputTokens: 7, outputTokens: 0 })
  assert.match(output.bytes, /你好/)
  assert.equal(output.bytes.split('event: message_stop').length - 1, 1)
  assert.equal(output.ended, true)
})

test('gateway accepts an empty opening tool fragment followed by full arguments and only finish_reason', async () => {
  const { output, operation } = gateway(chat({ tool_calls: [call(0, '')] }) +
    chat({ tool_calls: [{ index: 0, function: { arguments: '{}' } }] }) + toolEnd)
  await operation
  assert.match(output.bytes, /"tool_use"/)
  assert.match(output.bytes, /event: message_stop/)
})

test('gateway preserves explicit text limits but rejects tool calls with truncated JSON replies', () => {
  const translate = (message: object) => translateOpenAiChatResponse({ choices: [{ message, finish_reason: 'length' }] }, 'fixture')
  assert.equal(translate({ content: 'partial' }).body.stop_reason, 'max_tokens')
  assert.throws(() => translate({ tool_calls: [call(0, '{}')] }), AnthropicOpenAiGatewayError)
})
