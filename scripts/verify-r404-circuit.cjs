'use strict'
// node --import tsx scripts/verify-r404-circuit.cjs
// Ownership of the one permitted recovery trial under concurrent turns.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
const health = require('../src/main/providerHealth.ts')
const cfg = { failureThreshold: 1, successThreshold: 2, timeoutSeconds: 60, errorRateThreshold: 0.5, minRequests: 10 }
const request = (id, owner, now = Date.now()) => health.acquireProviderRequest(id, now, owner)
const done = (id, owner) => health.recordSuccess(id, 2, owner)
const fail = (id, owner) => health.recordFailure(id, '503 unavailable', owner)
const cancel = (id, owner) => health.releaseProviderRequest(id, owner)
const state = id => health.getHealth(id)
const inspect = id => {
  const h = state(id)
  return [h.circuitState, h.halfOpenSuccesses, h.consecutiveFailures, h.circuitTotalRequests,
    h.circuitFailedRequests, h.circuitOpenedAt, h.lastError]
}

if (process.argv[2] === '--restart') {
  const dir = process.argv[3]
  assert.equal(require('node:path').dirname(dir), os.tmpdir())
  assert.match(require('node:path').basename(dir), /^eg-health-[A-Za-z0-9]{6}$/)
  health.configureProviderHealthDir(dir, cfg)
  const at = state('restart').circuitOpenedAt
  assert(Number.isSafeInteger(at))
  assert(!request('restart', {}, at + 59999))
  const trial = {}
  assert(request('restart', trial, at + 60000))
  assert(!request('restart', {}, at + 60001))
  done('restart', trial)
  assert.equal(state('restart').circuitState, 'half_open')
  assert.equal(state('restart').halfOpenSuccesses, 1)
  console.log('resumed')
} else {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'eg-health-'))
  health.configureProviderHealthDir(dir, cfg)
  const results = []
  const check = (name, run) => {
    try { run(); results.push([name, true]) }
    catch (e) { console.error('FAIL', name, e.message.slice(0, 141)); results.push([name, false]) }
  }
  let count = 0
  function opened(id = 'test-' + ++count) {
    const late = {}, error = {}
    assert(request(id, late))
    assert(request(id, error))
    fail(id, error)
    const at = state(id).circuitOpenedAt
    assert(Number.isSafeInteger(at) && !request(id, {}, at + 59999))
    return { id, late, at, error }
  }
  function recovering(fixture = opened()) {
    const { id, at } = fixture
    const trial = {}
    assert(request(id, trial, at + 60000))
    const busy = {}
    assert(!request(id, busy, at + 60000))
    return { ...fixture, busy, trial }
  }
  check('opening prevents new work up to the exact deadline', () => {
    const { id, trial } = recovering()
    assert.equal(state(id).halfOpenSuccesses, 0)
    done(id, trial)
    assert.equal(state(id).halfOpenSuccesses, 1)
    const next = {}
    assert(request(id, next))
    done(id, next)
    assert.equal(state(id).circuitState, 'closed')
    assert.equal(state(id).circuitTotalRequests, 0)
  })
  check('a pre-open success cannot shorten cooldown', () => {
    const { id, late } = opened(), current = inspect(id)
    done(id, late)
    assert.deepEqual(inspect(id), current)
    assert.equal(state(id).successes, 1)
    assert(!request(id, {}))
  })
  check('late outcomes after closing cannot start another incident', () => {
    const { id, late, trial } = recovering()
    done(id, trial)
    const next = {}
    assert(request(id, next))
    done(id, next)
    const current = inspect(id)
    fail(id, late)
    assert.deepEqual(inspect(id), current)
    assert.equal(state(id).failures, 2)
  })
  for (const [label, action] of Object.entries({ cancel, done, fail })) {
    for (const who of ['late', 'busy', 'error', 'anonymous']) check(label + ' by ' + who + ' does not take trial', () => {
      const f = recovering(), id = f.id, current = inspect(id)
      action(id, f[who])
      assert.deepEqual(inspect(id), current)
      assert(!request(id, {}))
      fail(id, f.trial)
      assert.equal(state(id).circuitState, 'open')
    })
  }
  check('wrong provider cannot release owner', () => {
    const a = recovering(), b = recovering()
    cancel(b.id, a.trial)
    done(b.id, a.trial)
    assert(!request(b.id, {}))
    assert(!request(a.id, {}))
    assert.equal(state(b.id).successes, 0)
    done(a.id, a.trial)
    assert.equal(state(a.id).successes, 1)
  })
  check('release permits one successor without credit', () => {
    const { id, trial } = recovering()
    cancel(id, trial)
    assert(request(id, {}))
    assert(!request(id, {}))
    assert.equal(state(id).halfOpenSuccesses, 0)
  })
  check('late cancelled success cannot consume a successor', () => {
    const { id, trial } = recovering()
    cancel(id, trial)
    const next = {}
    assert(request(id, next))
    done(id, trial)
    assert.equal(state(id).successes, 0)
    assert(!request(id, {}))
  })
  check('duplicate terminal callback cannot satisfy threshold', () => {
    const { id, trial } = recovering()
    done(id, trial)
    done(id, trial)
    assert.equal(state(id).circuitState, 'half_open')
    assert.equal(state(id).successes, 1)
  })
  check('overlapping finally cannot release a newer trial', () => {
    const { id, trial } = recovering()
    done(id, trial)
    const next = {}
    assert(request(id, next))
    cancel(id, trial)
    assert(!request(id, {}))
  })
  check('request identities are single-use', () => {
    const id = 'cycle', token = {}
    assert(request(id, token))
    assert(!request(id, token))
    cancel(id, token)
    assert(!request(id, token))
  })
  check('passive probe cannot close the circuit or take a trial', () => {
    const { id, trial } = recovering()
    health.recordProbeSuccess(id, 3)
    health.recordProbeFailure(id, 'network')
    assert(!request(id, {}))
    assert.equal(state(id).halfOpenSuccesses, 0)
    done(id, trial)
    assert.equal(state(id).halfOpenSuccesses, 1)
  })
  check('legacy argument count still works in isolation', () => {
    const id = 'legacy'
    assert(health.acquireProviderRequest(id))
    health.recordFailure(id, '503')
    assert.equal(state(id).circuitState, 'open')
    assert(health.acquireProviderRequest(id, state(id).circuitOpenedAt + 60000))
    assert(!health.acquireProviderRequest(id))
    health.releaseProviderRequest(id)
    assert(health.acquireProviderRequest(id))
    health.recordSuccess(id)
    assert.equal(state(id).halfOpenSuccesses, 1)
  })
  check('restart preserves cooldown and requires a second explicit trial', () => {
    opened('restart')
    const output = execFileSync(process.execPath, ['--import', 'tsx', __filename, '--restart', dir],
      { windowsHide: true, timeout: 30000, encoding: 'utf8' })
    assert.equal(output.trim(), 'resumed')
    health.configureProviderHealthDir(dir, cfg)
    const trial = {}
    assert.equal(state('restart').halfOpenSuccesses, 1)
    assert(request('restart', trial))
    done('restart', trial)
    assert.equal(state('restart').circuitState, 'closed')
  })
  check('a different profile never receives a stale callback', () => {
    const { id, trial } = recovering()
    const next = fs.mkdtempSync(join(os.tmpdir(), 'eg-health-'))
    health.configureProviderHealthDir(next, cfg)
    const f = recovering(opened(id))
    done(id, trial)
    assert.equal(state(id).successes, 0)
    assert(!request(id, {}))
    done(id, f.trial)
    assert.equal(state(id).successes, 1)
  })
  const failures = results.filter(row => !row[1]).map(row => row[0])
  console.log(JSON.stringify({ passed: results.length - failures.length, total: results.length, failures }))
  if (failures.length) process.exitCode = 1
}
