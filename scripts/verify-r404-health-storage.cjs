'use strict'
// node --import tsx scripts/verify-r404-health-storage.cjs
// Only temporary v1 health records. No app, provider, clock changes or live profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { syncBuiltinESMExports } = require('node:module')
const { join, basename } = require('node:path')
const { tmpdir } = require('node:os')
const h = require('../src/main/providerHealth.ts')
const cfg = { failureThreshold: 1, successThreshold: 2, minRequests: 10, timeoutSeconds: 60, errorRateThreshold: 0.6 }
const target = dir => join(dir, 'provider-health.json')
const fixture = (id = 'first') => JSON.stringify({ version: 1, providers: {
  [id]: { providerId: id, successes: 5, failures: 1, circuitState: 'open', circuitOpenedAt: Date.now() }
} })
const original = { readFileSync: fs.readFileSync, renameSync: fs.renameSync, fsyncSync: fs.fsyncSync }
const fresh = (dir, bytes) => {
  if (bytes !== undefined) fs.writeFileSync(target(dir), bytes)
  h.configureProviderHealthDir(dir, cfg)
}
const text = dir => original.readFileSync(target(dir), 'utf8')
const parsed = dir => JSON.parse(text(dir)).providers
const snapshot = id => h.getHealth(id)
function call(id, error) {
  const owner = {}
  assert(h.acquireProviderRequest(id, undefined, owner))
  if (error) h.recordFailure(id, error, owner)
  else h.recordSuccess(id, 2, owner)
}
function inject(method, callback, test) {
  try {
    fs[method] = (...args) => callback(...args)
    syncBuiltinESMExports()
    test()
  } finally {
    fs[method] = original[method]
    syncBuiltinESMExports()
  }
}
function io(code, syscall) {
  return Object.assign(Error('simulated I/O'), { code, syscall })
}
const readIssue = id => snapshot(id).storageIssue
if (process.argv[2] === '--read') {
  const dir = process.argv[3]
  fresh(dir)
  const row = snapshot('first')
  console.log(JSON.stringify({ open: !h.acquireProviderRequest('first', undefined, {}), count: row.failures,
    state: row.circuitState, issue: row.storageIssue }))
} else {
  const root = fs.mkdtempSync(join(tmpdir(), 'eg-health-state-'))
  let total = 0, readers = 0
  const failures = []
  const check = (label, test) => {
    const dir = join(root, String(++total))
    fs.mkdirSync(dir)
    try { test(dir) }
    catch (error) {
      failures.push(label)
      console.error('FAIL', label, error.code || error.name, String(error.stack).split('\n')
        .find(line => line.includes('verify-r404-health-storage.cjs:'))?.trim() ?? '')
    }
  }
  function restart(dir) {
    ++readers
    return JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', __filename, '--read', dir],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 }))
  }
  function clear(dir) {
    assert.deepEqual(fs.readdirSync(dir).sort(), ['provider-health.json'])
  }
  check('memory-only profile', dir => {
    fresh('')
    call('first', '503')
    assert.equal(snapshot('first').circuitState, 'open')
    assert.equal(readIssue('first'), undefined)
    assert.deepEqual(fs.readdirSync(dir), [])
  })
  check('new profile and clean process', dir => {
    fresh(join(dir, 'new'))
    call('first', '503')
    assert.deepEqual(restart(join(dir, 'new')), { open: true, count: 1, state: 'open' })
    clear(join(dir, 'new'))
  })
  check('load the original v1 representation', dir => {
    fresh(dir, fixture())
    assert.equal(h.isProviderAvailable('first'), false)
    assert.equal(snapshot('first').successes, 5)
    call('second')
    assert.equal(parsed(dir).first.successes, 5)
    assert.equal(parsed(dir).second.successes, 1)
    assert.equal('storageIssue' in parsed(dir).first, false)
  })
  check('preserve existing staging file', dir => {
    const name = target(dir) + '.tmp'
    fs.writeFileSync(name, 'unrelated temporary data')
    fresh(dir)
    call('first')
    assert.equal(fs.readFileSync(name, 'utf8'), 'unrelated temporary data')
    assert.equal(parsed(dir).first.successes, 1)
  })
  check('flush before publishing', dir => {
    fresh(dir)
    let flushed = false, published = false
    inject('fsyncSync', fd => { original.fsyncSync(fd); flushed = true }, () =>
      inject('renameSync', (from, to) => {
        if (to === target(dir)) published = flushed && basename(from) !== 'provider-health.json.tmp'
        return original.renameSync(from, to)
      }, () => call('first')))
    assert(published)
    clear(dir)
  })
  check('failure flushing the new record never removes the prior one', dir => {
    const bytes = fixture()
    fresh(dir, bytes)
    inject('fsyncSync', () => { throw io('EIO', 'fsync') }, () => call('second'))
    assert.equal(text(dir), bytes)
    assert.equal(snapshot('second').successes, 1)
    assert.equal(readIssue('second'), 'write')
    clear(dir)
  })
  for (const code of ['EPERM', 'EBUSY']) {
    check('brief sharing failure on ' + code, dir => {
      fresh(dir)
      call('first')
      let attempts = 0
      inject('renameSync', (from, to) => {
        if (to === target(dir) && !attempts++) throw io(code, 'rename')
        return original.renameSync(from, to)
      }, () => call('first', '503'))
      const resumed = restart(dir)
      if (process.platform === 'win32') {
        assert.deepEqual(resumed, { open: true, count: 1, state: 'open' })
        assert.equal(attempts, 2)
        assert.equal(readIssue('first'), undefined)
      } else {
        assert.equal(attempts, 1)
        assert.equal(readIssue('first'), 'write')
        assert.equal(resumed.state, 'closed')
      }
      clear(dir)
    })
    check('transient read ' + code + ' before the next request', dir => {
      fresh(dir, fixture())
      let requests = 0
      inject('readFileSync', (name, ...args) => {
        if (name === target(dir) && !requests++) throw io(code, 'open')
        return original.readFileSync(name, ...args)
      }, () => {
        assert(!h.acquireProviderRequest('first', undefined, {}))
        assert.equal(snapshot('first').successes, 5)
      })
      assert.equal(readIssue('first'), undefined)
    })
  }
  check('permanent rename failure and later recovery', dir => {
    const bytes = fixture()
    fresh(dir, bytes)
    let attempts = 0
    inject('renameSync', (from, to) => {
      if (to === target(dir)) { attempts++; throw io('ENOSPC', 'rename') }
      return original.renameSync(from, to)
    }, () => call('second', '503'))
    assert.equal(text(dir), bytes)
    assert.equal(snapshot('second').circuitState, 'open')
    assert.equal(attempts, 1)
    assert.equal(readIssue('first'), 'write')
    assert(h.listHealth().every(row => row.storageIssue === 'write'))
    clear(dir)
    call('third')
    assert.equal(readIssue('second'), undefined)
    assert.equal(parsed(dir).first.successes, 5)
    assert.equal(parsed(dir).second.failures, 1)
    assert.equal(parsed(dir).third.successes, 1)
    assert(!text(dir).includes('storageIssue'))
  })
  check('do not repeat a completed request after multiple sharing failures', dir => {
    fresh(dir)
    call('first')
    let attempts = 0
    inject('renameSync', (from,to) => {
      if (to === target(dir)) { attempts++; throw io('EPERM', 'rename') }
      return original.renameSync(from,to)
    }, () => call('first', '503'))
    assert.equal(attempts, process.platform === 'win32' ? 2 : 1)
    assert.equal(snapshot('first').failures, 1)
    assert.equal(readIssue('first'), 'write')
    assert.equal(parsed(dir).first.failures, 0)
    clear(dir)
  })
  check('unreadable does not become a writable empty profile', dir => {
    const bytes = fixture()
    fresh(dir, bytes)
    inject('readFileSync', (name, ...args) => {
      if (name === target(dir)) throw io('EACCES', 'open')
      return original.readFileSync(name, ...args)
    }, () => {
      h.recordProbeSuccess('second', 20)
      assert.equal(readIssue('second'), 'read')
    })
    assert.equal(text(dir), bytes)
    assert.equal(snapshot('second').probeSuccesses, 1)
    fresh(dir)
    assert(!h.isProviderAvailable('first'))
    assert.equal(readIssue('first'), undefined)
  })
  for (const [label, bytes] of [
    ['interrupted file', '{"version":1,'],
    ['future schema', '{"version":2,"providers":{"compat":{}}}'],
    ['no map', '{"version":1}'],
    ['array instead of a map', '{"version":1,"providers":[]}'],
    ['unexpected record', '{"version":1,"providers":{"a":false}}'],
    ['provider identity disagreement', '{"version":1,"providers":{"a":{"providerId":"other"}}}']
  ]) check(label, dir => {
    fresh(dir, bytes)
    h.recordProbeSuccess('second', 25)
    assert.equal(text(dir), bytes)
    assert.equal(readIssue('second'), 'read')
    assert.equal(snapshot('second').probeSuccesses, 1)
    clear(dir)
  })
  for (const fromExisting of [false, true]) {
    check('another writer after ' + (fromExisting ? 'read' : 'ENOENT'), dir => {
      fresh(dir, fromExisting ? fixture('old') : undefined)
      snapshot('first')
      const other = fixture('new')
      fs.writeFileSync(target(dir), other)
      call('first')
      assert.equal(text(dir), other)
      assert.equal(readIssue('first'), 'changed')
      assert.equal(snapshot('first').successes, 1)
      clear(dir)
    })
  }
  check('cache cannot recreate a deleted record', dir => {
    fresh(dir, fixture())
    assert(!h.isProviderAvailable('first'))
    fs.renameSync(target(dir), join(dir, 'relocated.json'))
    call('second')
    assert.equal(fs.existsSync(target(dir)), false)
    assert.equal(readIssue('first'), 'changed')
    assert.deepEqual(fs.readdirSync(dir), ['relocated.json'])
  })
  check('target changes between flush and publication', dir => {
    const other = fixture('new')
    fresh(dir, fixture())
    let interleaved = false
    inject('fsyncSync', fd => {
      original.fsyncSync(fd)
      if (!interleaved) { interleaved = true; fs.writeFileSync(target(dir), other) }
    }, () => call('second'))
    assert(interleaved)
    assert.equal(text(dir), other)
    assert.equal(readIssue('first'), 'changed')
    clear(dir)
  })
  check('publishing retry cannot replace a newer state', dir => {
    const other = fixture('new')
    fresh(dir, fixture())
    let attempts = 0
    inject('renameSync', (from, to) => {
      if (to === target(dir) && attempts++ === 0) {
        fs.writeFileSync(to, other)
        throw io('EPERM', 'rename')
      }
      return original.renameSync(from, to)
    }, () => call('second'))
    assert.equal(attempts, 1)
    assert.equal(text(dir), other)
    assert.equal(readIssue('first'), 'changed')
    clear(dir)
  })
  check('recover a missing legacy cooldown time', dir => {
    fresh(dir, '{"version":1,"providers":{"first":{"consecutiveFailures":4}}}')
    const then = snapshot('first').circuitOpenedAt
    assert(Number.isSafeInteger(then))
    assert(!h.isProviderAvailable('first', then + 59999))
    assert(h.isProviderAvailable('first', then + 60000))
    assert.equal(snapshot('first').circuitState, 'half_open')
  })
  check('arbitrary provider names remain separate after restart', dir => {
    fresh(dir)
    call('constructor', '503')
    call('ordinary')
    fresh(dir)
    assert(!h.isProviderAvailable('constructor'))
    assert.equal(snapshot('ordinary').successes, 1)
    assert.deepEqual(h.listHealth().map(row => row.providerId).sort(), ['constructor','ordinary'])
  })
  check('bounded history and diagnostics after a restart', dir => {
    fresh(dir)
    for (let n = 0; n < 20; n++) h.recordFailure('first', 'Execution failed, token=example99 ' + n)
    assert(!text(dir).includes('example99'))
    fresh(dir)
    const latest = snapshot('first')
    assert.equal(latest.recentFailures.length, 12)
    assert(!JSON.stringify(latest).includes('example99'))
    latest.recentFailures.length = 0
    assert.equal(snapshot('first').recentFailures.length, 12)
  })
  check('reset diagnostics between profiles', dir => {
    fresh(dir, '{')
    h.recordProbeFailure('second', '503')
    assert.equal(readIssue('second'), 'read')
    fresh(join(dir,'new'))
    assert.equal(readIssue('second'), undefined)
    call('second')
    assert.equal(parsed(join(dir,'new')).second.successes, 1)
    assert.equal(text(dir), '{')
  })
  console.log(JSON.stringify({ passed: total - failures.length, total, failures, readers }))
  if (failures.length) process.exitCode = 1
}
