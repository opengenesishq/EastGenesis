// Run with node restart.cjs <new report path> in the same isolated snapshot.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const { resolve, join } = require('node:path')
const { tmpdir } = require('node:os')
const { Socket } = require('node:net')
const stage = process.argv[3]
const directory = process.argv[4]
const owner = { sessionId: 'first', sessionTextCostUsd: 0, monthlyTextSpentUsd: 0,
  observedSessions: [], aggregateBudgetIds: ['goal:p:g'],
  aggregateBudgets: [{ id: 'goal:p:g', sessionIds: [], textSpentUsd: 0, limitUsd: 1 }] }
if (stage) {
  const block = () => { throw Error('No external calls') }
  globalThis.fetch = Socket.prototype.connect = block
  const { reserveRequestBudget, readBudgetDocument, readRequestBudgetSnapshot, settleRequestBudget, recoverInterruptedRequestBudgets } =
    require(resolve('src/main/budget/request-budget-store.ts'))
  const reserve = (id, sessionId, kind, estimatedUsd) => reserveRequestBudget({
    rootDir: directory, id, kind, scope: { ...owner, sessionId }, providerId: 'fixture', model: 'local', estimatedUsd
  })
  const settle = (id, status, actualUsd) => settleRequestBudget({ rootDir: directory, id, status, actualUsd })
  if (stage === 'write') {
    assert.equal(recoverInterruptedRequestBudgets(directory), 0)
    reserve('paid', 'first', 'model', .3); settle('paid', 'settled', .1)
    reserve('outstanding', 'first', 'model', .2)
    reserve('voice', 'second', 'media', .4)
    reserve('unsent', 'second', 'model', .1); settle('unsent', 'released', 0)
    const view = readRequestBudgetSnapshot(directory, owner).aggregateUsage[0]
    assert.equal(view.reservedCount, 2); assert.equal(view.uncertainCount, 0)
    reserve('exact-fit', 'peer', 'model', .3); settle('exact-fit', 'released', 0)
    console.log(JSON.stringify({stage, pid:process.pid, view}))
    process.exit(86)
  }
  if (stage === 'restart') {
    assert.equal(recoverInterruptedRequestBudgets(directory), 2)
    const view = readRequestBudgetSnapshot(directory, owner).aggregateUsage[0]
    assert.equal(view.reservedCount, 0); assert.equal(view.uncertainCount, 2); assert.equal(view.admissionBlocked, true)
    assert.equal(view.remainingUsd, undefined); assert.equal(view.recordedSpentUsd, .1)
    assert.throws(() => reserve('blocked', 'peer', 'model', .01), { code: 'ROUTING_BUDGET_EXHAUSTED' })
    assert.deepEqual(readBudgetDocument(directory).reservations.map(item => item.status), ['settled','unknown','unknown','released','released'])
    settle('outstanding', 'settled', .5)
    assert.throws(() => reserve('still-blocked', 'peer', 'model', .01), { code: 'ROUTING_BUDGET_EXHAUSTED' })
    console.log(JSON.stringify({stage, pid:process.pid, view}))
  }
  if (stage === 'confirm') {
    assert.equal(recoverInterruptedRequestBudgets(directory), 0)
    const before = readRequestBudgetSnapshot(directory, owner).aggregateUsage[0]
    assert.equal(before.uncertainCount, 1); assert.equal(before.admissionBlocked, true)
    settle('voice', 'settled', .1)
    const view = readRequestBudgetSnapshot(directory, owner).aggregateUsage[0]
    assert.equal(view.admissionBlocked, false); assert.equal(view.uncertainCount, 0)
    assert.ok(Math.abs(view.remainingUsd-.3) < 1e-10)
    reserve('allowed', 'peer', 'model', .2)
    assert.throws(() => reserve('blocked', 'peer', 'model', .25), { code: 'ROUTING_BUDGET_UNAFFORDABLE' })
    console.log(JSON.stringify({stage, pid:process.pid, view}))
  }
} else {
  const temp = fs.mkdtempSync(join(tmpdir(),'eg-budget-restart-'))
  const env = { ...process.env, HOME:temp, USERPROFILE:temp, CAOGEN_TEST_USER_DATA:temp, CAOGEN_USER_DATA_DIR:temp }
  for (const key of Object.keys(env)) if (/^(OPENAI_|ANTHROPIC_|GEMINI_)/.test(key)) delete env[key]
  const stages = ['write','restart','confirm'].map(name=>{
    const result=spawnSync(process.execPath,['--import','tsx',__filename,'-',name,temp],{ windowsHide:true,encoding:'utf8',env,timeout:30000 })
    assert.equal(result.status,name === 'write' ? 86 : 0,result.stderr)
    return {...JSON.parse(result.stdout),exit:result.status}
  })
  assert.equal(new Set(stages.map(item=>item.pid)).size,3)
  const report={scope:'Three independent Node processes. No Electron UI, provider or real bill. Staged main-process recovery and receipts.',passed:true,stages}
  fs.writeFileSync(resolve(process.argv[2]),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify(report))
}
