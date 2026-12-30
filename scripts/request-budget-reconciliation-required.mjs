// node scripts/request-budget-reconciliation-required.mjs [new-report.json]
// Synthetic settings, local-only transport, real reservation files in a fresh temporary directory.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire, Module } from 'node:module'
import { Socket } from 'node:net'
import 'tsx/cjs'

const require = createRequire(import.meta.url)
const root = mkdtempSync(join(tmpdir(), 'eg-billing-'))
for (const key of Object.keys(process.env)) if (/^(CAOGEN_|OPENAI_|ANTHROPIC_|GEMINI_)/.test(key)) delete process.env[key]
Object.assign(process.env, { CAOGEN_TEST_USER_DATA: root, CAOGEN_USER_DATA_DIR: root, USERPROFILE: root, HOME: root })
let networkAttempts = 0, directory = root, provider
const block = () => { networkAttempts++; throw Error('Network disabled in budget test') }
globalThis.fetch = Socket.prototype.connect = block
const original = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { getPath: () => directory, isPackaged: false }, safeStorage: { isEncryptionAvailable: () => false } }
  if (name === '../providers') return { listProviders: () => [provider], getProvider: id => id === provider.id ? provider : undefined,
    providerCredentialHeaders: () => ({}), decryptProviderToken: () => '', providerAuthMode: () => 'none' }
  if (name === '../settings') return { getSettings: () => ({ defaultProviderId: 'fixture' }) }
  if (name === '../history') return { listHistory: () => [] }
  if (name === './drive') return { settingsForCaoGenDrive: value => value }
  if (name === '../council/council-request-guard') return { councilBudgetConstraints: () => ({ budgets: [], observed: [] }) }
  if (name === './model-attempt-api') return {}
  return original.call(this, name, ...args)
}
const source = file => require(resolve('src/main', file + '.ts'))
const store = source('budget/request-budget-store')
const { beginPersistedModelAttempt, executePersistedModelAttempt } = source('task/model-attempt-runtime')
const { NativeProviderHttpError } = source('model/native-http-refusal')
const { nativeRequestBudgetInput } = source('model/native-request-budget')
const { estimateModelAttemptCostUsd } = source('provider/modelAttemptCost')
const { OpenAIModelAttemptTracker } = source('task/openai-model-attempt-runtime')
const { AnthropicModelAttemptTracker } = source('task/anthropic-model-attempt-runtime')
const { decomposeTask } = source('agent/task-decomposer')
const { createModelDagDecomposer } = source('agent/model-dag-decomposer')
Module._load = original

const checks = []
let starts, completions, sends, dependencies
const pricing = { currency: 'USD', inputPerMillion: 4, outputPerMillion: 8, cacheReadPerMillion: 1, cacheWritePerMillion: 6 }
const chat = 'openai.chat-completions'
const identity = { model: 'regular', providerId: 'fixture', protocol: chat }
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, String(actual) + ' != ' + String(expected))
const refused = (error) => /^ROUTING_(?:INVALID_BUDGET|BUDGET_(?:UNAFFORDABLE|EXHAUSTED))$/.test(error?.code)
const run = { id: 'run', sessionId: 'owner', steps: [] }
const scope = (overrides = {}) => ({
  sessionId: run.sessionId, sessionTextCostUsd: 0, monthlyTextSpentUsd: 0, observedSessions: [],
  sessionLimitUsd: 2, monthlyLimitUsd: 3, aggregateBudgetIds: ['goal:project:goal'],
  aggregateBudgets: [{ id: 'goal:project:goal', sessionIds: [], textSpentUsd: 0, limitUsd: 1 }], ...overrides
})
const budget = (values = {}) => ({ rootDir: directory, scope: scope(), estimatedUsd: .3, ...values })
const request = (id, values = {}) => ({ ...identity, id, sessionId: run.sessionId, runId: run.id, requestId: 'r-' + id,
  context: {}, routeReason: 'fixture', adapterVersion: 'fixture', budgetScope: budget(), rootDir: directory, ...values })
const begin = (id, values = {}) => beginPersistedModelAttempt(request(id, values), { dependencies })
const send = async () => { sends++; return {} }
const execute = (id, values = {}) => executePersistedModelAttempt(request(id, values), send, { dependencies, success: () => ({ costUsd: .1 }) })
const read = () => store.readBudgetDocument(directory)
const entry = id => read().reservations.find(item => item.id === id)
const snapshot = (overrides = {}) => store.readRequestBudgetSnapshot(directory, scope(overrides))
const reserve = (id, values = {}) => store.reserveRequestBudget({ ...identity, ...budget(), id, kind: 'model', ...values })
const settle = (id, status, actualUsd) => store.settleRequestBudget({ rootDir: directory, id, status, actualUsd })
const check = async (name, operation) => {
  starts = []; completions = []; sends = 0
  directory = mkdtempSync(join(root, 'case-'))
  provider = { id: 'fixture', name: 'Offline', engine: 'openai', authMode: 'none', baseUrl: 'https://fixture.invalid',
    openaiProtocol: 'chat', models: ['regular', 'large', 'unpriced'], advancedConfig: { modelProfiles: [
      { model: 'regular', contextWindow: 32768, pricing },
      { model: 'large', contextWindow: 65536, pricing: { ...pricing, outputPerMillion: 32 } },
      { model: 'unpriced', contextWindow: 65536 }
    ] } }
  dependencies = {
    start: async input => { starts.push(input); return { ...input, revision: 1 } },
    complete: async (id, input) => { completions.push({ id, ...input }); return { id, ...input, revision: 2 } },
    getRetryAuthorization: async () => undefined
  }
  try { await operation(); checks.push({ name, ok: true }); console.log('PASS', name) }
  catch (error) {
    const reason = String(error.message).slice(0, 340)
    checks.push({ name, ok: false, reason })
    console.error('FAIL', name, reason)
  }
}

for (const kind of ['model', 'media']) await check('legacy estimate-only ' + kind + ' completion blocks all finite scopes', () => {
  reserve('legacy', { kind })
  const document = read()
  document.reservations[0].status = 'settled'
  writeFileSync(join(directory, 'request-budget-reservations.json'), JSON.stringify(document))
  const current = snapshot(), goal = current.aggregateUsage[0]
  assert.equal(current.sessionUnknown && current.monthlyUnknown && goal.admissionBlocked, true)
  assert.deepEqual([current.sessionRemainingUsd, current.monthlyRemainingUsd, ...current.aggregateRemainingUsd], [0, 0, 0])
  assert.equal(goal.remainingUsd, undefined); close(goal.uncertainHeldUsd, .3); close(goal.recordedSpentUsd, 0)
  assert.throws(() => reserve('peer', { scope: scope({ sessionId: 'peer', sessionLimitUsd: undefined, monthlyLimitUsd: undefined }) }), refused)
  settle('legacy', 'settled', .05)
  close(snapshot().aggregateRemainingUsd[0], .95)
})
await check('unpriced result blocks retry but explicit zero reopens budget', async () => {
  await (await begin('first')).succeed({ usage: { inputTokens: 10 } })
  assert.equal(entry('model:first').status, 'unknown')
  await assert.rejects(execute('retry'), refused)
  assert.equal(starts.length, 1); assert.equal(sends, 0)
  settle('model:first', 'settled', 0)
  await execute('priced')
  assert.equal(sends, 1); close(snapshot().aggregateRemainingUsd[0], .9)
})
await check('no finite cap still allows unpriced work and never claims a known spend', async () => {
  const unbounded = { budgetScope: budget({ estimatedUsd: undefined, scope: scope({ sessionLimitUsd: undefined, monthlyLimitUsd: undefined, aggregateBudgets: undefined }) }) }
  await (await begin('unbounded', unbounded)).succeed()
  await execute('next', unbounded)
  assert.equal(sends, 1); assert.equal(snapshot().actualTextCostUsd, undefined)
  assert.equal(snapshot().aggregateUsage[0].uncertainCount, 1)
})
await check('interrupted output holds the larger observed cost until reconciliation', async () => {
  const handle = await begin('stream')
  await handle.fail({ status: 'failed', outcome: 'error', usage: { inputTokens: 20, outputTokens: 300 }, costUsd: .81 }, Error('truncated'))
  const current = snapshot()
  assert.equal(current.actualTextCostUsd, undefined)
  close(current.sessionSpentUsd, .81); close(current.monthlySpentUsd, .81)
  close(current.aggregateUsage[0].uncertainHeldUsd, .81); close(current.aggregateUsage[0].recordedSpentUsd, 0)
  await assert.rejects(execute('retry'), refused)
  settle('model:stream', 'settled', .6); close(snapshot().aggregateRemainingUsd[0], .4)
})
await check('cancellation retains full estimate even with smaller partial usage', async () => {
  await (await begin('cancel')).fail({ status: 'cancelled', outcome: 'cancelled', costUsd: .02 })
  close(snapshot().sessionSpentUsd, .3); assert.equal(snapshot().sessionUnknown, true)
  await assert.rejects(execute('retry'), refused)
})
for (const [value, outcome] of [[401, 'auth_failed'], [403, 'auth_failed'], [429, 'rate_limited']]) {
  await check('direct HTTP ' + value + ' refusal is a zero charge', async () => {
    await (await begin('http')).fail({ status: 'failed', outcome }, new NativeProviderHttpError(value, 'declined'))
    assert.equal(entry('model:http').actualUsd, 0); close(snapshot().aggregateRemainingUsd[0], 1)
    await execute('retry'); assert.equal(sends, 1)
  })
  await check('text resembling ' + value + ' inside an error never waives charges', async () => {
    await (await begin('text')).fail({ status: 'failed', outcome }, Object.assign(Error(String(value)), { status: value }))
    assert.equal(entry('model:text').status, 'unknown')
    await assert.rejects(execute('retry'), refused)
  })
}
await check('conflicting refusal and output counters require reconciliation', async () => {
  await (await begin('conflict')).fail({ status: 'failed', outcome: 'rate_limited', usage: { outputTokens: 5 }, costUsd: .45 },
    new NativeProviderHttpError(429, 'declined'))
  assert.equal(snapshot().sessionUnknown, true); close(snapshot().sessionSpentUsd, .45)
})
await check('parallel reservations, exact fit, and receipt overrun stop only new sends', async () => {
  const result = await Promise.allSettled([begin('a', { budgetScope: budget({ estimatedUsd: .7 }) }),
    begin('b', { budgetScope: budget({ estimatedUsd: .3 }) }), begin('c')])
  assert.deepEqual(result.map(item => item.status), ['fulfilled', 'fulfilled', 'rejected'])
  assert.equal(starts.length, 2)
  await result[0].value.succeed({ costUsd: 1.2 }); await result[1].value.succeed({ costUsd: .05 })
  close(snapshot().aggregateUsage[0].recordedSpentUsd, 1.25)
  await assert.rejects(execute('over'), refused); assert.equal(sends, 0)
})
await check('decimal exact fits survive binary roundoff without admitting a larger amount', () => {
  reserve('paid', { estimatedUsd: .1 }); settle('paid', 'settled', .1)
  reserve('text', { estimatedUsd: .2 }); reserve('media', { kind: 'media', estimatedUsd: .4 })
  assert.throws(() => reserve('over', { estimatedUsd: .3000000001 }), refused)
  reserve('fits', { estimatedUsd: .3 })
  close(snapshot().aggregateRemainingUsd[0], 0)
  assert.throws(() => reserve('extra', { estimatedUsd: 1e-12 }), refused)
})
await check('overrun while another start is persisting closes the final dispatch gate', async () => {
  reserve('sibling', { estimatedUsd: .5 })
  const start = dependencies.start
  dependencies.start = async input => { settle('sibling', 'settled', .9); return start(input) }
  await assert.rejects(execute('queued'), refused)
  assert.equal(sends, 0); assert.equal(completions[0].status, 'cancelled')
  assert.equal(entry('model:queued').status, 'released'); close(snapshot().aggregateRemainingUsd[0], .1)
})
await check('expired, invalid and newly shortened deadlines deny before spending', async () => {
  for (const deadline of [Date.now() - 1, NaN, 0]) assert.throws(() => reserve('expired', { scope: scope({ billingDeadlineAt: deadline }) }), refused)
  const early = budget({ refreshScope: () => scope({ billingDeadlineAt: Date.now() - 1 }) })
  await assert.rejects(execute('early', { budgetScope: early }), refused); assert.equal(starts.length, 0)
  const late = budget({ refreshScope: () => scope({ billingDeadlineAt: Date.now() + (starts.length ? -1 : 60000) }) })
  await assert.rejects(execute('late', { budgetScope: late }), refused)
  assert.equal(starts.length, 1); assert.equal(sends, 0); assert.equal(entry('model:late').status, 'released')
})
await check('missing owner or root mismatch cannot debit another user data tree', async () => {
  await assert.rejects(execute('foreign-owner', { sessionId: 'different' }))
  await assert.rejects(execute('foreign-root', { rootDir: root }))
  assert.equal(starts.length, 0); assert.equal(read().sessions.length, 0); assert.equal(sends, 0)
})
await check('caller cannot raise cap or change estimate while retry lookup awaits', async () => {
  const held = budget({ scope: scope({ sessionLimitUsd: .1 }) })
  const pending = execute('mutable', { budgetScope: held })
  held.scope.sessionLimitUsd = 99; held.estimatedUsd = .01
  await assert.rejects(pending, refused); assert.equal(starts.length, 0); assert.equal(sends, 0)
})
await check('start failure releases a proven unsent hold', async () => {
  dependencies.start = async () => { throw Error('start unavailable') }
  await assert.rejects(execute('start'), error => error.phase === 'start')
  assert.equal(entry('model:start').status, 'released'); assert.equal(sends, 0)
})
await check('completion persistence failure does not allow additional finite spending', async () => {
  dependencies.complete = async () => { throw Error('complete unavailable') }
  await assert.rejects(execute('complete'), error => error.phase === 'complete')
  assert.equal(entry('model:complete').status, 'unknown'); assert.equal(sends, 1)
  await assert.rejects(execute('retry'), refused); assert.equal(sends, 1)
})
await check('restart converts orphaned pending requests to unknown exactly once', async () => {
  reserve('abandoned'); reserve('media', { kind: 'media' }); reserve('paid')
  settle('paid', 'settled', .2)
  assert.equal(store.recoverInterruptedRequestBudgets(directory), 2)
  assert.equal(store.recoverInterruptedRequestBudgets(directory), 0)
  assert.equal(snapshot().aggregateUsage[0].uncertainCount, 2); close(snapshot().aggregateUsage[0].recordedSpentUsd, .2)
  await assert.rejects(execute('after-restart'), refused)
  settle('abandoned', 'settled', .1); settle('media', 'settled', .2)
  close(snapshot().aggregateRemainingUsd[0], .5)
})
await check('terminal receipts cannot be refunded or downgraded through replay', () => {
  reserve('receipt'); settle('receipt', 'unknown')
  assert.throws(() => settle('receipt', 'released', 0)); assert.throws(() => settle('receipt', 'reserved'))
  settle('receipt', 'settled', .7); settle('receipt', 'settled', .7)
  assert.throws(() => settle('receipt', 'settled', .1)); assert.throws(() => settle('receipt', 'released', 0))
  close(snapshot().aggregateRemainingUsd[0], .3)
})

function native(model, body, limit = 1) {
  return nativeRequestBudgetInput({ rootDir: directory,
    meta: { id: 'owner', providerId: provider.id, createdAt: Date.now(), costUsd: 0, budgetUsd: limit },
    providerId: provider.id, model, body })
}
await check('model switch reprices the final output limit and keeps prior spend', async () => {
  const body = { max_tokens: 1000, messages: [{ role: 'user', content: 'fixture' }] }
  const cheap = native('regular', body, .03), expensive = native('large', body, .03)
  assert.ok(cheap.estimatedUsd < .01 && expensive.estimatedUsd > .03)
  await (await begin('first', { budgetScope: cheap })).succeed({ costUsd: .021 })
  await assert.rejects(execute('large', { model: 'large', budgetScope: expensive }), refused)
  await assert.rejects(execute('missing', { model: 'unpriced', budgetScope: native('unpriced', body, .03) }), refused)
  assert.equal(starts.length, 1); assert.equal(sends, 0)
})
await check('a model cannot reuse a different model reservation', async () => {
  const prepared = native('regular', { max_tokens: 10 })
  await assert.rejects(execute('switch', { model: 'large', budgetScope: prepared }), refused)
  assert.equal(read().reservations.length, 0); assert.equal(starts.length, 0); assert.equal(sends, 0)
})
await check('price changes while a request waits refuse stale estimates', async () => {
  const prepared = native('regular', { max_tokens: 100 })
  provider.advancedConfig.modelProfiles[0].pricing = { ...pricing, outputPerMillion: 99 }
  await assert.rejects(execute('stale', { budgetScope: prepared }), refused)
  assert.equal(starts.length, 0); assert.equal(sends, 0)
})
await check('rates freeze at dispatch even if edited before completion', async () => {
  const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 10 }
  const pending = await begin('frozen', { budgetScope: native('regular', { max_tokens: 100 }) })
  provider.advancedConfig.modelProfiles[0].pricing = { ...pricing, outputPerMillion: 99 }
  await pending.succeed({ usage, costUsd: estimateModelAttemptCostUsd(identity, usage) })
  close(completions[0].costUsd, .00053); close(entry('model:frozen').actualUsd, .00053)
})
await check('unbounded model without declared rates never records a generic display estimate as a receipt', async () => {
  const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 10 }
  const pending = await begin('undeclared', { model: 'unpriced', budgetScope: native('unpriced', { max_tokens: 100 }, 0) })
  await pending.succeed({ usage, costUsd: .5 })
  assert.equal(completions[0].costUsd, undefined); assert.equal(entry('model:undeclared').status, 'unknown')
  await assert.rejects(execute('finite'), refused)
})
for (const engine of ['OpenAI', 'Anthropic']) await check(engine + ' rechecks after an asynchronous credential or Council wait', async () => {
  const options = { run, ...identity, budgetScope: budget(), signal: new AbortController().signal, auth: {} }
  reserve('sibling', { estimatedUsd: .5 })
  const dispatch = async (_id, beforeTransport) => {
    await Promise.resolve()
    settle('sibling', 'settled', .9)
    beforeTransport?.('{}')
    sends++
    return Response.json({})
  }
  const call = engine === 'OpenAI'
    ? new OpenAIModelAttemptTracker(dependencies).fetch({ ...options, url: provider.baseUrl, init: { body: '{}' },
      consume: response => response.json(), executeFetch: dispatch })
    : new AnthropicModelAttemptTracker(dependencies).execute({ ...options, endpoint: provider.baseUrl, body: {}, operation: dispatch })
  await assert.rejects(call, refused)
  assert.equal(starts.length, 1); assert.equal(sends, 0)
  assert.equal(entry('model:' + starts[0].id).status, 'released')
})
await check('outgoing body must match the envelope used for pricing', async () => {
  const prepared = native('regular', { max_tokens: 10 })
  await assert.rejects(executePersistedModelAttempt(request('wire', { budgetScope: prepared }), async beforeTransport => {
    beforeTransport?.(JSON.stringify({ max_tokens: 10000 }))
    return send()
  }, { dependencies }), refused)
  assert.equal(sends, 0); assert.equal(entry('model:wire').status, 'released')
})
await check('an unpriced retry after network failure never calls transport twice', async () => {
  const tracker = new OpenAIModelAttemptTracker(dependencies)
  tracker.startTurn('summary')
  const input = { ...identity, run, budgetScope: budget(), url: provider.baseUrl, auth: {},
    signal: new AbortController().signal, init: { body: '{}' },
    consume: async () => ({}), executeFetch: async () => { sends++; throw Error('fetch failed') } }
  await assert.rejects(tracker.fetch(input), refused)
  assert.equal(starts.length, 1); assert.equal(sends, 1)
})
await check('summary and cache-inclusive regular attempts use the same finite purse', async () => {
  const tracker = new OpenAIModelAttemptTracker(dependencies)
  tracker.startTurn('summary')
  const input = { ...identity, run, budgetScope: budget({ estimatedUsd: .0008, scope: scope({ sessionLimitUsd: .001 }) }),
    url: provider.baseUrl, auth: {}, signal: new AbortController().signal, init: { body: '{}' },
    executeFetch: async () => { sends++; return Response.json({}) },
    estimateCost: usage => estimateModelAttemptCostUsd(identity, usage),
    consume: async (response, observe) => { observe({}, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 10 }); return response.json() } }
  await tracker.fetch(input)
  close(entry('model:' + starts[0].id).actualUsd, .00053)
  tracker.startTurn('regular')
  await assert.rejects(tracker.fetch(input), refused); assert.equal(sends, 1)
})

const content = JSON.stringify({ title: 'Fixture', tasks: [{ id: 'one', title: 'One', description: 'Do work', dependencies: [], role: 'general' }] })
const dagRequest = { ...identity, request: '完整前端 React 后端 API 测试 DAG' }
function dag(limit, options = {}) {
  const traces = {}
  const runtime = { attempt: dependencies, preflight: async ({ body }) => { traces.checked = JSON.stringify(body) },
    budget: ({ model, body }) => { traces.priced = JSON.stringify(body); return native(model, body, limit) },
    fetch: async (url, init) => {
      sends++; traces.sent = init.body; traces.pending = read().reservations.some(item => item.status === 'reserved')
      const response = options.invalid ? '{invalid' : content
      return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 10 } },
        choices: [{ message: { content: response } }], output_text: response })
    } }
  if (options.noBudget) delete runtime.budget
  const decomposer = createModelDagDecomposer(dagRequest, { sessionId: run.sessionId, runId: run.id, requestId: 'dag' }, runtime)
  return { traces, decomposer }
}
await check('DAG budget denial propagates while explicit local planning stays available', async () => {
  const { decomposer } = dag(.00001)
  await assert.rejects(decomposeTask(dagRequest, { modelDecomposer: decomposer }), refused)
  const local = await decomposeTask({ ...dagRequest, useModel: false }, { modelDecomposer: decomposer })
  assert.equal(local.strategy, 'local-heuristic'); assert.equal(starts.length, 0); assert.equal(sends, 0)
})
await check('DAG owner cannot omit the main-process budget binding', async () => {
  const { decomposer } = dag(1, { noBudget: true })
  await assert.rejects(decomposer.decompose(), refused); assert.equal(sends, 0)
})
for (const [protocol, key, ceiling, official] of [['chat', 'max_tokens', 8192, false], ['chat', 'max_completion_tokens', 600, true], ['responses', 'max_output_tokens', 600, false]]) {
  await check('DAG preflight, reservation and actual body agree on ' + key, async () => {
    provider.openaiProtocol = protocol
    if (official) provider.baseUrl = 'https://api.openai.com'
    if (ceiling !== 8192) provider.advancedConfig.runtime = { maxOutputTokens: ceiling }
    const { traces, decomposer } = dag(1)
    const result = await decomposer.decompose()
    assert.equal(result.tasks[0].id, 'one'); assert.equal(sends, 1)
    assert.equal(traces.pending, true); assert.equal(traces.checked, traces.sent); assert.equal(traces.priced, traces.sent)
    assert.equal(JSON.parse(traces.sent)[key], ceiling)
    close(read().reservations[0].actualUsd, .00053); close(completions[0].costUsd, .00053)
  })
}
await check('invalid DAG payload still records the provider counters and holds the request', async () => {
  const { decomposer } = dag(1, { invalid: true })
  await assert.rejects(decomposer.decompose())
  assert.equal(sends, 1); assert.equal(completions[0].usage?.inputTokens, 100)
  close(completions[0].costUsd, .00053)
  assert.equal(read().reservations[0].status, 'unknown')
})
await check('production wiring includes startup recovery and DAG budget source', () => {
  const main = readFileSync(resolve('src/main/index.ts'), 'utf8')
  assert.match(main, /recoverInterruptedRequestBudgets\(app\.getPath\('userData'\)\)/)
  const manager = readFileSync(resolve('src/main/sessionManager.ts'), 'utf8')
  assert.match(manager, /budget:\s*\(\{\s*providerId,\s*model,\s*body\s*\}\)\s*=>\s*nativeRequestBudgetInput\(\{\s*meta:\s*parent\.meta/)
})
await check('year boundary: one Goal holds summary, media and sibling requests across a restart and late receipts', () => {
  const midnight = new Date(2027,0,1,0,0,0,0).getTime()
  const scopeFor = sessionId => scope({ sessionId, billingDeadlineAt:midnight+1000 })
  const requestAt = (id, sessionId, kind, estimatedUsd, offset) => ({
    id, scope:scopeFor(sessionId), kind, estimatedUsd, now:midnight+offset, ...identity, rootDir:directory
  })
  const summary = requestAt('summary','owner','model',.10,-2000)
  const image = requestAt('image','owner','media',.25,-1500)
  const first = requestAt('child1','child-a','model',.30,-1400)
  const second = requestAt('child2','child-b','model',.35,-1300)
  const usage = offset => store.readRequestBudgetSnapshot(directory,scopeFor('owner'),midnight+offset).aggregateUsage[0]
  for (const attempt of [summary,image,first,second]) store.reserveRequestBudget(attempt)
  assert.equal(usage(-1200).reservedCount,4)
  close(usage(-1200).reservedUsd,1)
  assert.throws(()=>reserve('overlap',{ scope:scopeFor('peer'),estimatedUsd:.01,now:midnight-1100 }),refused)
  settle('child2','released')
  settle('summary','settled',.08)
  assert.equal(usage(1).reservedCount,2)
  close(usage(1).reservedUsd,.55)
  close(usage(1).remainingUsd,.37)
  assert.equal(store.recoverInterruptedRequestBudgets(directory),2)
  assert.equal(store.recoverInterruptedRequestBudgets(directory),0)
  const held=usage(2)
  close(held.recordedSpentUsd,.08)
  close(held.uncertainHeldUsd,.55)
  assert.equal(held.uncertainCount,2)
  assert.equal(held.remainingUsd,undefined)
  assert.throws(()=>reserve('during-review',{scope:scopeFor('peer'),estimatedUsd:.05,now:midnight+5}),refused)
  settle('image','settled',.27)
  settle('image','settled',.27)
  assert.throws(()=>settle('image','released'))
  assert.throws(()=>settle('image','settled',.01))
  settle('child1','settled',.29)
  close(usage(10).recordedSpentUsd,.64)
  close(usage(10).remainingUsd,.36)
  assert.throws(()=>reserve('second-candidate',{scope:scopeFor('child-b'),estimatedUsd:.37,now:midnight+12}),refused)
  const last = requestAt('last','child-b','model',.36,999)
  store.reserveRequestBudget(last)
  store.assertReservedRequestBudget(last)
  assert.throws(()=>store.assertReservedRequestBudget({...last,now:midnight+1000}),refused)
  settle('last','released')
  assert.throws(()=>reserve('past',{scope:scopeFor('peer'),estimatedUsd:.01,now:midnight+1100}),refused)
  assert.equal(usage(1100).reservedCount,0)
  close(usage(1100).recordedSpentUsd,.64)
  assert.equal(read().reservations.length,5)
})
await check('cross-month media: unresolved charges block both periods until a verifiable receipt', () => {
  const midnight = new Date(2027,0,1).getTime()
  const balances = offset => store.readRequestBudgetSnapshot(directory,scope(),midnight+offset)
  reserve('media-late',{kind:'media',now:midnight-1,estimatedUsd:.28})
  settle('media-late','unknown')
  assert.equal(balances(1).monthlyRemainingUsd,0)
  assert.equal(balances(1).aggregateRemainingUsd[0],0)
  settle('media-late','settled',.42)
  settle('media-late','settled',.42)
  close(balances(-1).monthlySpentUsd,.42)
  close(balances(1).monthlySpentUsd,0)
  close(balances(1).sessionSpentUsd,.42)
  close(balances(1).aggregateRemainingUsd[0],.58)
})
await check('external transport attempts remain zero', () => assert.equal(networkAttempts, 0))
const passed = checks.filter(item => item.ok).length
const report = { passed, failed: checks.length - passed, total: checks.length, networkAttempts, checks }
if (process.argv[2]) writeFileSync(resolve(process.argv[2]), JSON.stringify(report, null, 2), { flag: 'wx' })
console.log('Billing reconciliation', passed + '/' + checks.length, 'passed,', networkAttempts, 'external transports')
if (passed !== checks.length) process.exitCode = 1
