'use strict'

// This helper owns every input and profile. No renderer, credentials or sockets.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {Module}=require('node:module')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const home=path.resolve(__dirname,'../../tmp/r404')
fs.mkdirSync(home,{recursive:true})
const base=fs.mkdtempSync(path.join(home,'goal-dispatch-'))
for(const k of ['TMP','TEMP','TMPDIR','APPDATA','LOCALAPPDATA','HOME','USERPROFILE','CAOGEN_USER_DATA_DIR',
  'CAOGEN_USER_DATA','ELECTRON_OVERRIDE_DIST_PATH'])process.env[k]=base
let network=0
globalThis.fetch=require('node:net').Socket.prototype.connect=()=>{network++;throw Error('offline')}
const main=path.resolve(__dirname,'../../src/main')
const filename=file=>require.resolve(path.join(main,file+'.ts'))
const get=file=>require(filename(file))
const stub=(file,exports)=>{
  const id=filename(file)
  require.cache[id]={id,filename:id,loaded:true,exports}
}
let active
const manager={
  get:id=>active?.sessions.get(id),list:()=>[...active.sessions.values()].map(s=>s.meta),
  getTaskRun:id=>active.runs.get(id),getTranscript:id=>active.transcripts.get(id)??[],
  subscribe:()=>()=>{},persistTaskRunLifecycleBarrier:async()=>{},
  assertInteractiveExecutionAuthorized:async id=>{await active.onAuth?.(id)},
  send:(id,payload)=>active.send(id,payload)
}
stub('sessionManager',{sessionManager:manager})
stub('history',{listHistory:()=>[]})
stub('desktopNotify',{showDesktopNotification:()=>{throw Error('No desktop notifications')}})
const original=Module._load
Module._load=function(name,...args) {
  if(name==='electron') return {app:{getPath:()=>active?.root??base,isPackaged:false,getAppPath:()=>process.cwd()}}
  return original.call(this,name,...args)
}
const {openProjectWorkspaceStore}=get('project-workspace/store')
const {createProjectWorkspaceCommandService}=get('project-workspace/command-service')
const {createRoutine,listRoutines,updateRoutine}=get('routineStore')
const {captureRoutineSessionTarget}=get('routines/routine-heartbeat-target')
const {listRoutineRuns}=get('routines/routine-runner')
const {createTaskRun,reduceTaskRunEvent}=get('task/task-run')
const {reduceTaskExecutionEvent}=get('task/task-execution')
const {buildTaskSnapshot,saveTaskSnapshot,listTaskRuns}=get('task/task-snapshot')
const {messagePayloadDigest}=get('message-payload-digest')
const {readTaskBudget}=get('budget/task-budget-projection')
const money=get('budget/request-budget-store')
const {canonicalRequestBudgets}=get('budget/canonical-request-budget')
const prompt='Continue only the approved preparation work.'
const projectId='team',goalId='shared'
const observers=()=>manager.list()

function openRuntime(f,restart=false) {
  // Keep the same application modules across independent profiles. A restart
  // explicitly creates fresh services without displacing the original loader.
  const ids=['task/session-input-runtime','routines/routine-heartbeat-runtime'].map(filename)
  const previous=ids.map(id=>require.cache[id])
  try{
    if(restart)for(const id of ids)delete require.cache[id]
    f.inputs=get('task/session-input-runtime').getSessionInputService(f.root)
    f.service=get('routines/routine-heartbeat-runtime').routineHeartbeatService(f.routineRoot,f.root)
    f.service.runtime.notify=undefined
  }finally{
    if(restart)ids.forEach((id,i)=>{require.cache[id]=previous[i]})
  }
}
async function fixture(name) {
  const root=fs.mkdtempSync(path.join(base,name+'-'))
  const routineRoot=path.join(root,'routines')
  const f=active={root,routineRoot,runs:new Map(),sessions:new Map(),transcripts:new Map(),sent:[],errors:[]}
  const store=await openProjectWorkspaceStore(root)
  // A previous-month charge must belong to a session and project that
  // already existed on that date, including the January rollover.
  const now=new Date()
  const createdAt=+new Date(now.getFullYear(),now.getMonth()-2,1)
  await store.createWorkspace({id:projectId,name:'Two work items',kind:'software',createdAt})
  const commands=createProjectWorkspaceCommandService(store,{rootDir:root})
  await commands.reconcileShadowProjection()
  const budget={amount:1,currency:'USD'}
  const unbounded=name==='sibling-unpriced'
  await commands.createGoal({id:goalId,projectId,title:'Prepare',objective:'Only approved changes',status:'running',createdAt,
    budget:unbounded?undefined:budget})
  for(const id of ['alpha','beta']) {
    const workItemId='work-'+id
    await commands.createWorkItem({id:workItemId,projectId,goalId,title:'Prepare '+id,status:'ready',type:'planning',createdAt})
    const meta={id,cwd:root,workspaceId:projectId,goalId,workItemId,taskStrategy:'execute',status:'idle',title:'Prepare',
      providerId:'local',model:'virtual',engine:'openai',permissionMode:'default',costUsd:0,createdAt,
      usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,digitalWorkerBinding:{kind:'unscoped'}}
    f.sessions.set(id,{meta,pendingPermissions:()=>[]})
    f.transcripts.set(id,[])
    await createRoutine(routineRoot,{id:'plan-'+id,name:'Continue '+id,prompt,projectCwd:root,
      executionTarget:captureRoutineSessionTarget(meta),goalContinuation:{maxTurns:2},schedule:'every 1m',nextRunAt:100})
  }
  const owner=(id='alpha')=>manager.get(id).meta
  f.owner=owner
  f.plan=async(id='alpha')=>(await listRoutines(routineRoot)).find(p=>p.id==='plan-'+id)
  f.records=()=>listRoutineRuns(routineRoot)
  f.enable=enabled=>updateRoutine(routineRoot,'plan-alpha',{enabled})
  f.approval=async waiting=>{
    const goal=await store.getGoal(goalId)
    await commands.transitionGoal(goalId,waiting?'waiting_approval':'running',{expectedRevision:goal.revision})
  }
  f.setLimit=async(expired=false)=>{
    const goal=await store.getGoal(goalId)
    await commands.updateGoal(goalId,{budget:expired?{...budget,billingDeadlineAt:Date.now()-100}:budget},{expectedRevision:goal.revision})
  }
  f.budget=()=>readTaskBudget(owner(),observers(),root)
  f.ledger=()=>money.readBudgetDocument(root)
  f.reserve=(session,id,estimate,now)=>{
    const meta=owner(session)
    assert.ok((now??Date.now())>=meta.createdAt)
    const canonical=canonicalRequestBudgets(meta,observers(),root)
    const scope={sessionId:meta.id,taskOwner:{projectId,goalId,workItemId:meta.workItemId,createdAt:meta.createdAt},
      sessionTextCostUsd:0,monthlyTextSpentUsd:0,observedSessions:observers(),aggregateBudgetIds:canonical.ids,
      aggregateBudgets:canonical.budgets}
    return money.reserveRequestBudget({rootDir:root,id,scope,kind:'model',model:'virtual',providerId:'local',estimatedUsd:estimate,now})
  }
  f.settle=(id,status,actualUsd)=>money.settleRequestBudget({rootDir:root,id,status,actualUsd})
  f.restart=async()=>{
    const recovered=money.recoverInterruptedRequestBudgets(root)
    f.runs.clear()
    for(const id of f.sessions.keys()){
      const run=(await listTaskRuns(id,root))[0]
      if(run)f.runs.set(id,run)
    }
    openRuntime(f,true)
    return recovered
  }
  let chain=Promise.resolve()
  f.send=(id,payload)=>{
    const record={id,message:payload.messageId,manual:!payload.messageId.includes(':routine-heartbeat-')}
    f.sent.push(record)
    const arrival=f.onArrival?.(record)
    const execute=async()=>{
      await arrival
      assert.equal(payload.text,prompt)
      const meta=owner(id)
      const state=(await f.plan(id)).goalContinuationState
      record.turns=state?.turns??0
      record.reserved=state?.reservedRunId
      if(f.uncertain)return false
      let run=createTaskRun({sessionId:id,taskId:id,digitalWorkerBinding:meta.digitalWorkerBinding})
      const event={kind:'user-message',text:payload.text,messageId:payload.messageId,payloadDigest:messagePayloadDigest(payload)}
      f.transcripts.get(id).push({event,occurredAt:Date.now()})
      for(const e of [event,{kind:'status',status:'running'}])run=reduceTaskRunEvent(reduceTaskExecutionEvent(run,e,root),e)
      meta.status='running'
      await saveTaskSnapshot(buildTaskSnapshot({meta,run,transcript:[],lastSeq:0,eventCount:0,reason:'created'}),root)
      const item=await store.getWorkItem(meta.workItemId)
      await commands.updateWorkItem(item.id,{runRefs:[...item.runRefs,run.id]},{expectedRevision:item.revision})
      f.runs.set(id,run)
      return true
    }
    // Serialize only writes to the synthetic reply store, after dispatch is counted.
    const next=chain.then(execute)
    chain=next.catch(e=>{f.errors.push(e)})
    return next
  }
  f.trigger=async(id='alpha')=>f.service.trigger(await f.plan(id),1000,1)
  f.finish=async id=>{
    const meta=owner(id)
    const prior=f.runs.get(id)
    const event={kind:'turn-result',isError:false,resultText:'Original preparation complete.'}
    const run=reduceTaskRunEvent(reduceTaskExecutionEvent(prior,event,root),event)
    assert.equal(run.status,'completed')
    meta.status='idle'
    f.transcripts.get(id).push({event,occurredAt:Date.now()})
    await saveTaskSnapshot(buildTaskSnapshot({meta,run,transcript:[],lastSeq:0,eventCount:0,reason:'created'}),root)
    f.runs.set(id,run)
  }
  f.enterWaiting=async()=>{
    f.onAuth=async()=>{f.onAuth=undefined;await f.approval(true)}
    const record=await f.trigger()
    assert.equal(record.inboxStatus,'waiting_approval',record.error)
    const input=(await f.inputs.list('alpha'))[0]
    assert.equal(input.phase,'queued')
    assert.equal(f.sent.length,0)
    return input.id
  }
  openRuntime(f)
  if(!unbounded)assert.equal(f.budget().remainingUsd,1)
  return f
}
module.exports={fixture,prompt,network:()=>network}
