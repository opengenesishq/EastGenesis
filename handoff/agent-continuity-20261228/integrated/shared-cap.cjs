// From a verified project copy. node --import tsx path/to/shared-cap.cjs [fresh-output.json]
// No real sessions, connections, accounts, or transport. Use only a new temporary directory.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {Socket}=require('node:net')
let attempts=0
globalThis.fetch=Socket.prototype.connect=()=>{attempts++;throw Error('Offline checks only')}
const store=require(path.resolve('src/main/budget/request-budget-store.ts'))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-synthetic-cap-'))
const start=Date.parse('2026-12-28T11:09:00Z'),end=start+86400000
let time=start
const key='goal:mock:one'
const budget=(id)=>({sessionId:id,sessionTextCostUsd:0,monthlyTextSpentUsd:0,observedSessions:[],billingDeadlineAt:end,
 aggregateBudgetIds:[key],aggregateBudgets:[{id:key,limitUsd:10,sessionIds:[],textSpentUsd:0}]})
const request=(n,estimatedUsd,now=time)=>({id:'request-'+n,rootDir:root,kind:n%4===0?'media':'model',model:'mock-'+(n%8),providerId:'loopback-only',estimatedUsd,scope:budget('task-'+n%3),now})
const charge=(n,amount)=>store.settleRequestBudget({id:'request-'+n,rootDir:root,status:'settled',actualUsd:amount})
const view=()=>store.readRequestBudgetSnapshot(root,budget('task-0'),time).aggregateUsage[0]
const outcome={kind:'Offline shared budget ledger only. Model names and timestamps are synthetic. No transport.',
 limitUsd:10,start:new Date(start).toISOString(),deadline:new Date(end).toISOString(),hours:(end-start)/3600000,checks:[],states:{}}
const {checks,states}=outcome
const denied=(operation,reason,name)=>{assert.throws(operation,e=>reason.test(e.message));checks.push(name)}
const hold=n=>{let input=request(n,1/16);assert.equal(store.reserveRequestBudget(input).reused,false);store.assertReservedRequestBudget(input)}
for(let n=0;n<128;n++){
 time+=60000;hold(n);charge(n,1/16)
}
states.after128=view()
assert.equal(states.after128.recordedSpentUsd,8);assert.equal(states.after128.remainingUsd,2)
const records=store.readBudgetDocument(root)
assert.equal(records.sessions.length,3)
assert.equal(new Set(records.reservations.map(r=>r.model)).size,8)
outcome.billedKinds=Object.fromEntries(['model','media'].map(kind=>[kind,records.reservations.filter(r=>r.kind===kind).length]))
checks.push('128 synthetic records across 8 labels and 3 tasks share the same 10 USD goal')
const r=request(128,1.5)
store.reserveRequestBudget(r);states.concurrent=view()
assert.equal(states.concurrent.remainingUsd,.5)
denied(()=>store.reserveRequestBudget(request(129,.500001)),/剩余预算/,'a sibling cannot exceed the remaining 0.50')
assert.equal(store.reserveRequestBudget(r).reused,true)
store.reserveRequestBudget(request(129,.5))
states.exact=view();assert.equal(states.exact.remainingUsd,0)
denied(()=>store.reserveRequestBudget(request(130,.000001)),/耗尽/,'a new model charge is blocked at 10 USD before the deadline')
store.settleRequestBudget({rootDir:root,id:r.id,status:'released',actualUsd:0})
assert.equal(view().remainingUsd,1.5)
time=end-1;store.assertReservedRequestBudget(request(129,.5));checks.push('existing hold valid one millisecond before cutoff')
time=end;denied(()=>store.assertReservedRequestBudget(request(129,.5)),/收费截止/,'on cutoff even a previous reservation cannot be dispatched')
denied(()=>store.reserveRequestBudget(request(130,.1)),/收费截止/,'a new request is blocked at the deadline even with 1.50 USD left')
time=end+1;denied(()=>store.reserveRequestBudget(request(131,.1)),/收费截止/,'a new request stays blocked after the deadline')
charge(129,.5);states.final=view();assert.equal(states.final.remainingUsd,1.5)
checks.push('receipt settlement remains possible after cutoff')
assert.equal(attempts,0);outcome.externalAttempts=attempts
const report=JSON.stringify(outcome,null,2)+'\n'
if(process.argv[2])fs.writeFileSync(process.argv[2],report,{flag:'wx'})
console.log(outcome.checks,outcome.billedKinds,attempts)
