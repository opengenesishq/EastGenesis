'use strict'

// node --import tsx scripts/verify-r404-goal-dispatch-races.cjs
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {fixture,prompt,network}=require('./lib/r404-goal-dispatch.cjs')
const {updateRoutine}=require('../src/main/routineStore.ts')
const {updateSettings}=require('../src/main/settings.ts')
const {pauseSessionContinuations}=require('../src/main/routines/pause-session-continuations.ts')
const tests=[]
const test=(name,run)=>tests.push({name,run})
const change=(f,patch)=>updateRoutine(f.routineRoot,'plan-alpha',patch)
const read=async f=>(await f.inputs.list('alpha'))[0]
const click=async(f,id)=>(await Promise.allSettled([f.inputs.apply('alpha',id)]))[0]
const turns=async f=>(await f.plan()).goalContinuationState?.turns??0
function alterAfterFirstReservation(f,fn){
  const reserve=f.service.runtime.goalReserve
  f.service.runtime.goalReserve=async record=>{
    f.service.runtime.goalReserve=reserve
    await reserve(record)
    await fn(record)
  }
}
function barrier() {
  const started=Promise.withResolvers(),ready=Promise.withResolvers()
  let timer
  const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('dispatch did not start')),15000)})
  return {pause:()=>{started.resolve();return ready.promise},wait:()=>Promise.race([started.promise,limit]),
    resume:()=>{clearTimeout(timer);ready.resolve()}}
}

test('goal removed before manual apply',async f=>{
  const id=await f.enterWaiting()
  await change(f,{goalContinuation:null})
  await click(f,id)
  await f.service.sweep()
  assert.equal(f.sent.length,0)
  assert.equal((await read(f)).phase,'cancelled')
})
test('ordinary scheduled input remains available',async f=>{
  await change(f,{goalContinuation:null})
  await f.trigger()
  assert.equal(f.sent.length,1)
  assert.equal(await turns(f),0)
  assert.equal((await read(f)).phase,'applied')
})
test('present generation keeps its successful result and notifies once',async f=>{
  const record=await f.trigger()
  await f.finish('alpha')
  let promoted=0,notified=0
  f.service.runtime.persistResult=async entry=>{
    assert.equal(entry.id,record.id)
    promoted++
    return {artifactId:'matched',evidenceId:'current'}
  }
  f.service.runtime.notify=()=>{notified++}
  await f.service.sweep()
  await f.service.sweep()
  assert.equal(promoted,1)
  assert.equal(notified,1)
  const result=(await f.records())[0]
  assert.equal(result.status,'succeeded')
  assert.equal(result.artifactId,'matched')
  assert.equal((await f.plan()).goalContinuationState.resultRunId,record.id)
})
test('superseded generation cannot pause successor',async f=>{
  alterAfterFirstReservation(f,async()=>{
    const state=(await f.plan()).goalContinuationState
    await change(f,{enabled:true,goalContinuationState:{...state,generation:1,turns:2,reservedRunId:'successor'}})
  })
  await f.trigger()
  await f.service.sweep()
  const plan=await f.plan()
  assert.equal(f.sent.length,0)
  assert.equal(plan.enabled,true)
  assert.equal(plan.goalContinuationState.status,'active')
  assert.equal(plan.goalContinuationState.turns,2)
  assert.equal(plan.goalContinuationState.reservedRunId,'successor')
})
async function successor(f) {
  const state=(await f.plan()).goalContinuationState??{turns:0,repeatedResults:0}
  await change(f,{enabled:true,goalContinuationState:{...state,status:'active',generation:1,reservedRunId:undefined},
    runState:'queued',lastError:'new-generation-note',lastRunAt:2000})
  // Re-enabling recalculates timing from the current clock. Set and verify
  // the frozen timestamp after the enable transition, before the old event.
  await change(f,{nextRunAt:3000})
  await unchanged(f)
}
async function unchanged(f) {
  const plan=await f.plan()
  assert.equal(plan.enabled,true)
  assert.equal(plan.runState,'queued')
  assert.equal(plan.lastError,'new-generation-note')
  assert.equal(plan.lastRunAt,2000)
  assert.equal(plan.nextRunAt,3000)
}
test('stale trigger rejected after exit and resume',async f=>{
  const old=await f.plan()
  await f.service.retireSessionGoalMode('alpha',f.owner())
  await successor(f)
  await Promise.allSettled([f.service.trigger(old,4000,2)])
  assert.equal(f.sent.length,0)
  await unchanged(f)
})
for(const method of ['sweep','trigger'])test('old queued receipt cannot update schedule via '+method,async f=>{
  await f.enterWaiting()
  await successor(f)
  if(method==='sweep')await f.service.sweep()
  else await f.service.trigger(await f.plan(),4000,2)
  assert.equal(f.sent.length,0)
  assert.equal((await read(f)).phase,'cancelled')
  await unchanged(f)
})
for(const phase of ['active','complete'])test('retain old '+phase+' reply without changing successor',async f=>{
  const old=await f.trigger()
  const cleared=await f.service.retireSessionGoalMode('alpha',f.owner())
  assert.deepEqual(cleared.pendingInputIds,[old.heartbeat.inputRequestId])
  await successor(f)
  let promoted=0,notified=0
  f.service.runtime.notify=()=>{notified++}
  f.service.runtime.persistResult=async()=>{promoted++;return {artifactId:'old',evidenceId:'old'}}
  if(phase==='complete')await f.finish('alpha')
  await f.service.sweep()
  const observed=(await f.records()).find(row=>row.id===old.id)
  assert.equal(observed.status,phase==='active'?'running':'succeeded')
  if(phase==='complete')assert.equal(observed.resultText,'Original preparation complete.')
  assert.equal(f.sent.length,1)
  assert.equal(promoted,0)
  assert.equal(notified,0)
  await unchanged(f)
})
test('orphan scheduled input has no authority',async f=>{
  const input=await f.inputs.queue('alpha','routine-heartbeat-'+'a'.repeat(40),{text:prompt})
  await click(f,input.id)
  assert.equal((await read(f)).phase,'queued')
  assert.equal(f.sent.length,0)
})
test('unrecognized scheduled source cannot dispatch',async f=>{
  const input=await f.inputs.queue('alpha','routine-heartbeat-unknown',{text:prompt})
  await click(f,input.id)
  assert.equal((await read(f)).phase,'queued')
  assert.equal(f.sent.length,0)
})
test('duplicate manual and sweep with two services',async f=>{
  const id=await f.enterWaiting()
  await f.approval(false)
  const original={service:f.service,inputs:f.inputs}
  await f.restart()
  assert.notEqual(original.service,f.service)
  assert.notEqual(original.inputs,f.inputs)
  const gate=barrier()
  f.onArrival=gate.pause
  const first=click(original,id)
  let busy,again,sweep
  try{
    await gate.wait()
    busy=await read(f)
    again=click(f,id)
    sweep=f.service.sweep()
  }finally{gate.resume()}
  await Promise.all([first,again,sweep])
  assert.equal(busy.phase,'dispatching')
  assert.equal((await read(f)).phase,'applied')
  assert.equal((await original.inputs.apply('alpha',id)).phase,'applied')
  assert.equal(f.sent.length,1)
  assert.equal(await turns(f),1)
})
for(const mode of ['pause','approval'])test(mode+' then restore previous reservation and explicitly continue',async f=>{
  const prior={status:'active',turns:1,resultRunId:'previous',reservedRunId:'previous',resultDigest:'a'.repeat(64),repeatedResults:1}
  await change(f,{goalContinuationState:prior})
  alterAfterFirstReservation(f,()=>mode==='pause'?pauseSessionContinuations(f.routineRoot,'alpha'):f.approval(true))
  await f.trigger()
  const input=await read(f)
  assert.equal(f.sent.length,0)
  assert.equal(input.phase,'queued')
  const state=(await f.plan()).goalContinuationState
  for(const key of Object.keys(prior).filter(k=>k!=='status'))assert.equal(state[key],prior[key])
  assert.equal(state.status,mode==='pause'?'paused':'waiting')
  if(mode==='pause')await f.enable(true)
  else await f.approval(false)
  await f.inputs.apply('alpha',input.id)
  assert.equal(f.sent.length,1)
  assert.equal(await turns(f),2)
  assert.equal((await read(f)).phase,'applied')
})
for(const missing of [false,true])test('conditional receipt write loses race'+(missing?' and cannot be reread':''),async f=>{
  alterAfterFirstReservation(f,()=>f.approval(true))
  const original=f.inputs.save.bind(f.inputs)
  const list=f.inputs.list.bind(f.inputs)
  let changed=0
  let skipped=false
  f.inputs.list=async id=>{
    if(missing&&changed&&!skipped){
      skipped=true
      throw Error('synthetic unavailable receipt')
    }
    return list(id)
  }
  f.inputs.save=async(record,patch)=>{
    if(record.phase==='dispatching'&&patch.phase==='queued'){
      const target=f.inputs.path(record.sessionId,record.id)
      fs.writeFileSync(target,JSON.stringify({...record,revision:record.revision+1}))
      changed++
    }
    return original(record,patch)
  }
  const record=await f.trigger()
  assert.equal(changed,1)
  assert.equal(skipped,missing)
  assert.equal(f.sent.length,0)
  assert.equal(record.heartbeat.phase,'needs_reconciliation')
  assert.equal((await read(f)).phase,'needs_reconciliation')
  assert.equal(await turns(f),1)
  await f.restart()
  await f.service.sweep()
  assert.equal(f.sent.length,0)
  assert.equal(await turns(f),1)
})
test('waiting feedback leaves the original queue receipt intact',async f=>{
  const id=await f.enterWaiting()
  const old=await read(f)
  for(const language of ['zh','en']){
    updateSettings({language})
    const waiting=await f.inputs.apply('alpha',id)
    assert.equal(waiting.phase,'queued')
    assert.match(waiting.error,language==='zh'?/等待原任务审批/:/Waiting for approval/)
  }
  assert.equal(await turns(f),0)
  assert.deepEqual(await read(f),old)
  await f.approval(false)
  alterAfterFirstReservation(f,()=>f.approval(true))
  const save=f.inputs.save.bind(f.inputs)
  f.inputs.save=async(record,patch)=>{
    if(record.phase==='dispatching'&&patch.phase==='queued'){
      const target=f.inputs.path(record.sessionId,record.id)
      fs.writeFileSync(target,JSON.stringify({...record,phase:'queued',revision:record.revision+1}))
    }
    return save(record,patch)
  }
  const disputed=await f.inputs.apply('alpha',id)
  assert.match(disputed.error,/Submission is unconfirmed/)
  updateSettings({language:'zh'})
  await click(f,id)
  await f.service.sweep()
  assert.equal(await turns(f),1)
  assert.equal(f.sent.length,0)
})
test('same revision with different ownership cannot return the reservation',async f=>{
  alterAfterFirstReservation(f,()=>f.approval(true))
  const save=f.inputs.save.bind(f.inputs)
  let swapped=0
  f.inputs.save=async(record,patch)=>{
    const next=await save(record,patch)
    if(record.phase==='dispatching'&&patch.phase==='queued'){
      const target=f.inputs.path(record.sessionId,record.id)
      fs.writeFileSync(target,JSON.stringify({...next,workItemId:'work-beta'}))
      swapped++
    }
    return next
  }
  const record=await f.trigger()
  assert.equal(swapped,1)
  assert.equal(f.sent.length,0)
  assert.equal(record.heartbeat.phase,'needs_reconciliation')
  assert.equal((await read(f)).workItemId,'work-beta')
  assert.equal(await turns(f),1)
  await f.restart()
  await f.service.sweep()
  assert.equal(f.sent.length,0)
  assert.equal(await turns(f),1)
})
test('two concurrent reservations, uncertain sibling, late duplicate and conflicting costs',async f=>{
  const both=barrier()
  let arrived=0
  f.onArrival=async record=>{
    const id='model:'+record.id
    f.reserve(record.id,id,record.id==='alpha'?0.25:0.5)
    if(++arrived===2)await both.pause()
    else await both.wait()
  }
  const all=Promise.all([f.trigger(),f.trigger('beta')])
  let peak
  try{await both.wait();peak=f.budget()}finally{both.resume()}
  await all
  assert.equal(peak.reservedCount,2)
  assert.equal(peak.reservedUsd,0.75)
  f.settle('model:alpha','settled',0.25)
  f.settle('model:beta','unknown')
  assert.equal(f.budget().uncertainCount,1)
  await f.restart()
  assert.equal(f.budget().uncertainCount,1)
  f.settle('model:beta','settled',0.375)
  f.settle('model:beta','settled',0.375)
  assert.throws(()=>f.settle('model:beta','settled',0.25))
  assert.equal(f.budget().recordedSpentUsd,0.625)
  assert.equal(f.budget().remainingUsd,0.375)
  assert.equal(f.ledger().reservations.length,2)
  await f.service.sweep()
  assert.equal(f.sent.length,2)
})
test('unconfirmed send never returns its turn on replay',async f=>{
  f.uncertain=true
  await f.trigger()
  const input=await read(f)
  await click(f,input.id)
  await f.restart()
  await Promise.all([click(f,input.id),f.service.sweep()])
  assert.equal((await read(f)).phase,'needs_reconciliation')
  assert.equal(f.sent.length,1)
  assert.equal(await turns(f),1)
})
async function main(){
  const results=[]
  for(const {name,run} of tests){
    const f=await fixture('race')
    try{
      await run(f)
      assert.deepEqual(f.errors,[])
      results.push({name,pass:true})
    }catch(error){
      console.error(name,error.stack)
      results.push({name,pass:false})
    }
  }
  const pass=results.filter(t=>t.pass).length
  console.log(JSON.stringify({total:results.length,pass,network:network(),results}))
  if(pass!==results.length||network())process.exitCode=1
}
main().catch(error=>{console.error(error);process.exitCode=1})
