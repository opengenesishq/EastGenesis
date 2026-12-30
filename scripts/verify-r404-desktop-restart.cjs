'use strict'
// Three independent Node processes, with no user-controlled recovery path.
// The only archive that can be reused belongs to this live parent process.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {createHash,randomUUID} = require('node:crypto')
const root = path.resolve(__dirname, '..')
const parent = path.join(root,'tmp/r404')
const modes = ['normal','snapshot','accounting','acknowledged','interrupted','uncertain']
const phases = ['seed','first','second']
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const read = file => JSON.parse(fs.readFileSync(file,'utf8'))
const write = (file,value) => fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n')
if (process.platform!=='win32') throw Error('Windows IPC contract required')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)

function launch() {
  const start = performance.now()
  const {spawnSync} = require('node:child_process')
  fs.mkdirSync(parent,{recursive:true})
  const home = fs.mkdtempSync(path.join(parent,'desktop-restart-'))
  const token = randomUUID()
  fs.mkdirSync(path.join(home,'profile'))
  const directory = path.basename(home)
  const env = { EG_RESTART_HOME:directory,EG_RESTART_KEY:token,GOMAXPROCS:'1',USERNAME:'Offline' }
  for(const key of ['SystemRoot','WINDIR','ComSpec','Path','PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key]=process.env[key]
  }
  for(const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TMP','TEMP','TMPDIR'])env[key]=home
  const work=path.relative(root,home)
  console.log('Owned temporary profile',work)
  const rows=[]
  const failed = new Set()
  const blocked={network:0,subprocess:0,unexpected:0}
  for(const phase of phases) {
    const command=path.join(home,'allow-'+token)
    fs.writeFileSync(command,process.pid+'/'+phase)
    const fd=fs.openSync(path.join(home,phase+'.log'),'wx')
    let child
    try {
      child=spawnSync(process.execPath,[__filename,phase],{cwd:root,windowsHide:true,env,
        stdio:['ignore',fd,fd],timeout:210000})
    } finally {fs.closeSync(fd)}
    if(child.status!==0 || child.error) {
      console.error(phase,child.error?.message??'worker failed',child.status)
      for(const name of modes)failed.add(name)
      break
    }
    const report=read(path.join(home,phase+'.json'))
    assert.equal(report.phase,phase)
    assert.deepEqual(report.rows.map(entry=>entry.name),modes)
    for(const key of Object.keys(blocked))blocked[key]+=report.blocked[key]
    if(report.failures.length)for(const name of modes)failed.add(name)
    for(const row of report.rows)if(row.failures.length)failed.add(row.name)
    console.log(phase,JSON.stringify({failed:report.rows.filter(row=>row.failures.length).map(row=>row.name),
      failures:report.failures,durationMs:report.durationMs}))
    rows.push(report)
  }
  const result={work,phases:rows.length,passed:modes.length-failed.size,total:modes.length,failed:[...failed],
    blocked,durationMs:Math.round(performance.now()-start)}
  write(path.join(home,'result.json'),result)
  console.log(JSON.stringify(result))
  if(failed.size || rows.length!==phases.length || Object.values(blocked).some(n=>n))process.exitCode=1
}

function loadFixture(phase) {
  const {EG_RESTART_HOME:directory,EG_RESTART_KEY:token}=process.env
  assert.ok(phases.includes(phase) && /^desktop-restart-[A-Za-z0-9]{6}$/.test(directory) &&
    /^[\da-f-]{36}$/.test(token))
  const home=path.join(parent,directory), profile=path.join(home,'profile')
  for(const file of [home,profile]) assert.equal(fs.realpathSync(file),file)
  assert.equal(fs.readFileSync(path.join(home,'allow-'+token),'utf8'),process.ppid+'/'+phase)
  delete process.env.EG_RESTART_KEY
  const allocate = fs.mkdtempSync
  // Redirect only the two freshly allocated fixture directories. All
  // providers, histories, vault state and execution modules reload normally.
  const expected=new Map([[path.join(parent,'desktop-revoke-'),home],[path.join(home,'eg-routing-'),profile]])
  fs.mkdtempSync=function(prefix,...args){
    if(!expected.has(prefix))return allocate(prefix,...args)
    const result=expected.get(prefix)
    expected.delete(prefix)
    return result
  }
  try {
    const kit=require('./fixtures/r404-desktop-revoke.cjs')
    assert.equal(expected.size,0)
    assert.equal(kit.data,profile)
    assert.equal(kit.work,home)
    return kit
  } finally {fs.mkdtempSync=allocate}
}

// Stopped opaque operations acquire one *read-only* reconciliation entry.
// Match the complete previous effect, including the original evidence, lease,
// input, target, generation and state. Permit no other field or evidence change.
function recordedUnresolvedCheck(before,after) {
  const {stableValueDigest}=require('../src/main/task/tool-idempotency.ts')
  if(before.length!==1 || after.length!==1)return false
  const [prior]=before,[current]=after
  const next=current.evidence.at(-1)
  if(prior.status!=='waiting_reconciliation'||prior.target.kind!=='unsupported'||!next?.id||
      prior.evidence.some(e=>e.id===next.id)||!(next.observedAt>=prior.updatedAt))return false
  const reason='该副作用没有注册只读查询器，禁止自动重放'
  const evidenceDigest=stableValueDigest({kind:'unsupported',toolName:prior.target.toolName,reason})
  const expected={id:next.id,kind:'reconciliation',digest:stableValueDigest({result:'unresolved',evidenceDigest,reason}),
    observedAt:next.observedAt,verifier:'effect-reconciler-v1',generation:prior.generation}
  return sha(current)===sha({...prior,revision:prior.revision+1,updatedAt:next.observedAt,
    error:reason,evidence:[...prior.evidence,expected]})
}

async function worker(phase) {
  const start=performance.now()
  const kit=loadFixture(phase)
  const {data,work,manager,setScene,blocked,providers,revoke,desktopTools}=kit
  const {setup,dispatch,verify,pendingInterrupts}=require('./verify-r404-desktop-revoke.cjs')
  const {SupervisorStateStore}=require('../src/main/task/supervisor-state.ts')
  const {listTaskRuns,listTaskSnapshots,flushTaskSnapshotMutations}=require('../src/main/task/task-snapshot.ts')
  const {readTranscriptEntriesStrict,verifyConversationLedgerEntries}=require('../src/main/transcript.ts')
  const {readBudgetDocument}=require('../src/main/budget/request-budget-store.ts')
  const store=new SupervisorStateStore(data)
  const seedFile=path.join(work,'synthetic-identities.json')
  const creating=phase==='seed'
  const expected=creating?{items:[]}:read(seedFile)
  const restart={events:[],updates:[],posts:[],writes:[],closed:0}
  const failures=[],injected=[]
  const rows=modes.map(name=>({name,failures:[]}))
  let current
  const fail=(row,condition,label)=>{if(!condition)row.failures.push(label)}
  const failGroup=(condition,label)=>{if(!condition)failures.push(label)}
  const observe=SupervisorStateStore.prototype.observeRun
  const writeSnapshot=manager.supervisor.writeSnapshot
  const reject=(name,location)=>{
    injected.push(name)
    throw Error('synthetic '+name+' error at '+location)
  }
  const unsubscribe=manager.subscribe(({sessionId,event,eventId})=>{
    if(current && event.kind==='turn-result') {
      current.eventId=eventId
      current.sessionId=sessionId
    }
  })
  manager.supervisor.writeSnapshot=async function(...args){
    if(current?.eventId && current.sessionId===args[0] && args[4]===current.eventId && args[5]===true &&
        ['snapshot','interrupted'].includes(current.name)) reject(current.name,'terminal snapshot')
    return writeSnapshot.apply(this,args)
  }
  SupervisorStateStore.prototype.observeRun=async function(id,input,options){
    if(input.turnCompleted && current?.eventId && input.sourceEventId===current.eventId){
      if(['accounting','uncertain'].includes(current.name))reject(current.name,'terminal accounting')
      if(current.name==='acknowledged') {
        await observe.call(this,id,input,options)
        reject(current.name,'after durable accounting')
      }
    }
    if(phase==='first'){
      const fault=expected.items.find(item=>item.name==='interrupted')
      if(fault?.eventId===input.sourceEventId && fault.runId===id)reject(fault.name,'first recovery')
    }
    return observe.call(this,id,input,options)
  }
  if(!creating)setScene(restart)
  await manager.whenInitialized()
  try {
    if(creating){
      for(const row of rows){
        const {name}=row
        const mode=name==='accounting'?'approve':name==='uncertain'?'uncertain':'revoke'
        const s=setup('chat',mode)
        if(mode==='approve')providers.updateProvider(s.profile.id,{advancedConfig:{
          modelProfiles:[{model:s.model,contextWindow:32768,pricing:{inputPerMillion:1,outputPerMillion:2,source:'user'}}]
        }})
        current={name,profile:s.profile.id}
        try {
          await dispatch(s)
          const scene=verify(s)
          fail(row,scene.passed,'original assertions: '+scene.failed.join(', '))
          const [run]=await listTaskRuns(s.id,data)
          assert.ok(run && s.eventId && s.eventId===current.eventId && s.id===current.sessionId,'missing terminal identity')
          row.actions={posts:s.posts.length,approvals:s.choices.length,writes:s.writes.length,receipt:scene.outcomes}
          expected.items.push({...current,runId:run.id,sdk:s.engine.meta.sdkSessionId,workItem:s.engine.meta.workItemId,
            effectHash:sha(run.effects),receipt:scene.outcomes,
            ...(name==='uncertain'?{unresolved:run.effects}:{})})
        } finally {
          s.resume.resolve()
          revoke()
          await Promise.allSettled(pendingInterrupts.splice(0))
          if(s.id)await manager.close(s.id)
          setScene(undefined)
          current=undefined
        }
        fail(row,!manager.supervisor.observationTasks.has(s.id),'observation outlived close')
        console.log(name,'seeded')
      }
    }
    await flushTaskSnapshotMutations(data)
    const document=await store.read()
    const runs=await listTaskRuns(undefined,data)
    const snapshots=await listTaskSnapshots(data)
    const budget=readBudgetDocument(data)
    failGroup(document.runs.length===modes.length && runs.length===modes.length,'unexpected run count')
    failGroup(budget.reservations.length===9,'unexpected number of requests')
    failGroup(!blocked.network&&!blocked.unexpected&&!blocked.subprocess,'isolation breach')
    failGroup(!restart.posts.length&&!restart.writes.length&&!restart.events.length,'replayed event, request or action')
    if(creating)expected.budgetHash=sha(budget)
    failGroup(sha(budget)===expected.budgetHash,'budget document changed')
    for(const row of rows){
      const {name}=row
      const item=expected.items.find(m=>m.name===name)
      const {runId,sessionId,eventId}=item
      const priced=name==='accounting',uncertain=name==='uncertain'
      const expectedStatus=priced?'completed':uncertain?'waiting_reconciliation':'cancelled'
      const run=runs.find(r=>r.id===runId)
      const supervisor=document.runs.find(r=>r.id===runId)
      const snapshot=snapshots.find(r=>r.sessionId===sessionId)
      const history=readTranscriptEntriesStrict(item.sdk)
      const terminal=history.filter(e=>e.event.kind==='turn-result')
      const charges=document.events.filter(e=>e.kind==='run.accounting' && e.runId===runId)
      const matching=charges.filter(e=>e.payload.sourceEventId===eventId)
      const chargesForTask=budget.reservations.filter(r=>r.providerId===item.profile)
      const missing=creating?!['acknowledged','normal'].includes(name):phase==='first'&&name==='interrupted'
      const observed=!missing
      const injectedCount=injected.filter(n=>n===name).length
      fail(row,injectedCount===Number(creating?name!=='normal':phase==='first'&&name==='interrupted'),'injected fault was not hit once')
      fail(row,run?.status===expectedStatus && run.sessionId===sessionId && supervisor?.workItemId===item.workItem,'wrong task identity or status')
      const currentEffectHash=sha(run.effects)
      row.strictEffectMatch=currentEffectHash===item.effectHash
      if(uncertain&&!creating){
        row.unresolvedOnly=recordedUnresolvedCheck(item.unresolved,run.effects)
        fail(row,row.unresolvedOnly,'unexpected change to unresolved effect or original evidence')
        if(phase==='first')item.afterReconciliation=currentEffectHash
        else fail(row,currentEffectHash===item.afterReconciliation,'reconciliation changed again')
      }else fail(row,row.strictEffectMatch,'effects changed')
      fail(row,!manager.get(sessionId)&&!desktopTools(sessionId)?.length,'session or desktop authority active')
      fail(row,verifyConversationLedgerEntries(history).valid && terminal.length===1 && terminal[0].eventId===eventId &&
        sha(terminal[0].event.desktopReceipt?.steps.map(step=>step.outcome)??[])===sha(item.receipt),'changed receipt or ledger')
      if(creating)item.historyHash=sha(history)
      fail(row,sha(history)===item.historyHash,'changed transcript')
      const usage=supervisor.usage
      row.taskStatus=run.status
      row.supervisorStatus=supervisor.status
      row.finalObservations=matching.length
      row.snapshot=!!snapshot
      row.faults=injectedCount
      row.usage=[usage?.turns,usage?.input,usage?.output]
      row.receipt=item.receipt
      row.budget={requests:chargesForTask.length,unpriced:chargesForTask.filter(r=>r.status==='unknown').length}
      if(priced){
        const paid=chargesForTask.reduce((sum,r)=>sum+(r.actualUsd??0),0)
        row.budget.confirmed=paid
        fail(row,chargesForTask.length===4&&chargesForTask.every(r=>r.status==='settled'&&r.actualUsd>0)&&
          Math.abs(paid-.000104)<1e-10,'expected known nonzero request price')
        if(observed)fail(row,Math.abs(usage.costUsd-paid)<1e-10,'charged amount diverged from known requests')
      }else{
        fail(row,chargesForTask.length===1&&chargesForTask[0].status==='unknown'&&
          chargesForTask[0].actualUsd===undefined,'unknown cost became a charge')
      }
      if(observed){
        fail(row,supervisor.status===expectedStatus,'supervisor did not reach expected status')
        fail(row,matching.length===1&&usage.turns===1&&usage.input===(priced?40:10)&&
          usage.output===(priced?32:8),'missing or duplicate terminal observation')
        if(uncertain)fail(row,snapshot?.run.id===runId,'unresolved effect lost its snapshot')
        if(name==='normal')fail(row,!snapshot,'normal close leaked a recovery task')
      }else{
        fail(row,!matching.length&&!usage.turns&&!usage.input&&!usage.output,'invented or premature accounting')
      }
      const comparable=sha(charges)
      if(item.charged)fail(row,item.charged===comparable,'existing charges duplicated or changed')
      if(observed && matching.length===1)item.charged=comparable
    }
    write(seedFile,expected)
  } finally {
    unsubscribe()
    await manager.disposeAll()
    setScene(undefined)
  }
  failGroup(!restart.posts.length&&!restart.writes.length&&!restart.events.length,'replay during shutdown')
  write(path.join(work,phase+'.json'),{phase,rows,failures,blocked,injected,durationMs:Math.round(performance.now()-start)})
}

if(process.argv.length===2) launch()
else worker(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1})
