// Run with node scripts/monthly-request-usage-required.cjs. Always uses fresh local ledgers.
'use strict'
const assert = require('node:assert/strict')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { Module } = require('node:module')
const { Socket } = require('node:net')
require('tsx/cjs')
const lab = mkdtempSync(join(tmpdir(), 'eg-month-'))
let root, network = 0
global.fetch = Socket.prototype.connect = () => { network++; throw new Error('Network disabled') }
const original = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { getPath: () => root, isPackaged: false } }
  if (name === '../providers') return { listProviders: () => [] }
  if (name === '../settings') return { getSettings: () => ({}) }
  if (name === '../history') return { listHistory: () => [] }
  if (name === './drive') return { settingsForCaoGenDrive: value => value }
  if (name === '../council/council-request-guard') return { councilBudgetConstraints: () => ({ budgets: [], observed: [] }) }
  return original.call(this, name, ...args)
}
const store = require('../src/main/budget/request-budget-store.ts')
const { nativeBudgetScope } = require('../src/main/model/native-request-budget.ts')
const { monthlyRequestUsage, monthlyObservations } = require('../src/main/budget/monthly-request-usage.ts')
const { calculateBudgetReport, monthKeyFor } = require('../src/shared/budget.ts')
Module._load = original
const cases = []
function run(description, body) {
  root = mkdtempSync(join(lab, 'case-'))
  body()
  console.log('PASS ' + description)
  cases.push(description)
}
const midnight = new Date(2027, 0, 1).getTime(), prev = midnight - 1, current = midnight + 1
const feb = new Date(2027, 1, 1).getTime()
const settings = { budgetUsdPerMonth: 1, budgetUsdPerSession: 10 }
const user = (costUsd = 0, id = 'one', sdkSessionId = 'shared', updatedAt = current) =>
  ({ id, sdkSessionId, costUsd, createdAt: prev - 1000, updatedAt, providerId: 'local', title: 'Fixture', model: 'test' })
const scope = (self = user(), history = [], prefs = settings) => nativeBudgetScope(self, { settings: prefs, history, rootDir: root })
const view = (now = current, own = user(), history = []) => store.readRequestBudgetSnapshot(root, scope(own, history), now)
const hold = (id, now, estimatedUsd, own = user(), kind = 'model', history = []) =>
  store.reserveRequestBudget({ rootDir: root, id, kind, now, providerId: 'local', estimatedUsd, scope: scope(own, history) })
const settle = (id, actualUsd) => store.settleRequestBudget({ rootDir: root, id, status: 'settled', actualUsd })
const usage = (now = current, active = [user()], history = []) =>
  monthlyRequestUsage(store.readBudgetDocument(root), monthlyObservations(history, active), now)
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-13, String(a) + ' != ' + b)
const denied = err => /^ROUTING_BUDGET_/.test(err.code)
const checkRemaining = (now, spent, own, history) => {
  const snapshot = view(now, own, history)
  close(snapshot.monthlySpentUsd, spent)
  close(snapshot.monthlyRemainingUsd, Math.max(0, 1 - spent))
  const readout = usage(now, [own || user()], history)
  const report = calculateBudgetReport({ settings, activeSessions: [own || user()], history: history || [], providers: [],
    monthReadout: readout, now })
  close(report.monthlySpentUsd, spent)
  close(report.monthlyRemainingUsd, snapshot.monthlyRemainingUsd)
  close(report.providers.reduce((sum, row) => sum + row.spentUsd, 0), spent)
}
run('local calendar month, not UTC, including the year boundary', () => {
  assert.equal(monthKeyFor(prev), '2026-12')
  assert.equal(monthKeyFor(midnight), '2027-01')
  hold('old', prev, .75); settle('old', .7)
  hold('new', midnight, .35, user(.7)); settle('new', .3)
  for (const [time, cost] of [[prev,.7],[midnight,.3],[current,.3],[feb,0]]) checkRemaining(time, cost, user(1))
  close(view().sessionSpentUsd, 1)
})
run('old exhausted month cannot block a new month, session lifetime remains', () => {
  hold('prior', prev, 1); settle('prior', 1)
  assert.throws(() => hold('extra', prev, .01, user(1)), denied)
  hold('exact', current, 1, user(1))
  assert.throws(() => hold('past', current, 1e-9, user(1)), denied)
  settle('exact', 1)
  close(view().sessionSpentUsd, 2)
  checkRemaining(current, 1, user(2))
  checkRemaining(feb, 0, user(2))
})
run('session ceiling never resets with the month', () => {
  hold('old', prev, .9); settle('old', .8)
  assert.throws(() => hold('next', current, .3, { ...user(.8), budgetUsd: 1 }), denied)
  hold('fits', current, .2, { ...user(.8), budgetUsd: 1 })
  checkRemaining(current, .2, user(.8))
})
run('unknown partial use, restart twice, late receipt and replay', () => {
  hold('inflight', prev, .8)
  checkRemaining(current, .8)
  assert.equal(store.recoverInterruptedRequestBudgets(root), 1)
  assert.equal(store.recoverInterruptedRequestBudgets(root), 0)
  store.settleRequestBudget({ rootDir: root, id: 'inflight', status: 'unknown', observedUsd: .85 })
  for (const time of [prev, current, feb]) {
    const read = view(time)
    assert.equal(read.monthlyUnknown, true)
    assert.equal(read.monthlyRemainingUsd, 0)
    close(read.monthlySpentUsd, .85)
    assert.throws(() => hold('blocked', time, 0, user(0,'two','other')), denied)
    const report = calculateBudgetReport({ settings, providers: [], activeSessions: [], history: [], now: time, monthReadout: usage(time) })
    assert.equal(report.monthlyRemainingUsd, undefined)
    assert.equal(report.monthReadout.unknownCount, 1)
  }
  settle('inflight', .64); settle('inflight', .64)
  assert.throws(() => settle('inflight', .6))
  checkRemaining(prev, .64); checkRemaining(current, 0); checkRemaining(feb, 0)
  close(view().sessionSpentUsd, .64)
})
run('one SDK session, new local id, overlapping observations and no duplicated cost', () => {
  hold('one', prev, .6); settle('one', .6)
  hold('two', current, .2, user(.6,'new')); settle('two', .2)
  const history = [user(.8), user(.6,'old'), user(.75,'new')]
  checkRemaining(current, .2, user(.8,'new'), history)
  checkRemaining(prev, .6, user(.8,'new'), history)
  close(view(current, user(.8,'new'), history).sessionSpentUsd, .8)
  assert.equal(store.readBudgetDocument(root).sessions.length, 1)
})
run('removing all other history does not erase requests or project them twice', () => {
  hold('old', prev, .6); settle('old', .6)
  hold('new', current, .3, user(.6)); settle('new', .3)
  const peer = user(0,'peer','other')
  checkRemaining(current, .3, peer, [])
  checkRemaining(current, .3, peer, [user(.9)])
  checkRemaining(prev, .6, peer, [user(.9)])
  checkRemaining(feb, 0, peer, [])
})
run('old text and media, released reservations and separate sessions', () => {
  hold('text', prev, .3); settle('text', .3)
  hold('cancelled', current, .45)
  store.settleRequestBudget({ rootDir: root, id: 'cancelled', status: 'released' })
  const peer = user(0, 'two', 'other')
  hold('image', current, .4, peer, 'media'); settle('image', .23)
  hold('new', current, .5, peer); settle('new', .49)
  checkRemaining(current, .72, peer, [user(.3)])
  checkRemaining(prev, .3, peer, [])
  const row = usage(current, [peer])
  close(row.textUsd,.49); close(row.mediaUsd,.23); assert.equal(row.heldCount,0)
})
run('the same prepared scope can be rechecked after rollover', () => {
  hold('first', prev, .5); settle('first', .5)
  const queued = { rootDir: root, id: 'waiting', kind: 'model', now: prev, estimatedUsd: .5, providerId: 'local', scope: scope(user(.5)) }
  store.reserveRequestBudget(queued)
  store.assertReservedRequestBudget({ ...queued, now: current })
  checkRemaining(current, .5, user(.5))
  settle('waiting', .47); checkRemaining(current, 0, user(.97)); checkRemaining(prev, .97, user(.97))
})
run('legacy opening balance stays in the first observed month', () => {
  hold('migrated', prev, .2, user(.4)); settle('migrated', .2)
  checkRemaining(prev, .6, user(.6))
  checkRemaining(current, 0, user(.6))
  hold('added', current, .7, user(.6)); settle('added', .3)
  checkRemaining(current, .3, user(.9))
  close(usage(prev).legacyUsd, .4)
  close(view().sessionSpentUsd, .9)
})
run('undated legacy residuals are explicit, with dated history deduplicated', () => {
  const history = [user(.15, 'old', 'earlier', prev), user(.18,'new','new'),user(.17, 'alias','new')]
  const active = user(.27)
  checkRemaining(current, .45, active, history)
  checkRemaining(prev, .42, active, history)
  close(usage(current, [active], history).legacyUsd, .45)
})
run('legacy receipts without an actual price still block a later month', () => {
  hold('old', prev, .2)
  const doc = store.readBudgetDocument(root)
  doc.reservations[0].status = 'settled'
  writeFileSync(join(root, 'request-budget-reservations.json'), JSON.stringify(doc))
  assert.equal(view(current).monthlyRemainingUsd, 0)
  assert.equal(usage(current).unknownCount, 1)
  settle('old', 0)
  checkRemaining(current, 0)
})
run('a posted manual amount also returns to the original request month', () => {
  const input = scope()
  input.aggregateBudgetIds = ['goal:p:g']
  store.reserveRequestBudget({ rootDir: root, id: 'old', kind: 'model', now: prev, estimatedUsd: .22, providerId: 'local', scope: input })
  store.recoverInterruptedRequestBudgets(root)
  const owner = { sessionId: 'one', projectId: 'p', goalId: 'g', workItemId: 'w', sdkSessionId: 'shared', createdAt: prev - 1 }
  const row = store.listOwnCharges(root, owner).rows[0]
  assert.equal(store.recordOperatorCharge(root, owner, { token: row.token, amount: '0.000000001', referenceHash: 'c'.repeat(64) }), 'recorded')
  checkRemaining(prev, 1e-9)
  checkRemaining(current, 0)
  close(view().sessionSpentUsd, 1e-9)
})
run('invalid timestamps and ambiguous aliases are rejected before admission', () => {
  hold('one', prev, .1); settle('one', .1)
  hold('two', prev, .1, user(0,'two','other')); settle('two', .1)
  assert.throws(() => view(current, user(0,'two','shared')), /Ambiguous/)
  const doc = store.readBudgetDocument(root)
  doc.reservations[0].createdAt = 1e30
  writeFileSync(join(root, 'request-budget-reservations.json'), JSON.stringify(doc))
  assert.throws(() => view(), /Invalid/)
})
run('a stale control-center response cannot display a stale allowance', () => {
  const report = calculateBudgetReport({ settings, activeSessions: [user(.5)], history: [], providers: [],
    monthReadout: usage(prev), now: current })
  assert.equal(report.monthReadout.state,'checking')
  assert.equal(report.monthlyRemainingUsd, undefined)
  assert.equal(report.monthlyRatio, undefined)
})
assert.equal(network, 0)
console.log('Monthly request accounting ' + cases.length + '/' + cases.length + ' passed, 0 network calls')
