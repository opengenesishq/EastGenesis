// node scripts/model-attempt-usage-required.mjs [new-report.json]
// Local in-memory responses and a SQL.js database. No desktop profile or external model.
import assert from 'node:assert/strict'
import { createRequire, Module } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Socket } from 'node:net'
import initSqlJs from 'sql.js'
import 'tsx/cjs'

const require = createRequire(import.meta.url)
const root = mkdtempSync(join(tmpdir(), 'eg-token-usage-'))
for (const key of Object.keys(process.env)) if (/^(CAOGEN_|OPENAI_|ANTHROPIC_|GEMINI_)/.test(key)) delete process.env[key]
Object.assign(process.env, { CAOGEN_TEST_USER_DATA: root, CAOGEN_USER_DATA_DIR: root, USERPROFILE: root, HOME: root })
let networkAttempts = 0
const block = () => { networkAttempts++; throw Error('No network in usage test') }
globalThis.fetch = block
Socket.prototype.connect = block

const provider = {
  id: 'office', name: 'Test', engine: 'openai', authMode: 'none', baseUrl: 'https://fixture.invalid',
  models: ['fixture'], openaiProtocol: 'chat',
  advancedConfig: { modelProfiles: [{ model: 'fixture', pricing: {
    currency: 'USD', inputPerMillion: 4, outputPerMillion: 8, cacheReadPerMillion: 1, cacheWritePerMillion: 6
  } }] }
}
const original = Module._load
Module._load = function (name, ...rest) {
  if (name === 'electron') return {
    app: { getPath: () => root, isPackaged: false }, safeStorage: { isEncryptionAvailable: () => false }
  }
  if (name === '../providers') return {
    getProvider: () => provider, listProviders: () => [provider], decryptProviderToken: () => '',
    providerAuthMode: () => 'none', providerCredentialHeaders: () => ({})
  }
  if (name === '../settings') return { getSettings: () => ({ defaultProviderId: 'office' }) }
  return original.call(this, name, ...rest)
}
const { modelAttemptUsage, messageUsage, usageForPricing } = require('../src/main/model/provider-token-usage.ts')
const { normalizeModelAttemptUsage } = require('../src/shared/model-attempt-types.ts')
const { estimateModelAttemptCostUsd } = require('../src/main/provider/modelAttemptCost.ts')
const { summarizeProviderUsage } = require('../src/main/provider/providerUsageSummary.ts')
const { ProviderGatewayUsageScanner } = require('../src/main/provider/providerGatewayResponse.ts')
const { translateOpenAiChatResponse, forwardAnthropicMessagesResponse } = require('../src/main/provider/anthropicOpenAiGateway.ts')
const { OpenAIModelAttemptTracker, modelAttemptUsageDelta } = require('../src/main/task/openai-model-attempt-runtime.ts')
const { AnthropicModelAttemptTracker } = require('../src/main/task/anthropic-model-attempt-runtime.ts')
const { createModelDagDecomposer } = require('../src/main/agent/model-dag-decomposer.ts')
const { streamAnthropicMessage } = require('../src/main/anthropicMessagesAdapter.ts')
const { streamGoogleGenAiMessage } = require('../src/main/googleGenAiAdapter.ts')
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { AnthropicEngine } = require('../src/main/anthropicEngine.ts')
const { startModelAttempt, completeModelAttempt, verifyModelAttemptLedger, selectModelAttempts } = require('../src/main/task/model-attempt-store.ts')
const { readBudgetDocument, readRequestBudgetSnapshot } = require('../src/main/budget/request-budget-store.ts')
Module._load = original

const SQL = await initSqlJs()
const db = new SQL.Database()
db.run("CREATE TABLE workflow_runs (id TEXT PRIMARY KEY, project_id TEXT, goal_id TEXT, work_item_id TEXT NOT NULL, status TEXT NOT NULL); INSERT INTO workflow_runs VALUES ('run', 'project', 'goal', 'work', 'executing')")
const checks = []
const check = (name, actual, expected) => {
  assert.deepEqual(actual, expected, name)
  checks.push(name)
}
const start = {
  id: 'historical', commandId: 'historical-start', requestId: 'historical-request', runId: 'run',
  providerId: 'office', model: 'fixture', protocol: 'openai.chat-completions', adapterVersion: 'legacy',
  contextDigest: 'a'.repeat(64), routeReason: 'historical fixture', startedAt: 10
}
const done = {
  commandId: 'historical-done', expectedRevision: 1, status: 'succeeded', completedAt: 11,
  usage: { inputTokens: 100, outputTokens: 4, cacheReadTokens: 30 }, costUsd: 0.123
}
startModelAttempt(db, start)
const old = completeModelAttempt(db, start.id, done)
// Values recorded from the previous implementation using this exact synthetic row.
check('legacy complete record unchanged', old.recordDigest, 'aeafcc646e46e7f7e6b85ca73c73ad650502bc96e025916b60812f338efb2e30')
check('legacy completion unchanged', old.completionPayloadDigest, '497b139e02a1da68c02dda6782bee7f1e7597a7f05c57117fd0db7c6a4a9a538')
check('legacy events unchanged', verifyModelAttemptLedger(db).lastDigest, 'c69f7b5fee1a14ceab4405d7e092d988408d40e1f82618f578bd3a2507a8c212')

const chat = 'openai.chat-completions'
const responses = 'openai.responses'
const gemini = 'google.generative-language'
const anthropic = 'anthropic.messages'
const allZero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
const zeroIO = { inputTokens: 0, outputTokens: 0 }
const partial = { inputTokens: 0 }
const inclusive = { inputTokens: 100, outputTokens: 4, cacheReadTokens: 30 }
const wireUsage = { prompt_tokens: 100, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 30 } }
const signal = new AbortController().signal
const run = { id: 'run', sessionId: 's', steps: [] }
const model = { providerId: provider.id, model: 'fixture' }
const cost = (protocol, usage) => estimateModelAttemptCostUsd({ ...model, protocol }, usage)
const read = () => selectModelAttempts(db, { runId: 'run' }).attempts
const calls = []
let time = 100
const dependencies = {
  start: async input => startModelAttempt(db, input),
  complete: async (id, input) => {
    const entry = completeModelAttempt(db, id, input)
    calls.push(entry)
    return entry
  },
  now: () => ++time,
  getRetryAuthorization: async () => null
}
const last = () => calls.at(-1)
const data = obj => 'data: ' + JSON.stringify(obj) + '\n\n'
const sse = events => new Response(events.map(data).join(''), { headers: { 'content-type': 'text/event-stream' } })
const answer = usage => ({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage })
const delta = { choices: [{ delta: { content: 'hello' }, finish_reason: 'stop' }] }
const empty = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
const full = { input: 70, output: 4, cacheRead: 30, cacheCreation: 0 }

for (const [i, value] of [undefined, null, -1, 0.5, '0', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, {}, []].entries()) {
  check('invalid or absent wire field ' + i, modelAttemptUsage({ input: value }), undefined)
  check('valid sibling preserved ' + i, modelAttemptUsage({ input: value, output: 0 }), { outputTokens: 0 })
  if (value !== undefined) {
    assert.throws(() => normalizeModelAttemptUsage({ inputTokens: value, outputTokens: 0 }), { code: 'MODEL_ATTEMPT_INVALID_INPUT' })
    checks.push('reject malformed ledger write ' + i)
  }
}
assert.throws(() => normalizeModelAttemptUsage({}), { code: 'MODEL_ATTEMPT_INVALID_INPUT' })
checks.push('empty ledger object refused')
check('unknown wire fields only', messageUsage({ total_tokens: 500 }), undefined)
check('zero input only', messageUsage({ input_tokens: 0 }), partial)
check('cache-only sample', modelAttemptUsage({ cacheRead: 0, cacheWrite: 0 }), { cacheReadTokens: 0, cacheWriteTokens: 0 })
check('four explicit zeroes retained', modelAttemptUsage({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }), allZero)
check('no change to legacy cumulative counter', modelAttemptUsageDelta(full, { ...full }), undefined)
check('first explicit zero legacy snapshot', modelAttemptUsageDelta(undefined, empty), allZero)
check('invalid cache count is unpriced', usageForPricing({ ...inclusive, cacheReadTokens: -1 }, chat), undefined)
check('cache exceeding input is unpriced', cost(chat, { ...inclusive, cacheReadTokens: 101 }), undefined)
check('missing output is unpriced', cost(chat, { inputTokens: 100 }), undefined)
check('missing input is unpriced', cost(gemini, { outputTokens: 7 }), undefined)
check('zero charge known', cost(chat, zeroIO), 0)
for (const protocol of [chat, responses, gemini, 'gateway.' + chat, 'gateway.' + responses, 'gateway.' + gemini, 'gateway.' + anthropic]) {
  check('cache subset charged once ' + protocol, cost(protocol, inclusive), 0.000342)
}
check('native messages uses separate counters', cost(anthropic, { ...inclusive, cacheWriteTokens: 5 }), 0.000492)
check('unrecognized protocol left separate', cost('other', inclusive), 0.000462)

const tracker = new OpenAIModelAttemptTracker(dependencies)
tracker.startTurn('chat')
const turn = Object.assign(Object.create(OpenAIEngine.prototype), {
  meta: {}, pendingToolCalls: [], pendingResponseCalls: [], assistantText: '',
  appendText(text) { this.assistantText += text },
  rememberResponsesContext() {},
  recordContextTokens(count) { this.meta.contextTokens = count }
})
let measurements = 0
const request = (protocol, transport, consume) => tracker.fetch({
  run, ...model, protocol, url: provider.baseUrl, init: {}, auth: {}, signal,
  executeFetch: transport, estimateCost: usage => cost(protocol, usage),
  consume: consume ?? ((response, record) => protocol === chat
    ? turn.consumeChatStream(response, record) : turn.consumeResponse(response, record)),
  recordUsage: (usage, reported) => { measurements++; turn.recordTurnUsage(usage, reported) }
})
await request(chat, async () => sse([
  { ...delta, usage: { prompt_tokens: 100 } },
  { choices: [], usage: { completion_tokens: 2 } },
  { choices: [], usage: { completion_tokens: 4, prompt_tokens_details: { cached_tokens: 30 } } },
  { choices: [], usage: wireUsage }, { choices: [], usage: null }
]))
check('Chat SSE cumulative fields', last().usage, inclusive)
check('Chat SSE counted once', measurements, 1)
check('Chat estimated once', last().costUsd, 0.000342)
check('turn counters disjoint', turn.meta.usage, full)
check('cache included once in context', turn.meta.contextTokens, 100)
await request(chat, async () => Response.json(answer()))
check('missing after a valid response', last().usage, undefined)
check('missing response not priced', last().costUsd, undefined)
check('no fabricated turn observation', measurements, 1)
await request(chat, async () => Response.json(answer({ prompt_tokens: 0, completion_tokens: 0 })))
check('explicit zero after a valid response', last().usage, zeroIO)
check('observed even when unchanged', measurements, 2)
check('zero response price', last().costUsd, 0)
await request(chat, async () => Response.json(answer({ completion_tokens: 9 })))
check('output-only response', last().usage, { outputTokens: 9 })
check('output-only has no price', last().costUsd, undefined)
check('no context reset on missing input', turn.meta.contextTokens, 100)
await request(responses, async () => sse([
  { type: 'response.completed', response: { status: 'completed', id: 'fixture', output_text: 'ok',
    usage: { input_tokens: 100, output_tokens: 4, input_tokens_details: { cached_tokens: 30 } } } }
]))
check('Responses SSE cached field', last().usage, inclusive)
check('turn total across multiple calls', turn.meta.usage, { ...full, input: 140, output: 17, cacheRead: 60 })
await request(responses, async () => Response.json({ id: 'fixture', output_text: 'ok', usage: { input_tokens: 0 } }))
check('Responses JSON partial zero', last().usage, partial)
await assert.rejects(request(responses, async () => sse([
  { type: 'response.incomplete', response: { usage: { input_tokens: 0, output_tokens: 2 } } }
])))
check('failed request retains its own counters', [last().status, last().usage], ['failed', { inputTokens: 0, outputTokens: 2 }])
tracker.discardPendingFailover()
let transports = 0
await request(chat, async () => {
  if (transports++ === 0) throw Error('synthetic network interruption')
  return Response.json(answer({ completion_tokens: 0 }))
})
const retry = calls.at(-2)
check('failed transport has no inherited usage', [retry.status, retry.usage, retry.costUsd], ['failed', undefined, undefined])
check('recovered request is separate', [last().failoverFromAttemptId, last().usage], [retry.id, { outputTokens: 0 }])
const summary = Object.assign(Object.create(OpenAIEngine.prototype), {
  effectiveModel: () => 'fixture',
  fetchWithRetry: async (_url, init, _signal, _auth, consume) => {
    assert.equal(JSON.parse(init.body).stream, false)
    return request(chat, async () => Response.json(answer({ prompt_tokens: 0 })), consume)
  }
})
const summaryText = await summary.summarizeChunk('fixture', { baseUrl: provider.baseUrl, headers: {}, provider },
  { declared: true, windowTokens: 32000 })
check('nonstreaming summary request', [summaryText, last().usage, last().costUsd], ['ok', partial, undefined])
const prior = turn.meta.usage
await request(chat, async () => Response.json(answer({ prompt_tokens: 2, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 3 } })))
check('contradictory cache count kept for audit', [last().usage, last().costUsd], [{inputTokens: 2, outputTokens: 0, cacheReadTokens: 3}, undefined])
check('contradictory cache count does not inflate turn', turn.meta.usage, { ...prior, input: prior.input + 2 })
await request(chat, async () => Response.json(answer({ prompt_tokens_details: { cached_tokens: 3 } })))
check('cache-only sample retained without a prompt count', turn.meta.usage, { ...prior, input: prior.input + 2, cacheRead: prior.cacheRead + 3 })

const msg = usage => ({ id: 'test', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }],
  stop_reason: 'end_turn', usage })
const google = usageMetadata => ({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }], usageMetadata })
const adapter = (stream, response) => stream({
  endpoint: provider.baseUrl, headers: {}, signal,
  request: { model: model.model, messages: [{ role: 'user', content: 'fixture' }], maxTokens: 32 },
  fetch: async () => response
})
const googleIdentity = { protocol: gemini, adapterVersion: 'google-generative-language-v1beta',
  executorComponent: 'google_genai_runtime', label: 'Google' }
const streamTurn = async (protocol, response) => {
  const gem = protocol === gemini
  const wrapper = new AnthropicModelAttemptTracker(dependencies, gem ? googleIdentity : undefined)
  wrapper.startTurn(protocol + '-' + calls.length)
  const result = await wrapper.execute({
    ...model, run, auth: {}, endpoint: provider.baseUrl, body: {}, signal, estimateCost: usage => cost(protocol, usage),
    operation: () => adapter(gem ? streamGoogleGenAiMessage : streamAnthropicMessage, response)
  })
  const engine = Object.assign(Object.create(AnthropicEngine.prototype), {
    meta: { contextTokens: 731 }, dependencies: { recoveryEngineKind: gem ? 'gemini' : 'anthropic' }
  })
  engine.recordUsage(result)
  return engine.meta
}
const messages = [
  { type: 'message_start', message: { ...msg({ input_tokens: 100, output_tokens: 0, cache_read_input_tokens: 30 }), content: [] } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'answer' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4, cache_creation_input_tokens: 5 } },
  { type: 'message_stop' }
]
const ant = await streamTurn(anthropic, sse(messages))
check('Messages merged usage', last().usage, { ...inclusive, cacheWriteTokens: 5 })
check('Messages cache additive in context', ant.contextTokens, 135)
check('Messages own price', last().costUsd, 0.000492)
await streamTurn(anthropic, Response.json(msg({ input_tokens: 0, output_tokens: 0 })))
check('Messages JSON without optional cache', last().usage, zeroIO)
await streamTurn(anthropic, Response.json(msg({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })))
check('Messages JSON reported zero cache', last().usage, allZero)
for (const usage of [{ input_tokens: 4 }, { output_tokens: 2 }, { input_tokens: 1, output_tokens: -1 },
  { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 0.5 }]) {
  await assert.rejects(adapter(streamAnthropicMessage, Response.json(msg(usage))), { name: 'AnthropicMessagesProtocolError' })
  checks.push('Messages protocol validation ' + JSON.stringify(usage))
}
const frames = [google({ promptTokenCount: 100, cachedContentTokenCount: 30 }),
  google({ candidatesTokenCount: 1, thoughtsTokenCount: 2 }), google({ candidatesTokenCount: 2 }), google({ candidatesTokenCount: 2 })]
const gem = await streamTurn(gemini, sse(frames))
check('Gemini split usage includes thinking once', last().usage, inclusive)
check('Gemini cache included once in context', gem.contextTokens, 100)
check('Gemini turn counters disjoint', gem.usage, full)
const missing = await streamTurn(gemini, Response.json(google()))
check('Gemini absent metadata', [last().usage, last().costUsd, missing.usage, missing.contextTokens], [undefined, undefined, undefined, 731])
const googlePartial = await streamTurn(gemini, Response.json(google({ candidatesTokenCount: 0, cachedContentTokenCount: 0 })))
check('Gemini output and cache only', last().usage, { outputTokens: 0, cacheReadTokens: 0 })
check('Gemini partial context preserved', googlePartial.contextTokens, 731)
const googleConflict = await streamTurn(gemini, Response.json(google({ promptTokenCount: 0, cachedContentTokenCount: 30 })))
check('Gemini inconsistent cache does not inflate reported input', googleConflict.usage, empty)
const googleCacheOnly = await streamTurn(gemini, Response.json(google({ cachedContentTokenCount: 30 })))
check('Gemini cache-only reading', [googleCacheOnly.usage, googleCacheOnly.contextTokens], [{ ...empty, cacheRead: 30 }, 731])
await streamTurn(gemini, Response.json(google({ promptTokenCount: 0, candidatesTokenCount: 0 })))
check('Gemini zero metadata', last().usage, zeroIO)
await streamTurn(gemini, Response.json(google({ promptTokenCount: -1, candidatesTokenCount: 0.2, cachedContentTokenCount: '0' })))
check('Gemini malformed metadata not zero', last().usage, undefined)

const dag = createModelDagDecomposer({ ...model, request: 'fixture' }, { runId: run.id, requestId: 'dag' }, {
  budget: () => ({ rootDir: root, scope: { sessionId: run.sessionId, sessionTextCostUsd: 0, monthlyTextSpentUsd: 0, observedSessions: [] } }),
  attempt: dependencies, fetch: async () => Response.json({ usage: { prompt_tokens: 0 }, choices: [{ message: {
    content: JSON.stringify({ title: 'Demo', tasks: [{ id: 'demo', title: 'Demo', description: 'Demo', role: 'general', dependencies: [] }] })
  } }] })
})
await dag.decompose()
check('decomposition retains zero input only', last().usage, partial)

function scan(raw, contentType = 'text/event-stream') {
  const parser = new ProviderGatewayUsageScanner(contentType)
  const bytes = Buffer.from(raw)
  for (let p = 0; p < bytes.length; p += 7) parser.push(bytes.subarray(p, p + 7))
  return parser.usage()
}
check('gateway missing', scan('{}', 'application/json'), undefined)
check('gateway JSON all-zero I/O', scan(JSON.stringify({ usage: { input_tokens: 0, output_tokens: 0 } }), 'application/json'), zeroIO)
check('gateway response envelope', scan(data({ response: { usage: { input_tokens: 0 } } })), partial)
check('gateway split SSE', scan(messages.map(data).join('')), { ...inclusive, cacheWriteTokens: 5 })
check('gateway Gemini frames', scan(frames.map(data).join('')), inclusive)
check('gateway repeated frame', scan(data({ usage: wireUsage }).repeat(2) + 'data: [DONE]\n\n' + data({ usage: { prompt_tokens: 999 } })), inclusive)
check('gateway multiline event', scan('data: {"usage":\r\ndata: {"completion_tokens":0}}\r\n\r\n'), { outputTokens: 0 })
check('gateway invalid packet', scan('data: invalid\n\n' + data({ usage: { prompt_tokens: -1 } })), undefined)
const translated = translateOpenAiChatResponse(answer(wireUsage), model.model)
check('translator persists source usage', translated.usage, inclusive)
check('translated Messages has no cache overlap', translated.body.usage, { input_tokens: 70, output_tokens: 4, cache_read_input_tokens: 30 })
const over = translateOpenAiChatResponse(answer({ ...wireUsage, prompt_tokens: 1 }), model.model)
check('invalid upstream cache count does not inflate translated input',
  [over.body.usage, over.usage], [{ input_tokens: 1, output_tokens: 4 }, { ...inclusive, inputTokens: 1 }])
const absent = translateOpenAiChatResponse(answer(null), model.model)
check('wire defaults are not observations', [absent.usage, absent.body.usage], [undefined, { input_tokens: 0, output_tokens: 0 }])
let output = ''
const gateway = await forwardAnthropicMessagesResponse(sse([
  { ...delta, usage: null }, { usage: { prompt_tokens: 0 } }, { usage: { completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0 } } }
]), { setHeader() {}, write(value) { output += value; return true }, end() {} }, signal, model.model, true)
check('gateway translated stream merge', gateway, { ...zeroIO, cacheReadTokens: 0 })
check('translated explicit zero emitted', output.includes('"cache_read_input_tokens":0'), true)

// One user turn, two physical requests. The second hits its output limit.
// All counters and prices are synthetic. Failure must not release the hold.
{
  const events = []
  const engine = Object.assign(Object.create(OpenAIEngine.prototype), {
    meta: {}, pendingToolCalls: [], assistantText: '', turnGuiToolFailures: [],
    nativeToolRuntime: { fileReplyProblem: () => undefined, needsUserChoice: () => false, turnReceipts: () => ({}) },
    emit: event => events.push(event), setStatus() {}, recordContextTokens() {}
  })
  const scope = { sessionId: run.sessionId, sessionTextCostUsd: 0, monthlyTextSpentUsd: 0, observedSessions: [],
    sessionLimitUsd: 1, monthlyLimitUsd: 2 }
  const rootDir = mkdtempSync(join(root, 'truncation-'))
  const budgetScope = { rootDir, scope, estimatedUsd: .01 }
  const runner = new OpenAIModelAttemptTracker(dependencies)
  runner.startTurn('truncation')
  const fetchFrames = frames => runner.fetch({
    run, ...model, protocol: chat, url: provider.baseUrl, init: {}, auth: {}, signal, budgetScope,
    executeFetch: async (_id, beforeTransport) => { beforeTransport('{}'); return sse(frames) },
    estimateCost: usage => cost(chat, usage),
    consume: (response, observe) => engine.consumeChatStream(response, observe),
    recordUsage: (totals, reported) => engine.recordTurnUsage(totals, reported)
  })
  const tool = { index: 0, id: 'fixture', type: 'function', function: { name: 'read_file', arguments: '{}' } }
  await fetchFrames([{ choices: [{ delta: { tool_calls: [tool] }, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 948, completion_tokens: 21 } }])
  check('only the first completed call is executable', engine.pendingToolCalls.length, 1)
  engine.pendingToolCalls = []
  const afterLimit = { choices: [], usage: { prompt_tokens: 1205, completion_tokens: 1400 } }
  await assert.rejects(fetchFrames([
    { choices: [{ delta: { tool_calls: [tool] }, finish_reason: 'length' }] },
    { choices: [], usage: { prompt_tokens: 1205 } }, afterLimit, afterLimit
  ]), /长度上限/)
  const failed = last()
  engine.finishTurn(true, 'truncated', 'error')
  const outcome = events.find(event => event.kind === 'turn-result')
  check('limit keeps unsuccessful status and does not commit the tool', [outcome.isError, engine.pendingToolCalls], [true, []])
  check('turn includes trailing counters exactly once', outcome.usage, { ...empty, input: 2153, output: 1421 })
  check('failed SQL attempt retains its own usage', [failed.status, failed.usage], ['failed', { inputTokens: 1205, outputTokens: 1400 }])
  check('observed cost uses the actual counters', failed.costUsd, .01602)
  const [first, second] = readBudgetDocument(rootDir).reservations
  check('first request independently settled', [first.status, first.actualUsd], ['settled', .00396])
  check('failed request needs reconciliation, not a refund', [second.status, second.actualUsd, second.observedUsd], ['unknown', undefined, .01602])
  const pending = readRequestBudgetSnapshot(rootDir, scope)
  check('observed amount above estimate remains held', [pending.sessionUnknown, Number(pending.sessionSpentUsd.toFixed(6))], [true, .01998])
  await assert.rejects(fetchFrames([delta]), error => error.code === 'ROUTING_BUDGET_UNAFFORDABLE' || error.code === 'ROUTING_BUDGET_EXHAUSTED' || error.code === 'ROUTING_INVALID_BUDGET')
  check('a finite cap stops new sends pending reconciliation', readBudgetDocument(rootDir).reservations.length, 2)
}

const rows = read()
check('all attempts durable', rows.length, calls.length + 1)
check('stored historical amount survives', rows.find(row => row.id === start.id).costUsd, 0.123)
const bytes = db.export()
const restored = new SQL.Database(bytes)
check('reloaded rows exact', selectModelAttempts(restored, { runId: run.id }).attempts, rows)
const ledger = verifyModelAttemptLedger(restored)
check('ledger verified', [ledger.valid, ledger.attempts, ledger.events], [true, rows.length, 2 * rows.length])
const partialRow = rows.find(row => row.usage?.inputTokens === 0 && row.usage.outputTokens === undefined)
check('nullable input/output distinguish missing and zero',
  restored.exec('SELECT input_tokens,output_tokens FROM model_attempts WHERE id = ?', [partialRow.id])[0].values, [[0, null]])
restored.run('UPDATE model_attempts SET output_tokens=0 WHERE id=?', [partialRow.id])
assert.throws(() => verifyModelAttemptLedger(restored), { code: 'MODEL_ATTEMPT_LEDGER_CORRUPTION' })
checks.push('column versus payload mismatch rejected')
restored.close()
db.close()

const recent = (id, protocol, usage, costUsd) => ({ id, ...model, protocol, usage, costUsd, status: 'succeeded', startedAt: 20 })
const summarize = (rows, historical = []) => summarizeProviderUsage(rows, [provider], { from: 0, to: 1000, limit: 1, bucketCount: 4 }, 1000, historical)
const mixed = summarize([recent('a', chat, inclusive), recent('b', anthropic, { ...inclusive, cacheWriteTokens: 5 })])
check('all pages contribute to de-duplicated total', [mixed.requests, mixed.recentRequests.length, mixed.tokenAccounting], [2, 1, {
  totalTokens: 243, measuredRequests: 2, completeRequests: 2, cacheInputTokens: 235
}])
check('raw measurements available for auditing', [mixed.inputTokens, mixed.outputTokens, mixed.cacheReadTokens, mixed.cacheWriteTokens], [200, 8, 60, 5])
check('Messages without cache writes has no exact read rate',
  summarize([recent('a', anthropic, inclusive)]).tokenAccounting, {
    totalTokens: 134, measuredRequests: 1, completeRequests: 0, cacheInputTokens: undefined
  })
check('Messages with zero writes has an exact denominator',
  summarize([recent('a', anthropic, { ...inclusive, cacheWriteTokens: 0 })]).tokenAccounting?.cacheInputTokens, 130)
check('price recomputation uses raw protocol', mixed.costUsd, 0.000834)
check('reported historical price never recomputed', summarize([old]).costUsd, 0.123)
const zero = summarize([recent('zero', chat, zeroIO)])
check('zero I/O known without cache details', zero.tokenAccounting, { totalTokens: 0, measuredRequests: 1, completeRequests: 1, cacheInputTokens: undefined })
const subset = summarize([recent('a', chat), recent('b', chat, partial), recent('c', chat, zeroIO), recent('d', chat, inclusive)])
check('per-field samples', subset.tokenSamples, { inputTokens: 3, outputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 0 })
check('priced count excludes missing measurements', [subset.pricedRequests, subset.unpricedRequests, subset.costUsd], [2, 2, 0.000342])
check('unknown hit rate', subset.tokenAccounting, { totalTokens: 104, measuredRequests: 3, completeRequests: 2, cacheInputTokens: undefined })
for (const group of ['requestsByModel', 'requestsByProvider', 'requestsByProviderModel', 'requestsByCredential', 'buckets']) {
  check('samples in ' + group, subset[group][0].tokenSamples, subset.tokenSamples)
}
const imported = summarize([recent('a', chat, inclusive)], [{
  providerId: provider.id, sourceProviderId: 'historical', providerName: 'Test', source: 'legacy', model: model.model,
  dayStartedAt: 0, requestCount: 6, successCount: 5, ...inclusive, cacheWriteTokens: 5, costUsd: 1
}])
check('imported sums counted once with request coverage', imported.tokenAccounting, {
  totalTokens: 243, measuredRequests: 7, completeRequests: 7, cacheInputTokens: 230
})
check('no external calls', networkAttempts, 0)
const report = { passed: checks.length, attemptedNetworkCalls: networkAttempts, attempts: ledger.attempts, events: ledger.events, checks }
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
console.log('model-attempt-usage-required:', checks.length, 'checks,', ledger.attempts, 'attempts,', ledger.events, 'events, network calls:', networkAttempts)
