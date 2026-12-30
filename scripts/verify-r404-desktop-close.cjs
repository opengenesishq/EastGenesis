'use strict'
// Compare actual close ordering with a deliberately drained control. This
// script only observes the original queue and can stall or fail its final
// write; it cannot create a successful snapshot or authorize an action.
const { setup,dispatch,verify,pendingInterrupts } = require('./verify-r404-desktop-revoke.cjs')
const { root,work,data,manager,setScene,revoke,blocked } = require('./fixtures/r404-desktop-revoke.cjs')
const { SupervisorStateStore } = require('../src/main/task/supervisor-state.ts')
const { listTaskRuns } = require('../src/main/task/task-snapshot.ts')
const fs = require('node:fs')
const path = require('node:path')
const started=performance.now()
const store = new SupervisorStateStore(data)
const modes=['drained','immediate','pending','unrelated','failed']
const rows=[]
const reason='synthetic final observation fault'
async function bounded(promise, ms, fallback) {
  let timer
  const limit=new Promise(resolve=>{ timer=setTimeout(()=>resolve(fallback),ms) })
  try { return await Promise.race([promise,limit]) } finally { clearTimeout(timer) }
}
async function check(mode) {
  const s=setup('chat','revoke')
  const supervisor=manager.supervisor
  const write=supervisor.writeSnapshot
  const original=console.error
  const delayed=Promise.withResolvers()
  const entered=Promise.withResolvers()
  const foreign=Promise.withResolvers()
  const other='unrelated-session'
  const failures=[]
  const diagnostics=[]
  const row={mode,failures,diagnostics}
  let identity
  const unsub=manager.subscribe(({event,sessionId,eventId})=>{
    if(event.kind==='turn-result' && sessionId===s.id)identity=eventId
  })
  console.error=(message,...args)=>{
    if(String(message).includes('Supervisor accounting failed')){
      const error=String(args[0]?.message)
      diagnostics.push(error===reason?'injected':error.includes('lost active session')?'lost-session':'other')
    }
    original(message,...args)
  }
  let attempts=0
  supervisor.writeSnapshot=async (...args)=>{
    if(identity && args[0]===s.id && args[4]===identity && args[5]===true){
      attempts++
      entered.resolve(true)
      if(mode==='pending')await delayed.promise
      if(mode==='failed')throw Error(reason)
    }
    return write.apply(supervisor,args)
  }
  function expect(label, value) { if(!value)failures.push(label) }
  try {
    await dispatch(s)
    const result=verify(s)
    if(!result.passed)failures.push(...result.failed)
    row.revoke={posts:s.posts.length,approvals:s.choices.length,writes:s.writes.length,outcomes:result.outcomes}
    const [run]=await listTaskRuns(s.id,data)
    expect('task cancelled',run.status==='cancelled')
    expect('terminal event identity',!!identity)
    if(mode==='drained')await supervisor.settleAcceptedSend(s.id)
    if(mode==='pending'){
      expect('final write reached',await bounded(entered.promise,12000,false))
    }
    if(mode==='unrelated')supervisor.observationTasks.set(other,foreign.promise)
    const closing=manager.close(s.id)
    if(mode==='pending'){
      expect('same close promise',closing===manager.close(s.id))
      const early=await bounded(closing.then(()=>true),2000,false)
      row.closedEarly=early
      expect('active until released',!early&&manager.get(s.id)===s.engine)
      delayed.resolve()
    }
    const closed=await bounded(closing.then(()=>true),15000,false)
    expect('bounded close without foreign release',closed)
    row.independent=mode==='unrelated'?supervisor.observationTasks.get(other)===foreign.promise:undefined
    if(mode==='unrelated')expect('foreign queue untouched',row.independent)
    supervisor.observationTasks.delete(other)
    foreign.resolve()
    await closing
    // Deliberately sample at return *before* draining a late observer.
    const immediate=await store.getRun(run.id)
    row.atReturn={status:immediate.status,turns:immediate.usage?.turns}
    row.queuedAtReturn=supervisor.observationTasks.has(s.id)
    expect('no observer outlives closed session',!row.queuedAtReturn)
    await supervisor.settleAcceptedSend(s.id)
    expect('closed',!manager.get(s.id))
    expect('single terminal attempt',attempts===1)
    const document=await store.read()
    const recorded=document.runs.find(item=>item.id===run.id)
    const charges=document.events.filter(e=>e.kind==='run.accounting'&&e.runId===run.id&&e.payload.sourceEventId===identity)
    row.status=recorded.status
    row.usage=recorded.usage
    row.matchingEvents=charges.length
    if(mode==='failed'){
      expect('only injected failure',diagnostics.length===1&&diagnostics[0]==='injected')
      expect('no fictitious success',recorded.status!=='completed' && !charges.length &&
        !recorded.usage?.turns && !recorded.usage?.input && !recorded.usage?.output)
    }else{
      expect('no background failures',!diagnostics.length)
      expect('final status before return',immediate.status==='cancelled'&&immediate.usage?.turns===1)
      expect('final status retained',recorded.status==='cancelled')
      expect('charged once',charges.length===1 && recorded.usage?.turns===1 &&
        recorded.usage.input===10 && recorded.usage.output===8)
      if(charges.length===1){
        const repeat=await store.observeRun(run.id,{sourceEventId:identity,taskRunStatus:run.status,usage:recorded.usage,
          costUsd:recorded.usage.costUsd,turnCompleted:true})
        expect('duplicate event ignored',repeat.revision===recorded.revision && repeat.usage.turns===1)
      } else failures.push('no durable event to replay')
    }
  }catch(error){
    failures.push('runtime: '+String(error.message).slice(0,170))
    original(error.stack?.slice(0,500))
  }finally{
    delayed.resolve()
    foreign.resolve()
    supervisor.observationTasks.delete(other)
    s.resume.resolve()
    revoke()
    await Promise.allSettled(pendingInterrupts.splice(0))
    if(s.id)await manager.close(s.id)
    if(s.id)await supervisor.settleAcceptedSend(s.id)
    row.attempts=attempts
    unsub()
    supervisor.writeSnapshot=write
    console.error=original
    setScene(undefined)
    rows.push(row)
    fs.writeFileSync(path.join(work,'close.json'),JSON.stringify(rows,null,2))
    console.log(mode,failures.length?failures:'pass')
  }
}
async function run(){
  console.log('Isolated records',path.relative(root,work))
  await manager.whenInitialized()
  try {
    for(const mode of modes)await check(mode)
  }finally{await manager.disposeAll()}
  const failed=rows.filter(row=>row.failures.length).map(row=>row.mode)
  const result={work:path.relative(root,work),passed:rows.length-failed.length,total:rows.length,failed,
    durationMs:Math.round(performance.now()-started),blocked}
  fs.writeFileSync(path.join(work,'result.json'),JSON.stringify(result,null,2))
  console.log(JSON.stringify(result))
  if(failed.length||rows.length!==5||blocked.network||blocked.subprocess||blocked.unexpected)process.exitCode=1
}
run().catch(error=>{console.error(error.stack);process.exitCode=1})
