'use strict'
// Exercise real goal bindings and UI decisions against a loopback provider.
// Every scenario gets a fresh app profile. Provider usage is entirely synthetic.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {tmpdir}=require('node:os')
const {createServer}=require('node:http')
const {setTimeout:delay}=require('node:timers/promises')
const {profileEnvironment,withDesktop,desktop,listen,click,element}=require('./session-restart-loopback-required.cjs')
const {create,snapshot,enable,model,marker,area}=require('./goal-execution-loopback-required.cjs')
const {step}=require('./workbench-continuity-local-model.cjs')
const wait={timeout:16000,polling:100}
const deadline='[data-goal-mode-deadline]'
const exitMode='[data-goal-mode-clear]:enabled'
const exitConfirm='[data-goal-mode-clear-confirm]:enabled'

async function change(page,selector,value){
  await page.$eval(selector,(input,next)=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,next)
    input.dispatchEvent(new Event('input',{bubbles:true}))
    input.dispatchEvent(new Event('change',{bubbles:true}))
  },value)
  await page.waitForFunction((sel,text)=>document.querySelector(sel)?.value===text,wait,selector,value)
}
async function press(page,selector){
  await element(page,selector)
  await click(page,selector)
}
async function exit(page){
  await press(page,exitMode)
  await press(page,exitConfirm)
}
async function appScenario(key,folder){
  const row={key,stage:'open',posts:[],exits:[],unexpected:0,samples:{},errors:[]}
  const handler=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization||req.headers['x-api-key']||row.posts.length>3){
      row.unexpected++
      return res.writeHead(400).end()
    }
    const parts=[]
    for await(const part of req)parts.push(part)
    const body=JSON.parse(Buffer.concat(parts).toString('utf8'))
    const auto=JSON.stringify(body.messages.findLast(m=>m.role==='user')).includes(marker)
    row.posts.push({stage:row.stage,auto})
    if(key==='missingUsage' && auto){
      res.writeHead(200,{'content-type':'text/event-stream'})
      res.write('data: '+JSON.stringify({id:'missing',object:'chat.completion.chunk',model,choices:[{index:0,delta:{role:'assistant',content:'Incomplete result'},finish_reason:null}]})+'\n\n')
      await delay(100)
      res.destroy()
      return
    }
    res.writeHead(200,{'content-type':'text/event-stream;charset=utf-8'})
    const send=(delta,finish_reason,usage)=>res.write('data: '+JSON.stringify({id:'s'+row.posts.length,object:'chat.completion.chunk',
      model,choices:[{index:0,delta,finish_reason}],usage})+'\n\n')
    send({role:'assistant',content:'汇总了 2 项，未执行额外操作。'},null)
    send({},'stop',{prompt_tokens:500,completion_tokens:250,total_tokens:750})
    res.end('data: [DONE]\n\n')
  })
  const port=await listen(handler)
  const env=profileEnvironment(fs.mkdtempSync(path.join(tmpdir(),'eg-goal-edge-')),port)
  env.EG_SILENT_TEST='1'
  env.EG_DESK_RENDER='1'
  const cwd=path.join(env.USERPROFILE,'Documents')
  const cutoff=Date.now()+60*60*1000
  let task
  const observe=async(page,stage,ready=()=>true,timeout=21000)=>{
    const until=Date.now()+timeout
    let s
    do{
      s=await snapshot(page,task)
      row.samples[stage]=s
      if(ready(s)){
        assert(s.same&&s.plan===1&&s.samePlan,'original session and approval')
        assert.equal(s.tools,0)
        return s
      }
      await delay(200)
    }while(Date.now()<until)
    throw Error('did not reach '+stage)
  }
  const photo=(page,stage)=>page.screenshot({path:path.join(folder,key+'-'+stage+'.png')})
  try{
    await withDesktop(env,row,async(browser,main)=>{
      const built=await create(main,browser,{cwd,port,model,cutoff})
      task=built.task
      const page=built.view
      page.on('pageerror',error=>row.errors.push(error.message.slice(0,120)))
      try{
        const first=await observe(page,'start')
        assert.equal(first.count+first.reservedCount+first.recordedSpentUsd,0)
        row.stage=key
        if(key==='unbound'){
          const id=await main.evaluate(async({cwd,model})=>{
            const api=window.agentDesk
            const m=await api.createSession({cwd,engine:'openai',providerId:(await api.listProviders())[0].id,model,
              routingScope:'fixed',unassigned:true,title:'未绑定任务',taskStrategy:'execute'})
            if(m.goalId||m.workItemId)throw Error('unexpected binding')
            await api.openTaskWindow(m.id)
            return m.id
          },{cwd,model})
          const target=await browser.waitForTarget(t=>t.type()==='page'&&t!==page.target()&&t!==main.target()&&t.url().startsWith('file:'),{timeout:14000})
          const view=await target.page()
          await element(view,'[data-task-window-session] .composer-input')
          await press(view,'.header-more > button')
          await press(view,'[data-header-action="execution"]')
          await element(view,'[data-goal-mode-unbound]')
          assert.match(await view.$eval('[data-goal-mode-unbound]',el=>el.innerText),/未绑定项目目标/)
          assert.equal(await view.$('[data-goal-mode-enable]'),null)
          assert(await main.evaluate(async id=>(await window.agentDesk.listSessions()).some(m=>m.id===id&&!m.goalId),id))
          await photo(view,'note')
        }else if(key==='expired'||key==='invalid'){
          const input=area+' .goal-continuation-fields label:nth-child(2) input'
          await change(page,key==='invalid'?input:deadline,key==='invalid'?'-12':'2001-01-01T01:05')
          await press(page,enable)
          await page.waitForFunction(sel=>!!document.querySelector(sel+' [role=alert]'),wait,area)
          const message=await page.$eval(area+' [role=alert]',e=>e.textContent)
          assert.match(message,key==='expired'?/截止时间已过/:/非负金额/)
          row.message=message
          const held=await observe(page,'held')
          assert(held.limitUsd===2.25&&held.billingDeadlineAt===cutoff&&!held.count&&!held.reservedCount)
          await photo(page,'held')
        }else if(key==='approval'||key==='blocked'){
          row.transition=await main.evaluate(async({task,status})=>{
            const api=window.agentDesk
            let g=await api.getProjectGoal(task.goal)
            const move=async next=>{g=await api.transitionProjectGoal(g.id,next,{expectedRevision:g.revision})}
            if(g.status==='draft')await move('planned')
            if(g.status==='planned')await move('running')
            await move(status)
            return g.status
          },{task,status:key==='approval'?'waiting_approval':'blocked'})
          await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
          await page.waitForSelector('[data-goal-status="'+row.transition+'"]',wait)
          if(key==='approval'){
            await element(page,'[data-goal-waiting-approval]')
            await press(page,enable)
            const held=await observe(page,'held',s=>s.phase==='waiting'&&s.runs.length>0)
            assert(held.enabled&&held.turns===0&&held.reservedCount===0&&held.runs.every(r=>r.phase==='queued'))
            assert.match(held.reason,/等待原任务审批/)
            await photo(page,'waiting')
            await exit(page)
            const left=await observe(page,'exited',s=>s.phase==='exited'&&!s.enabled)
            assert(!left.turns&&left.runs.every(r=>r.status==='failed'))
            await main.evaluate(async id=>{
              const g=await window.agentDesk.getProjectGoal(id)
              await window.agentDesk.transitionProjectGoal(g.id,'running',{expectedRevision:g.revision})
            },task.goal)
          }else{
            await page.waitForSelector('[data-goal-mode-enable]:disabled',wait)
            await element(page,'[data-goal-terminal]')
            await photo(page,'blocked')
            const held=await observe(page,'held')
            assert(!held.count&&held.goalStatus==='blocked'&&!held.reservedCount)
          }
        }else if(key==='spent'){
          const firstTurn=await step(main,task.id,'请用一句话汇总，不调用工具。',0)
          assert(firstTurn.ended&&!firstTurn.error)
          const charged=await observe(page,'charged',s=>s.recordedSpentUsd>0&&s.status==='idle'&&s.reservedCount===0)
          assert(Math.abs(charged.recordedSpentUsd-.012)<1e-9)
          await change(page,area+' .goal-continuation-fields label:nth-child(2) input','0.012')
          await press(page,enable)
          await page.waitForSelector(area+' [role=alert]',wait)
          row.message=await page.$eval(area+' [role=alert]',e=>e.textContent)
          assert.match(row.message,/预算已用完/)
          const held=await observe(page,'held')
          assert(held.limitUsd===.012&&!held.count&&!held.reservedCount&&held.billingDeadlineAt===cutoff)
          await photo(page,'held')
        }else if(key==='repeated'){
          await press(page,enable)
          const running=await observe(page,'running',s=>s.turns===1&&s.settled&&s.status==='idle')
          assert(running.enabled&&running.max===5)
          // A user-initiated pause/resume explicitly resets the stalled counter.
          // Trigger the next occurrence of the same unchanged routine instead.
          await page.evaluate(async id=>{
            const api=window.agentDesk
            const active=(await api.listRoutines()).find(r=>r.executionTarget?.sessionId===id&&r.enabled)
            if(!active)throw Error('Missing active goal')
            await api.runRoutineNow(active.id)
          },task.id)
          const held=await observe(page,'held',s=>s.phase==='stalled'&&!s.enabled&&s.settled)
          assert(held.turns===2&&held.reservedCount===0&&held.runs.length===2)
          assert.match(held.reason,/相同结果/)
          await photo(page,'stalled')
        }else if(key==='missingUsage'){
          await press(page,enable)
          const held=await observe(page,'held',s=>s.turns===1&&(!s.enabled||s.runs.some(r=>r.phase==='needs_reconciliation')),36000)
          assert(held.uncertainCount>0,'missing usage must remain visible')
          assert(!held.enabled)
          await photo(page,'uncertain')
        }else throw Error('unrecognized test')
        const end=await observe(page,'end')
        assert(!end.enabled)
        assert.equal(row.posts.length,({spent:1,repeated:2,missingUsage:1})[key]??0)
        assert.equal(row.posts.filter(p=>p.auto).length,({repeated:2,missingUsage:1})[key]??0)
      }catch(error){
        row.samples.failed=await snapshot(page,task).catch(()=>null)
        await photo(page,'failure').catch(()=>{})
        throw error
      }
    },__filename)
    const before=row.posts.length
    row.stage='restart'
    await withDesktop(env,row,async(_browser,page)=>{
      const available=await page.evaluate(async id=>{
        const api=window.agentDesk
        return {open:(await api.listSessions()).some(s=>s.id===id),
          history:(await api.listHistory()).some(item=>item.id===id&&!!item.sdkSessionId)}
      },task.id)
      row.restartSource=available
      if(!available.open){
        assert(available.history,'session must remain available')
        row.stage='open-history'
        await press(page,'[data-session-id="'+task.id+'"] .session-card-open')
      }
      await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status!=='starting'),wait,task.id)
      const restored=await observe(page,'restored')
      for(const k of ['count','turns','enabled','recordedSpentUsd','limitUsd','billingDeadlineAt','plan','answers','uncertainCount'])assert.equal(restored[k],row.samples.end[k],k)
      assert.equal(row.posts.length,before)
    },__filename)
    assert.equal(row.unexpected,0)
    assert.deepEqual(row.exits,[0,0])
    assert.deepEqual(row.errors,[])
    row.stage='passed'
  }catch(e){
    row.failure=String(e.message).replaceAll(cwd,'<fixture>').slice(0,225)
    row.frame=String(e.stack).split('\n').find(s=>s.includes('goal-limits-loopback-required.cjs'))?.split(/[\\/]/).at(-1)
    process.exitCode=1
  }finally{
    delete row.windows
    handler.closeAllConnections()
    await new Promise(resolve=>handler.close(resolve))
  }
  return row
}
async function main(){
  const folder=path.resolve(process.argv[2]||path.join('test-results','goal-limits',new Date().toISOString().replaceAll(':','-')))
  assert(!fs.existsSync(folder),'Use a fresh evidence directory')
  fs.mkdirSync(folder,{recursive:true})
  const list=[]
  const keys=['unbound','expired','invalid','approval','blocked','spent','repeated','missingUsage']
  for(const key of process.argv.length>3?process.argv.slice(3):keys){
    assert(keys.includes(key))
    const row=await appScenario(key,folder)
    list.push(row)
    fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(list,null,2)+'\n')
    console.log(key,row.stage,row.failure??'')
  }
  console.log(JSON.stringify({passed:list.filter(r=>r.stage==='passed').length,total:list.length}))
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
