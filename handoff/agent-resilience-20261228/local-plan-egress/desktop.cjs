'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {profileEnvironment,withDesktop,click,element}=require('./scripts/session-restart-loopback-required.cjs')
const root=__dirname
const objective='核对读书会文稿并整理校对计划，保留原文，不要执行。'
const wait={timeout:9500,polling:100}
function guardedMain(){
  const {app,shell,session}=require('electron')
  const env=process.env
  const profile=path.dirname(env.CAOGEN_USER_DATA_DIR)
  assert.equal(path.dirname(profile),root)
  assert(path.basename(profile).startsWith('profile-')&&env.EG_DESKTOP_SCRIPT===__filename&&process.send)
  for(const name of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA','TEMP','CAOGEN_MEMORY_DIR','CAOGEN_USER_DATA_DIR']){
    assert.equal(path.dirname(env[name]),profile)
  }
  for(const name of ['home','appData','temp','documents','desktop','downloads','music','pictures','videos','logs','crashDumps','sessionData']){
    const value=({home:env.USERPROFILE,appData:env.APPDATA,temp:env.TEMP,sessionData:env.CAOGEN_USER_DATA_DIR})[name]||path.join(env.USERPROFILE,name)
    fs.mkdirSync(value,{recursive:true})
    app.setPath(name,value)
  }
  app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  const blocked=kind=>fs.appendFileSync(path.join(profile,'guards.txt'),kind+'\n')
  blocked('armed')
  global.fetch=async(input,options={})=>{
    const target=typeof input==='string'?input:input.url||String(input)
    const method=options.method||input.method||'GET'
    const local=['http://127.0.0.1:11434/api/tags','http://127.0.0.1:1234/v1/models','http://127.0.0.1:8000/v1/models']
    blocked(method==='GET'&&local.includes(target)?'discovery':'otherFetch')
    throw new Error('Offline desktop fixture')
  }
  const socket=require('node:net').Socket.prototype,connect=socket.connect
  socket.connect=function(...args){
    const op=Array.isArray(args[0])?args[0][0]:args[0]
    if(typeof op==='string'&&op.startsWith('\\\\.\\pipe\\')||typeof op?.path==='string'&&op.path.startsWith('\\\\.\\pipe\\'))return connect.apply(this,args)
    blocked('socket')
    throw new Error('No TCP connections')
  }
  shell.openExternal=async()=>{blocked('external');throw new Error('No apps')}
  const protect=ses=>ses.webRequest.onBeforeRequest((request,done)=>{
    const cancel=!/^(file|data|blob|devtools|about):/.test(request.url)
    if(cancel)blocked('chromium')
    done({cancel})
  })
  app.on('session-created',protect)
  app.on('ready',()=>{protect(session.defaultSession);blocked('chromiumGuard')})
  app.on('browser-window-created',(_,window)=>{window.hide();window.on('show',()=>window.hide())})
  process.on('message',m=>{if(m==='exit-test')app.quit()})
  require('./out/main/index.js')
}
async function action(page,css){await element(page,css);await click(page,css)}
const row=(id,closed)=>'.session-card'+(closed?'.history-card':':not(.history-card)')+'[data-session-id="'+id+'"] .session-card-open'
const result={scope:'Built Windows Electron, empty temporary profile, scripted IPC setup and Chromium mouse clicks',startedAt:new Date().toISOString(),passed:false,stage:'initial',exits:[],checks:{},snapshots:[],ledger:[]}
function check(name,obj){result.checks[name]=obj;for(const [k,v] of Object.entries(obj))assert.equal(v,true,name+' '+k)}

// Keep identifiers inside the harness. The report records only comparisons.
const keys=['id','sdkSessionId','workspaceId','goalId','workItemId','businessLineId','createdAt','title','cwd',
  'personalWorkspaceId','unassigned','projectId','taskStrategy','permissionMode','taskExecutionAuthorityRequired',
  'budgetUsd','providerId','engine','model','routingScope']
let original,approved
async function state(page,id,name,status){
  result.stage=name
  await idle(page,id)
  await element(page,'[data-task-plan-session="'+id+'"][data-task-plan-status="'+status+'"]')
  await page.waitForFunction(text=>document.querySelector('.chat-scroll')?.innerText.includes(text),wait,objective)
  const summary='.task-plan-toggle[aria-expanded="false"]'
  if(await page.$(summary))await action(page,summary)
  await element(page,'[data-task-plan-egress]')
  const disclosure='[data-task-plan-review] ol li:first-child details:not([open]) > summary'
  if(await page.$(disclosure))await action(page,disclosure)
  await element(page,'[data-task-plan-step-egress]')
  const data=await page.evaluate(async({id,objective,keys})=>{
    const api=window.agentDesk
    const sessions=await api.listSessions(),history=await api.listHistory()
    const meta=sessions[0],record=history[0]
    const plan=await api.getTaskPlan(id)
    const events=(await api.getTranscript(id)).map(e=>e.event)
    const users=events.filter(e=>e.kind==='user-message')
    const route=meta.modelRoutingDecision
    const version=plan.currentVersion
    const raw='已选 Provider：目标、必要资料与上游步骤结果'
    const overview=document.querySelector('[data-task-plan-egress]').innerText
    const details=document.querySelector('[data-task-plan-step-egress]').innerText
    const notice='模型接收方尚未确定，本地规划未外发数据。执行时需提供目标、必要资料与上游步骤结果。'
    const accurate=text=>!text.includes('已选 Provider')&&text.includes(notice)
    return {
      identity:keys.map(k=>meta[k]??null),plan,
      notice:accurate(overview)&&accurate(details)?notice:undefined,
      messageId:users[0]?.messageId,
      checks:{
        accurateOverview:accurate(overview),
        accurateExpandedStep:accurate(details),
        visibleDisclosure:!!document.querySelector('[data-task-plan-review] ol li:first-child details[open] [data-task-plan-step-egress]'),
        noSelectedProviderClaim:!document.querySelector('[data-task-plan-review]').innerText.includes('已选 Provider'),
        originalEgressUnchanged:version.dataEgress.includes(raw)&&version.steps[0].dataEgress.includes(raw),
        oneLiveSession:sessions.length===1&&meta.id===id&&meta.status==='idle',
        oneMatchingHistory:history.length===1&&keys.every(k=>meta[k]===record[k]),
        completeOwnership:[meta.sdkSessionId,meta.workspaceId,meta.goalId,meta.workItemId,meta.personalWorkspaceId,meta.createdAt].every(Boolean),
        canonicalPlanBinding:['workspaceId','goalId','workItemId'].every(k=>version.binding[k]===meta[k])&&version.binding.sessionId===id&&plan.sessionId===id,
        unbound:!(await api.listProviders()).length&&meta.providerId===''&&meta.model==='auto'&&meta.engine==='openai'&&meta.routingScope==='global'&&!route,
        planPermission:meta.taskStrategy==='plan'&&meta.permissionMode==='default',
        originalBudget:meta.budgetUsd===12&&meta.costUsd===0,
        onePlan:plan.versions.length===1&&version.version===1&&version.objective===objective&&!!version.digest,
        singleUnsentObjective:users.length===1&&users[0].text===objective&&!!users[0].messageId&&
          users[0].payloadDigest===undefined&&users[0].attachments===undefined,
        noTurns:events.every(e=>['init','user-message'].includes(e.kind)||(e.kind==='status'&&['starting','idle','closed'].includes(e.status))),
        noReconciliation:!(await api.listModelAttemptReconciliations()).length,
        currentSidebar:!!document.querySelector('.session-card.active[data-session-id="'+id+'"] .session-card-open[aria-current="page"]'),
        visiblePlan:document.querySelector('.task-plan-version')?.title===version.digest,
        visibleObjective:document.querySelector('.chat-scroll')?.innerText.includes(objective)===true,
        noReadOnlyFallback:!document.querySelector('[data-offline-history]')
      }
    }
  },{id,objective,keys})
  if(!original){original=data;result.sharedNoticeInBothViews=data.notice}
  if(status==='approved'&&!approved)approved=data
  const reference=status==='pending'?original:approved
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  check(name,{...data.checks,
    matchingIdentity:same(data.identity,original.identity),
    originalMessage:data.messageId===original.messageId,
    identicalVersion:same(data.plan.currentVersion,original.plan.currentVersion),
    consistentApproval:data.plan.approvalStatus===status&&(status==='pending'
      ?!data.plan.approvedVersion&&!data.plan.approvedDigest
      :data.plan.approvedVersion===1&&data.plan.approvedDigest===original.plan.currentVersion.digest),
    persistedApprovalEvents:same(data.plan.approvalEvents,reference.plan.approvalEvents)
  })
}
async function history(page,id,name){
  result.stage=name
  await element(page,row(id,true))
  const read=await page.evaluate(async({id,keys})=>{
    const api=window.agentDesk,sessions=await api.listSessions(),records=await api.listHistory()
    const snaps=await api.listTaskSnapshots()
    return {sessions:sessions.length,history:records.length,sameId:records[0]?.id===id,identity:keys.map(k=>records[0]?.[k]??null),
      snapshots:snaps.map(s=>({reason:s.reason,status:s.meta?.status,original:s.sessionId===id,replay:!!s.replayCandidate,run:!!s.run}))}
  },{id,keys})
  result.snapshots.push({stage:name,activeCount:read.sessions,historyCount:read.history,snapshots:read.snapshots})
  check(name,{noActive:read.sessions===0,originalOnly:read.history===1&&read.sameId,
    originalHistory:JSON.stringify(read.identity)===JSON.stringify(original.identity),
    expectedSnapshot:name==='afterOpenSessionShutdown'
      ?read.snapshots.length===1&&read.snapshots[0].reason==='shutdown'&&read.snapshots[0].status==='closed'
      :read.snapshots.length===0,
    noAutomaticRunOrReplay:read.snapshots.every(s=>s.original&&!s.run&&!s.replay)})
}
async function create(page){
  result.stage='skip-onboarding'
  await action(page,'.first-launch-onboarding-skip')
  result.stage='empty'
  check('empty',await page.evaluate(async()=>{const api=window.agentDesk;return {noSessions:!(await api.listSessions()).length,noHistory:!(await api.listHistory()).length,noProviders:!(await api.listProviders()).length}}))
  result.stage='create-ipc'
  const id=await page.evaluate(async text=>{
    const api=window.agentDesk
    return (await api.createSession({cwd:'',unassigned:true,taskStrategy:'plan',title:text,budgetUsd:12,providerId:'auto-provider',model:'auto',routingScope:'global',businessLineId:'assistant'})).id
  },objective)
  result.stage='initial-idle'
  await idle(page,id)
  result.stage='initial-render'
  // IPC establishes the empty session. Refresh the renderer to load it into its own store.
  await page.reload({waitUntil:'domcontentloaded'})
  await action(page,row(id,false))
  result.stage='generate-plan'
  await action(page,'.header-more [aria-haspopup="menu"]')
  await action(page,'[data-header-action="plan"]')

  await action(page,'[data-task-plan-generate]:not(:disabled)')
  await element(page,'[data-task-plan-status="pending"]')
  return id
}
async function idle(page,id){
  await page.waitForFunction(async sid=>(await window.agentDesk.listSessions()).some(s=>s.id===sid&&s.status==='idle'&&s.sdkSessionId),wait,id)
}
async function close(page,id){
  await action(page,'.header-more [aria-haspopup="menu"]')
  await action(page,'[data-header-action="close-session"]')
  await page.waitForFunction(async()=>!(await window.agentDesk.listSessions()).length,wait)
  await element(page,row(id,true))
}
async function reopen(page,id){
  await action(page,row(id,true))
  await idle(page,id)
  await element(page,row(id,false))
  await element(page,'.chat-header')
}
async function ledger(env,id){
  const SQL=await require('sql.js')()
  const dir=env.CAOGEN_USER_DATA_DIR
  const db=new SQL.Database(fs.readFileSync(path.join(dir,'task-snapshots.db')))
  try{
    const count=query=>db.exec(query)[0].values[0][0]
    const modelTable=count("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='model_attempts'")===1
    const streams=db.exec('SELECT sdk_session_id,provider_binding,provider_id FROM conversation_ledger_streams')[0]?.values||[]
    const registry=JSON.parse(fs.readFileSync(path.join(dir,'active-sessions.json'))).sessions
    const item={afterExit:result.exits.length,activeRegistryRows:registry.length,modelAttemptsTableExists:modelTable,
      modelAttempts:modelTable?count('SELECT COUNT(*) FROM model_attempts'):null,taskRuns:count('SELECT COUNT(*) FROM task_runs'),
      originalUnboundStream:streams.length===1&&streams[0][0]===original.identity[1]&&streams[0][1]==='unrouted-local-plan'&&streams[0][2]===''}
    result.ledger.push(item)
    check('ledger'+result.exits.length,{noModelAttempts:!modelTable||item.modelAttempts===0,noTaskRuns:item.taskRuns===0,
      oneUnboundStream:item.originalUnboundStream,expectedRegistry:registry.length===(item.afterExit===2?0:1)&&registry.every(s=>s.id===id)})
  }finally{db.close()}
}
async function run(){
  assert(/^eg-local-plan-ui-[a-z0-9_-]+$/i.test(path.basename(root)))
  const build=JSON.parse(fs.readFileSync(path.join(root,'ready-run.json'))).find(row=>row.id==='npm_build')
  assert.equal(build.code,0)
  result.build={command:'npm run build',code:build.code}
  const profile=fs.mkdtempSync(path.join(root,'profile-'))
  // Reuse the project's isolated desktop launcher. No local model server is started.
  const env=profileEnvironment(profile,1)
  delete env.EG_LOOPBACK_PORT
  for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key]
  env.PATH=path.join(env.SystemRoot||env.SYSTEMROOT||'C:\\Windows','System32')
  env.CAOGEN_LOCAL_COMPUTE_TEST_MODE='1'
  env.GIT_CONFIG_GLOBAL='NUL'
  env.GIT_CONFIG_NOSYSTEM='1'
  env.GIT_TERMINAL_PROMPT='0'
  const launch=fn=>withDesktop(env,result,async(_,page)=>fn(page),__filename)
  let id
  try{
    result.stage='first-process'
    await launch(async page=>{
      id=await create(page)
      await state(page,id,'generated','pending')
      result.stage='close-pending'
      await close(page,id)
      await history(page,id,'closedPending')
      result.stage='click-pending-history'
      await reopen(page,id)
      await state(page,id,'reopenedPending','pending')
      result.stage='approve-only'
      await action(page,'[data-task-plan-approve="true"]:not(:disabled)')
      await state(page,id,'approvedWithoutExecution','approved')
    })
    result.stage='ledger-after-first-exit'
    await ledger(env,id)
    result.stage='restart-with-session-left-open'
    await launch(async page=>{
      await history(page,id,'afterOpenSessionShutdown')
      result.stage='click-approved-history'
      await reopen(page,id)
      await state(page,id,'openedAfterRestart','approved')
      result.stage='close-approved'
      await close(page,id)
      await history(page,id,'closedApproved')
    })
    result.stage='ledger-after-second-exit'
    await ledger(env,id)
    result.stage='restart-with-closed-session'
    await launch(async page=>{
      await history(page,id,'afterClosedSessionShutdown')
      result.stage='click-closed-approved-history'
      await reopen(page,id)
      await state(page,id,'closedThenRestarted','approved')
    })
    result.stage='ledger-after-third-exit'
    await ledger(env,id)
    result.stage='network-check'
    const entries=fs.readFileSync(path.join(profile,'guards.txt'),'utf8').trim().split('\n')
    const count=kind=>entries.filter(v=>v===kind).length
    result.blocked={armed:count('armed'),chromiumGuard:count('chromiumGuard'),localDiscoveryGET:count('discovery'),otherFetch:count('otherFetch'),
      nodeSocket:count('socket'),chromiumRequest:count('chromium'),externalOpen:count('external')}
    check('network',{everyLaunch:count('armed')===3,chromiumGuard:count('chromiumGuard')===3,
      onlyLocalDiscovery:entries.every(k=>['armed','discovery','chromiumGuard'].includes(k)),allCleanExits:result.exits.length===3&&result.exits.every(c=>c===0)})
    result.stage='done'
    result.passed=true
  }catch(error){
    result.failure={type:error.name==='AssertionError'?'assertion':error.name==='TimeoutError'?'timeout':'runtime'}
    process.exitCode=1
  }finally{
    delete result.windows
    result.completedAt=new Date().toISOString()
    const checks=Object.values(result.checks).flatMap(Object.values)
    result.assertions={total:checks.length,passed:checks.filter(v=>v===true).length}
    fs.writeFileSync(path.join(profile,'summary.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
    console.log(result.stage,result.passed,result.assertions)
    if(!result.passed)console.log('failed comparisons',Object.entries(result.checks).flatMap(([stage,flags])=>Object.entries(flags).filter(([,ok])=>!ok).map(([key])=>[stage,key])))
  }
}
if(process.versions.electron)guardedMain()
else run().catch(()=>{console.error('Fixture initialization failed');process.exitCode=1})

