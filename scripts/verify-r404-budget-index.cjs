'use strict'
// Differential test against the handed-off arithmetic. Uses synthetic ledgers
// in memory. No Electron, live profile, Provider, clock dependency or payments.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { resolve } = require('node:path')
const { transformSync } = require('esbuild')
require('tsx/cjs')
const base = '35bf3d6bed863d156edeca05fb42afaf7f6540ac'
const file = 'src/main/budget/request-budget-accounting.ts'
const root = resolve(__dirname, '..')
const fromModule = createRequire(resolve(root, file))
const original = execFileSync('git', ['cat-file', 'blob', base + ':' + file], { cwd: root, windowsHide: true })
const archived = {}
new Function('require', 'module', transformSync(original, { loader: 'ts', format: 'cjs', target: 'es2022' }).code)(fromModule, archived)
const before = archived.exports
const after = require(resolve(root, file))
const now = Date.UTC(2026, 11, 30, 12)
let seed = 404
const pick = values => values[(seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % values.length]
const money = () => pick([0, 0.000000001, 0.031, 0.033, 0.3, 10.1, 1.05])
const sometimes = () => pick([true, false, true, false, true])

function fixture(n, wide = false) {
  const sessions = [], reservations = [], observedSessions = []
  const group = { id: 'goal:project:g', sessionIds: [], limitUsd: money(), textSpentUsd: money(), textCostFloors: [] }
  const floor = { id: 'run:r', sessionIds: [], minimumUsd: money(), observedUsd: money() }
  group.textCostFloors.push(floor)
  for (let i = 0; i < n; i++) {
    const key = 's' + i, sdk = 'sdk' + i, ids = [key]
    if (sometimes()) ids.push('alias' + i)
    const createdAt = now - pick([0, 60 * 86400000])
    const aggregateBudgetIds = sometimes() ? [group.id] : []
    if (sometimes()) aggregateBudgetIds.push(floor.id)
    const sdkSessionId = sometimes() ? sdk : undefined
    sessions.push({ key, sessionIds: ids, sdkSessionId, aggregateBudgetIds,
      baselineTextUsd: money(), observedTextUsd: money(), createdAt })
    for (const id of ids) {
      if (wide || sometimes()) group.sessionIds.push(id)
      if (sometimes()) floor.sessionIds.push(id)
      observedSessions.push({ id, sdkSessionId, costUsd: money(), at: createdAt })
      if (sometimes()) observedSessions.push({ id, costUsd: money() })
    }
    // Out-of-scope history aliases must only affect the ledger residual.
    if (sdkSessionId) observedSessions.push({ id: 'foreign' + i, sdkSessionId, costUsd: money() })
    for (let j = 0; j < (wide ? 8 : 3); j++) {
      const status = pick(['settled', 'settled', 'unknown', 'released', 'reserved'])
      reservations.push({ id: key + '/' + j, kind: pick(['model', 'media']), sessionKey: key, providerId: 'offline',
        estimatedUsd: sometimes() ? money() : undefined, actualUsd: status === 'settled' && sometimes() ? money() : undefined,
        observedUsd: status === 'unknown' && sometimes() ? money() : undefined, status, createdAt, updatedAt: now })
    }
  }
  return [{ schemaVersion: 1, sessions, reservations }, {
    sessionId: pick(['s0', 'new']), sdkSessionId: sometimes() ? 'sdk0' : undefined,
    sessionTextCostUsd: money(), monthlyTextSpentUsd: money(), monthlyObservations: sometimes() ? observedSessions : undefined,
    monthlyLimitUsd: sometimes() ? money() : undefined, sessionLimitUsd: sometimes() ? money() : undefined, observedSessions,
    aggregateBudgetIds: [group.id], aggregateBudgets: wide || sometimes() ? [group, {
      id: 'run:other', sessionIds: group.sessionIds.slice(2, 4), textSpentUsd: money(), limitUsd: sometimes() ? 2 : undefined
    }] : []
  }, now]
}
function decision(module, snapshot, price) {
  try { module.assertRequestBudget(snapshot, price); return 'ok' }
  catch (error) { return [error.name, error.code, error.message] }
}

const count = 512
for (let i = 0; i < count; i++) {
  const args = fixture(i % 21)
  const reference = structuredClone(args)
  const old = before.requestBudgetSnapshot(...args)
  const current = after.requestBudgetSnapshot(...args)
  assert.deepEqual(current, old, 'snapshot ' + i)
  for (const price of [undefined, 0, 0.3, money()]) {
    assert.deepEqual(decision(after, current, price), decision(before, old, price), 'admission ' + i)
  }
  assert.deepEqual(args, reference, 'input mutation ' + i)
}
console.log('PASS', count, 'identical snapshots,', count * 4, 'identical admissions, no mutations')
if (process.argv.includes('--timing')) {
  const args = fixture(256, true)
  assert.deepEqual(after.requestBudgetSnapshot(...args), before.requestBudgetSnapshot(...args))
  const values = [[], []]
  for (let i = 0; i < 9; i++) for (const j of [i % 2, 1 - i % 2]) {
    const start = performance.now()
    ;[before, after][j].requestBudgetSnapshot(...args)
    values[j].push(Number((performance.now() - start).toFixed(3)))
  }
  console.log(JSON.stringify({ sessions: args[0].sessions.length, entries: args[0].reservations.length,
    observationCount: args[1].observedSessions.length, ms: values, median: values.map(v => v.toSorted((a,b) => a - b)[4]) }))
}
