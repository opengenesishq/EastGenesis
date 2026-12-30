'use strict'
// node --import tsx scripts/verify-r404-health-queue.cjs
// A deterministic boundary between publication, another completion and app exit.
// Uses only fresh local files and the actual writer, never credentials or a provider.
const fs = require('node:fs')
const asyncFs = require('node:fs/promises')
const { syncBuiltinESMExports } = require('node:module')
const { execFileSync } = require('node:child_process')
const { setImmediate: tick } = require('node:timers/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const h = require('../src/main/providerHealth.ts')
const { flushProviderHealth: flush } = h
const config = { failureThreshold: 1, successThreshold: 2, timeoutSeconds: 60, minRequests: 10, errorRateThreshold: 0.6 }
const target = dir => join(dir, 'provider-health.json')
const open = dir => h.configureProviderHealthDir(dir, config, 'background')
const view = (id = 'a') => h.getHealth(id)
const disk = dir => JSON.parse(fs.readFileSync(target(dir), 'utf8')).providers
const error = code => Object.assign(Error('test I/O'), { code, syscall: 'rename' })
const one = name => {
  const request = {}
  assert(h.acquireProviderRequest(name, undefined, request))
  h.recordSuccess(name, 7, request)
}
const fail = name => {
  const request = {}
  assert(h.acquireProviderRequest(name, undefined, request))
  h.recordFailure(name, '503', request)
}
const hook = async (method, inject, run) => {
  const original = asyncFs[method]
  try {
    asyncFs[method] = (...args) => inject(original, ...args)
    syncBuiltinESMExports()
    await run()
    await flush()
  } finally {
    asyncFs[method] = original
    syncBuiltinESMExports()
  }
}
const delay = async (method, dir, begin, between) => {
  const waiting = Promise.withResolvers()
  const release = Promise.withResolvers()
  let attempts = 0
  const limit = setTimeout(() => waiting.reject(Error('no attempted publication')), 15000)
  try {
    await hook(method, async (original, source, dest) => {
      if (dest === target(dir) && ++attempts === 1) {
        waiting.resolve()
        await release.promise
      }
      return original(source, dest)
    }, async () => {
      try {
        begin()
        await waiting.promise
        await between()
      } finally { release.resolve() }
    })
  } finally { clearTimeout(limit) }
  return attempts
}
const fresh = dir => {
  fs.writeFileSync(target(dir), '{"version":1,"providers":{"b":{"successes":1}}}')
  open(dir)
}
const clean = dir => assert.deepEqual(fs.readdirSync(dir), ['provider-health.json'])
const root = fs.mkdtempSync(join(tmpdir(), 'eg-health-queue-'))
const rows = []
const check = async (name, test) => {
  const dir = fs.mkdtempSync(join(root, 'case-'))
  try {
    open(dir)
    await test(dir)
    await flush()
    rows.push({name, ok:true})
  } catch (e) {
    console.error('FAIL', name, String(e.message).slice(0,200), String(e.stack).split('\n')
      .find(line => line.includes('verify-r404-health-queue.cjs:'))?.trim() ?? '')
    rows.push({name, ok:false})
    await flush()
  }
}

async function run() {
  await check('coalesces a synchronous burst and drains before clean restart', async dir => {
    let writes = 0
    await hook('link', (original, from, to) => { if (to === target(dir)) ++writes; return original(from, to) }, async () => {
      for (let index = 0; index < 6; index++) one('a')
      assert.equal(view().successes, 6)
      assert.equal(fs.existsSync(target(dir)), false)
      await Promise.all([flush(), flush()])
    })
    assert.equal(writes, 1)
    assert.equal(disk(dir).a.successes, 6)
    clean(dir)
    open(dir)
    assert.equal(view().successes, 6)
  })
  await check('fresh process observes the last cooldown', async dir => {
    one('a')
    fail('a')
    assert(!h.isProviderAvailable('a'))
    await flush()
    const outcome = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', __filename, '--child', dir],
      { windowsHide:true, timeout:30000, encoding:'utf8' }))
    assert.deepEqual(outcome,{successes:1,failures:1,available:false})
    clean(dir)
  })
  await check('one queued write after a held create', async dir => {
    let drained = false
    const writes = await delay('link',dir,() => one('a'),async () => {
      void flush().then(() => { drained = true })
      for (let i = 0; i < 20; i++) one('a')
      fail('b')
      await tick()
      assert(!drained)
      assert(!fs.existsSync(target(dir)))
      assert.equal(view().successes,21)
      assert(!h.acquireProviderRequest('b',undefined,{}))
    })
    await tick()
    assert(drained)
    assert.equal(writes,1)
    assert.equal(disk(dir).a.successes,21)
    assert.equal(disk(dir).b.circuitState,'open')
    clean(dir)
  })
  await check('one latest revision follows a held replacement', async dir => {
    fresh(dir)
    const writes = await delay('rename',dir,() => one('a'),async () => {
      for (let i=0; i<90; i++) one('a')
      h.recordProbeFailure('c','503')
      assert(!disk(dir).a)
    })
    assert.equal(writes,2)
    assert.equal(disk(dir).a.successes,91)
    assert.equal(disk(dir).b.successes,1)
    assert.equal(disk(dir).c.probeFailures,1)
    clean(dir)
  })
  await check('profile switch retains old write at its original destination', async dir => {
    const other = fs.mkdtempSync(join(root,'switch-'))
    const stale = {}
    assert(h.acquireProviderRequest('a',undefined,stale))
    await delay('link',dir,() => one('a'),async () => {
      open(other)
      fail('a')
      h.recordSuccess('a',2,stale)
      await tick()
      assert.equal(view().successes,0)
      assert.equal(view().failures,1)
    })
    assert.equal(disk(dir).a.successes,1)
    assert.equal(disk(dir).a.failures,0)
    assert.equal(disk(other).a.successes,0)
    assert.equal(disk(other).a.failures,1)
    assert.equal(view().storageIssue,undefined)
    clean(dir)
    clean(other)
  })
  await check('first publication loses a concurrent create without replacing it', async dir => {
    const foreign = '{"version":1,"providers":{"different":{"successes":8}}}'
    await delay('link',dir,() => one('a'),async () => {
      fs.writeFileSync(target(dir),foreign,{flag:'wx'})
      one('b')
    })
    assert.equal(view().storageIssue,'changed')
    assert.equal(fs.readFileSync(target(dir),'utf8'),foreign)
    one('c')
    await flush()
    assert.equal(fs.readFileSync(target(dir),'utf8'),foreign)
    assert.equal(view('c').successes,1)
    clean(dir)
  })
  await check('intervening writer after cache load', async dir => {
    fresh(dir)
    assert.equal(view('b').successes,1)
    const foreign = '{"version":1,"providers":{"outside":{}}}'
    fs.writeFileSync(target(dir),foreign)
    fail('a')
    await flush()
    assert.equal(view().storageIssue,'changed')
    assert.equal(fs.readFileSync(target(dir),'utf8'),foreign)
    clean(dir)
  })
  await check('retry does not replay request', async dir => {
    fresh(dir)
    let attempts = 0
    await hook('rename', (original,from,to) => {
      if (to === target(dir) && ++attempts === 1) throw error('EPERM')
      return original(from,to)
    }, async () => fail('a'))
    assert.equal(view().failures,1)
    if (process.platform === 'win32') {
      assert.equal(attempts,2)
      assert.equal(disk(dir).a.failures,1)
      assert.equal(view().storageIssue,undefined)
    } else {
      assert.equal(attempts,1)
      assert.equal(view().storageIssue,'write')
    }
    clean(dir)
  })
  await check('publication failure does not poison the next write', async dir => {
    fresh(dir)
    let attempts = 0
    await hook('rename', (original,from,to) => {
      if (to === target(dir)) { ++attempts; throw error('ENOSPC') }
      return original(from,to)
    }, async () => one('a'))
    assert.equal(view().storageIssue,'write')
    assert.equal(attempts,1)
    assert(!disk(dir).a)
    one('a')
    await flush()
    assert.equal(view().storageIssue,undefined)
    assert.equal(disk(dir).a.successes,2)
    clean(dir)
  })
  await check('record damaged before initialization', async dir => {
    fs.writeFileSync(target(dir),'not a complete record')
    fail('a')
    await flush()
    assert.equal(view().storageIssue,'read')
    assert.equal(fs.readFileSync(target(dir),'utf8'),'not a complete record')
    clean(dir)
  })
  await check('half-open slot remains held across an asynchronous save', async dir => {
    fail('a')
    await flush()
    const trial = {}
    const recovery = view().circuitOpenedAt + 60000
    assert(h.acquireProviderRequest('a', recovery, trial))
    await flush()
    assert(!h.acquireProviderRequest('a', recovery, {}))
    h.recordSuccess('a',2,trial)
    await flush()
    assert.equal(disk(dir).a.circuitState,'half_open')
    assert.equal(disk(dir).a.halfOpenSuccesses,1)
    one('a')
    await flush()
    assert.equal(disk(dir).a.circuitState,'closed')
    clean(dir)
  })
  await check('failed earlier profile cannot taint a later one', async dir => {
    const other = fs.mkdtempSync(join(root,'next-'))
    await delay('link',dir,() => one('a'),async () => {
      fs.writeFileSync(target(dir),'foreign')
      open(other)
      one('a')
      one('a')
    })
    assert.equal(view().storageIssue,undefined)
    assert.equal(disk(other).a.successes,2)
    assert.equal(fs.readFileSync(target(dir),'utf8'),'foreign')
    clean(dir)
    clean(other)
  })
  const failures = rows.filter(row => !row.ok).map(row => row.name)
  console.log(JSON.stringify({passed:rows.length-failures.length,total:rows.length,failures}))
  if (failures.length) process.exitCode = 1
}
if (process.argv[2] === '--child') {
  open(process.argv[3])
  const {successes,failures} = view()
  console.log(JSON.stringify({successes,failures,available:h.isProviderAvailable('a')}))
} else run().catch(e => { console.error(e); process.exitCode = 1 })
