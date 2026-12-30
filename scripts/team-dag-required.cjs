'use strict'
// node --import tsx scripts/team-dag-required.cjs
// Scheduler under test uses the real plan projection. No child models or Git operations.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { TaskDagScheduler } = require('../src/main/agent/dag-scheduler.ts')
const { approvedTaskPlanToDag } = require('../src/main/task/task-plan-dag.ts')
const { createTaskDagFinalizationRecord, transitionTaskDagFinalization } = require('../src/main/agent/dag-finalization.ts')
const { profileEnvironment } = require('./session-restart-loopback-required.cjs')
const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-team-unit-')),0)
Object.assign(process.env,env)
const load = Module._load
Module._load = function(name,...args) {
  if(name==='electron')return {app:{getPath:()=>env.CAOGEN_USER_DATA_DIR,isPackaged:false,getAppPath:()=>process.cwd()}}
  return load.call(this,name,...args)
}
const { applyTaskDagAutoMerge } = require('../src/main/git/auto-merge-finalization.ts')
Module._load = load

function fixture(canonical=true,retries=0) {
  // Descendants come first to ensure blocking propagates in dependency order.
  const steps=[['release',['qa']],['qa',['back','front']],['back',[]],['front',[]],['docs',['front']]]
    .map(([id,dependsOn])=>({id,title:id,description:id,dependsOn,executionRole:'general',
      expectedArtifacts:[id],dataEgress:[],riskLevel:'low'}))
  const projection=canonical?{mode:'canonical',steps:steps.map(({id})=>({stepId:id,workItemId:'work-'+id}))}:undefined
  const dag=approvedTaskPlanToDag('parent',{version:1,digest:'test',objective:'team',createdAt:1,steps},projection)
  const calls=[],finished=[],snapshots=[]
  const callbacks={
    runTask(task,ctx){
      const sessionId=task.id+'-'+ctx.attempt
      calls.push({id:task.id,ctx})
      return {sessionId,dispatchItem:{meta:{id:sessionId},taskId:task.id,prompt:task.prompt}}
    },
    onUpdate(event){snapshots.push(event)},
    onComplete(event){finished.push(event)}
  }
  const scheduler=new TaskDagScheduler('parent',{dag,maxRetries:retries,taskTimeoutMs:0},callbacks)
  return {scheduler,calls,finished,snapshots,callbacks}
}
const good={ok:true,resultText:'done'}
const bad={ok:false,error:'synthetic failure'}
const task=(view,id)=>view.tasks.find(t=>t.task.id===id)
async function failureAndRecovery(){
  const {scheduler,calls,finished,snapshots,callbacks}=fixture()
  await scheduler.start()
  await scheduler.completeSession('back-1',bad)
  for(const [id,dep] of [['qa','back'],['release','qa']]){
    const step=task(scheduler.view(),id)
    assert.equal(step.status,'failed')
    assert.equal(step.attempts,0)
    assert.deepEqual(step.sessionIds,[])
    assert(step.error.includes(dep)&&step.completedAt)
  }
  assert.equal(task(scheduler.view(),'front').status,'running')
  assert.equal(finished.length,0)
  await scheduler.completeSession('front-1',good)
  await scheduler.completeSession('docs-1',good)
  assert.deepEqual(calls.map(c=>c.id),['back','front','docs'])
  assert.equal(finished.length,1)
  assert.equal(finished[0].status,'failed')

  // Restore exactly between a terminal failure event and blocking descendants.
  const interrupted=snapshots.find(s=>task(s,'back').status==='failed'&&task(s,'qa').status==='waiting')
  assert(interrupted)
  const runtime={...scheduler.runtimeSnapshot(),runningTasks:[{taskId:'front',sessionId:'front-1'}]}
  const resumed=TaskDagScheduler.fromRuntimeSnapshot(runtime,interrupted,callbacks,new Set(['front-1']))
  assert.equal(await resumed.adoptProvisionedSession('qa',{id:'obsolete'}),null)
  await resumed.resume()
  await resumed.completeSession('front-1',good)
  await resumed.completeSession('docs-1',good)
  assert.equal(finished.length,2)
  assert.deepEqual(calls.map(c=>c.id),['back','front','docs','docs'])
  assert.equal(task(finished[1],'qa').attempts,0)
  return finished[0]
}
async function retry(){
  const {scheduler,calls,finished}=fixture(true,1)
  await scheduler.start()
  await scheduler.completeSession('back-1',bad)
  await scheduler.completeSession('front-1',good)
  assert.equal(task(scheduler.view(),'qa').status,'waiting')
  await scheduler.completeSession('back-2',good)
  const qa=calls.find(c=>c.id==='qa')
  assert.deepEqual(qa.ctx.dependencyResults.map(d=>d.status),['success','success'])
  await scheduler.completeSession('qa-1',good)
  await scheduler.completeSession('docs-1',good)
  await scheduler.completeSession('release-1',good)
  assert.equal(finished.length,1)
  assert.equal(finished[0].status,'success')
}
async function generic(){
  const {scheduler,calls,finished}=fixture(false)
  await scheduler.start()
  await scheduler.completeSession('back-1',bad)
  await scheduler.completeSession('front-1',good)
  const qa=calls.find(c=>c.id==='qa')
  assert.deepEqual(qa.ctx.dependencyResults.map(d=>d.status),['failed','success'])
  await scheduler.completeSession('qa-1',good)
  await scheduler.completeSession('docs-1',good)
  await scheduler.completeSession('release-1',good)
  assert.equal(finished.length,1)
  assert.equal(finished[0].status,'failed')
}
async function mergeGate(terminalExecution){
  const initial=createTaskDagFinalizationRecord({terminalExecution,autoMergeOptions:{enabled:true}})
  const ready=transitionTaskDagFinalization(initial,'merging')
  const result=await applyTaskDagAutoMerge(ready,{
    current:record=>record,
    persist:async(record,revision)=>{assert.equal(revision,ready.revision);return record},
    projectIdForSession:()=>assert.fail('Unexpected merge'),
    emitRecoveryBlock:()=>assert.fail('Unexpected reconciliation')
  })
  assert.equal(result.phase,'merge_settled')
  assert.equal(result.autoMergeResult.status,'failed')
  assert.equal(result.autoMergeResult.mergedCount,0)
  assert.equal(result.verification.result.status,'not-run')
  assert.match(result.autoMergeResult.error,/失败任务/)
  assert.deepEqual(result.patchOperationIds,[])
  assert.deepEqual(result.rollbackOperationIds,[])
}
async function main(){
  const failed=await failureAndRecovery()
  await retry()
  await generic()
  await mergeGate(failed)
  console.log('team-dag passed: block, independent branch, restore, retry, generic handoff, merge gate')
}
main().catch(error=>{console.error(error);process.exitCode=1})
