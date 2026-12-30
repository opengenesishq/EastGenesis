'use strict'
// node --import tsx scripts/verify-r404-circuit-runtime.cjs
// Native engines and local gateway with only in-process transports. Hold the
// first request over a failure in another turn and over a new recovery trial.
const assert = require('node:assert/strict')
const { Readable, Writable } = require('node:stream')
const { EventEmitter } = require('node:events')
const { setImmediate: next } = require('node:timers/promises')
const http = require('node:http')
const { syncBuiltinESMExports } = require('node:module')
const { root, create, metaFor, task, usage, AnthropicEngine, OpenAIEngine, updateSettings, getSettings,
  prepareSessionTurnRoute, resolveRuntimeSessionRoute, queryPersistedModelAttempts } = require('./verify-r404-routing.cjs')
const health = require('../src/main/providerHealth.ts')
const cfg = { failureThreshold: 1, successThreshold: 2, timeoutSeconds: 60, errorRateThreshold: 0.5, minRequests: 10 }
health.configureProviderHealthDir(root, cfg)
let network = 0
require('node:net').Socket.prototype.connect = () => { network++; throw Error('No network') }
require('node:net').Server.prototype.listen = () => { network++; throw Error('No listener') }
const checks = []
const check = (name, run) => {
  try { run(); checks.push([name, true]) }
  catch (error) {
    checks.push([name, false])
    console.error('FAIL', name, error.message.slice(0, 150))
  }
}
function trip(id, advance) {
  const owner = {}
  assert(health.acquireProviderRequest(id, undefined, owner))
  health.recordFailure(id, '503 unavailable', owner)
  const opened = health.getHealth(id)
  assert.equal(opened.circuitState, 'open')
  if (advance) assert(health.isProviderAvailable(id, opened.circuitOpenedAt + 60_000))
}
function provider(protocol) {
  const messages = protocol === 'messages'
  const p = create({ name: 'Circuit ' + protocol, engine: messages ? 'anthropic' : 'openai',
    baseUrl: 'http://127.0.0.1:1/v1', models: [messages ? 'claude-sonnet-4-5' : 'gpt-4o'],
    ...(messages ? {} : { openaiProtocol: protocol, authMode: 'none', token: undefined }) })
  updateSettings({ language: 'zh', failoverEnabled: false, fallbackProviderId: '', fallbackModel: '',
    routingExpertPolicy: { ...getSettings().routingExpertPolicy, allowedProviderIds: [p.id] } })
  return p
}
const reply = {
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'SIMULATED' } }],
  usage: { prompt_tokens: usage.input, completion_tokens: usage.output }
}
async function native(protocol, mode) {
  const checkCase = (name, run) => check(protocol + '/' + mode + ' ' + name, run)
  const messages = protocol === 'messages'
  const p = provider(protocol)
  const meta = metaFor(p.id, messages ? 'anthropic' : 'openai')
  const payload = { messageId: 'circuit-' + meta.id, text: 'A short chat-only reply.' }
  const route = resolveRuntimeSessionRoute({ meta, payload })
  assert.equal(route.providerId, p.id)
  const run = await task(meta)
  const events = []
  let calls = 0
  const record = e => events.push(e)
  const sent = Promise.withResolvers(), resume = Promise.withResolvers()
  async function pending() { calls++; sent.resolve(); await resume.promise }
  const streamMessage = async () => {
    await pending()
    return { text: 'SIMULATED', thinking: '', contentBlocks: [{ type: 'text', text: 'SIMULATED' }],
      toolUses: [], stopReason: 'end_turn', usage }
  }
  const engine = messages ? new AnthropicEngine(meta, record, undefined, 0, { streamMessage }) : new OpenAIEngine(meta, record)
  if (!messages) engine.executeProviderFetch = async (_url, init, _auth, _operation, before, observe) => {
    before(init.body)
    await pending()
    const response = Response.json(protocol === 'chat' ? reply :
      { status: 'completed', output_text: 'SIMULATED', usage: { input_tokens: usage.input, output_tokens: usage.output } })
    observe(200, 4)
    return response
  }
  await engine.start()
  prepareSessionTurnRoute(meta, payload, route)
  if (mode === 'trial') trip(p.id, true)
  assert(engine.send(payload))
  const turn = engine.activeTurn
  const started = await Promise.race([sent.promise.then(() => true), turn.then(() => false)])
  if (!started) throw Error('No controlled attempt: ' + events.map(e => e.kind).join(','))
  const owner = {}
  if (mode !== 'trial') trip(p.id, mode !== 'before')
  if (mode === 'abort' || mode === 'after') assert(health.acquireProviderRequest(p.id, undefined, owner))
  if (mode !== 'before') checkCase('one probe before completion', () => assert(!health.acquireProviderRequest(p.id, undefined, {})))
  if (mode === 'abort') void engine.interrupt()
  resume.resolve()
  await turn
  const attempts = (await queryPersistedModelAttempts({ runId: run.id }, root)).attempts
  checkCase('single attempt and receipt', () => {
    assert.equal(calls, 1)
    assert.equal(attempts.length, 1)
    const results = events.filter(e => e.kind === 'turn-result')
    assert.equal(results.length, 1)
    assert.equal(Boolean(results[0].isError), mode === 'abort')
    assert.equal(events.filter(e => e.kind === 'failover').length, 0)
  })
  const h = health.getHealth(p.id)
  if (mode === 'before') {
    checkCase('cooldown intact after late success', () => {
      assert.equal(h.circuitState, 'open')
      assert(!health.isProviderAvailable(p.id))
      assert.equal(h.failures, 1)
      assert.equal(h.successes, 1)
    })
  } else if (mode === 'trial') {
    checkCase('a real trial succeeds and releases the next', () => {
      assert.equal(h.halfOpenSuccesses, 1)
      assert(health.acquireProviderRequest(p.id, undefined, owner))
      health.recordSuccess(p.id, 3, owner)
      assert.equal(health.getHealth(p.id).circuitState, 'closed')
    })
  } else {
    checkCase('late turn keeps new owner', () => assert(!health.acquireProviderRequest(p.id, undefined, {})))
    checkCase('no false new credit', () => assert.equal(h.halfOpenSuccesses, 0))
    health.recordSuccess(p.id, 3, owner)
    checkCase('first real success cannot close yet', () => {
      assert.equal(health.getHealth(p.id).circuitState, 'half_open')
      assert.equal(health.getHealth(p.id).halfOpenSuccesses, 1)
    })
  }
}

async function gateway() {
  const p = provider('chat')
  const previous = http.createServer
  let accept
  http.createServer = listener => {
    accept = listener
    return Object.assign(new EventEmitter(), { listen: (_, ready) => ready(), close: fn => fn(),
      closeIdleConnections() {}, closeAllConnections() {} })
  }
  syncBuiltinESMExports()
  const service = require('../src/main/provider/providerGatewayService.ts')
  const store = require('../src/main/provider/providerGatewayStore.ts')
  const unavailable = global.fetch
  const sent = Promise.withResolvers(), resume = Promise.withResolvers()
  let calls = 0
  const submit = async () => {
    const body = Buffer.from(JSON.stringify({ model: p.id + '/gpt-4o', stream: false,
      messages: [{ role: 'user', content: 'Example' }] }))
    const incoming = Object.assign(Readable.from([body]), {
      method: 'POST', url: '/v1/chat/completions', headers: {
        authorization: 'Bearer ' + store.resolveProviderGatewayToken(), 'content-length': String(body.length)
      }
    })
    const finished = Promise.withResolvers()
    const response = Object.assign(new Writable({ write(chunk, _enc, done) { this.headersSent = true; done() } }),
      { statusCode: 200, headersSent: false, setHeader() {} })
    response.once('finish', finished.resolve).once('error', finished.reject)
    accept(incoming, response)
    await finished.promise
    await next()
    return response.statusCode
  }
  try {
    const ready = await service.updateProviderGateway({ enabled: true })
    assert.equal(ready.state, 'running')
    assert.equal(typeof accept, 'function')
    http.createServer = previous
    syncBuiltinESMExports()
    global.fetch = async url => {
      assert.equal(new URL(url).hostname, '127.0.0.1')
      calls++
      sent.resolve()
      await resume.promise
      return Response.json(reply)
    }
    trip(p.id, true)
    const first = submit()
    const started = await Promise.race([sent.promise.then(() => 'started'), first])
    assert.equal(started, 'started', 'First gateway trial could not run: ' + started)
    const second = await submit()
    check('gateway rejects concurrent work without reaching upstream', () => {
      assert.equal(second, 503)
      assert.equal(calls, 1)
    })
    check('gateway local rejection is not a new provider failure', () => {
      const h = health.getHealth(p.id)
      assert.equal(h.failures, 1)
      assert.equal(h.circuitState, 'half_open')
    })
    check('gateway rejected contender does not clear ownership', () => {
      const opened = health.getHealth(p.id).circuitOpenedAt
      assert(!health.acquireProviderRequest(p.id, opened + 61000, {}))
    })
    resume.resolve()
    assert.equal(await first, 200)
    check('gateway successful trial releases the next', () => {
      const h = health.getHealth(p.id)
      assert.equal(h.halfOpenSuccesses, 1)
      assert(health.acquireProviderRequest(p.id, undefined, {}))
      assert.equal(service.providerGatewayStatus().activeRequests, 0)
      const usage = store.readProviderGatewayUsage()
      assert.equal(usage.length, 2)
      assert.equal(usage.filter(row => row.status === 'succeeded').length, 1)
    })
  } finally {
    resume.resolve()
    await service.stopProviderGateway()
    http.createServer = previous
    syncBuiltinESMExports()
    global.fetch = unavailable
  }
}
async function main() {
  for (const protocol of ['chat', 'responses', 'messages']) {
    for (const mode of ['before', 'after', 'abort', 'trial']) await native(protocol, mode)
  }
  await gateway()
  const failures = checks.filter(c => !c[1]).map(c => c[0])
  console.log(JSON.stringify({ passed: checks.length - failures.length, total: checks.length, failures, network }))
  if (failures.length || network) process.exitCode = 1
}
const timer = setTimeout(() => { throw Error('Circuit checks did not complete') }, 160000)
main().catch(e => { console.error(e); process.exitCode = 1 }).finally(() => clearTimeout(timer))
