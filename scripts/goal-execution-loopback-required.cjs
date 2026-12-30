'use strict'
// Real packaged UI components, normal goal storage and bounded dispatch to an
// isolated fixture only. No persistent scheduler or user profile is reused.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {tmpdir}=require('node:os')
const {createServer}=require('node:http')
const {setTimeout:pause}=require('node:timers/promises')
const {profileEnvironment,withDesktop,desktop,listen,click,element}=require('./session-restart-loopback-required.cjs')
const {step}=require('./workbench-continuity-local-model.cjs')
const model='goal-fixture'
const enable='[data-goal-mode-enable]:enabled'
const pauseButton='[data-goal-mode-pause]:enabled'
const area='.goal-continuation-panel'
const limit='.goal-continuation-fields input[type=number]'
const localMarker='LOCAL_ONLY_413'
const marker='继续推进当前任务关联的目标'
const wait={timeout:18000,polling:120}
async function openPanel(page){
  for(const selector of ['.header-more > button','[data-header-action="execution"]']){
    await element(page,selector)
    await click(page,selector)
  }
  await element(page,'[data-goal-mode-summary]')
  if(!await page.$eval(area,e=>e.open))await click(page,'[data-goal-mode-summary]')
  await element(page,'[data-goal-mode-clear]')
}
async function create(page,browser,opts){
  const task=await page.evaluate(async({cwd,port,model,cutoff,objective='在对话中分轮核对资料。每次只报告一项进度。不调用工具。'})=>{
    const api=window.agentDesk
    if((await api.listProviders()).length||(await api.listSessions()).length||(await api.listRoutines()).length)throw Error('not isolated')
    const provider=await api.createProvider({name:'Local test',authMode:'none',engine:'openai',openaiProtocol:'chat',
      baseUrl:'http://127.0.0.1:'+port+'/v1',models:[model],advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:1500},
        modelProfiles:[{model,contextWindow:32768,pricing:{inputPerMillion:12,outputPerMillion:24,source:'user'}}]}})
    if(!provider.ready||provider.hasToken)throw Error('unexpected credentials')
    await api.updateSettings({notificationsEnabled:false,language:'zh',guiAutomationEnabled:false,defaultProviderId:provider.id,defaultModel:model})
    const workspace=await api.createProjectWorkspace({id:'continuation-lab',name:'交付核对'})
    const {goal,workItem}=await api.createProjectGoalTask({projectId:workspace.id,requestId:'goal-create',objective})
    const saved=await api.updateProjectGoal(goal.id,{budget:{amount:2.25,currency:'USD',billingDeadlineAt:cutoff}},{expectedRevision:goal.revision})
    if(saved.budget.billingDeadlineAt!==cutoff)throw Error('unexpected deadline')
    const meta=await api.createSession({cwd,model,providerId:provider.id,routingScope:'fixed',engine:'openai',taskStrategy:'plan',
      title:'交付核对',workspaceId:workspace.id,goalId:goal.id,workItemId:workItem.id,businessLineId:'studio'})
    return {id:meta.id,goal:goal.id,work:workItem.id,objective,workspace:workspace.id,cwd:meta.cwd}
  },opts)
  await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),wait,task.id)
  await page.evaluate(async({id,objective})=>{
    const api=window.agentDesk
    const {currentVersion}=await api.generateTaskPlan(id,{objective})
    await api.approveTaskPlan(id,{version:currentVersion.version,digest:currentVersion.digest})
    await api.setTaskStrategy(id,'execute')
    await api.openTaskWindow(id)
  },task)
  const other=await browser.waitForTarget(t=>t.type()==='page'&&t!==page.target()&&t.url().startsWith('file:'),{timeout:12000})
  const view=await other.page()
  await element(view,'[data-task-window-session] .composer-input')
  await openPanel(view)
  await element(view,enable)
  return {task,view}
}
async function snapshot(page,task){
  return page.evaluate(async({id,goal,work,workspace})=>{
    const api=window.agentDesk
    const session=(await api.listSessions()).find(s=>s.id===id)
    const plan=await api.getTaskPlan(id)
    const target=await api.getProjectGoal(goal)
    const {limitUsd,recordedSpentUsd,reservedCount,reservedUsd,uncertainCount,billingDeadlineAt}=await api.getTaskBudget(id)
    const list=(await api.listRoutines()).filter(r=>r.executionTarget?.sessionId===id&&r.goalContinuation)
    const [r]=list
    const runs=r?(await api.listRoutineRuns(r.id)).filter(i=>i.routineId===r.id):[]
    const cs=r?.goalContinuationState
    const events=(await api.getTranscript(id)).map(e=>e.event)
    return {same:session?.workItemId===work&&session?.goalId===goal&&session?.workspaceId===workspace&&
        (!r||(r.executionTarget.goalId===goal&&r.executionTarget.workItemId===work&&r.executionTarget.workspaceId===workspace)),
      plan:plan?.approvedVersion,samePlan:!!plan?.approvedDigest&&plan.approvedDigest===plan?.currentVersion?.digest,
      status:session?.status,goalStatus:target.status,limitUsd,recordedSpentUsd,reservedCount,reservedUsd,uncertainCount,billingDeadlineAt,
      count:list.length,enabled:r?.enabled,turns:cs?.turns,phase:cs?.status,generation:cs?.generation,max:r?.goalContinuation?.maxTurns,
      reason:cs?.reason?.slice(0,140),runError:r?.lastError?.slice(0,140),settled:!!cs?.resultRunId&&cs?.resultRunId===cs.reservedRunId,
      runs:runs.map(row=>({status:row.status,phase:row.heartbeat?.phase,linked:row.sessionId===id,observed:!!row.resultObservedAt})),
      tools:events.filter(e=>e.kind==='tool-start'||e.kind==='permission-request').length,
      privateTurns:events.filter(e=>e.kind==='turn-result'&&e.localOnly).length,answers:events.filter(e=>e.kind==='turn-result'&&!e.isError).length}
  },task)
}
async function scenario(key,folder){
  const row={key,stage:'boot',exits:[],posts:[],samples:{},unexpected:0,errors:[]}
  const pending=[]
  const handler=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization||req.headers['x-api-key']||row.posts.length>5){
      row.unexpected++
      return res.writeHead(400).end()
    }
    const parts=[]
    for await(const part of req)parts.push(part)
    const raw=Buffer.concat(parts).toString('utf8')
    const body=JSON.parse(raw)
    const idx=row.posts.length+1
    const auto=JSON.stringify(body.messages.findLast(m=>m.role==='user')).includes(marker)
    row.posts.push({at:row.stage,auto,leak:raw.includes(localMarker)||raw.includes('本轮未读取工作文件')})
    const reply=()=>{
      if(res.destroyed)return
      res.writeHead(200,{'content-type':'text/event-stream;charset=utf-8'})
      const send=(delta,finish_reason,usage)=>res.write('data: '+JSON.stringify({id:'goal-'+idx,object:'chat.completion.chunk',
        model,choices:[{index:0,delta,finish_reason}],usage})+'\n\n')
      send({role:'assistant',content:'核对完成，第 '+idx+' 项。'},null)
      send({},'stop',{prompt_tokens:500,completion_tokens:250,total_tokens:750})
      res.end('data: [DONE]\n\n')
    }
    if(auto&&row.stage==='reserve')pending.push(reply)
    else reply()
  })
  const port=await listen(handler)
  const env=profileEnvironment(fs.mkdtempSync(path.join(tmpdir(),'eg-goal-path-')),port)
  env.EG_SILENT_TEST='1'
  env.EG_DESK_RENDER='1'
  const cwd=path.join(env.USERPROFILE,'Documents')
  const cutoff=Date.now()+20*60*1000
  let task
  const watch=async(page,label,ready=()=>true,timeout=20000)=>{
    const until=Date.now()+timeout
    let s
    do{
      s=await snapshot(page,task)
      row.samples[label]=s
      if(ready(s)){
        assert(s.same&&s.limitUsd===2.25&&s.billingDeadlineAt===cutoff,'original goal, amount and deadline')
        assert.equal(s.tools,0)
        return s
      }
      await pause(200)
    }while(Date.now()<until)
    throw Error('no expected state: '+label)
  }
  const photo=async(page,name)=>{
    console.log(key,name,'capture')
    await page.screenshot({path:path.join(folder,key+'-'+name+'.png')})
  }
  const selectTurns=async(page,n)=>{
    await element(page,enable)
    const input=await page.$(limit)
    await input.focus()
    await page.keyboard.down('Control')
    await page.keyboard.press('a')
    await page.keyboard.up('Control')
    await page.keyboard.type(String(n))
    assert.equal(await input.evaluate(e=>e.value),String(n))
  }
  try{
    await withDesktop(env,row,async(browser,main)=>{
      const app=await create(main,browser,{cwd,port,cutoff,model})
      const page=app.view
      task=app.task
      page.on('pageerror',e=>row.errors.push(e.message.slice(0,120)))
      try{
        row.stage='plan'
        const before=await watch(page,'plan')
        assert.equal(before.count,0)
        assert.equal(before.recordedSpentUsd,0)
        assert.equal(before.plan,1)
        if(key==='decision'){
          row.stage='dispute'
          const first=await step(main,task.id,'发货数量有分歧。李提议 25 箱。陈提议 38 箱。必须等我选择。',0)
          assert(!first.error&&first.ended)
          const ask=await step(main,task.id,'只有确定后才写入 dispatch.txt，否则问我选择哪种。'+localMarker,1)
          assert(!ask.error&&ask.ended&&ask.answer.includes('38 箱'))
          assert.equal(row.posts.length,1)
          row.stage='local-ui'
          await page.waitForSelector('[data-local-review-status]', wait)
          row.localUI=await page.evaluate(()=>{
            const answer=document.querySelector('[data-local-review]')
            const footer=document.querySelector('[data-local-review-status]')
            return {request:!!document.querySelector('[data-local-request]'),label:answer?.querySelector('[role=note]')?.textContent,
              regen:!!answer?.querySelector('[data-message-action=regenerate]'),complete:!!footer?.querySelector('.task-process'),
              status:footer?.textContent,copy:!!answer?.querySelector('button')}
          })
          assert.deepEqual(row.localUI,{request:true,label:'仅本机核对',regen:false,complete:false,
            status:'本轮停在选择这一步，未执行操作',copy:true})
          row.stage='decision'
          await selectTurns(page,2)
          await click(page,enable)
          const paused=await watch(page,'decision',s=>s.count===1&&(!s.enabled||s.turns>0))
          assert.equal(paused.privateTurns,1)
          assert.equal(paused.turns,0,'must not reserve a turn for a local choice')
          assert.equal(paused.enabled,false,'waiting for user selection')
          assert.match(paused.reason,/分歧|选择/)
          assert.equal(row.posts.length,1)
          await page.waitForFunction((area,expected)=>{
            const panel=document.querySelector(area)
            return panel?.querySelector('[data-goal-mode-enable]:enabled') && panel.innerText.includes(expected)
          },wait,area,paused.reason)
          row.stopUI=await page.$eval(area,(el,msg)=>({shown:el.innerText.split(msg).length-1,alerts:el.querySelectorAll('[role=alert]').length}),paused.reason)
          await page.waitForSelector('[data-run-awaiting-choice]',wait)
          row.waitingDetails=await page.evaluate(()=>({label:document.querySelector('[data-run-awaiting-choice]').textContent,
            placeholder:document.querySelector('.composer-input').placeholder}))
          assert.match(row.waitingDetails.label,/等你选择/)
          assert.match(row.waitingDetails.placeholder,/写下你的选择/)
          await photo(page,'waiting')
          assert.deepEqual(row.stopUI,{shown:1,alerts:0})
          row.stage='chosen'
          const chosen=await step(main,task.id,'我选择第一项。只在对话里确认，不写入文件。',2)
          assert(!chosen.error&&chosen.ended)
          await page.waitForFunction(()=>!document.querySelector('[data-run-awaiting-choice]') &&
            !document.querySelector('.composer-input')?.placeholder?.includes('写下你的选择'),wait)
          assert.equal(row.posts.length,2)
        }
        row.stage='reserve'
        await selectTurns(page,2)
        await click(page,enable)
        const initial=await watch(page,'reserve',s=>s.turns===1&&s.reservedCount===1&&pending.length===1)
        assert.equal(initial.max,2)
        assert(initial.enabled&&initial.reservedUsd>0)
        pending.shift()()
        row.stage='first delivery'
        const first=await watch(page,'first',s=>s.settled&&s.status==='idle'&&s.reservedCount===0,36000)
        assert.equal(first.turns,1)
        assert(first.enabled&&first.runs.some(r=>r.status==='succeeded'&&r.linked))
        assert(Math.abs(first.recordedSpentUsd-row.posts.length*.012)<1e-9)
        row.stage='pause'
        await element(page,pauseButton)
        await click(page,pauseButton)
        const paused=await watch(page,'paused',s=>s.phase==='paused'&&!s.enabled)
        assert.equal(paused.turns,1)
        await element(page,enable)
        await photo(page,'paused')
        row.stage='resume'
        await click(page,enable)
        const end=await watch(page,'limited',s=>s.phase==='limited'&&s.turns===2&&!s.enabled&&s.settled,36000)
        assert(end.runs.filter(r=>r.status==='succeeded').length===2)
        assert.equal(end.reservedCount+end.uncertainCount,0)
        assert(Math.abs(end.recordedSpentUsd-row.posts.length*.012)<1e-9)
        assert.equal(row.posts.filter(p=>p.auto).length,2)
        assert(!row.posts.some(p=>p.leak))
        row.stage='exit'
        await element(page,'[data-goal-mode-clear]:enabled')
        await click(page,'[data-goal-mode-clear]')
        await element(page,'[data-goal-mode-clear-confirm]:enabled')
        await click(page,'[data-goal-mode-clear-confirm]')
        const exit=await watch(page,'exited',s=>s.phase==='exited'&&!s.enabled)
        assert.equal(exit.turns,2)
        assert.equal(exit.recordedSpentUsd,end.recordedSpentUsd)
        await photo(page,'exited')
      }catch(error){
        row.samples.failed=await snapshot(page,task).catch(()=>null)
        row.alerts=await page.$$eval(area+' [role=alert]',els=>els.map(e=>e.textContent.slice(0,180))).catch(()=>[])
        await photo(page,'failed').catch(()=>{})
        throw error
      }
    },__filename)
    row.stage='restart'
    const prior=row.posts.length
    await withDesktop(env,row,async(_browser,page)=>{
      const card='[data-session-id="'+task.id+'"] .session-card-open'
      await element(page,card);await click(page,card);await element(page,'.composer-input')
      await openPanel(page)
      const reopened=await watch(page,'restored',s=>s.phase==='exited'&&!s.enabled)
      assert.equal(reopened.turns,2)
      assert.equal(reopened.max,2)
      assert.equal(reopened.recordedSpentUsd,row.samples.exited.recordedSpentUsd)
      assert.equal(reopened.answers,row.samples.exited.answers)
      assert.equal(row.posts.length,prior)
      assert.equal(reopened.plan,1)
      await photo(page,'restored')
    },__filename)
    assert.deepEqual(row.exits,[0,0])
    assert.equal(row.unexpected,0)
    assert.deepEqual(row.errors,[])
    row.stage='passed'
  }catch(e){
    row.failure=String(e.message).replaceAll(cwd,'<fixture>').slice(0,230)
    row.frame=e.stack.split('\n').find(s=>s.includes('goal-execution-loopback-required.cjs'))?.split(/[\\/]/).at(-1)
    process.exitCode=1
  }finally{
    delete row.windows
    for(const reply of pending)reply()
    handler.closeAllConnections()
    await new Promise(resolve=>handler.close(resolve))
  }
  return row
}
async function main(){
  const folder=path.resolve(process.argv[2]||path.join('test-results','goal-execution',new Date().toISOString().replaceAll(':','-')))
  assert(!fs.existsSync(folder),'Use a fresh evidence directory')
  fs.mkdirSync(folder,{recursive:true})
  const list=[]
  for(const key of process.argv.length>3?process.argv.slice(3):['journey','decision']){
    assert(['journey','decision'].includes(key))
    const row=await scenario(key,folder)
    list.push(row)
    fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(list,null,2)+'\n')
    console.log(key,row.stage,row.failure??'',row.alerts??'')
  }
  console.log(JSON.stringify({passed:list.filter(r=>r.stage==='passed').length,total:list.length}))
}
module.exports={create,snapshot,openPanel,enable,pauseButton,model,marker,area}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
