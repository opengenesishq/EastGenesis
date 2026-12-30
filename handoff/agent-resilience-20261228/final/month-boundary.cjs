'use strict'
// node --import tsx path/to/month-boundary.cjs new-output.json
// Local-time calendar rollover inside a single 24-hour, USD 10 synthetic goal.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const assert = require('node:assert/strict')
let sockets = 0
globalThis.fetch = require('node:net').Socket.prototype.connect = () => {sockets++; throw Error('transport not allowed')}
const store = require(path.resolve('src/main/budget/request-budget-store.ts'))
const { monthKeyFor } = require(path.resolve('src/shared/budget.ts'))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-month-boundary-'))
const midnight = new Date(2027,0,1,0,0,0,0).getTime()
const start = midnight - 3600000, end = start + 86400000
let clock = start
const real = Date.now
Date.now = () => clock
const report = { synthetic:true, timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
  start:new Date(start).toISOString(), midnight:new Date(midnight).toISOString(),
  end:new Date(end).toISOString(), checks:[], states:{} }
const check = (label, actual, expected) => {assert.deepEqual(actual, expected, label);report.checks.push(label)}
const goalId = 'example'
const scope = sessionId => ({sessionId, billingDeadlineAt:end, monthlyLimitUsd:20,monthlyTextSpentUsd:0,sessionTextCostUsd:0,
  observedSessions:[],aggregateBudgetIds:[goalId],aggregateBudgets:[{id:goalId,limitUsd:10,sessionIds:[],textSpentUsd:0}]})
const attempt = (id,kind,estimatedUsd) => ({id,rootDir:root,model:'mock-'+id,kind,providerId:'fixture-only',
  estimatedUsd,scope:scope('task-'+id),now:clock})
const send = input => {store.reserveRequestBudget(input);store.assertReservedRequestBudget(input)}
const receipt = (id,actualUsd) => store.settleRequestBudget({rootDir:root,id,status:'settled',actualUsd})
const read = label => {
 const s = store.readRequestBudgetSnapshot(root,scope('task-next'),clock)
 report.states[label] = {month:monthKeyFor(clock),monthSpentUsd:s.monthlySpentUsd,goal:s.aggregateUsage[0]}
 return s.aggregateUsage[0]
}
try {
 send(attempt('poster','media',3));receipt('poster',3)
 const reserved=attempt('outline','model',2)
 send(reserved)
 check('calendar before rollover',monthKeyFor(clock),'2026-12')
 check('shared remaining amount includes last-month holds',read('before').remainingUsd,5)
 clock=midnight
 check('calendar rolled over',monthKeyFor(clock),'2027-01')
 check('goal is not reset on January 1',read('after').remainingUsd,5)
 check('settled media not charged to the new monthly window',report.states.after.monthSpentUsd,2)
 check('interrupted hold moved to unknown',store.recoverInterruptedRequestBudgets(root),1)
 check('second recovery is idempotent',store.recoverInterruptedRequestBudgets(root),0)
 const pending=read('recovered')
 check('uncertain charge hides goal balance and blocks finite admission',[pending.remainingUsd,pending.uncertainCount,pending.uncertainHeldUsd,pending.admissionBlocked],[undefined,1,2,true])
 assert.throws(()=>send(attempt('later','model',0.01)),/待对账/);report.checks.push('new sibling blocked until receipt')
 receipt('outline',2.5)
 check('late receipt corrects hold above estimate',read('lateReceipt').remainingUsd,4.5)
 receipt('outline',2.5)
 check('duplicate receipt never charges twice',read('replay').remainingUsd,4.5)
 assert.throws(()=>receipt('outline',2),/confirmed/);report.checks.push('conflicting receipt rejected')
 assert.throws(()=>send(attempt('later','model',4.500001)),/剩余预算/);report.checks.push('no new month reset on another model')
 clock = end-1
 send(attempt('final','media',1))
 clock = end
 assert.throws(()=>send(attempt('retry','model',1)),/截止/);report.checks.push('exact deadline prevents new spend')
 receipt('final',1)
 check('existing request settles after deadline',read('final').remainingUsd,3.5)
 check('transport count',sockets,0)
} finally { Date.now=real }
fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log('Month-boundary checks',report.checks.length,report.timezone)
