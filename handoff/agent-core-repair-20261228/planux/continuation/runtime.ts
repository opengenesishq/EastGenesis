// node --import tsx test-results/agent-core-repair-20261228/planux/continuation/runtime.ts /absolute/path/to/new.json
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionMeta, TaskRunRecord } from '../../../../src/shared/types'
import { createRoutine, listRoutines, updateRoutine } from '../../../../src/main/routineStore'
import { captureRoutineSessionTarget } from '../../../../src/main/routines/routine-heartbeat-target'
import { RoutineHeartbeatService, type RoutineHeartbeatRuntime } from '../../../../src/main/routines/routine-heartbeat-service'
import { SessionInputService } from '../../../../src/main/task/session-input-service'
import { goalContinuationDecision, type GoalContinuationContext } from '../../../../src/main/routines/goal-continuation-policy'
import { reserveGoalContinuationTurn, settleGoalContinuationTurn } from '../../../../src/main/routines/goal-continuation-progress'
import { pauseSessionContinuations } from '../../../../src/main/routines/pause-session-continuations'
import { listRoutineRuns, reserveRoutineHeartbeat } from '../../../../src/main/routines/routine-runner'
import { assertScheduledInputCurrent } from '../../../../src/main/routines/scheduled-input-gate'

const report = { scope:'Real routine and session-input files in fresh temporary workspaces. Synthetic goal, budget, session and task runtime. Restart creates fresh services over saved files. No model, workspace, tool or network work.', checks:[] as {id:string,ok:boolean,detail?:unknown}[], network:0 }
const check = (id:string,ok:boolean,detail?:unknown):void => { report.checks.push({id,ok,detail}); if(!ok) console.log('FAIL',id,detail) }
const fetchBefore = globalThis.fetch
globalThis.fetch = async () => { report.network++; throw Error('Network disabled') }

async function fixture(maxTurns = 3) {
  const root=mkdtempSync(join(tmpdir(),'eg-goal-restart-')), dir=join(root,'routines')
  const meta={id:'s',sdkSessionId:'sdk-s',createdAt:7,cwd:root,workspaceId:'w',goalId:'g',workItemId:'i',taskStrategy:'execute',status:'idle'} as SessionMeta
  const runs:TaskRunRecord[]=[], results=new Map<string,{text:string;isError:boolean}>()
  const ctx:GoalContinuationContext={workspaceActive:true,meta,taskRuns:runs,supervisorRuns:[],
    goal:{id:'g',projectId:'w',status:'running'} as GoalContinuationContext['goal'],
    workItem:{id:'i',goalId:'g',projectId:'w',status:'running'} as GoalContinuationContext['workItem'],
    budget:{schemaVersion:1,sessionId:'s',goal:{id:'g',projectId:'w',title:'Test'},observedAt:10,source:'request_budget_ledger',state:'ready',remainingState:'available',remainingUsd:5,limitUsd:7}}
  let sends=0, behavior='ok', reserved=0, preflight=async()=>{}, afterReservation=async()=>{}
  const open=()=>{
    const inputs=new SessionInputService(root,{
      meta:()=>meta,preflight:()=>preflight(),
      send:async(id,payload)=>{
        sends++
        if(behavior==='no-ack')return false
        if(behavior==='no-run')return true
        if(behavior==='transport-error')throw Error('synthetic unavailable reply')
        runs.push({id:'run-'+sends,sessionId:id,messageId:payload.messageId,status:'executing',steps:[{messageId:payload.messageId,requestText:payload.text}]} as TaskRunRecord)
        meta.status='running'
        return true
      },
      accepted:async record=>runs.some(run=>run.messageId===record.messageId&&run.steps[0]?.requestText===record.payload.text)
    })
    const runtime:RoutineHeartbeatRuntime={meta:()=>meta,inputs,runs:async()=>runs,result:(_id,key)=>results.get(key),
      goalCheck:async(routine,record)=>goalContinuationDecision(routine,record.id,ctx),
      goalReserve:async record=>{await reserveGoalContinuationTurn(dir,record);reserved++;await afterReservation()},
      goalSettle:record=>settleGoalContinuationTurn(dir,record)}
    return {inputs,service:new RoutineHeartbeatService(dir,runtime)}
  }
  const live=open()
  const original=await createRoutine(dir,{id:'goal-continuation-s',name:'Bounded goal',schedule:'every 1m',prompt:'Review progress',projectCwd:root,executionTarget:captureRoutineSessionTarget(meta),goalContinuation:{maxTurns},nextRunAt:100})
  const current=async()=>(await listRoutines(dir)).find(row=>row.id===original.id)!
  let at=0
  return {root,dir,ctx,meta,live,current,original,runs,open,attempts:()=>sends,reserved:()=>reserved,reply:(value:string)=>{behavior=value},
    before:(fn:()=>Promise<void>)=>{preflight=fn},after:(fn:()=>Promise<void>)=>{afterReservation=fn},
    trigger:async()=>live.service.trigger(await current(),2000+at,++at),
    restart:async()=>{const next=open();await next.service.sweep(meta.id);return next},
    finish:async(text?:string)=>{
      const run=runs.at(-1)!
      run.status='completed';run.finishedAt=Date.now();meta.status='idle'
      if(text!==undefined)results.set(run.messageId!,{text,isError:false})
      await live.service.sweep(meta.id)
    }}
}

async function main(){
  const cases: [string,(x:GoalContinuationContext)=>void][]=[
    ['plan',ctx=>{ctx.meta.taskStrategy='plan'}],
    ['view',ctx=>{ctx.meta.taskStrategy='view'}],
    ['session-error',ctx=>{ctx.meta.status='error'}],
    ['goal-drift',ctx=>{ctx.goal!.id='other'}],
    ['exhausted',ctx=>{ctx.budget.remainingState='exhausted';ctx.budget.remainingUsd=0}],
    ['unknown-cost',ctx=>{ctx.budget.remainingState='unknown'}],
    ['unavailable',ctx=>{ctx.budget.state='unavailable'}],
    ['wrong-session-budget',ctx=>{ctx.budget.sessionId='other'}],
    ['wrong-goal-budget',ctx=>{ctx.budget.goal!.id='other'}],
    ['unconfirmed-cost',ctx=>{ctx.budget.uncertainCount=1}],
    ['inconsistent-amount',ctx=>{ctx.budget.remainingUsd=0}],
    ['approval',ctx=>{ctx.goal!.status='waiting_approval'}],
    ['reconciliation',ctx=>{ctx.supervisorRuns=[{status:'waiting_reconciliation'} as never]}],
    ['supervisor-active',ctx=>{ctx.supervisorRuns=[{status:'running',origin:'task_run'} as never]}],
    ['completed',ctx=>{ctx.goal!.status='completed'}]
  ]
  for(const [name,setup] of cases){
    const f=await fixture()
    setup(f.ctx)
    await f.trigger();await f.restart()
    const r=await f.current()
    check(name+'/no-auto-send',f.attempts()===0&&(r.goalContinuationState?.turns??0)===0,{sends:f.attempts(),enabled:r.enabled,status:r.goalContinuationState?.status})
  }
  {
    const f=await fixture(2)
    await Promise.all([f.trigger(),f.trigger(),f.trigger()])
    check('one-outstanding-occurrence',f.attempts()===1&&(await f.current()).goalContinuationState?.turns===1)
    await f.finish('One');await f.trigger();await f.finish('Two');await f.restart()
    check('persistent-turn-bound',f.attempts()===2&&(await f.current()).goalContinuationState?.status==='limited'&&!(await f.current()).enabled)
  }
  for(const behavior of ['no-ack','no-run','transport-error','no-result']){
    const f=await fixture();f.reply(behavior)
    await f.trigger();if(behavior==='no-result')await f.finish()
    await f.restart();await f.restart()
    let r=await f.current();const rec=(await listRoutineRuns(f.dir))[0]
    check(behavior+'/one-turn-held',f.attempts()===1&&r.goalContinuationState?.turns===1&&!r.enabled&&rec.heartbeat?.phase==='needs_reconciliation')
    const cleared=await f.live.service.retireSessionGoalMode(f.meta.id)
    check(behavior+'/exit-keeps-submitted',cleared.pendingInputIds.includes(rec.heartbeat!.inputRequestId)&&cleared.cancelledInputIds.length===0)
    await f.restart();r=await f.current()
    check(behavior+'/no-replay-after-exit',f.attempts()===1&&!r.enabled&&r.goalContinuationState?.status==='exited'&&r.goalContinuationState.turns===1)
  }
  {
    const f=await fixture()
    f.before(async()=>{f.ctx.budget.remainingState='exhausted';f.ctx.budget.remainingUsd=0})
    await f.trigger();await f.restart()
    check('budget-changes-before-send',!f.attempts()&&!(await f.current()).enabled&&!f.reserved())
  }
  {
    const f=await fixture()
    f.before(async()=>pauseSessionContinuations(f.dir,f.meta.id))
    await f.trigger();await f.restart()
    check('pause-during-preflight',!f.attempts()&&!f.reserved()&&!(await f.current()).enabled)
  }
  {
    const f=await fixture()
    f.after(async()=>{if(f.reserved()===1)await pauseSessionContinuations(f.dir,f.meta.id)})
    await f.trigger();await f.restart()
    check('pause-after-reservation',!f.attempts()&&!(await f.current()).enabled&&(await f.current()).goalContinuationState?.turns===1)
  }
  {
    const f=await fixture()
    f.ctx.goal!.status='waiting_approval'
    await f.trigger()
    await pauseSessionContinuations(f.dir,f.meta.id)
    f.ctx.goal!.status='running'
    await f.restart()
    check('paused-approval-no-restart-send',!f.attempts()&&!(await f.current()).enabled)
    await updateRoutine(f.dir,f.original.id,{enabled:true})
    await f.restart()
    check('explicit-resume-once',f.attempts()===1&&(await f.current()).goalContinuationState?.turns===1)
  }
  {
    const f=await fixture()
    await f.trigger();await f.finish('Prior progress')
    const rec=await reserveRoutineHeartbeat(f.dir,await f.current(),'heartbeat-before-exit',3,null)
    const h=rec.heartbeat!
    await f.live.inputs.queue('s',h.inputRequestId,{text:h.prompt})
    const cleared=await f.live.service.retireSessionGoalMode('s')
    const saved=await f.current()
    const next=await f.restart()
    check('exit-cancels-only-unsent',cleared.cancelledInputIds.includes(h.inputRequestId)&&!cleared.pendingInputIds.length&&(await next.inputs.list('s')).some(input=>input.id===h.inputRequestId&&input.phase==='cancelled'))
    check('exit-retains-used-turns',saved.goalContinuationState?.turns===1&&saved.goalContinuationState?.status==='exited'&&saved.goalContinuationState?.generation===1)
    const late=await reserveRoutineHeartbeat(f.dir,f.original,'heartbeat-deferred-old',4,null)
    await next.inputs.queue('s',late.heartbeat!.inputRequestId,{text:late.heartbeat!.prompt})
    await updateRoutine(f.dir,f.original.id,{enabled:true,goalContinuationState:{...saved.goalContinuationState!,status:'active'}})
    await f.restart()
    const rejected=await assertScheduledInputCurrent(f.root,'s',late.heartbeat!.inputRequestId).then(()=>false,()=>true)
    check('retired-generation-no-replay',rejected&&f.attempts()===1&&(await f.current()).goalContinuationState?.turns===1)
  }
}
main().catch(error=>{console.error(error);check('runtime-exception',false,String(error))}).finally(()=>{
  globalThis.fetch=fetchBefore
  check('no-network',report.network===0)
  writeFileSync(process.argv[2],JSON.stringify(report,null,2),{flag:'wx'})
  console.log('checks',report.checks.length,'passed',report.checks.filter(c=>c.ok).length)
  if(report.checks.some(c=>!c.ok))process.exitCode=1
})
