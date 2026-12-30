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
const result={scope:'Welcome UI, fresh profile, actual desktop clicks and Enter. Read-only IPC checks only.',
  startedAt:new Date().toISOString(),probeCompleted:false,stage:'initial',exits:[],checks:{},observed:[]}
const compose='.welcome-composer-input'
const primary='.welcome [data-composer-action]:not([aria-busy=true]):not(:disabled)'
function check(name,obj){result.checks[name]=obj;for(const [k,v] of Object.entries(obj))assert.equal(v,true,name+' '+k)}
async function empty(page,name){
  const data=await page.evaluate(async()=>{
    const api=window.agentDesk
    return {active:(await api.listSessions()).length,history:(await api.listHistory()).length,
      providers:(await api.listProviders()).length,snapshots:(await api.listTaskSnapshots()).length,
      reconciliation:(await api.listModelAttemptReconciliations()).length}
  })
  result.observed.push({stage:name,...data})
  check(name,Object.fromEntries(Object.entries(data).map(([key,n])=>[key+'Empty',n===0])))
}
async function inspectHome(page,name){
  result.stage=name
  await element(page,primary)
  const report=await page.evaluate(({compose,primary,objective})=>{
    const welcome=document.querySelector('.welcome')
    const bar=welcome.querySelector('[data-welcome-task-strategy]')
    const button=document.querySelector(primary)
    const actions=[...welcome.querySelectorAll('button,[role=button],a')].filter(n=>n.getClientRects().length)
    const labels=actions.map(n=>[...new Set([n.innerText,n.title,n.getAttribute('aria-label')].filter(Boolean))].join(' ')).filter(Boolean)
    const fields=[welcome.innerText,...labels,bar.title,bar.getAttribute('aria-label')].join('\n')
    return {strategy:bar.dataset.welcomeTaskStrategy,strategyLabel:bar.innerText,description:bar.title,
      strategyIsStatus:bar.getAttribute('role')==='status',
      draftExact:document.querySelector(compose)?.value===objective,
      disconnected:welcome.innerText.includes('未连接'),action:button.dataset.composerAction,buttonLabel:button.innerText,
      localPlanAction:labels.some(label=>/规划|计划|本地生成|离线生成/.test(label)),
      noEgressNotice:/不外发|未外发|不会外发|不会发送|不发送|不会上传|不上传|无外发|仅在本地|仅本地|本地生成|离线规划|本地规划/.test(fields),
      goalButton:!!welcome.querySelector('[data-open-goals]'),visibleLabels:labels}
  },{compose,primary,objective})
  result.observed.push({stage:name,...report})
  return report
}
async function attempt(page,name,mode){
  result.stage=name
  if(mode==='keyboard'){await action(page,compose);await page.keyboard.press('Enter')}
  else await action(page,primary)
  await element(page,'.settings-page')
  await page.waitForFunction(()=>document.querySelector('#settings-page-title')?.textContent.trim()==='厂商与模型',wait)
  const report=await page.evaluate(()=>({
    destination:document.querySelector('#settings-page-title')?.textContent.trim(),
    providersTab:!!document.querySelector('[data-settings-tab=providers].active'),
    planVisible:!!document.querySelector('[data-task-plan-session]')
  }))
  result.observed.push({stage:name,mode,...report})
  check(name,{providerSettings:report.destination==='厂商与模型'&&report.providersTab,noGeneratedPlan:!report.planVisible})
  await empty(page,name+'State')
}
async function home(page){
  result.stage='skip-connection-setup'
  await action(page,'.first-launch-onboarding-skip')
  await element(page,primary)
  await empty(page,'emptyStartup')
  result.stage='type-synthetic-objective'
  await action(page,compose)
  await page.keyboard.sendCharacter(objective)
  await page.waitForFunction((css,text)=>document.querySelector(css)?.value===text,wait,compose,objective)
  const initial=await inspectHome(page,'typedDefault')
  check('defaultInput',{typed:initial.draftExact,noConnection:initial.disconnected})
  await attempt(page,'defaultClick','button')
  result.stage='select-plan-in-general-settings'
  await action(page,'[data-settings-tab=general]')
  const plan='select[aria-label="默认任务权限"]'
  await element(page,plan)
  await page.select(plan,'plan')
  await action(page,'.settings-page-actions button.btn-primary')
  await element(page,'[data-welcome-task-strategy=plan]')
  const selected=await inspectHome(page,'typedPlan')
  check('planSetting',{changed:selected.strategy==='plan',originalDraft:selected.draftExact,noConnection:selected.disconnected})
  await attempt(page,'planEnter','keyboard')
  result.stage='back-to-home'
  await action(page,'.settings-page-back')
  const back=await inspectHome(page,'planAfterReturn')
  check('returned',{samePlanSetting:back.strategy==='plan',draftIntact:back.draftExact})
  await attempt(page,'planClick','button')
  result.stage='return-after-click'
  await action(page,'.settings-page-back')
  const final=await inspectHome(page,'planAfterClick')
  check('returnedAgain',{draftIntact:final.draftExact,planStillSelected:final.strategy==='plan'})
  await empty(page,'finalUI')
  result.homeFinding={configuredPlanMode:true,clickCreatedPlan:false,enterCreatedPlan:false,
    explicitNoEgressNotice:[selected,back,final].some(v=>v.noEgressNotice),
    dedicatedLocalPlanAction:[selected,back,final].some(v=>v.localPlanAction),
    canDirectlyPlanFromComposer:false,draftPreserved:final.draftExact}
}

async function project(page){
  result.stage='project-goals-dialog'
  await action(page,'[data-open-goals]')
  await element(page,'[data-project-goals][aria-busy=false] [data-studio-action="create-project"]')
  const first=await page.evaluate(()=>({noProject:!document.querySelector('[data-goal-project]'),
    requiresProject:document.querySelector('[data-project-goals]').innerText.includes('先建一个项目'),
    noStarter:!document.querySelector('[data-goal-task-starter]')}))
  check('projectEntry',first)
  result.stage='new-temporary-office-project'
  await action(page,'[data-studio-action="create-project"]')
  await action(page,'input[name="projectName"]')
  await page.keyboard.sendCharacter('离线复核样例项目')
  await page.select('select[name="projectKind"]','office')
  await action(page,'[data-studio-form="project"] button[type="submit"]')
  result.stage='open-goal-task-starter'
  await action(page,'[data-goal-task-starter] > summary')
  await element(page,'[data-goal-task-submit]:not(:disabled)')
  const submitted=await page.evaluate(text=>{
    const marker=document.querySelector('[data-goal-task-starter]')
    return {draftTransferred:marker.querySelector('[data-goal-task-objective]').value===text,
      action:marker.querySelector('[data-goal-task-submit]').innerText,
      preview:marker.querySelector('small')?.innerText,
      noEgressNotice:/不外发|未外发|不会外发|不会发送|不发送|不会上传|不上传|无外发|仅在本地|仅本地|本地生成|离线规划|本地规划/.test(marker.innerText)}
  },objective)
  result.observed.push({stage:'projectPreview',...submitted})
  check('projectDraft',{draftTransferred:submitted.draftTransferred,generatesOnly:submitted.preview==='只生成待审核计划，不执行任务。'})
  result.stage='generate-from-project'
  await action(page,'[data-goal-task-submit]:not(:disabled)')
  await page.waitForFunction(()=>document.querySelector('[data-task-plan-status="pending"],[data-goal-task-error]'),wait)
  const issue=await page.evaluate(()=>document.querySelector('[data-goal-task-error]')?.innerText)
  if(issue)throw Error('Project creation failed')
  const previous=await checkProject(page,'projectGenerated')
  result.stage='close-project-plan'
  await action(page,'.header-more [aria-haspopup="menu"]')
  await action(page,'[data-header-action="close-session"]')
  await page.waitForFunction(async()=>!(await window.agentDesk.listSessions()).length,wait)
  result.stage='reopen-project-history'
  await action(page,'.session-card.history-card[data-session-id="'+previous.id+'"] .session-card-open')
  await checkProject(page,'projectReopened',previous)
  result.projectFinding={alternatePath:true,openedFromHome:true,requiresProject:true,
    draftTransferred:true,planGenerated:true,noEgressNoticeBeforeGeneration:submitted.noEgressNotice,
    noticeVisibleAfterGeneration:true,restoredBySidebar:true}
}

async function checkProject(page,name,previous){
  result.stage=name
  await element(page,'[data-task-plan-status="pending"]')
  if(await page.$('.task-plan-toggle[aria-expanded="false"]'))await action(page,'.task-plan-toggle[aria-expanded="false"]')
  await element(page,'[data-task-plan-egress]')
  const disclosure='[data-task-plan-review] ol li:first-child details:not([open]) > summary'
  if(await page.$(disclosure))await action(page,disclosure)
  await element(page,'[data-task-plan-step-egress]')
  const data=await page.evaluate(async text=>{
    const api=window.agentDesk,sessions=await api.listSessions(),meta=sessions[0],history=await api.listHistory()
    const plan=await api.getTaskPlan(meta.id),v=plan.currentVersion
    const messages=(await api.getTranscript(meta.id)).map(e=>e.event)
    const users=messages.filter(e=>e.kind==='user-message')
    const notices=['[data-task-plan-egress]','[data-task-plan-step-egress]'].map(sel=>document.querySelector(sel).innerText)
    const expected='模型接收方尚未确定，本地规划未外发数据。执行时需提供目标、必要资料与上游步骤结果。'
    return {id:meta.id,sdk:meta.sdkSessionId,v,checks:{
      singleSession:sessions.length===1&&meta.status==='idle'&&history.length===1&&history[0].id===meta.id,
      unbound:meta.providerId===''&&!(await api.listProviders()).length&&!meta.modelRoutingDecision,
      planOnly:meta.taskStrategy==='plan'&&meta.permissionMode==='default'&&meta.costUsd===0,
      ownership:!!meta.workspaceId&&!!meta.goalId&&!!meta.workItemId&&['workspaceId','goalId','workItemId'].every(k=>v.binding[k]===meta[k]),
      pending:plan.approvalStatus==='pending'&&v.version===1&&plan.versions.length===1,
      originalGoal:v.objective===text,
      userMessage:users.length===1&&users[0].text===text&&users[0].payloadDigest===undefined,
      noTurn:messages.every(e=>['init','user-message','meta'].includes(e.kind)||(e.kind==='status'&&['starting','idle','closed'].includes(e.status))),
      noReconciliation:!(await api.listModelAttemptReconciliations()).length,
      overview:!notices[0].includes('已选 Provider')&&notices[0].includes(expected),
      expandedStep:!notices[1].includes('已选 Provider')&&notices[1].includes(expected)
    }}
  },objective)
  if(previous)data.checks.originalIdentityAndVersion=previous.id===data.id&&previous.sdk===data.sdk&&JSON.stringify(previous.v)===JSON.stringify(data.v)
  check(name,data.checks)
  return data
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
  try{
    result.stage='start'
    await launch(async page=>{await home(page);await project(page)})
    result.stage='after-exit-ledger'
    const SQL=await require('sql.js')()
    const db=new SQL.Database(fs.readFileSync(path.join(env.CAOGEN_USER_DATA_DIR,'task-snapshots.db')))
    try{
      const count=sql=>db.exec(sql)[0].values[0][0]
      const hasAttempts=count("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='model_attempts'")===1
      result.ledger={modelAttemptsTableExists:hasAttempts,modelAttempts:hasAttempts?count('SELECT COUNT(*) FROM model_attempts'):null,
        taskRuns:count('SELECT COUNT(*) FROM task_runs'),streams:count('SELECT COUNT(*) FROM conversation_ledger_streams'),
        unbound:count("SELECT COUNT(*) FROM conversation_ledger_streams WHERE provider_binding='unrouted-local-plan' AND provider_id=''")}
      check('afterExit',{noRuns:result.ledger.taskRuns===0,oneUnbound:result.ledger.streams===1&&result.ledger.unbound===1,
        noAttempts:!hasAttempts||result.ledger.modelAttempts===0})
    }finally{db.close()}
    result.stage='network-check'
    const entries=fs.readFileSync(path.join(profile,'guards.txt'),'utf8').trim().split('\n')
    const count=kind=>entries.filter(v=>v===kind).length
    result.blocked={armed:count('armed'),chromiumGuard:count('chromiumGuard'),localDiscoveryGET:count('discovery'),otherFetch:count('otherFetch'),
      nodeSocket:count('socket'),chromiumRequest:count('chromium'),externalOpen:count('external')}
    check('network',{everyLaunch:count('armed')===1,chromiumGuard:count('chromiumGuard')===1,
      onlyLocalDiscovery:entries.every(k=>['armed','discovery','chromiumGuard'].includes(k)),allCleanExits:result.exits.length===1&&result.exits.every(c=>c===0)})
    result.stage='done'
    result.probeCompleted=true
  }catch(error){
    result.failure={type:error.name==='AssertionError'?'assertion':error.name==='TimeoutError'?'timeout':'runtime'}
    process.exitCode=1
  }finally{
    delete result.windows
    result.completedAt=new Date().toISOString()
    const checks=Object.values(result.checks).flatMap(Object.values)
    result.assertions={total:checks.length,passed:checks.filter(v=>v===true).length}
    fs.writeFileSync(path.join(profile,'summary.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
    console.log(result.stage,result.probeCompleted,result.assertions)
    if(!result.probeCompleted)console.log('failed comparisons',Object.entries(result.checks).flatMap(([stage,flags])=>Object.entries(flags).filter(([,ok])=>!ok).map(([key])=>[stage,key])))
  }
}
if(process.versions.electron)guardedMain()
else run().catch(()=>{console.error('Fixture initialization failed');process.exitCode=1})

