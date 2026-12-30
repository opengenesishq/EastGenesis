'use strict'
// node --import tsx scripts/verify-r404-routing-wait.cjs
// A single slot and controlled promises make the cancellation races deterministic.
// The fake attempt store records every start and settlement, including failures.
const assert = require('node:assert/strict')
const Module = require('node:module')
const { setImmediate: nextTick } = require('node:timers/promises')
process.env.CAOGEN_MAX_INFLIGHT = '1'
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Network forbidden') }
const load = Module._load
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { getPath() { throw Error('No application storage') } } }
  return load.call(this, name, ...args)
}
const { OpenAIModelAttemptTracker } = require('../src/main/task/openai-model-attempt-runtime.ts')
const { AnthropicModelAttemptTracker } = require('../src/main/task/anthropic-model-attempt-runtime.ts')
const { isModelAttemptPersistenceError } = require('../src/main/task/model-attempt-runtime.ts')
Module._load = load

let serial = 0
const complete = () => new Response('{}', { status: 200 })
const charges = { inputTokens: 12, outputTokens: 3 }
const usage = { input: 12, output: 3, cacheRead: 0, cacheCreation: 0 }
function fixture(protocol, hooks = {}) {
  const index = ++serial
  const controller = new AbortController()
  const starts = [], finishes = [], transports = [], callbacks = []
  const deps = {
    getRetryAuthorization: async () => { await hooks.lookup?.(controller) },
    start: async row => {
      starts.push(row)
      if (hooks.start) await hooks.start(controller)
      return { ...row, status: 'started', revision: 1 }
    },
    complete: async (id, result) => {
      if (hooks.complete) await hooks.complete(controller)
      finishes.push({ id, ...result })
      return { id, ...result }
    }
  }
  const shared = {
    signal: controller.signal, auth: {}, providerId: 'fixture', model: 'gpt-4o',
    run: { id: 'run-' + index, sessionId: 'session-' + index, steps: [] },
    preflight: async () => {
      callbacks.push('preflight')
      await hooks.preflight?.(controller)
    },
    estimateCost: value => value && 0.25
  }
  const invoke = async (request, before) => {
    callbacks.push('operation')
    await hooks.prepare?.(controller)
    if (hooks.onDenied) {
      try { before('{}') } catch (error) {
        hooks.onDenied(error, before)
        return // Simulate an adapter reporting success after a rejected send.
      }
    }
    before('{}')
    transports.push(request)
    await hooks.sent?.(controller)
  }
  let run
  if (protocol === 'chat') {
    const tracker = new OpenAIModelAttemptTracker(deps)
    tracker.startTurn('test')
    run = () => tracker.fetch({
      ...shared, protocol: 'openai.chat-completions', url: 'https://fixture.invalid',
      init: { method: 'POST', body: '{}' },
      executeFetch: async (...args) => { await invoke(...args); return complete() },
      consume: async (_res, observe) => { observe(usage, charges); return 'ok' }
    })
  } else {
    const tracker = new AnthropicModelAttemptTracker(deps)
    tracker.startTurn('test')
    run = () => tracker.execute({
      ...shared, endpoint: 'https://fixture.invalid', body: '{}',
      operation: async (...args) => { await invoke(...args); return { usage, reportedUsage: charges } }
    })
  }
  return { controller, run, starts, finishes, transports, callbacks }
}

const cases = [], failed = []
async function check(label, test) {
  try {
    await test()
    cases.push(label)
  } catch (error) {
    failed.push(label)
    console.error(label, error.message)
  }
}
const abort = controller => controller.abort()
const persistenceFailure = () => { throw Error('simulated storage interruption') }
const settlementFailure = sent => error =>
  isModelAttemptPersistenceError(error) && error.phase === 'complete' && error.operationStarted === sent
const abortError = error => error?.name === 'AbortError'

async function checks(protocol) {
  for (const when of ['already cancelled', 'preflight', 'lookup']) {
    await check(protocol + ' ' + when, async () => {
      const f = fixture(protocol, { [when]: abort })
      if (when === 'already cancelled') abort(f.controller)
      await assert.rejects(f.run(), abortError)
      assert.equal(f.starts.length, 0)
      assert.equal(f.transports.length, 0)
      if (when === 'already cancelled') assert.deepEqual(f.callbacks, [])
    })
  }
  for (const when of ['start', 'prepare']) {
    await check(protocol + ' abort during ' + when, async () => {
      const f = fixture(protocol, { [when]: abort })
      await assert.rejects(f.run(), abortError)
      assert.equal(f.starts.length, 1)
      assert.equal(f.finishes.length, 1)
      assert.equal(f.finishes[0].status, 'cancelled')
      assert.equal(f.finishes[0].costUsd, 0)
      assert.equal(f.finishes[0].id, f.starts[0].id)
      assert.equal(f.transports.length, 0)
      if (when === 'start') assert.deepEqual(f.callbacks, ['preflight'])
    })
  }
  await check(protocol + ' a swallowed cancellation cannot become success', async () => {
    let denial, repeated
    const f = fixture(protocol, { prepare: abort, onDenied: (error, before) => {
      denial = error
      try { before('{}') } catch (retry) { repeated = retry }
    } })
    await assert.rejects(f.run(), error => abortError(error) && error === denial)
    assert.equal(repeated, denial)
    assert.equal(f.transports.length, 0)
    assert.deepEqual(f.finishes.map(item => [item.status, item.costUsd]), [['cancelled', 0]])
  })
  await check(protocol + ' late reported usage is counted once', async () => {
    const f = fixture(protocol, { sent: abort })
    await f.run()
    assert.equal(f.transports.length, 1)
    assert.equal(f.finishes.length, 1)
    assert.equal(f.finishes[0].costUsd, 0.25)
    assert.deepEqual(f.finishes[0].usage, charges)
  })
  for (const sent of [false, true]) {
    await check(protocol + ' interrupted settlement after ' + (sent ? 'dispatch' : 'start'), async () => {
      const f = fixture(protocol, { [sent ? 'sent' : 'start']: abort, complete: persistenceFailure })
      await assert.rejects(f.run(), settlementFailure(sent))
      assert.equal(f.transports.length, Number(sent))
      assert.equal(f.starts.length, 1)
      assert.equal(f.finishes.length, 0)
    })
  }
}

;(async () => {
  await check('queued cancellation does not wait for a slot or consume one', async () => {
    const entered = Promise.withResolvers(), hold = Promise.withResolvers()
    const busy = fixture('chat', { sent: () => { entered.resolve(); return hold.promise } })
    const first = busy.run()
    await entered.promise
    const cancelled = fixture('chat'), successor = fixture('chat')
    let ended
    const second = cancelled.run().then(() => { ended = 'sent' }, error => { ended = error.name })
    const third = successor.run()
    abort(cancelled.controller)
    await nextTick()
    const beforeRelease = ended
    const waiting = successor.starts.length
    hold.resolve()
    await Promise.all([first, second, third])
    assert.equal(beforeRelease, 'AbortError')
    assert.equal(waiting, 0)
    assert.equal(cancelled.starts.length, 0)
    assert.equal(successor.transports.length, 1)
  })
  await check('interrupt during network backoff', async () => {
    const f = fixture('chat', { sent: controller => {
      setImmediate(() => abort(controller))
      throw Error('synthetic network interruption')
    } })
    await assert.rejects(f.run(), abortError)
    assert.equal(f.starts.length, 1)
    assert.equal(f.transports.length, 1)
    assert.equal(f.finishes.length, 1)
  })
  await check('ordinary network retry keeps one logical request', async () => {
    let first = true
    const f = fixture('chat', { sent: () => { if (first) { first = false; throw Error('temporary') } } })
    await f.run()
    assert.equal(f.transports.length, 2)
    assert.equal(new Set(f.transports).size, 1)
    assert.equal(f.starts[1].failoverFromAttemptId, f.starts[0].id)
    assert.deepEqual(f.finishes.map(item => item.status), ['failed', 'succeeded'])
    assert.equal(f.finishes.filter(item => item.usage).length, 1)
  })
  for (const protocol of ['chat', 'messages']) await checks(protocol)
  console.log(JSON.stringify({ suite: 'r404-routing-wait', passed: cases.length, failed }))
  if (failed.length) process.exitCode = 1
})().catch(error => { console.error(error); process.exitCode = 1 })
