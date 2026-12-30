'use strict'
// Real weekly timer, Electron, local Git repositories, Node tests and file tools.
// An isolated loopback provider only returns a report after seeing the current
// four tool replies. No real providers, remote CI or external notifications.
const assert = require('node:assert/strict')
const {spawnSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const fs = require('node:fs')
const {createServer} = require('node:http')
const {tmpdir} = require('node:os')
const {join,resolve} = require('node:path')
const {setTimeout:delay} = require('node:timers/promises')
const {profileEnvironment,withDesktop,desktop,listen,click,element} = require('./session-restart-loopback-required.cjs')
const {respond} = require('./workbench-followup-loopback-required.cjs')
const {repoFixture,names,code} = require('./workbench-project-required.cjs')
const model = 'weekly-fixture'
const paths = ['alpha/deps.txt','alpha/ci.log','beta/deps.txt','beta/ci.log']
const prompt = '本周维护。只读核对以下四个文件，汇总依赖变更、测试结果与待人工处理清单。失败需升级给项目维护人。不得写文件、执行命令或联网。\n'+paths.join('\n')
const week = 7*86400000
const wait = {polling:120,timeout:16000}
const sha = content => createHash('sha256').update(content).digest('hex')
const note = ['交给乙组维护人处理编号 MAINT-523，复核重量边界后再验收。','复核单 MAINT-524 已通过，两库均保留记录。']

function sample(env,root,label) {
  const cwd=join(root,label)
  fs.mkdirSync(cwd)
  const git=repoFixture(env,cwd)
  const prepare = fixed => {
    names.forEach((name,i)=>fs.writeFileSync(join(cwd,name),code(i,i===0||fixed)))
    const deps = label==='alpha'?'fixture-ui 1.0.0 -> 1.0.1':'fixture-shipping 2.0.0 -> 2.1.0'
    const check=spawnSync(process.execPath,['check.cjs'],{env,cwd,windowsHide:true,encoding:'utf8'})
    assert.equal(check.status,fixed?0:1)
    const log=check.stdout.trim().replaceAll('\r','')
    assert.equal(log,'PASS admission.js 4/4\n'+(fixed?'PASS shipping.js 4/4':'FAIL shipping.js 2/4'))
    fs.writeFileSync(join(cwd,'deps.txt'),deps+'\n')
    fs.writeFileSync(join(cwd,'ci.log'),label+' CI\n'+log+'\n')
    git('add','--',...names,'deps.txt','ci.log')
    git('-c','user.name=Fixture','-c','user.email=fixture@invalid.test','commit','--quiet','-m','Local test snapshot')
    return {deps,log,exit:check.status}
  }
  const disk = () => {
    assert.equal(git('status','--porcelain','--untracked-files=all'),'')
    const files=git('ls-files').split('\n')
    return {commit:git('rev-parse','HEAD'),hashes:Object.fromEntries(files.map(p=>[p,sha(fs.readFileSync(join(cwd,p)))]))}
  }
  return {prepare,disk}
}

function provider(row) {
  return createServer(async(req,res)=>{
    try {
      assert(!req.headers.authorization&&!req.headers['x-api-key'])
      if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
      assert.equal(req.method,'POST')
      assert.equal(req.url,'/v1/chat/completions')
      const parts=[]
      for await(const data of req)parts.push(data)
      const body=JSON.parse(Buffer.concat(parts).toString('utf8'))
      const n=row.posts.length
      const cycle=row.cycles[Math.floor(n/5)], step=n%5
      assert(cycle,'unexpected model call')
      assert.equal(body.model,model)
      const user=body.messages.findLastIndex(m=>m.role==='user')
      assert(user>=0&&JSON.stringify(body.messages[user]).includes('本周维护'),'missing scheduled request')
      const post={cycle:cycle.trigger,step,at:Date.now()}
      if(step) {
        const tool=body.messages.slice(user+1).findLast(m=>m.role==='tool')
        assert(tool && tool.tool_call_id==='lab_call_'+n,'missing file result '+step)
        const source=step<=2?cycle.alpha:cycle.beta
        const expected=step%2?[source.deps]:source.log.split('\n')
        post.observed=paths[step-1]
        post.verified=expected.every(t=>tool.content.includes(t))
        assert(post.verified,'file result mismatch '+post.observed)
      }
      row.posts.push(post)
      if(step<4) {
        assert(body.tools?.some(t=>t.function?.name==='read_file'))
        return respond(res,'chat',model,n+1,{name:'read_file',input:{path:paths[step]}})
      }
      cycle.changeSummary='依赖变更：alpha '+cycle.alpha.deps+'，beta '+cycle.beta.deps+'。'
      cycle.escalation=cycle.beta.exit?'失败升级：beta 的 shipping.js 仅通过 2/4。待人工处理：乙组维护人复核重量边界并重跑 CI。':'复核通过。待人工处理：无。'
      cycle.reply=cycle.changeSummary+'\n本地 CI：alpha 8/8，beta '+(cycle.beta.exit?'6/8':'8/8')+'。\n'+cycle.escalation
      respond(res,'chat',model,n+1,{text:cycle.reply})
    } catch(err) {
      row.errors.push(err.message.slice(0,170))
      res.writeHead(400).end()
    }
  })
}

async function setup(page,cwd,port) {
  const task=await page.evaluate(async({cwd,port,model,prompt})=>{
    const api=window.agentDesk
    if((await api.listProviders()).length||(await api.listSessions()).length||(await api.listRoutines()).length)throw Error('not isolated')
    const provider=await api.createProvider({name:'Weekly fixture',authMode:'none',engine:'openai',openaiProtocol:'chat',
      baseUrl:'http://127.0.0.1:'+port+'/v1',models:[model],advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:1400},
        modelProfiles:[{model,contextWindow:32768,capabilities:['text','tools']}]}})
    if(!provider.ready||provider.hasToken)throw Error('unexpected credentials')
    await api.updateSettings({notificationsEnabled:false,language:'zh',guiAutomationEnabled:false,defaultProviderId:provider.id,
      defaultModel:model,failoverEnabled:false,limitedFileExecutionEnabled:true,
      permissionDenylist:'bash\nwrite_file\nsearch_replace\nedit_file\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'})
    const workspace=await api.createProjectWorkspace({id:'weekly-lab',name:'每周维护'})
    const {goal,workItem}=await api.createProjectGoalTask({projectId:workspace.id,requestId:'weekly-create',objective:prompt})
    const setup={cwd,model,providerId:provider.id,routingScope:'fixed',engine:'openai',taskStrategy:'plan',businessLineId:'studio'}
    const meta=await api.createSession({...setup,title:'每周维护',workspaceId:workspace.id,goalId:goal.id,workItemId:workItem.id})
    const other=await api.createSession({...setup,title:'独立任务'})
    return {id:meta.id,other:other.id,goal:goal.id,work:workItem.id,workspace:workspace.id}
  },{cwd,port,model,prompt})
  await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),wait,task.id)
  return page.evaluate(async({task,prompt})=>{
    const api=window.agentDesk
    const {currentVersion}=await api.generateTaskPlan(task.id,{objective:prompt})
    await api.approveTaskPlan(task.id,{version:currentVersion.version,digest:currentVersion.digest})
    await api.setTaskStrategy(task.id,'execute')
    const startAt=Math.floor(Date.now()/1000)*1000+8000
    const routine=await api.createRoutine({name:'每周维护',executionTarget:{kind:'existing_session',sessionId:task.id},
      enabled:true,prompt,schedule:'RRULE:FREQ=WEEKLY',timeZone:'Asia/Shanghai',startAt})
    if(routine.nextRunAt!==startAt||!routine.enabled)throw Error('first weekly occurrence not scheduled')
    return {...task,planDigest:currentVersion.digest,routine:routine.id,schedule:routine.schedule,startAt}
  },{task,prompt})
}

async function windowFor(page,browser,id) {
  await page.evaluate(id=>window.agentDesk.openTaskWindow(id),id)
  const target=await browser.waitForTarget(async t=>{
    if(t.type()!=='page'||t===page.target()||!t.url().startsWith('file:'))return false
    return (await t.page()).evaluate(id=>window.agentDesk?.taskWindowSessionId===id,id).catch(()=>false)
  },{timeout:16000})
  const view=await target.page()
  await element(view,'[data-task-window-session] .composer-input')
  return view
}
async function latest(page,task,count,row) {
  const end=Date.now()+90000
  do {
    const result=await page.evaluate(async({routine,id})=>{
      const api=window.agentDesk
      const [records,rs,ss]=await Promise.all([api.listRoutineRuns(routine),api.listRoutines(),api.listSessions()])
      const r=rs.find(i=>i.id===routine)
      return {records,status:ss.find(i=>i.id===id)?.status,enabled:r?.enabled,nextRunAt:r?.nextRunAt,error:r?.lastError}
    },task)
    const run=result.records[0]
    row.last={count:result.records.length,status:result.status,enabled:result.enabled,nextRunAt:result.nextRunAt,
      phase:run?.heartbeat?.phase,dispatch:run?.dispatchState,runStatus:run?.status,inbox:run?.inboxStatus,error:run?.error||result.error}
    assert(!row.errors.length&&result.enabled&&result.records.length<=count&&run?.status!=='failed'&&run?.heartbeat?.phase!=='needs_reconciliation','run incomplete')
    if(result.records.length===count&&run.status==='succeeded') {
      assert.equal(result.nextRunAt,task.startAt+week)
      assert.equal(run.sessionId,task.id)
      assert.equal(run.goalId,task.goal)
      assert.equal(run.workItemId,task.work)
      assert.equal(run.projectId,task.workspace)
      assert.equal(run.heartbeat.phase,'accepted')
      assert.equal(run.dispatchState,'prompt_accepted')
      assert.equal(run.inboxStatus,'needs_review')
      assert(run.resultObservedAt&&run.workflowRunId&&run.artifactId&&run.evidenceId)
      assert.equal(run.resultText,row.cycles[count-1].reply)
      assert.equal(row.posts.length,5*count)
      if(count===1) {
        assert.equal(run.heartbeat.scheduledAt,task.startAt)
        assert(run.startedAt>=task.startAt&&row.posts[0].at>=task.startAt)
      }
      return run
    }
    await delay(400)
  }while(Date.now()<end)
  throw Error('timer or receipt timeout')
}

async function inbox(view) {
  if(await view.$('.routine-run-inbox'))return
  await click(view,'.header-more > button')
  await element(view,'[data-header-action="routine"]')
  await click(view,'[data-header-action="routine"]')
  await element(view,'.routine-run-inbox')
  assert.equal(await view.$('.routine-plan-filters'),null)
}

async function checkIsolation(page,view,other,run) {
  const snapshot=await page.evaluate(async id=>(await window.agentDesk.listRoutineInbox({routineId:id})).snapshotId,run.routineId)
  const refused=await other.evaluate(async id=>{
    const api=window.agentDesk
    if((await api.listRoutineInbox()).total!==0)return false
    try {await api.reviewRoutineRun(id,{decision:'accept'})}
    catch(e){return e.message.includes('原任务窗口')}
    return false
  },run.id)
  assert(refused,'review from unrelated task')
  const cross=await view.evaluate(async({snapshot,id})=>{
    try {await window.agentDesk.reviewRoutineRun(id,{decision:'accept',snapshotId:snapshot})}
    catch(e){return e.message.includes('不属于此窗口')}
    return false
  },{snapshot,id:run.id})
  assert(cross,'review from another window snapshot')
  return {unrelatedTaskDenied:refused,foreignSnapshotDenied:cross}
}

async function act(view,run,index,folder,row) {
  const choice=index?'accept':'reject'
  const button='[data-run-review="'+choice+'"]:enabled'
  const open='[data-routine-run-id="'+run.id+'"] .routine-run-inbox-open:enabled'
  const detail='[data-routine-result-id="'+run.id+'"]'
  const confirm='[data-run-review-confirm]'
  const press=async selector=>{await element(view,selector);await click(view,selector)}
  row.stage=choice+'-open'
  await press('.routine-run-inbox-heading .routine-run-inbox-actions button:enabled')
  await press(open)
  await element(view,detail)
  await element(view,button)
  const before=await view.evaluate(async id=>{
    const api=window.agentDesk
    const snapshot=await api.listRoutineInbox({status:'waiting'})
    const {item,detail,workflowIssue}=await api.readRoutineInboxResult(snapshot.snapshotId,id)
    const target=await api.resolveRoutineInboxTask(snapshot.snapshotId,id)
    return {snapshot:snapshot.snapshotId,source:item.sourceVersion,waiting:snapshot.total,owner:target.sessionId,
      run:detail?.runs[0]?.id,artifacts:detail?.artifacts.map(a=>a.id),workflowIssue}
  },run.id)
  assert.equal(before.owner,run.sessionId)
  assert.equal(before.waiting,1)
  assert.equal(before.run,run.workflowRunId)
  assert(before.artifacts.includes(run.artifactId))
  assert.equal(before.workflowIssue,undefined)
  assert((await view.$eval(detail,node=>node.innerText)).includes(run.resultText))
  row.stage=choice+'-cancel'
  await press('[data-run-review-note]')
  await view.keyboard.sendCharacter(note[index])
  await press(button)
  await element(view,confirm)
  assert(await view.$eval('[data-run-review-cancel]',node=>node===document.activeElement))
  await view.keyboard.press('Escape')
  await element(view,button)
  assert(await view.$eval(button,node=>node===document.activeElement))
  assert(await view.evaluate(async id=>(await window.agentDesk.listRoutineRuns()).find(r=>r.id===id)?.inboxStatus==='needs_review',run.id))
  row.stage=choice+'-save'
  await press(button)
  await element(view,confirm)
  const clip=await view.$eval('.routine-receipt-review',node=>{
    node.scrollIntoView({block:'center',behavior:'instant'})
    const r=node.getBoundingClientRect()
    const top=Math.max(0,r.top-140)
    return {x:Math.max(r.left-1,0),y:top,width:Math.min(innerWidth-r.left,r.width+2),height:Math.min(innerHeight,r.bottom+2)-top}
  })
  await view.screenshot({path:join(folder,choice+'.png'),clip})
  await press(confirm)
  await element(view,'[data-run-review-saved]')
  const saved=await view.evaluate(async({id,choice,before,index})=>{
    const api=window.agentDesk
    const status=index?'completed':'failed'
    const checks=await api.listRoutineInbox({status,query:'MAINT-'+(523+index)})
    const {run,sourceVersion}=checks.items[0]
    const waiting=await api.listRoutineInbox({status:'waiting'})
    const text=document.querySelector('[data-run-review-saved]').textContent
    const opposite=choice==='accept'?'reject':'accept'
    const rejects=async(callback,part)=>{try {await callback()}catch(e){return e.message.includes(part)}return false}
    return {id:run.id,status:run.inboxStatus,decision:run.reviewDecision,note:run.reviewNote,reviewedAt:run.reviewedAt,
      visible:checks.total,sourceVersion,waiting:waiting.total,text,
      staleRead:await rejects(()=>api.readRoutineInboxResult(before.snapshot,id),'已更新'),
      staleWrite:await rejects(()=>api.reviewRoutineRun(id,{snapshotId:before.snapshot,decision:choice}),'已更新'),
      oppositeDenied:await rejects(()=>api.reviewRoutineRun(id,{decision:opposite}),'already reviewed')}
  },{id:run.id,choice,before,index})
  assert.equal(saved.id,run.id)
  assert.equal(saved.decision,index?'accepted':'rejected')
  assert.equal(saved.status,saved.decision)
  assert.equal(saved.note,note[index])
  assert(saved.sourceVersion!==before.source&&saved.reviewedAt&&saved.text.includes(index?'本次已验收':'本次已退回'))
  assert(saved.staleRead&&saved.staleWrite&&saved.oppositeDenied&&saved.visible===1&&saved.waiting===0)
  return {...saved,escapeCancelled:true,focusRestored:true}
}

async function audit(page,task) {
  return page.evaluate(async task=>{
    const api=window.agentDesk
    const r=(await api.listRoutines()).find(i=>i.id===task.routine)
    const g=await api.getProjectGoal(task.goal)
    const p=await api.getTaskPlan(task.id)
    const events=(await api.getTranscript(task.id)).map(e=>e.event)
    const snapshot=await api.listRoutineInbox({routineId:task.routine})
    const history=[]
    for(const item of snapshot.items) {
      const {run}=item
      const detail=await api.readRoutineInboxResult(snapshot.snapshotId,run.id)
      history.push({id:run.id,decision:run.reviewDecision,note:run.reviewNote,at:run.reviewedAt,source:item.sourceVersion,
        run:run.workflowRunId,artifact:run.artifactId,evidence:run.evidenceId,scheduledAt:run.heartbeat.scheduledAt,
        startedAt:run.startedAt,summary:run.resultText,linked:run.sessionId===task.id&&run.goalId===task.goal&&
          run.workItemId===task.work&&run.projectId===task.workspace&&detail.detail?.runs[0].id===run.workflowRunId&&
          detail.detail?.artifacts.some(a=>a.id===run.artifactId)})
    }
    return {history,enabled:r.enabled,nextRunAt:r.nextRunAt,startAt:r.startAt,schedule:r.schedule,timeZone:r.timeZone,
      sameOwner:r.executionTarget.sessionId===task.id,samePlan:p?.approvedDigest===task.planDigest,goalStatus:g.status,
      tools:events.filter(e=>e.kind==='tool-start').length,approvals:events.filter(e=>e.kind==='permission-request').length}
  },task)
}
async function main() {
  const folder=resolve(process.argv[2]||join('test-results','maintenance',new Date().toISOString().replaceAll(':','-')))
  assert(!fs.existsSync(folder),'Use a fresh evidence directory')
  fs.mkdirSync(folder,{recursive:true})
  const row={stage:'setup',boundary:'Local Git and Node checks, isolated desktop profile, scripted model, simulated operator UI. No external CI, recipients or user sign-off.',
    exits:[],posts:[],cycles:[],errors:[]}
  const server=provider(row)
  const port=await listen(server)
  const base=fs.mkdtempSync(join(tmpdir(),'eg-weekly-'))
  const env={...profileEnvironment(base,port),EG_SILENT_TEST:'1',EG_DESK_RENDER:'1'}
  const root=join(env.USERPROFILE,'Documents')
  const checkpoint=()=>fs.writeFileSync(join(folder,'results.json'),JSON.stringify(row,null,2).replaceAll(base.replaceAll('\\','\\\\'),'<fixture>')+'\n')
  try {
    const alpha=sample(env,root,'alpha'), beta=sample(env,root,'beta')
    const disk=()=>({alpha:alpha.disk(),beta:beta.disk()})
    const initial={trigger:'weekly timer',alpha:alpha.prepare(true),beta:beta.prepare(false),disk:disk()}
    row.cycles.push(initial)
    await withDesktop(env,row,async(browser,page)=>{
      const task=row.task=await setup(page,root,port)
      row.stage='scheduled'
      checkpoint()
      const view=await windowFor(page,browser,task.id)
      view.on('pageerror',e=>row.errors.push(e.message.slice(0,140)))
      const other=await windowFor(page,browser,task.other)
      const first=await latest(page,task,1,row)
      initial.delayMs=first.startedAt-task.startAt
      row.stage='isolation'
      row.isolation=await checkIsolation(page,view,other,first)
      row.stage='inbox'
      checkpoint()
      await inbox(view)
      initial.review=await act(view,first,0,folder,row)
      assert.deepEqual(disk(),initial.disk)
      const a=row.afterReject=await audit(page,task)
      assert(a.enabled&&a.sameOwner&&a.samePlan&&a.history.length===1&&a.history[0].linked&&a.nextRunAt===task.startAt+week)
      assert(!['completed','failed'].includes(a.goalStatus))
      row.stage='manual recheck'
      const follow={trigger:'manual recheck after fixture correction',alpha:initial.alpha,beta:beta.prepare(true),disk:disk()}
      row.cycles.push(follow)
      checkpoint()
      const requested=await page.evaluate(async id=>(await window.agentDesk.runRoutineNow(id)).id,task.routine)
      const second=await latest(page,task,2,row)
      assert.equal(second.id,requested)
      assert.notEqual(second.id,first.id)
      follow.review=await act(view,second,1,folder,row)
      assert.deepEqual(disk(),follow.disk)
      const b=row.beforeRestart=await audit(page,task)
      assert(b.enabled&&b.sameOwner&&b.samePlan&&b.history.length===2&&b.history.every(h=>h.linked))
      assert.equal(b.goalStatus,a.goalStatus)
      assert.equal(b.nextRunAt,task.startAt+week)
      assert.equal(b.tools,8)
      assert.equal(b.approvals,0)
      assert.deepEqual(b.history[1],a.history[0])
      assert.equal(b.history[0].decision,'accepted')
      row.stage='restart'
      checkpoint()
    },__filename)
    const scheduleOnDisk=()=>{
      const {routines}=JSON.parse(fs.readFileSync(join(env.CAOGEN_USER_DATA_DIR,'routines','routines.json'),'utf8'))
      const {enabled,nextRunAt,lastError}=routines.find(i=>i.id===row.task.routine)
      return {enabled,nextRunAt,lastError}
    }
    row.afterQuit=scheduleOnDisk()
    assert(row.afterQuit.enabled&&row.afterQuit.nextRunAt===row.task.startAt+week,'quit disabled the weekly timer')
    await withDesktop(env,row,async(_browser,page)=>{
      await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id),wait,row.task.id)
      await delay(1600)
      const after=row.afterRestart=await audit(page,row.task)
      assert.deepEqual(after,row.beforeRestart)
      assert.equal(row.posts.length,10)
      assert.deepEqual(disk(),row.cycles[1].disk)
    },__filename)
    assert.deepEqual(scheduleOnDisk(),row.afterQuit)
    assert.deepEqual(row.exits,[0,0])
    assert.deepEqual(row.errors,[])
    row.stage='passed'
  } catch(e) {
    row.failure=(e.stack??e.message).split('\n').filter(line=>!line.includes('node_modules')).join('\n').replaceAll(__dirname,'<scripts>').replaceAll(base,'<fixture>').slice(0,850)
    process.exitCode=1
  } finally {
    checkpoint()
    server.closeAllConnections()
    await new Promise(done=>server.close(done))
  }
  console.log(row.stage,row.failure??'')
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
