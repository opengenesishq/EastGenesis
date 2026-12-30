'use strict'
// Keep the process marked failed until the final report is written. A pending
// Promise alone does not keep Node alive, including a circular cancellation wait.
process.exitCode=1
const fs=require('node:fs')
const path=require('node:path')
const {setup,dispatch,verify,pendingInterrupts}=require('./verify-r404-desktop-revoke.cjs')
const {root,work,data,manager,setScene,revoke,desktopTools,blocked}=require('./fixtures/r404-desktop-revoke.cjs')
const {SupervisorStateStore}=require('../src/main/task/supervisor-state.ts')
const {getTaskSnapshot}=require('../src/main/task/task-snapshot.ts')
const start=performance.now()
const store=new SupervisorStateStore(data)
const rows=[]
let complete=false
process.once('beforeExit',()=>{
  if(!complete)console.error('Incomplete interrupt test, no final result')
})
async function bounded(promise,ms,label) {
  let timer
  const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout: '+label)),ms)})
  try {return await Promise.race([promise,limit])} finally {clearTimeout(timer)}
}
async function simulate(mode) {
  const s=setup('chat',mode)
  const stoppedAfterWrite=mode==='stop-dispatched'
  const inject=mode==='stop'
  const row={mode,failures:[]}
  const check=(value,label)=>{if(!value)row.failures.push(label)}
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  const supervisor=manager.supervisor
  const original=supervisor.writeSnapshot
  let identity,attempts=0
  const unsubscribe=manager.subscribe(({event,eventId,sessionId})=>{
    if(event.kind==='turn-result'&&s.id===sessionId)identity=eventId
  })
  supervisor.writeSnapshot=async function(...args) {
    if(identity && args[0]===s.id && args[4]===identity && args[5]===true){
      attempts++
      entered.resolve()
      await release.promise
      if(inject)throw Error('synthetic interrupted observation failure')
    }
    return original.apply(this,args)
  }
  const result=dispatch(s).then(()=>({ok:true}),error=>({ok:false,error}))
  try {
    await bounded(Promise.race([entered.promise,result.then(outcome=>{
      if(!outcome.ok)throw outcome.error
      // Returning before the observer starts is valid. Its queued work
      // must still reach the same barrier before the test releases it.
      row.returnedBeforeObservation=!attempts
      return entered.promise
    })]),32000,'enter observation')
    row.immediate={
      writes:s.writes.length,posts:s.posts.length,pending:s.engine.pendingPermissions().length,
      stopped:s.updates.some(update=>update.phase==='stopped'),active:!!desktopTools(s.id)?.length,
      late:s.late(),observing:supervisor.observationTasks.has(s.id)
    }
    const immediate=row.immediate
    check(immediate.observing&&immediate.stopped&&!immediate.pending&&!immediate.active,'authority pending while observer stalled')
    check(immediate.posts===1&&immediate.writes===Number(stoppedAfterWrite),'unexpected action or request before release')
    check(['session-changed','already-processed'].includes(immediate.late),'late approval became active')
    if(!stoppedAfterWrite) {
      // Revocation and takeover must be independent of a slow final observer.
      const outcome=await bounded(result,6000,'return from interrupt before releasing observer')
      if(!outcome.ok)throw outcome.error
      row.interruptReturned=true
      const snapshot=await getTaskSnapshot(s.id,data)
      row.snapshotBeforeClose=!!snapshot?.transcript.some(item=>item.eventId===identity)
      check(row.snapshotBeforeClose,'interrupt removed unobserved event')
      const closing=manager.close(s.id)
      check(closing===manager.close(s.id),'close was not idempotent')
      const early=await Promise.race([closing.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),500))])
      check(!early&&manager.get(s.id)===s.engine,'closed before pending observation settled')
      release.resolve()
      await bounded(closing,15000,'close after observation release')
    } else {
      // A dispatched effect may need the close barrier before the interrupt
      // returns. Its authority must already be gone and receipt unconfirmed.
      const stops=s.updates.filter(update=>update.phase==='stopped')
      check(stops.length&&stops.every(e=>e.verification==='unconfirmed'&&e.ref==='1.3'),'late bridge changed pending effect')
      release.resolve()
      const outcome=await bounded(result,18000,'dispatched takeover')
      if(!outcome.ok)throw outcome.error
      await bounded(manager.close(s.id),15000,'close with unresolved effect')
    }
    const scene=verify(s)
    if(!scene.passed)row.failures.push(...scene.failed)
    const doc=await store.read()
    const recorded=doc.runs.find(run=>run.workItemId===s.engine.meta.workItemId)
    const matching=doc.events.filter(e=>e.runId===recorded.id&&e.kind==='run.accounting'&&e.payload.sourceEventId===identity)
    const snapshot=await getTaskSnapshot(s.id,data)
    row.atClose={attempts,observations:matching.length,receipt:scene.outcomes,status:recorded.status,
      protected:manager.workflow.recoveryBlocks().has(s.id),snapshot:!!snapshot}
    check(attempts===1&&!manager.get(s.id)&&!supervisor.observationTasks.has(s.id),'observation outlived close')
    check(matching.length===Number(!inject)&&recorded.usage.turns===Number(!inject),'wrong observation count')
    check(row.atClose.protected===inject,'wrong recovery protection')
    if(inject)check(snapshot?.transcript.some(item=>item.eventId===identity),'missing failed observation evidence')
    else if(stoppedAfterWrite)check(snapshot?.run.status==='waiting_reconciliation','unconfirmed effect is no longer protected')
    else check(!snapshot,'healthy close retained unnecessary snapshot')
  }catch(error) {
    row.failures.push(error.message)
  }finally{
    release.resolve()
    s.resume.resolve()
    revoke()
    await bounded(result,18000,'finish scenario')
    await bounded(Promise.allSettled(pendingInterrupts.splice(0)),18000,'drain interrupts')
    if(s.id)await bounded(manager.close(s.id),18000,'final cleanup')
    supervisor.writeSnapshot=original
    unsubscribe()
    setScene(undefined)
    rows.push(row)
    fs.writeFileSync(path.join(work,'interrupt.json'),JSON.stringify(rows,null,2))
    console.log(mode,row.failures.length?row.failures:'pass')
  }
}
async function run() {
  console.log('Owned temporary profile',path.relative(root,work))
  await manager.whenInitialized()
  try {
    for(const mode of ['revoke','stop','stop-dispatched'])await simulate(mode)
  } finally {await bounded(manager.disposeAll(),20000,'shutdown')}
  const failed=rows.filter(row=>row.failures.length).map(row=>row.mode)
  const result={work:path.relative(root,work),passed:rows.length-failed.length,total:rows.length,failed,
    durationMs:Math.round(performance.now()-start),blocked}
  fs.writeFileSync(path.join(work,'result.json'),JSON.stringify(result,null,2))
  console.log(JSON.stringify(result))
  complete=true
  if(rows.length===3 && !failed.length&&!blocked.network&&!blocked.unexpected&&!blocked.subprocess)process.exitCode=0
}
run().catch(error=>{console.error(error);process.exitCode=1})
