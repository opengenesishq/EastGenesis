'use strict'
// Event-driven controls use manual completion boundaries, not wall-clock estimates.
const assert = require('node:assert/strict')
const loader = require('./loader.cjs')
const save = loader.output(process.argv[2])
const identity = loader.inputs('fairness.cjs')
const owners = ['a','b','c']
function fixture(api) {
  const schedulers = [], running = new Map(), log = [], started = [], completed = [], arrivals = []
  let peak = 0, parentPeak = 0, ownerPeak = 0, violations = 0
  const c = new api.AgentCapacityCoordinator({
    schedulers:()=>schedulers.values(), sessions:()=>[], orchestrations:()=>[]
  })
  function record(event, key) {
    const per = {}
    for(const node of running.values()) per[node.parent] = (per[node.parent]||0) + 1
    const size=Object.keys(per).length, highest=Math.max(0,...Object.values(per))
    if (size>3 || running.size>6 || highest>2) violations++
    parentPeak=Math.max(parentPeak,size)
    peak=Math.max(peak,running.size)
    ownerPeak=Math.max(ownerPeak,highest)
    log.push({event,key,active:running.size,owners:size,canAdmitD:c.has('d')})
  }
  async function enqueue(parent,id,count=1) {
    arrivals.push(id)
    const tasks=Array.from({length:count},(_,i)=>({
      id:id+'-'+i,title:'Fixture',prompt:'Fixture',dependencies:i===0?[]:[id+'-'+(i-1)]
    }))
    let scheduler
    scheduler = new api.TaskDagScheduler(parent,{
      dag:{id,createdAt:1,tasks},isolated:true,maxRetries:0,taskTimeoutMs:0
    },{
      reserveTaskCapacity:()=>c.tryReserve(parent),
      runTask(task) {
        return {sessionId:task.id, dispatchItem:{meta:{id:task.id}},start:()=>{
          started.push(task.id)
          running.set(task.id,{parent,scheduler,task})
          record('start',task.id)
        }}
      },
      onUpdate(){},
      onComplete(){completed.push(id)}
    })
    schedulers.push(scheduler)
    await scheduler.start()
    return scheduler
  }
  async function finish(id) {
    const item=running.get(id)
    assert(item,id)
    running.delete(id)
    const task=item.scheduler.completeSession(id,{ok:true,resultText:'ok'})
    // completeSession transitions the task to terminal before its continuation.
    // Observe only. The global notification comes after it, as in SessionManager.
    record('completion-called',id)
    await task.finally(()=>c.scheduleDrain())
    record('drained',id)
  }
  async function finishAll() {
    let calls=0
    while (running.size) {
      assert(++calls<=300)
      await finish(running.keys().next().value)
    }
    const tasks=schedulers.flatMap(s=>s.view().tasks)
    return {total:tasks.length,missing:tasks.filter(t=>t.status!=='success').map(t=>t.task.id),
      duplicateStarts:started.length-new Set(started).size,
      duplicateCompletions:completed.length-new Set(completed).size,completedGraphs:completed.length,
      submittedGraphs:arrivals.length,peak,ownerPeak,parentPeak,violations,
      released:['a','b','c','d'].every(p=>c.has(p,2))}
  }
  return {c,log,started,running,enqueue,finish,finishAll}
}
async function chains(api,depth) {
  const f=fixture(api)
  for (const p of owners) await f.enqueue(p,p,depth)
  const queued=await f.enqueue('d','d')
  assert.equal(queued.view().tasks[0].attempts,0)
  let called=0
  while(!f.started.includes('d-0') && f.running.size) {
    assert(++called<=depth*3)
    const p=owners[(called-1)%3]
    const item=[...f.running.entries()].find(([,v])=>v.parent===p)
    assert(item)
    await f.finish(item[0])
  }
  const untilD=f.log.findIndex(row=>row.event==='start'&&row.key==='d-0')
  const before=untilD<0?f.log:f.log.slice(0,untilD)
  const windows=before.filter(row=>row.event==='completion-called'&&row.canAdmitD).length
  const advances=before.filter(row=>row.event==='start').length-3
  const final=await f.finishAll()
  return {depth,completionsBeforeD:called,slotsAvailableAtCompletionCall:windows,
    additionalStartsAheadOfD:advances,firstDPosition:f.started.indexOf('d-0')+1,
    final,trace:f.log}
}
async function rolling(api,rounds) {
  const f=fixture(api)
  const open={}
  for(const p of owners) {
    open[p]=[]
    for(let i=0;i<2;i++) {
      await f.enqueue(p,p+i)
      open[p].push(p+i+'-0')
    }
  }
  const d=await f.enqueue('d','d')
  assert.equal(d.view().tasks[0].attempts,0)
  let admitted=0
  for(let j=0;j<rounds;j++) {
    const p=owners[j%3], id=p+(j+2)
    await f.enqueue(p,id)
    await f.finish(open[p].shift())
    if(f.started.includes('d-0')) break
    if(!f.running.has(id+'-0')) break
    admitted++
    open[p].push(id+'-0')
  }
  const beforeExit={newerGraphsStartedBeforeD:admitted,dStatus:d.view().tasks[0].status,
    dAttempts:d.view().tasks[0].attempts,activeAtBoundary:f.running.size,ownerCanExit:f.c.has('d')}
  // Stop feeding newer work. Let one parent release both slots.
  for(const id of [...open.a]) if(f.running.has(id)) await f.finish(id)
  const afterExit={dStatus:d.view().tasks[0].status,dAttempts:d.view().tasks[0].attempts}
  const final=await f.finishAll()
  return {rounds,beforeExit,afterExit,firstDPosition:f.started.indexOf('d-0')+1,final,trace:f.log}
}
async function main() {
  const results={}
  for(const key of ['r3','r402']){
    const api=loader.load(key), cases=[]
    for(const depth of [1,4,12,33]) cases.push(await chains(api,depth))
    const rollover=[]
    for(const batches of [3,12,36]) rollover.push(await rolling(api,batches))
    for(const row of [...cases,...rollover]) {
      const s=row.final
      assert.deepEqual([s.missing.length,s.duplicateStarts,s.duplicateCompletions,s.violations,s.released],[0,0,0,0,true])
      assert.equal(s.completedGraphs,s.submittedGraphs)
      assert.ok(row.firstDPosition>0)
    }
    results[key]={chains:cases,continuous:rollover}
    console.log(key,'chain completions',cases.map(r=>r.completionsBeforeD),
      'newer graphs ahead',rollover.map(r=>r.beforeExit.newerGraphsStartedBeforeD))
  }
  assert.deepEqual(loader.inputs('fairness.cjs'),identity)
  save({schemaVersion:1,generatedAt:new Date().toISOString(),identity,
    scope:'Bounded manual completion traces, no clock or business throughput claim. The capacity coordinator and DAG scheduler are real. Session provisioning and task results are controlled.',results})
}
main().catch(err=>{console.error(err); process.exitCode=1})
