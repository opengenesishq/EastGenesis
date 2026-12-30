'use strict'

// node --import tsx scripts/verify-r404-goal-dispatch-cold.cjs
// Four sequential Node processes, each with fresh module state. No external
// executable, provider, network, account or UI. No argument accepts a user path.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {randomUUID}=require('node:crypto')
const {spawnSync}=require('node:child_process')
const {Module}=require('node:module')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const home=path.resolve(__dirname,'../tmp/r404')
const stages=['seed','recover','approve','verify']
const perSession={alpha:'shared',beta:'shared',gamma:'approved',delta:'unresolved'}
function run(){
  fs.mkdirSync(home,{recursive:true})
  const root=fs.mkdtempSync(path.join(home,'goal-cold-'))
  const token=randomUUID()
  fs.writeFileSync(path.join(root,'fixture.json'),JSON.stringify({token,stamp:Date.now()}),{flag:'wx'})
  const env={EG_LOCAL_GOAL_FIXTURE:token,GIT_CEILING_DIRECTORIES:home,GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:path.join(root,'no-user-git-config')}
  for(const key of ['PATH','SystemRoot','WINDIR','PATHEXT','ComSpec'])if(process.env[key])env[key]=process.env[key]
  for(const key of ['TMP','TEMP','TMPDIR','HOME','USERPROFILE','APPDATA','LOCALAPPDATA',
    'CAOGEN_USER_DATA_DIR','CAOGEN_USER_DATA','ELECTRON_OVERRIDE_DIST_PATH'])env[key]=root
  const phases=[]
  for(const stage of stages){
    const child=spawnSync(process.execPath,['--import','tsx',__filename,stage,path.basename(root)],{
      env,encoding:'utf8',windowsHide:true,timeout:60000,cwd:path.resolve(__dirname,'..')})
    if(child.status!==0)throw Error(stage+' failed '+(child.error?.message??child.stderr))
    const report=JSON.parse(child.stdout.trim())
    assert.equal(report.stage,stage)
    assert.equal(report.network,0)
    phases.push(report)
  }
  console.log(JSON.stringify({processes:phases.length,network:0,pass:true,phases}))
}
async function worker(stage,dir){
  assert.ok(stages.includes(stage)&&/^goal-cold-[A-Za-z0-9_-]{6}$/.test(dir))
  const root=path.join(home,dir)
  assert.equal(fs.realpathSync(root),root)
  const {token,stamp}=JSON.parse(fs.readFileSync(path.join(root,'fixture.json'),'utf8'))
  assert.ok(token&&token===process.env.EG_LOCAL_GOAL_FIXTURE)
  const date=new Date(stamp),month=offset=>+new Date(date.getFullYear(),date.getMonth()+offset,1)
  const projectId='workspace',routineRoot=path.join(root,'routines')
  let network=0
  globalThis.fetch=require('node:net').Socket.prototype.connect=()=>{network++;throw Error('No sockets')}
  const sessions=new Map(),runs=new Map()
  const manager={
    get:id=>sessions.get(id),list:()=>[...sessions.values()].map(s=>s.meta),
    getTaskRun:id=>runs.get(id),subscribe:()=>()=>{},persistTaskRunLifecycleBarrier:async()=>{},
    assertInteractiveExecutionAuthorized:async id=>{
      if(stage==='seed'&&id!=='delta')await approval(id,true)
    },
    send:(id,payload)=>reply(id,payload)
  }
  const load=Module._load
  Module._load=function(name,...args){
    if(name==='electron')return {app:{getPath:()=>root,isPackaged:false,getAppPath:()=>process.cwd()}}
    if(name==='../sessionManager')return {sessionManager:manager}
    if(name==='../history')return {listHistory:()=>[]}
    if(name==='../desktopNotify')return {showDesktopNotification:()=>{throw Error('No UI')}}
    return load.call(this,name,...args)
  }
  const get=file=>require('../src/main/'+file+'.ts')
  const {createRoutine,listRoutines}=get('routineStore')
  const {captureRoutineSessionTarget}=get('routines/routine-heartbeat-target')
  const {routineHeartbeatService}=get('routines/routine-heartbeat-runtime')
  const {getSessionInputService}=get('task/session-input-runtime')
  const {listRoutineRuns}=get('routines/routine-runner')
  const {openProjectWorkspaceStore}=get('project-workspace/store')
  const {createProjectWorkspaceCommandService}=get('project-workspace/command-service')
  const {createTaskRun,reduceTaskRunEvent}=get('task/task-run')
  const {reduceTaskExecutionEvent}=get('task/task-execution')
  const {listTaskRuns,buildTaskSnapshot,saveTaskSnapshot}=get('task/task-snapshot')
  const {TranscriptWriter,readTranscriptEntriesStrict}=get('transcript')
  const {messagePayloadDigest}=get('message-payload-digest')
  const {readTaskBudget}=get('budget/task-budget-projection')
  const {canonicalRequestBudgets}=get('budget/canonical-request-budget')
  const {monthlyRequestUsage}=get('budget/monthly-request-usage')
  const workflow=get('task/workflow-ledger-api')
  const money=get('budget/request-budget-store')
  const ledger=()=>money.readBudgetDocument(root)
  const recovered=money.recoverInterruptedRequestBudgets(root)
  assert.equal(recovered,stage==='recover'?2:0)
  const store=await openProjectWorkspaceStore(root)
  if(stage==='seed')await store.createWorkspace({id:projectId,name:'Cold fixture',kind:'software',createdAt:month(-2)})
  const commands=createProjectWorkspaceCommandService(store,{rootDir:root})
  if(stage==='seed'){
    await commands.reconcileShadowProjection()
    for(const id of new Set(Object.values(perSession)))await commands.createGoal({id,projectId,title:id,
      objective:'Prepare the approved item',status:'running',budget:{amount:1,currency:'USD'},createdAt:month(-2)})
  }
  for(const [id,goalId] of Object.entries(perSession)){
    const workItemId='work-'+id
    if(stage==='seed')await commands.createWorkItem({id:workItemId,projectId,goalId,title:id,status:'ready',
      type:'planning',createdAt:month(-2)})
    const item=await store.getWorkItem(workItemId)
    assert.equal(item.goalId,goalId)
    const meta={id,cwd:root,workspaceId:projectId,goalId,workItemId,sdkSessionId:'local-'+id,taskStrategy:'execute',
      status:'idle',title:id,providerId:'local',model:'virtual',engine:'openai',permissionMode:'default',
      costUsd:0,createdAt:item.createdAt,usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,
      digitalWorkerBinding:{kind:'unscoped'}}
    sessions.set(id,{meta,pendingPermissions:()=>[]})
    const run=(await listTaskRuns(id,root))[0]
    if(run)runs.set(id,run)
    if(stage==='seed'&&id!=='beta')await createRoutine(routineRoot,{id:'plan-'+id,name:id,prompt:'Continue '+id,
      executionTarget:captureRoutineSessionTarget(meta),goalContinuation:{maxTurns:2},projectCwd:root,
      schedule:'every 1m',nextRunAt:stamp+60000})
  }
  const meta=id=>manager.get(id).meta
  const budget=id=>readTaskBudget(meta(id),manager.list(),root)
  const inputs=getSessionInputService(root)
  const service=routineHeartbeatService(routineRoot,root)
  service.runtime.notify=undefined
  const plan=async id=>(await listRoutines(routineRoot)).find(row=>row.id==='plan-'+id)
  const input=async id=>(await inputs.list(id))[0]
  const apply=async id=>inputs.apply(id,(await input(id)).id)
  const turns=async id=>(await plan(id)).goalContinuationState.turns
  async function approval(id,waiting){
    const row=await store.getGoal(perSession[id])
    return commands.transitionGoal(row.id,waiting?'waiting_approval':'running',{expectedRevision:row.revision})
  }
  function reserve(id,amount,now=stamp){
    const owner=meta(id)
    const canonical=canonicalRequestBudgets(owner,manager.list(),root)
    const scope={sessionId:id,sdkSessionId:owner.sdkSessionId,sessionTextCostUsd:0,monthlyTextSpentUsd:0,
      taskOwner:{projectId,goalId:owner.goalId,workItemId:owner.workItemId,createdAt:owner.createdAt},
      aggregateBudgetIds:canonical.ids,aggregateBudgets:canonical.budgets,observedSessions:manager.list()}
    const result=money.reserveRequestBudget({rootDir:root,id:'model:'+id,kind:'model',scope,model:'virtual',
      providerId:'local',estimatedUsd:amount,now})
    assert.equal(result.reused,false)
  }
  const settle=(id,actualUsd)=>money.settleRequestBudget({rootDir:root,id:'model:'+id,status:'settled',actualUsd})
  const trace=path.join(root,'dispatch.log')
  async function reply(id,payload){
    fs.appendFileSync(trace,id+'\n')
    assert.equal(await turns(id),1)
    assert.equal(payload.messageId,(await input(id)).messageId)
    if(id==='delta'&&stage==='seed'){
      reserve(id,0.25)
      return false
    }
    assert.equal(stage,'approve')
    assert.equal(id,'gamma')
    reserve(id,0.5)
    const user=meta(id)
    const writer=new TranscriptWriter(user.sdkSessionId)
    let run=createTaskRun({sessionId:id,taskId:id,digitalWorkerBinding:user.digitalWorkerBinding})
    for(const event of [
      {kind:'user-message',text:payload.text,messageId:payload.messageId,payloadDigest:messagePayloadDigest(payload),attachments:[]},
      {kind:'status',status:'running'},
      {kind:'turn-result',isError:false,resultText:'Prepared gamma.',costUsd:0.25}
    ]){
      writer.next(event)
      run=reduceTaskRunEvent(reduceTaskExecutionEvent(run,event,root),event)
    }
    assert.equal(run.status,'completed')
    const transcript=readTranscriptEntriesStrict(user.sdkSessionId)
    await saveTaskSnapshot(buildTaskSnapshot({meta:user,run,transcript,lastSeq:transcript.at(-1).seq,
      eventCount:transcript.length,reason:'created'}),root)
    const item=await store.getWorkItem(user.workItemId)
    await commands.updateWorkItem(item.id,{runRefs:[run.id]},{expectedRevision:item.revision})
    runs.set(id,run)
    settle(id,0.25)
    return true
  }
  let workflowVerified=null
  if(stage==='seed'){
    reserve('beta',0.75,month(-1))
    for(const id of ['alpha','gamma','delta'])await service.trigger(await plan(id),stamp+120000,stamp)
    assert.equal((await input('alpha')).phase,'queued')
    assert.equal((await input('gamma')).phase,'queued')
    assert.equal(ledger().reservations.length,2)
  }else if(stage==='recover'){
    assert.equal(budget('alpha').uncertainCount,1)
    assert.equal(budget('gamma').remainingUsd,1)
    await approval('alpha',false)
    await apply('alpha')
    assert.deepEqual(fs.readFileSync(trace,'utf8').trim().split('\n'),['delta'],'An unreconciled sibling must stop alpha')
    assert.equal((await plan('alpha')).enabled,false)
    assert.equal((await apply('gamma')).phase,'queued')
    await service.sweep()
    assert.equal(budget('delta').uncertainCount,1)
  }else{
    if(stage==='approve'){
      settle('beta',0.375)
      settle('beta',0.375)
      assert.throws(()=>settle('beta',0.5))
      await service.sweep()
      await approval('gamma',false)
    }
    await assert.rejects(apply('alpha'))
    await assert.rejects(apply('delta'))
    assert.equal((await apply('gamma')).phase,'applied')
    await service.sweep()
    assert.equal((await apply('gamma')).phase,'applied')
    const records=await listRoutineRuns(routineRoot,'plan-gamma')
    assert.equal(records.length,1)
    assert.equal(records[0].status,'succeeded',records[0].error)
    assert.equal(records[0].resultText,'Prepared gamma.')
    assert.ok(records[0].evidenceId&&records[0].artifactId)
    assert.equal(records[0].workflowRunId,runs.get('gamma').id)
    assert.equal((await plan('gamma')).goalContinuationState.resultRunId,records[0].id)
    assert.equal(readTranscriptEntriesStrict(meta('gamma').sdkSessionId).filter(x=>x.event.kind==='user-message').length,1)
    const verified=await workflow.verifyPersistedWorkflowLedger(root)
    assert.equal(verified.valid,true)
    const project=await workflow.listPersistedWorkflowLedger({projectId},root)
    const evidence=await workflow.listWorkflowEvidence({projectId},root)
    assert.equal(project.artifacts.items.filter(a=>a.id===records[0].artifactId).length,1)
    assert.equal(evidence.filter(e=>e.evidenceId===records[0].evidenceId).length,1)
    workflowVerified=true
    assert.equal(ledger().reservations.length,3)
    assert.equal(monthlyRequestUsage(ledger(),[],month(-1)).textUsd,0.375)
    assert.equal(monthlyRequestUsage(ledger(),[],month(0)).textUsd,0.25)
    assert.equal(budget('alpha').remainingUsd,0.625)
    assert.equal(budget('gamma').remainingUsd,0.75)
    assert.equal(budget('delta').uncertainCount,1)
    assert.equal(monthlyRequestUsage(ledger(),[],month(0)).heldUsd,0.25)
  }
  const dispatches=fs.readFileSync(trace,'utf8').trim().split('\n')
  const approved=stages.indexOf(stage)>=2
  assert.deepEqual(dispatches,approved?['delta','gamma']:['delta'])
  assert.equal((await input('delta')).phase,'needs_reconciliation')
  const counts=await Promise.all(['alpha','gamma','delta'].map(turns))
  assert.deepEqual(counts,[0,approved?1:0,1])
  for(const id of ['alpha','gamma','delta']){
    const routine=await plan(id)
    const entries=await listRoutineRuns(routineRoot,routine.id)
    assert.equal(entries.length,1)
    assert.equal(routine.goalContinuation.maxTurns,2)
    assert.equal(entries[0].heartbeat.prompt,'Continue '+id)
    assert.equal(entries[0].heartbeat.messageId,(await input(id)).messageId)
    assert.equal(entries[0].workItemId,meta(id).workItemId)
  }
  assert.equal(network,0)
  console.log(JSON.stringify({stage,recovered,dispatches,turns:counts,network,workflowVerified,
    unknown:ledger().reservations.filter(r=>r.status==='unknown').length,
    lastMonthUsd:monthlyRequestUsage(ledger(),[],month(-1)).textUsd,
    currentMonthUsd:monthlyRequestUsage(ledger(),[],month(0)).textUsd}))
}
if(process.argv.length===2)run()
else worker(process.argv[2],process.argv[3]).catch(e=>{console.error(e);process.exitCode=1})
