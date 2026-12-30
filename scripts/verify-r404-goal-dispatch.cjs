'use strict'

// node --import tsx scripts/verify-r404-goal-dispatch.cjs
const assert=require('node:assert/strict')
const cases=require('./fixtures/r404-goal-dispatch.cjs')
const {fixture,network,prompt}=require('./lib/r404-goal-dispatch.cjs')
const {stopCompletedGoalContinuations}=require('../src/main/routines/goal-continuation-progress.ts')
const results=[]
async function execute(expected) {
  const {name}=expected
  const f=await fixture(name)
  let manual=0
  const click=async key=>{
    const outcome=await Promise.allSettled([f.inputs.apply('alpha',key)])
    return outcome[0]
  }
  const hold=(mode)=>{
    const earlier=new Date()
    earlier.setDate(1)
    earlier.setMonth(earlier.getMonth()-1)
    const spent=mode==='sibling-exhausted'
    const id='model:beta'
    f.reserve('beta',id,spent?1:mode==='sibling-unpriced'?undefined:0.6,+earlier)
    if(spent)f.settle(id,'settled',1)
    if(mode==='sibling-unknown')f.settle(id,'unknown')
    return id
  }
  if(name==='routine-healthy'){
    await f.trigger()
    await f.restart()
    await f.service.sweep()
  }else if(name==='two-work-items'){
    await Promise.all([f.trigger(),f.trigger('beta')])
    assert.equal(new Set(f.sent.map(r=>r.id)).size,2)
  }else if(name.endsWith('-at-final-check')){
    const reserve=f.service.runtime.goalReserve
    f.service.runtime.goalReserve=async record=>{
      await reserve(record)
      if(name==='pause-at-final-check')await f.enable(false)
      else await f.approval(true)
    }
    await f.trigger()
  }else if(name==='unknown-after-dispatch'){
    f.uncertain=true
    f.onArrival=()=>{
      f.reserve('alpha','model:lost',0.25)
      f.settle('model:lost','unknown')
    }
    await f.trigger()
    await f.restart()
    await f.service.sweep()
    await f.service.sweep()
    assert.equal(f.budget().uncertainCount,1)
  }else{
    const id=await f.enterWaiting()
    if(!['approval-pending','same-text-new-input'].includes(name))await f.approval(false)
    if(name==='deadline-elapsed'){
      await f.setLimit(true)
      assert.equal(f.budget().billingDeadlineState,'expired')
    }
    if(name==='owner-replaced')f.owner().createdAt++
    if(name==='paused')await f.enable(false)
    if(name==='withdrawn')await f.service.retireSessionGoalMode('alpha',f.owner())
    if(name==='completed')await stopCompletedGoalContinuations(f.routineRoot,{projectId:'team',goalId:'shared'})
    if(name.startsWith('sibling-')||name==='late-cost-confirmed'){
      const ledgerId=hold(name)
      if(name==='sibling-unpriced'){
        await f.setLimit()
        assert.equal(f.budget().limitUsd,1)
        assert.equal(f.budget().unpricedReservedCount,1)
      }
      if(name==='sibling-exhausted')assert.equal(f.budget().remainingState,'exhausted')
      if(['sibling-unpriced','sibling-unknown'].includes(name))assert.equal(f.budget().uncertainCount,1)
      if(['sibling-month-restart','late-cost-confirmed'].includes(name)){
        assert.equal(await f.restart(),1)
        assert.equal(await f.restart(),0)
        assert.equal(f.budget().uncertainCount,1)
        assert.equal(f.ledger().reservations[0].status,'unknown')
      }
      if(name==='late-cost-confirmed'){
        f.settle(ledgerId,'settled',0.25)
        f.settle(ledgerId,'settled',0.25)
        assert.throws(()=>f.settle(ledgerId,'settled',0.4))
        assert.equal(f.budget().recordedSpentUsd,0.25)
        assert.equal(f.ledger().reservations.length,1)
      }
    }
    if(name==='same-text-new-input'){
      const input=await f.inputs.queue('alpha','manual-1',{text:prompt})
      assert.equal((await f.inputs.apply('alpha',input.id)).phase,'applied')
      manual=f.sent.filter(r=>r.manual).length
    }else if(name==='manual-sweep-race'){
      await Promise.all([click(id),click(id),f.service.sweep('alpha')])
    }else{
      await click(id)
    }
  }
  const scheduled=f.sent.filter(r=>!r.manual)
  const plans=await Promise.all(['alpha','beta'].map(id=>f.plan(id)))
  const turns=plans.reduce((n,r)=>n+(r.goalContinuationState?.turns??0),0)
  const unknown=(await f.inputs.list('alpha')).some(row=>['needs_reconciliation','dispatching'].includes(row.phase))
  const unknownCost=f.budget().uncertainCount
  const rows=await f.records()
  const unreserved=scheduled.filter(r=>!r.reserved||!rows.some(row=>row.id===r.reserved&&row.heartbeat.messageId===r.message)).length
  const got={name,sent:scheduled.length,turns,manual,unknown,unknownCost,unreserved}
  if(f.errors.length)throw f.errors[0]
  const pass=!unreserved && Object.entries(expected).every(([key,value])=>got[key]===value)
  return {...got,pass}
}
async function main(){
  for(const row of cases) {
    try{results.push(await execute(row))}
    catch(error){console.error(row.name,error.stack);results.push({name:row.name,pass:false,harnessError:true})}
  }
  const pass=results.filter(r=>r.pass).length
  const harnessErrors=results.filter(r=>r.harnessError).length
  console.log(JSON.stringify({total:cases.length,pass,harnessErrors,network:network(),results}))
  if(pass!==cases.length||network())process.exitCode=1
}
main().catch(error=>{console.error(error);process.exitCode=1})
