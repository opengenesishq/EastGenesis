'use strict'
// node --import tsx scripts/verify-r404-routing.cjs
// Real native engines, app-owned temporary attachments and attempt ledger.
// Only the transports are simulated. Reject all socket and external fetch calls.
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { join } = require('node:path')
const home = fs.mkdtempSync(join(require('node:os').tmpdir(), 'eg-route-home-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CAOGEN_USER_DATA_DIR', 'CAOGEN_HOME']) process.env[key] = home
require('node:net').Socket.prototype.connect = () => { throw Error('No network allowed') }
const { create } = require('./lib/provider-routing-fixture.cjs')
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL
const root = process.env.CAOGEN_USER_DATA
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { AnthropicEngine } = require('../src/main/anthropicEngine.ts')
const { NativeProviderHttpError } = require('../src/main/model/native-http-refusal.ts')
const { updateSettings, getSettings } = require('../src/main/settings.ts')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
const { buildTaskSnapshot, saveTaskSnapshot } = require('../src/main/task/task-snapshot.ts')
const { queryPersistedModelAttempts, startPersistedModelAttempt } = require('../src/main/task/model-attempt-api.ts')
const release = require('./fixtures/routing-release.cjs')
const { prepareSessionTurnRoute } = require('../src/main/model/session-turn-route.ts')
const { resolveRuntimeSessionRoute } = require('../src/main/model/session-runtime-routing.ts')
const { sessionImageAttachmentsRoot, persistPreparedDocumentAttachment, saveImageAttachmentBytes } = require('../src/main/attachmentOps.ts')
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const question = 'ROUTE_QUESTION'
const document = 'ROUTE_SNAPSHOT'
const payloadId = 'original-message'
const cases = [], failed = []
let serial = 0
const usage = { input: 81, output: 3, cacheRead: 0, cacheCreation: 0 }

async function check(label, run) {
  try { await run(); cases.push(label) }
  catch (error) {
    failed.push(label)
    console.error(label, String(error.message).slice(0, 270), error.stack?.split('\n').find(row => row.includes('verify-r404-routing.cjs:')))
  }
}

function metaFor(providerId, engine = 'openai') {
  const id = 'r404-' + randomUUID()
  const cwd = join(root, id)
  fs.mkdirSync(cwd)
  return { id, title: id, cwd, engine, providerId, status: 'idle', routingScope: 'global', taskStrategy: 'view',
    permissionMode: 'default', model: 'auto', costUsd: 0, createdAt: Date.now(), contextTokens: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, digitalWorkerBinding: { kind: 'unscoped' } }
}

async function task(meta) {
  const run = { schemaVersion: 1, id: 'run-' + meta.id, sessionId: meta.id, taskId: meta.id,
    status: 'executing', revision: 1, attempt: 1, recoveryCount: 0, createdAt: meta.createdAt,
    updatedAt: meta.createdAt, steps: [], toolExecutions: [], effects: [], digitalWorkerBinding: { kind: 'unscoped' } }
  await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created' }), root)
  taskRuntimeRegistry.set(meta.id, run)
  return run
}

async function exercise(protocol, mode) {
  const messages = protocol === 'messages'
  const kind = messages ? 'anthropic' : 'openai'
  // The existing fixture uses anonymous in-memory identifiers for Messages.
  const pair = [0, 1].map(() => create({
    name: 'fixture-' + ++serial, baseUrl: 'http://127.0.0.1:' + (16000 + serial) + '/v1', engine: kind,
    models: [messages ? 'claude-sonnet-4-5' : 'gpt-4o'],
    ...(messages ? {} : { authMode: 'none', token: undefined, openaiProtocol: protocol })
  }))
  updateSettings({ language: 'zh', failoverEnabled: true, fallbackProviderId: '', fallbackModel: '',
    routingExpertPolicy: { ...getSettings().routingExpertPolicy, allowedProviderIds: pair.map(p => p.id) } })
  const meta = metaFor(pair[0].id, kind)
  const attachments = sessionImageAttachmentsRoot(root, meta.id)
  const data = Buffer.from(document)
  const doc = await persistPreparedDocumentAttachment({ data, hash: createHash('sha256').update(data).digest('hex'),
    name: 'fixture.txt', mime: 'text/plain; charset=utf-8', bytes: data.length, dataClass: 'S2' }, attachments)
  const png = await saveImageAttachmentBytes(image, attachments, { mime: 'image/png' })
  assert(doc.ok && png.ok)
  const payload = { messageId: payloadId, text: question, images: [png], documents: [doc] }
  const route = resolveRuntimeSessionRoute({ meta, payload })
  // The prepared turn route can legitimately differ from the last session target.
  meta.providerId = mode === 'changed-route' ? pair.find(view => view.id !== route.providerId).id : route.providerId
  const run = await task(meta)
  const events = [], calls = [], listeners = []
  const record = event => {
    events.push(event)
    if ((event.kind === 'routing' && mode === 'cancel-routing' && engine.activeMessageId === payloadId) ||
        (event.kind === 'user-message' && mode === 'cancel-user') ||
        (event.kind === 'failover' && mode === 'cancel-failover') ||
        (event.kind === 'status' && event.status === 'running' && mode === 'cancel-running')) void engine.interrupt()
  }
  const attempt = (body, signal) => {
    calls.push({ body: JSON.stringify(body), aborted: signal.aborted, provider: meta.providerId })
    if (mode === 'cancel-running' || mode === 'ledger-after-send') return 'ok'
    if (mode === 'late-success') { void engine.interrupt(); return 'ok' }
    if (mode === 'unresolved') taskRuntimeRegistry.set(meta.id, { ...run, effects: [{ status: 'waiting_reconciliation' }] })
    return calls.length === 1 ? 'refused' : 'ok'
  }
  const streamMessage = async input => {
    listeners.push(input)
    const outcome = attempt(input.request, input.signal)
    if (outcome === 'refused') throw new NativeProviderHttpError(429, '429 synthetic rate limit')
    if (mode === 'stale') {
      listeners[0].onText('OBSOLETE')
      listeners[0].onThinking('OBSOLETE')
    }
    return { text: 'SIMULATED', thinking: '', contentBlocks: [{ type: 'text', text: 'SIMULATED' }],
      toolUses: [], stopReason: 'end_turn', usage }
  }
  const engine = messages ? new AnthropicEngine(meta, record, undefined, 0, { streamMessage }) : new OpenAIEngine(meta, record)
  if (mode.startsWith('ledger-')) {
    const tracker = messages ? engine.dependencies.modelAttempts : engine.modelAttempts
    tracker.dependencies = {
      start: async (...args) => {
        const row = await startPersistedModelAttempt(...args)
        if (mode === 'ledger-before-send') void engine.interrupt()
        return row
      },
      complete: async () => {
        if (mode === 'ledger-after-send') void engine.interrupt()
        throw Error('Synthetic completion failure')
      }
    }
  }
  if (!messages) engine.executeProviderFetch = async (_url, init, _auth, _operationId, before, observe) => {
    before(init.body)
    const outcome = attempt(JSON.parse(init.body), init.signal)
    const response = outcome === 'refused' ? Response.json({ error: { message: 'Rate limit', code: 'rate_limit_exceeded' } }, { status: 429 })
      : Response.json(protocol === 'chat'
        ? { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'SIMULATED' } }],
            usage: { prompt_tokens: usage.input, completion_tokens: usage.output } }
        : { status: 'completed', output_text: 'SIMULATED', usage: { input_tokens: usage.input, output_tokens: usage.output } })
    observe(response.status, 4)
    return response
  }
  await engine.start()
  prepareSessionTurnRoute(meta, payload, route)
  const scenario = release.modes.includes(mode) ? release.inject(engine, messages, root, mode) : undefined
  try {
    assert(engine.send(payload))
    await engine.activeTurn
  } finally { scenario?.restore() }
  const results = events.filter(e => e.kind === 'turn-result')
  const attempts = (await queryPersistedModelAttempts({ runId: run.id }, root)).attempts
  assert.equal(results.length, 1)
  const users = events.filter(e => e.kind === 'user-message')
  assert.equal(users.length, 1)
  assert.equal(users[0].messageId, payloadId)
  assert.equal(users[0].text, question)
  assert.equal(users[0].attachments.length, 1)
  for (const call of calls) {
    assert(!call.aborted)
    for (const marker of [question, document, image]) assert.equal(call.body.split(marker).length, 2, 'missing or repeated ' + marker.slice(0, 9))
  }
  const final = results[0]
  if (scenario) return scenario.check({ final, attempts, events, calls })
  if (mode.startsWith('ledger-')) {
    assert.equal(calls.length, mode === 'ledger-before-send' ? 0 : 1)
    assert.equal(attempts.length, 1)
    assert.equal(attempts[0].status, 'started')
    assert.equal(attempts[0].costUsd, undefined)
    assert.equal(final.isError, true)
    assert.equal(final.subtype, 'ledger-error')
    assert.match(final.resultText, /账本.*失败/)
    assert.doesNotMatch(final.resultText, /已释放|未计费|released|no charge/i)
    assert(!events.some(e => e.kind === 'failover'))
  } else if (mode.startsWith('cancel-') || mode === 'late-success') {
    const expected = mode === 'cancel-failover' || mode === 'late-success' ? 1 : 0
    assert.equal(calls.length, expected)
    assert.equal(attempts.length, expected)
    assert.equal(final.isError, true)
    assert.equal(final.subtype, 'interrupted')
    assert(!events.some(e => e.kind === 'text-delta' || e.kind === 'assistant-message'))
    if (mode === 'late-success' && messages) {
      assert.deepEqual(final.usage, usage)
      assert.equal(attempts[0].usage.inputTokens, usage.input)
    }
    if (mode === 'cancel-failover') {
      assert.equal(attempts[0].outcome, 'rate_limited')
      assert.equal(final.usage, undefined)
    }
  } else if (mode === 'unresolved') {
    assert.equal(calls.length, 1)
    assert.equal(attempts.length, 1)
    assert(!events.some(e => e.kind === 'failover'))
    assert(final.isError)
    if (!messages) assert.equal(final.resultText.split('\nProvider: ').length, 2)
  } else {
    assert.equal(final.isError, false, final.resultText)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].provider, route.providerId)
    assert.notEqual(calls[0].provider, calls[1].provider)
    assert.equal(attempts.length, 2)
    const initial = attempts.find(a => a.outcome === 'rate_limited')
    const next = attempts.find(a => a.outcome === 'success')
    assert(initial && next)
    assert.equal(initial.requestId, next.requestId)
    assert.equal(next.failoverFromAttemptId, initial.id)
    assert.equal(attempts.filter(a => a.usage).length, 1)
    assert.deepEqual(final.usage, usage)
    if (messages) {
      const before = events.length
      for (const input of listeners) { input.onText('OBSOLETE'); input.onThinking('OBSOLETE') }
      assert.equal(events.length, before)
      assert(!JSON.stringify(events).includes('OBSOLETE'))
      for (const input of listeners) await assert.rejects(input.fetch(input.endpoint), { name: 'AbortError' })
    }
  }
}

if (require.main !== module) module.exports = {
  root, create, metaFor, task, usage, NativeProviderHttpError, AnthropicEngine, OpenAIEngine, updateSettings,
  getSettings, prepareSessionTurnRoute, resolveRuntimeSessionRoute, queryPersistedModelAttempts
}
else (async () => {
  for (const scope of ['fixed', 'global']) await check('no available connection ' + scope, async () => {
    const meta = metaFor('missing')
    if (scope === 'fixed') Object.assign(meta, { model: 'gpt-4o', routingScope: scope })
    const events = []
    const engine = new OpenAIEngine(meta, e => events.push(e))
    await engine.start()
    assert(!engine.send({ text: question, messageId: payloadId }))
    const result = events.find(e => e.kind === 'turn-result')
    assert(result.isError && result.subtype === 'routing-blocked' && result.messageId === payloadId)
    assert.match(result.resultText, /连接|路由/)
    assert(!events.some(e => e.kind === 'outbound-response' || e.kind === 'user-message'))
  })
  for (const scope of ['fixed', 'global']) await check('messages no available connection ' + scope, async () => {
    const meta = metaFor('missing', 'anthropic')
    if (scope === 'fixed') Object.assign(meta, { model: 'claude-sonnet-4-5', routingScope: scope })
    const events = []
    const engine = new AnthropicEngine(meta, e => events.push(e))
    await engine.start()
    engine.send({ text: question, messageId: payloadId })
    await engine.activeTurn
    const result = events.find(e => e.kind === 'turn-result')
    assert(result.isError && result.subtype === 'routing-blocked' && result.messageId === payloadId)
    assert.match(result.resultText, /连接|路由/)
    assert(!events.some(e => e.kind === 'outbound-response' || e.kind === 'assistant-message'))
  })
  for (const protocol of ['chat', 'responses', 'messages']) {
    for (const mode of ['ordinary', 'cancel-routing', 'cancel-user', 'cancel-running', 'cancel-failover', 'late-success', 'unresolved', 'ledger-before-send', 'ledger-after-send',
      ...(protocol === 'messages' ? ['stale', 'changed-route'] : []), ...release.modes]) {
      await check(protocol + ' ' + mode, () => exercise(protocol, mode))
    }
  }
  console.log(JSON.stringify({ suite: 'r404-routing', passed: cases.length, failed }))
  if (failed.length) process.exitCode = 1
})().catch(error => { console.error(error); process.exitCode = 1 })
