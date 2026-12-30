'use strict'
// Black-box checks. All outputs below are case names and counters, never
// provider records, exception details, identifiers or credential material.
const { fixture, api, interleave, auth, routing, p, now, network, outcome } = require('./lib/r404-authorization-fixture.cjs')
const { create } = require('./lib/provider-routing-fixture.cjs')
const failures = []
let checks = 0, passed = 0
const check = (ok, label) => { if (!ok) throw new Error(label) }
const messages = new Set(['admission', 'next request', 'state changed', 'subject', 'rotation', 'cache',
  'selection', 'models', 'coalescing', 'status', 'old lease', 'new lease', 'late eviction', 'quota', 'replacement'])
async function run(name, test, activeToken = false) {
  const c = fixture(create, { pair: true, activeToken })
  ++checks
  try {
    await test(c)
    ++passed
  } catch (error) {
    failures.push({ name, reason: messages.has(error.message) ? error.message : 'unexpected error' })
  } finally {
    auth.removeProviderAuthorizations(c.id)
    p.deleteProvider(c.id)
  }
}
const bound = (c, r) => auth.refreshProviderAuthorization(c.id, r.fetch, now)
const quota = (c, r, id) => auth.queryProviderAuthorizationQuota(c.id, id, r.fetch, now)
const operations = {
  runtime: (c, r) => c.issue(r),
  bound,
  bind: (c, r) => auth.bindProviderAuthorizationAccount(c.id, c.b, r.fetch, now),
  quota: (c, r) => quota(c, r, c.a),
  otherQuota: (c, r) => quota(c, r, c.b)
}
function account(c, operation) {
  return operation === 'bind' || operation === 'otherQuota' ? c.b : c.a
}

const changes = {
  revoke: (c, id) => c.revoke(id),
  replace: (c, id) => c.replace(id),
  disable: (c, id) => c.disable(id),
  switch: c => c.bindState(),
  endpoint: c => p.updateProvider(c.id, { baseUrl: 'http://127.0.0.1:2/v1' })
}
function state(c) {
  const publicRows = routing.listProviderAuthorizationAccounts(c.id)
  return JSON.stringify([c.get(), publicRows, c.list(), c.present() && c.stored(), c.present(c.b) && c.stored(c.b)])
}

async function changesDuring(operation, stage, refused = false) {
  for (const [label, change] of Object.entries(changes)) {
    const name = [operation, stage, label, ...(refused ? ['401'] : [])].join('/')
    await run(name, async c => {
      const id = account(c, operation)
      const r = api(id, { pause: stage, refused })
      let snapshot, steps
      const result = await interleave(r, () => operations[operation](c, r), () => {
        change(c, id)
        snapshot = state(c)
        steps = r.calls.length
      })
      check(state(c) === snapshot, 'state changed')
      check(r.calls.length === steps, 'next request')
      check(!result.ok, 'admission')
    }, operation === 'quota')
  }
}

async function main() {
  for (const operation of ['runtime', 'bound', 'bind', 'otherQuota']) {
    for (const stage of ['metadata', 'token']) await changesDuring(operation, stage)
    if (['bound', 'bind'].includes(operation)) await changesDuring(operation, 'models')
    await run(operation + '/wrong-account', async c => {
      const id = account(c, operation)
      const response = api(id === c.a ? c.b : c.a)
      const before = c.stored(id)
      const result = await outcome(operations[operation](c, response))
      check(c.stored(id) === before, 'subject')
      check(!result.ok && c.active() === c.a, 'admission')
      check(response.calls.join() === 'metadata,token', 'next request')
      if (operation === 'runtime') {
        const retry = api(id)
        check((await c.issue(retry))() === retry.token && retry.calls.length === 2, 'cache')
      }
    })
  }
  await changesDuring('bound', 'token', true)
  for (const op of ['quota', 'otherQuota']) await changesDuring(op, 'quota')
  for (const [name, operation] of Object.entries(operations)) {
    await run('control/' + name, async c => {
      const id = account(c, name), r = api(id)
      const response = await operation(c, r)
      if (name !== 'quota') check(c.stored(id) === r.replacement, 'rotation')
      if (name === 'bound' || name === 'bind') {
        check(response.authorization.status === 'authorized' && c.active() === id, 'selection')
        check(r.calls.join() === 'metadata,token,models', 'models')
      }
      if (name === 'runtime') {
        check(response() === r.token, 'new lease')
        const duplicate = await outcome(Promise.resolve().then(response))
        check(!duplicate.ok, 'old lease')
        const cached = api(id)
        check((await c.issue(cached))() === r.token && !cached.calls.length, 'cache')
        const next = api(id)
        check((await c.issue(next, id, now + 3599000))() === next.token && next.calls.length === 2, 'rotation')
      }
      if (name === 'quota' || name === 'otherQuota') {
        const row = c.list().find(row => row.id === id)
        check(response.status === 'expired' && row.lastFailureAt === now && row.lastQuota?.status === 'expired', 'quota')
        check(c.get().authorization.status === (name === 'quota' ? 'expired' : 'authorized'), 'status')
      }
    }, name === 'quota')
  }
  await run('control/refused', async c => {
    const r = api(c.a, { refused: true })
    check(!(await outcome(bound(c, r))).ok && c.get().authorization.status === 'expired', 'status')
    check(c.stored() === c.initial, 'rotation')
  })
  await run('control/label-edit', async c => {
    const r = api(c.a, { pause: 'models' })
    const result = await interleave(r, () => bound(c, r), () => p.updateProvider(c.id, { name: 'edited label' }))
    check(result.ok && c.get().name === 'edited label' && c.stored() === r.replacement, 'admission')
  })
  for (const label of ['disable', 'revoke', 'replace', 'switch', 'endpoint']) {
    await run('redeem/' + label, async c => {
      const lease = await c.issue(api(c.a))
      changes[label](c, c.a)
      check(!(await outcome(Promise.resolve().then(lease))).ok, 'old lease')
    })
  }
  await run('cache/replacement', async c => {
    const first = api(c.a), next = api(c.a)
    check((await c.issue(first))() === first.token, 'new lease')
    c.replace()
    check((await c.issue(next))() === next.token && next.calls.length === 2, 'cache')
  })
  await run('cache/late-rotation-after-sign-out', async c => {
    const r = api(c.a, { pause: 'token' })
    const result = await interleave(r, () => c.issue(r), () => c.revoke())
    const removed = !c.present()
    c.replace()
    c.bindState(c.a)
    const next = api(c.a)
    check((await c.issue(next))() === next.token && next.calls.length === 2, 'cache')
    check(removed && !result.ok, 'replacement')
  })
  await run('cache/old-quota-after-sign-out', async c => {
    const denied = await quota(c, api(c.a), c.a)
    check(denied.status === 'expired', 'quota')
    c.revoke()
    c.replace()
    c.bindState(c.a)
    const row = routing.listProviderAuthorizationAccounts(c.id).find(row => row.id === c.a)
    check(!row.quota && !row.lastQuota && !row.lastFailureAt && row.routingState === 'selected', 'quota')
  }, true)
  await run('concurrent/runtime', async c => {
    const first = api(c.a, { pause: 'token' }), second = api(c.a)
    let joined
    const result = await interleave(first, () => c.issue(first), () => { joined = outcome(c.issue(second)) })
    const other = await joined
    check(result.ok && other.ok && first.calls.length === 2 && !second.calls.length, 'coalescing')
    check(result.value() === first.token && other.value() === first.token && c.stored() === first.replacement, 'new lease')
  })
  await run('concurrent/bound', async c => {
    const first = api(c.a, { pause: 'token' }), second = api(c.a)
    let joined
    const result = await interleave(first, () => bound(c, first), () => { joined = outcome(bound(c, second)) })
    check(result.ok && (await joined).ok && !second.calls.length && first.calls.length === 3, 'coalescing')
  })
  for (const label of ['switch', 'replace']) {
    await run('concurrent/bound/' + label, async c => {
      const old = api(c.a, { pause: 'token' })
      const fresh = api(label === 'switch' ? c.b : c.a, { pause: 'token' })
      let pending
      const stale = await interleave(old, () => bound(c, old), () => {
        changes[label](c, c.a)
        pending = outcome(bound(c, fresh))
      })
      const third = api(c.active())
      let joined
      try {
        const ready = await Promise.race([fresh.reached.then(() => true), pending.then(() => false)])
        check(ready && !stale.ok, 'replacement')
        joined = outcome(bound(c, third))
      } finally { fresh.resume() }
      check((await pending).ok && (await joined).ok && !third.calls.length, 'late eviction')
      check(c.stored(c.active()) === fresh.replacement && fresh.calls.length === 3, 'rotation')
    })
  }
  const summary = { checks, passed, network: network(), failures }
  console.log(JSON.stringify(summary))
  if (checks !== 88 || passed !== checks || failures.length || summary.network) process.exitCode = 1
}
main().catch(() => { console.error('Authorization fixture aborted'); process.exitCode = 2 })
