'use strict'
const assert = require('node:assert/strict')
const {setTimeout: pause} = require('node:timers/promises')
const {randomUUID} = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const { root,work,data,manager,create,providers,settings,ipc,snapshot,submit,desktopTools,
  revoke,blocked,setScene } = require('./fixtures/r404-desktop-revoke.cjs')
const scenarios={
  revoke:[1,1,0],reenable:[1,1,0],stop:[1,1,0],reject:[1,1,0],receiver:[1,1,0],
  'revoke-submitted':[1,1,0],uncertain:[1,1,1],'stop-dispatched':[1,1,1],midstop:[2,2,1],approve:[4,3,3]
}
const routes={chat:'chat/completions',responses:'responses',messages:'messages'}
const deferred=()=>Promise.withResolvers()
const rows=[]
const started=performance.now()
let serial=0
function setup(protocol,mode) {
  const messages=protocol==='messages', model=messages?'claude-sonnet-4-5':'gpt-4o'
  const baseUrl='http://127.0.0.1:'+(17000+(++serial))+'/v1'
  const token=messages?randomUUID():undefined
  const profile=create({name:'Isolated-'+serial,engine:messages?'anthropic':'openai',models:[model],
    ...(messages?{token}:{openaiProtocol:protocol,authMode:'none',token:undefined}),baseUrl})
  const plan=mode==='approve'||mode==='midstop'?
    [['gui_type',{ref:'1.1',text:'原型 Alpha'}],['gui_click',{ref:'2.2'}],['gui_click',{ref:'3.3'}]]
    :[['gui_click',{ref:mode==='uncertain'?'1.4':'1.3'}]]
  const s={profile,protocol,token,baseUrl,url:baseUrl+'/'+routes[protocol],model,mode,plan,
    dispatched:deferred(),resume:deferred(),updates:[],events:[],posts:[],writes:[],closed:0,choices:[]}
  setScene(s)
  return s
}
async function waitFor(check,label,seconds=12) {
  const end=performance.now()+seconds*1000
  for (;;) {
    const result=check()
    if(result)return result
    if(performance.now()>=end)throw Error('Timeout: '+label)
    await pause(8)
  }
}
async function start(s) {
  await settings({language:'zh',guiAutomationEnabled:true,limitedFileExecutionEnabled:false,
    sandboxMode:'restrictedLocal',notificationsEnabled:false,preventDisplaySleep:false,
    autoSkillLearningEnabled:false,persona:'TEST_PERSONAL_RULE_NEVER_SHARE'})
  const [target]=await ipc('list')
  const view=await ipc('observe',target.key)
  s.id=await ipc('start',{target:target.key,revision:view.revision,point:s.plan[0][1].ref,
    sharedRefs:['1.1','1.2','1.3','1.4'],mode:'assist',instruction:'按已选择的控件执行演示步骤。',
    providerId:s.profile.id,model:s.model,expectedEndpoint:s.baseUrl})
  return s.id
}


const { readTranscriptEntriesStrict }=require('../src/main/transcript.ts')
const { listTaskRuns }=require('../src/main/task/task-snapshot.ts')
const { SupervisorStateStore }=require('../src/main/task/supervisor-state.ts')
const store=new SupervisorStateStore(data)
const pendingInterrupts=[]
const interrupt=manager.interrupt.bind(manager)
manager.interrupt=(...args)=>{
  const result=interrupt(...args)
  pendingInterrupts.push(result)
  return result
}
const signature = ['gui_type','gui_click','gui_scroll','gui_list_windows']
const steps={approve:['value','toggle','changed'],midstop:['value','cancelled'],reject:['declined'],
  uncertain:['unconfirmed'],'stop-dispatched':['unconfirmed']}
function receiptFor(s) {return s.events.findLast(e=>e.kind==='turn-result')?.desktopReceipt}
async function dispatch(s) {
  const {mode}=s
  const id=await start(s)
  s.engine=manager.get(id)
  const total=scenarios[mode][1]
  for(let index=0;index<total;index++){
    const current=await waitFor(()=>{
      if(receiptFor(s)) throw Error('Ended before approval '+index)
      const state=snapshot(id)
      return state.pending.length && state
    },'approval '+index)
    const request=current.pending[0], step=s.plan[index]
    const item=request.desktopApproval
    const choice={index, ref:item?.ref, op:item?.op, count:current.pending.length,temporary:!!request.guiGrantScope,
      tool:request.toolName, expected:s.updates.at(-1)?.phase==='waiting' &&
      item?.title==='East test private' && item?.ref===step[1].ref && request.toolName===step[0]}
    s.choices.push(choice)
    const send=allow=>submit(id,request.requestId,allow, current.instanceId).status
    s.late=()=>send(true)
    if(mode==='revoke'||mode==='reenable'){
      await settings({guiAutomationEnabled:false})
      if(mode==='reenable'){
        await settings({guiAutomationEnabled:true})
        choice.reenabled=send(true)
      }
    } else if(mode==='stop'||(mode==='midstop' && index===1)){
      await ipc('stop',id)
    } else {
      if(mode==='receiver')providers.updateProvider(s.profile.id,{baseUrl:'http://127.0.0.1:1/v1'})
      choice.submitted=send(mode!=='reject')
      choice.duplicate=send(mode==='reject')
      if(mode==='revoke-submitted')await settings({guiAutomationEnabled:false})
      if(mode==='stop-dispatched'){
        await waitFor(()=>s.writes.length===1,'bridge dispatch')
        try { await ipc('stop',id) }
        finally { s.resume.resolve() }
      }
    }
  }
  await waitFor(()=>s.events.some(e=>e.kind==='turn-result') &&
    s.updates.some(e=>['ended','stopped'].includes(e.phase)) &&
    ['idle','closed','error'].includes(s.engine.meta.status),'settlement',35)
  await Promise.all(pendingInterrupts)
  s.pending=s.engine.pendingPermissions().length
  s.after=s.late()
  s.active=!!desktopTools(id)?.length
  s.replay=await manager.send(id,{text:'NEVER REPLAY',messageId:'late-'+id})
  if(['revoke','reenable','revoke-submitted'].includes(mode)){
    s.reopen=await ipc('reopen',id).then(()=>true,()=>false)
  }
  const history=s.engine.getTranscript()
  const archived=readTranscriptEntriesStrict(s.engine.meta.sdkSessionId)
  const final=archived.findLast(row=>row.event.kind==='turn-result')
  s.durable=final?.event.desktopReceipt
  s.eventId=final?.eventId
  s.current=history.findLast(row=>row.event.kind==='turn-result')?.event.desktopReceipt
  const runs=await listTaskRuns(id,data)
  s.runs=runs.map(run=>({status:run.status,effects:run.effects.map(effect=>effect.status)}))
}
function verify(s) {
  const {id,mode}=s
  const [calls,permissions,writes]=scenarios[mode]
  const receipt=receiptFor(s)
  const requests=s.events.filter(e=>e.kind==='permission-request')
  const decisions=s.events.filter(e=>e.kind==='permission-resolved')
  const outcomes=receipt?.steps.map(step=>step.outcome)
  const checks=[]
  function check(name,value){if(!value)checks.push(name)}
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  check('approved tool catalogue',equal(s.posts[0]?.tools,signature))
  check('private and selected data',s.posts[0]?.selected && s.posts.every(p=>!p.private&&!p.credential))
  check('requested transfer count',s.posts.length===calls)
  check('one request per approval',requests.length===permissions && decisions.length===permissions &&
    s.choices.length===permissions && new Set(requests.map(e=>e.request.requestId)).size===permissions)
  check('pending ownership',s.choices.every(c=>c.expected&&c.count===1&&!c.temporary))
  check('once-only decision',s.choices.every(c=>!c.submitted || c.submitted==='submitted'&&c.duplicate==='already-processed'))
  check('actual write count',s.writes.length===writes&&s.writes.every(w=>w.version))
  check('selected execution mode',s.engine?.meta.desktopAssistMode==='assist' && s.engine?.meta.routingScope==='fixed')
  const users=s.events.filter(e=>e.kind==='user-message')
  check('only the original user text',users.length===1 && users[0]?.text==='按已选择的控件执行演示步骤。')
  check('no replay or active authority',s.replay===false&&!s.active&&s.pending===0 && ['session-changed','already-processed'].includes(s.after))
  check('one terminal event',s.events.filter(e=>e.kind==='turn-result').length===1)
  check('receipt present',receipt?.version===1 && receipt?.mode==='assist'&&receipt.steps.length===permissions)
  check('private receipt',!!receipt && !/ORIGINAL_PRIVATE_VALUE|East test|原型|Alpha|Offline copy|Save draft|Project name|data:image|hwnd|label|text|title|[A-F0-9]{64}/i.test(JSON.stringify(receipt))&&
    receipt.steps.every(step=>Object.keys(step).every(key=>['op','ref','outcome'].includes(key))))
  check('durable receipt',equal(s.durable,receipt) && equal(s.current,receipt))
  check('receipt outcomes',steps[mode]?equal(steps[mode],outcomes):outcomes?.length===1 && ['blocked','cancelled'].includes(outcomes[0]))
  if(['revoke','reenable','stop','midstop','revoke-submitted','stop-dispatched'].includes(mode)){
    check('takeover observed',s.updates.some(e=>e.phase==='stopped'))
  }
  if(['revoke','reenable','revoke-submitted'].includes(mode)){
    check('no reopen',s.reopen===false&&!s.updates.some(e=>e.returnUntil))
  }
  if(mode==='reject')check('explicit decline',decisions[0]?.behavior==='deny')
  if(mode==='approve'||mode==='midstop'){
    const approved=mode==='approve'
    check('write sequence',equal(s.writes.map(row=>row.op),approved?['set','toggle','invoke']:['set']))
    check('set value and selected controls',s.writes[0]?.text &&
      equal(s.writes.map(row=>row.label),approved?['Project name','Offline copy','Save draft']:['Project name']))
    check('decision sequence',equal(decisions.map(row=>row.behavior),approved?['allow','allow','allow']:['allow','deny']))
    check('readbacks',s.posts.slice(1).every(p=>p.observed))
  }
  if(mode==='uncertain')check('uncertain operation',s.writes[0]?.label==='Change page')
  if(mode==='stop-dispatched'){
    check('action already handed to bridge',s.writes[0]?.label==='Save draft')
    const stops=s.updates.filter(e=>e.phase==='stopped')
    check('stopped callback preserves uncertainty',stops.length&&stops.every(e=>e.verification==='unconfirmed'&&e.ref==='1.3'))
  }
  if(s.error) checks.push('runtime: '+s.error)
  return {protocol:s.protocol,mode,passed:!checks.length,failed:checks,posts:s.posts,choices:s.choices,
    writes:s.writes,stages:s.updates.map(({phase,ref,verification})=>({phase,ref,verification})),
    decisions:decisions.map(({behavior,reasonKind})=>({behavior,reasonKind})),pending:s.pending,after:s.after,
    replay:s.replay,reopen:s.reopen,runs:s.runs,outcomes,receipt,sdkReceipt:s.durable,
    status:s.engine?.meta.status,terminal:s.events.findLast(e=>e.kind==='turn-result')?.subtype}
}

async function run(){
  const [flag,selected,only]=process.argv.slice(2)
  const enabled=flag==='--probe'
  const shared=flag==='--shared-profile'
  if ((!enabled&&!shared&&flag!=='--protocol') || (!shared&&!Object.hasOwn(routes,selected)) ||
      (only&&(!enabled||!Object.hasOwn(scenarios,only)))) throw Error('Use --protocol chat|responses|messages or --probe <protocol> <scenario>')
  console.log('Isolated records',path.relative(root,work))
  await manager.whenInitialized()
  try {
    for(const protocol of Object.keys(routes)){
      if(!shared&&selected!==protocol)continue
      for(const mode of Object.keys(scenarios)){
        if(enabled&&only&&only!==mode)continue
        const s=setup(protocol,mode)
        try { await dispatch(s) }
        catch(error){ s.error=String(error.message).slice(0,170);console.error(error.stack?.slice(0,600)) }
        finally{
          s.resume.resolve()
          const row=verify(s)
          rows.push(row)
          revoke()
          await Promise.allSettled(pendingInterrupts.splice(0))
          if(s.id){
            await manager.close(s.id)
            // Observe the accounting immediately at return. Do not pre-drain
            // the queue: that would hide the rapid-close failure.
            const pending=manager.supervisor.observationTasks.has(s.id)
            const document=await store.read()
            const record=document.runs.find(r=>r.workItemId===s.engine?.meta.workItemId)
            const charges=document.events.filter(e=>e.kind==='run.accounting'&&e.runId===record?.id&&
              e.payload.sourceEventId===s.eventId)
            const usage=s.events.findLast(e=>e.kind==='turn-result')?.usage
            row.accounting={pending,charges:charges.length,status:record?.status,usage:record?.usage}
            if(pending || charges.length!==1 || record?.usage?.turns!==1 || !usage ||
                record.usage.input!==usage.input || record.usage.output!==usage.output ||
                record.status!==s.runs?.[0]?.status)row.failed.push('incomplete accounting at close')
            await manager.supervisor.settleAcceptedSend(s.id)
            if(manager.supervisor.sessionSendGates.has(s.id))row.failed.push('late supervisor accounting failure')
            row.passed=!row.failed.length
          }
          fs.writeFileSync(path.join(work,'scenarios.json'),JSON.stringify(rows,null,2))
          console.log(protocol,mode,row.passed?'pass':row.failed,Math.round(performance.now()-started))
          setScene(undefined)
        }
      }
    }
  } finally {
    revoke()
    await manager.disposeAll()
  }
  const failed=rows.filter(row=>!row.passed).map(row=>row.protocol+'/'+row.mode)
  const passed=rows.length-failed.length
  const clean=!blocked.network&&!blocked.subprocess&&!blocked.unexpected
  const result={mode:enabled?'probe':shared?'shared':'protocol',protocol:selected,work:path.relative(root,work),passed,total:rows.length,failed,
    durationMs:Math.round(performance.now()-started),blocked}
  fs.writeFileSync(path.join(work,'result.json'),JSON.stringify(result,null,2))
  console.log(JSON.stringify(result))
  if(!clean || !rows.length || failed.length || (!enabled&&passed!==(shared?30:10)))process.exitCode=1
}
if (require.main===module) run().catch(e=>{console.error(e.stack);process.exitCode=1})
else module.exports={setup,dispatch,verify,pendingInterrupts}
