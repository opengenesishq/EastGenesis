'use strict'
// Run in an isolated build with a fresh profile. No installed app, invoice or external endpoint.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), assert=require('node:assert/strict')
const {createHash}=require('node:crypto'),{createServer}=require('node:http'),{setTimeout:pause}=require('node:timers/promises')
const {profileEnvironment,withDesktop,listen}=require('./scripts/session-restart-loopback-required.cjs')
const sha=name=>createHash('sha256').update(fs.readFileSync(name)).digest('hex')
const models=['audit-red','audit-blue'],cap=2.25,objective='独立核对甲和乙，两项都成功后才总结。只回复文字，不调用工具。'
const draft={objective,steps:['front','back','check'].map((id,i)=>({
  id,title:['核对甲','核对乙','复核两份'][i],description:['NOTE-711','NOTE-712','NOTE-713'][i]+' 只回复文字，不使用工具。',
  executionRole:['frontend','backend','qa'][i],dependsOn:i===2?['front','back']:[],expectedArtifacts:['核对记录'+i]
 })),expectedArtifacts:['两份记录及复核结果'],acceptanceCriteria:['两份记录必须都已核对'],dataEgress:['隔离本机回环'],riskLevel:'low'}
const row={manifest:sha(fs.existsSync('candidate.json')?'candidate.json':'manifest.json'),main:sha('out/main/index.js'),probe:sha(__filename),cap,models,
  exits:[],calls:[],bad:0,samples:{},checks:[],stage:'init'}
const check=(ok,msg)=>{assert(ok,msg);row.checks.push(msg)}
const server=createServer(async(req,res)=>{
 try{
  assert(req.socket.remoteAddress==='127.0.0.1'&&!req.headers.authorization&&!req.headers['x-api-key'])
  if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:models.map(id=>({id}))}))
  assert(req.method==='POST'&&req.url==='/v1/chat/completions'&&row.calls.length<15)
  const parts=[];for await(const part of req)parts.push(part)
  const {messages,model}=JSON.parse(Buffer.concat(parts).toString('utf8'))
  assert(models.includes(model))
  const prompt=JSON.stringify(messages.findLast(m=>m.role==='user'))
  const tag=['PEER-707','PEER-706','PEER-705','PEER-701','PEER-702','PEER-703','PEER-704','DAG 编排完成','NOTE-711','NOTE-712','NOTE-713'].find(t=>prompt.includes(t))??'other'
  const n=row.calls.length+1,call={n,tag,model,stage:row.stage,at:Date.now()}
  row.calls.push(call)
  res.on('close',()=>{call.end=Date.now();call.closedEarly=!res.writableFinished})
  res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-store'})
  const send=(delta,finish_reason,usage)=>res.write('data: '+JSON.stringify({id:'event-'+n,object:'chat.completion.chunk',model,choices:[{index:0,delta,finish_reason}],usage})+'\n\n')
  if(row.stage!=='reapproved'&&(tag==='NOTE-711'||tag==='NOTE-712')){
    send({role:'assistant',content:'正在核对。'},null)
    if(tag==='NOTE-711')send({},null,{prompt_tokens:200,completion_tokens:50,total_tokens:250})
    return
  }
  send({role:'assistant',content:'本机核对完成。'},null)
  send({},'stop',{prompt_tokens:500,completion_tokens:250,total_tokens:750})
  res.end('data: [DONE]\n\n')
 }catch(e){row.bad++;res.writeHead(400).end()}
})
async function create(page,port,cwd){
 const task=await page.evaluate(async({models,cap,objective,port,cwd})=>{
  const api=window.agentDesk
  if((await api.listSessions()).length||(await api.listProviders()).length)throw Error('fresh profile required')
  const p=await api.createProvider({name:'Loopback',authMode:'none',engine:'openai',openaiProtocol:'chat',
    baseUrl:'http://127.0.0.1:'+port+'/v1',models,advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:900},modelProfiles:models.map((model,i)=>({
      model,contextWindow:65536,capabilities:['text','tools'],pricing:{currency:'USD',source:'user',inputPerMillion:2+2*i,outputPerMillion:4+4*i}
    }))}})
  if(!p.ready||p.hasToken)throw Error('No credentials expected')
  await api.updateSettings({language:'zh',defaultProviderId:p.id,defaultModel:models[0],failoverEnabled:false,guiAutomationEnabled:false,
    notificationsEnabled:false,permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'})
  const proj=await api.createProjectWorkspace({id:'team-budget',name:'本机预算核对'})
  const {goal,workItem}=await api.createProjectGoalTask({projectId:proj.id,requestId:'initial',objective})
  const cutoff=Date.now()+1800000
  await api.updateProjectGoal(goal.id,{budget:{currency:'USD',amount:cap,billingDeadlineAt:cutoff}},{expectedRevision:goal.revision})
  const other=await api.createProjectWorkItem({projectId:proj.id,goalId:goal.id,title:'核对照组',businessLineId:'studio',type:'custom',status:'ready',
    description:'独立核对预算，不调用工具。',acceptanceSpec:goal.acceptance})
  const make=(id,title,taskStrategy)=>api.createSession({cwd,model:models[0],providerId:p.id,routingScope:'fixed',engine:'openai',taskStrategy,
   title,workspaceId:proj.id,goalId:goal.id,workItemId:id,businessLineId:'studio'})
  const parent=await make(workItem.id,'并行甲乙','plan'),peer=await make(other.id,'对照核对','view')
  return {parent:parent.id,peer:peer.id,goal:goal.id,cutoff}
 },{models,cap,objective,port,cwd})
 await page.waitForFunction(async ids=>{const list=await window.agentDesk.listSessions();return ids.every(id=>list.some(s=>s.id===id&&s.status==='idle'))},
  {timeout:20000,polling:160},[task.parent,task.peer])
 return task
}
async function snapshot(page,task){
 const result=await page.evaluate(async({parent,peer,goal,cutoff})=>{
  const api=window.agentDesk,all=await api.listSessions()
  const budget=async id=>{
   const b=await api.getTaskBudget(id)
   return {bound:b.goal?.id===goal,cutoff:b.billingDeadlineAt===cutoff,cap:b.limitUsd,spent:b.recordedSpentUsd,reserved:b.reservedCount,
    held:b.reservedUsd,unknown:b.uncertainCount,uncertain:b.uncertainHeldUsd,state:b.remainingState,remaining:b.remainingUsd}
  }
  const one=async id=>{
   const meta=all.find(m=>m.id===id)
   if(!meta)return {missing:true}
   const events=(await api.getTranscript(id)).map(r=>r.event)
   const turns=events.filter(e=>e.kind==='turn-result')
   const latest=turns.at(-1),dag=events.findLast(e=>e.kind==='task-dag-update')?.execution
   return {model:meta.model,status:meta.status,goal:meta.goalId===goal,turns:turns.length,tools:events.filter(e=>e.kind==='tool-start').length,
    error:(meta.lastError||(latest?.isError&&latest?.resultText)||'').slice(0,160),plan:dag?.tasks.map(t=>t.status),dag:dag?.status,b:await budget(id)}
  }
  const children=[]
  for(const child of all.filter(s=>s.parentSessionId===parent))children.push({step:child.childTaskId,...await one(child.id)})
  return {parent:await one(parent),peer:await one(peer),children}
 },task)
 const file=path.join(task.root,'request-budget-reservations.json')
 const ledger=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{reservations:[],sessions:[]}
 result.charges=ledger.reservations.map(r=>({model:r.model,status:r.status,estimated:r.estimatedUsd,actual:r.actualUsd,observed:r.observedUsd,
   scoped:!!r.taskOwnerDigest,groups:ledger.sessions.find(s=>s.key===r.sessionKey)?.aggregateBudgetIds?.map(s=>createHash('sha256').update(s).digest('hex').slice(0,12))}))
 result.posts=row.calls.length
 return result
}
async function watch(page,task,label,ready,timeout=22000){
 const stop=Date.now()+timeout
 do{
  const s=row.samples[label]=await snapshot(page,task)
  if(ready(s))return s
  await pause(280)
 }while(Date.now()<stop)
 throw Error('Timeout at '+label)
}
const send=(page,id,text)=>page.evaluate(async({id,text})=>{
 try{const accepted=await window.agentDesk.sendMessage(id,'只回复核对完成，不调用工具。'+text);return {accepted}}
 catch(e){return {accepted:false,error:e.message.slice(0,180)}}
},{id,text})
const change=(page,id,model)=>page.evaluate(async({id,model})=>{await window.agentDesk.setModel(id,model)},{id,model})
const tryChange=async(page,id,model)=>{try{await change(page,id,model);return {changed:true}}catch(e){return {changed:false,error:e.message.slice(0,220)}}}

async function viaComposer(browser,page,id,tag) {
  const {element,click}=require('./scripts/session-restart-loopback-required.cjs')
  await page.evaluate(id=>window.agentDesk.openTaskWindow(id),id)
  const task=await browser.waitForTarget(t=>t.type()==='page'&&t!==page.target()&&t.url().startsWith('file:'),{timeout:30000})
  const view=await task.page()
  await element(view,'[data-task-window-session="'+id+'"] .composer-input')
  const draft='请继续核对。'+tag
  const initial=await view.$eval('.composer-input',el=>el.value)
  await view.type('.composer-input',draft)
  const submitted=await view.$eval('.composer-input',el=>el.value)
  const button='.composer [data-composer-action="send"]:not(:disabled)'
  await element(view,button)
  await click(view,button)
  await view.waitForFunction(async id=>{
    const meta=(await window.agentDesk.listSessions()).find(s=>s.id===id)
    return !!meta?.lastError||document.body.innerText.includes('消息未发送。')
  },{polling:100,timeout:13000},id).catch(()=>{})
  await pause(950)
  return view.evaluate(({draft,tag,initial,submitted})=>{
    const body=document.body.innerText, text=document.querySelector('.composer-input')?.value
    return {draft:text===submitted&&text.includes(tag),current:text.includes(draft),retained:initial.includes('PEER-704')&&text.includes('PEER-704'),empty:text==='',inChat:document.querySelector('.chat-scroll')?.innerText.includes(tag)??false,
     visible:body.split('\n').filter(s=>/待核对|待对账|费用|未发送|持久化|不能发送|未被执行|pristine|拒绝|模型路由|已保留/.test(s)).map(s=>s.slice(0,180)).slice(-7),
     controls:[...document.querySelectorAll('[role=alert]')].map(n=>n.innerText.slice(0,180)).slice(-3)}
  },{draft,tag,initial,submitted})
}

async function afterSettlement(page,task) {
 const state=await snapshot(page,task)
 row.samples.after=state
 const stepCharges=await page.evaluate(async({parent})=>{
   const api=window.agentDesk
   const children=(await api.listSessions()).filter(s=>s.parentSessionId===parent)
   const charges=[]
   for(const child of children){
     const c=await api.listTaskCharges(child.id)
     charges.push({step:child.childTaskId,pending:c.pending,reviewed:c.reviewed})
   }
   return charges
 },task)
 row.chargeLists=stepCharges
}

async function main(){
 const port=await listen(server),env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-sibling-')),port)
 env.EG_SILENT_TEST='1'
 let task
 try{
  await withDesktop(env,row,async(browser,page)=>{
   row.stage='create'
   task=await create(page,port,path.join(env.USERPROFILE,'Documents'));task.root=env.CAOGEN_USER_DATA_DIR
   row.stage='baseline'
   row.emptyBefore=await tryChange(page,task.peer,'')
   row.first=await send(page,task.peer,'PEER-701')
   await watch(page,task,'first',s=>s.peer.status==='idle'&&s.peer.turns===1)
   row.stage='switch'
   await change(page,task.peer,models[1])
   row.second=await send(page,task.peer,'PEER-702')
   await watch(page,task,'second',s=>s.peer.status==='idle'&&s.peer.turns===2)
   row.stage='dispatch'
   await page.evaluate(async({parent,draft})=>{
    const api=window.agentDesk
    const {currentVersion:{digest,version}}=await api.createTaskPlanVersion(parent,draft)
    await api.approveTaskPlan(parent,{digest,version})
    await api.dispatchApprovedTaskPlan(parent,{digest,version})
   },{parent:task.parent,draft})
   await watch(page,task,'parallel',s=>s.children.length===2&&row.calls.filter(c=>c.tag.startsWith('NOTE')).length===2)
   row.stage='active-switch'
   await change(page,task.peer,models[0])
   row.during=await send(page,task.peer,'PEER-705')
   await watch(page,task,'bothHeld',s=>s.peer.status==='idle'&&s.peer.turns===3)
   await pause(450)
   row.stage='interrupt'
   row.interrupt=await page.evaluate(async parent=>{
    const api=window.agentDesk,children=(await api.listSessions()).filter(m=>m.parentSessionId===parent)
    return Promise.all(children.map(async c=>{
     try{await api.interrupt(c.id);return {step:c.childTaskId,returned:true}}catch(e){return {step:c.childTaskId,returned:false,error:e.message.slice(0,160)}}
    }))
   },task.parent)
   await watch(page,task,'interrupted',s=>s.charges.filter(r=>r.status==='unknown').length===2,12000)
   row.stage='switch-back'
   row.emptyDuring=await tryChange(page,task.peer,'')
   row.missingDuring=await page.evaluate(async id=>{try{await window.agentDesk.setRoutingControl(id,{kind:'locked',target:{providerId:'offline-test-missing',model:'audit-blue'}});return 'accepted'}catch(e){return e.message.slice(0,240)}},task.peer)
   row.attempt=await tryChange(page,task.peer,models[1])
   row.third=await viaComposer(browser,page,task.peer,'PEER-703')
   await watch(page,task,'after',s=>s.parent.dag==='failed'&&s.parent.status!=='running',100000)
   await afterSettlement(page,task)
  })
  row.stage='restart'
  await withDesktop(env,row,async(browser,page)=>{
   await watch(page,task,'restored',s=>s.parent.b?.unknown===2)
   row.history=await page.evaluate(async id=>{const api=window.agentDesk;return {listed:(await api.listHistory()).some(s=>s.id===id),active:(await api.listSessions()).some(s=>s.id===id)}},task.peer)
   row.archived=await page.evaluate(async parent=>{
    const api=window.agentDesk,all=await api.listSessions(),h=await api.listHistory()
    return h.filter(s=>s.parentSessionId===parent).map(s=>({step:s.childTaskId,alive:all.some(c=>c.id===s.id),title:s.title.slice(0,36),goal:!!s.goalId,work:!!s.workItemId,created:!!s.createdAt,status:s.status}))
   },task.parent)
   row.retry=await tryChange(page,task.parent,models[1])
   row.fourth=await viaComposer(browser,page,task.parent,'PEER-704')
   await pause(2300)
   row.samples.final=await snapshot(page,task)
  })

  row.stage='late-receipt'
  require('tsx/cjs')
  const storage=require('./src/main/budget/request-budget-store.ts')
  // Only synthetic entries in a fresh disposable profile, with Electron stopped.
  assert(task.root.startsWith(os.tmpdir())&&path.basename(task.root)==='CAOGEN_USER_DATA_DIR')
  const read=()=>storage.readBudgetDocument(task.root).reservations
  const pending=read().filter(c=>c.status==='unknown')
  assert.equal(pending.length,2)
  const apply=(c,amount)=>storage.settleRequestBudget({rootDir:task.root,id:c.id,status:'settled',actualUsd:amount})
  row.late=[]
  for(let n=0;n<2;n++){
   const c=pending[n],amount=n===0?.011:.013
   apply(c,amount);apply(c,amount)
   assert.throws(()=>apply(c,amount+.0001))
   const items=read()
   row.late.push({pending:items.filter(t=>t.status==='unknown').length,
    charged:items.reduce((sum,t)=>sum+(t.actualUsd??0),0),count:items.length})
  }
  row.stage='after-receipts'
  await withDesktop(env,row,async(browser,page)=>{
   const restored=await watch(page,task,'paidRestart',s=>s.parent.b?.unknown===0&&s.peer.status==='idle')
   assert.equal(restored.peer.b.state,'available')
   assert.equal(restored.posts,5)
   row.manualModel=await tryChange(page,task.peer,models[1])
   assert(row.manualModel.changed)
   row.manual=await send(page,task.peer,'PEER-706')
   assert(row.manual.accepted)
   await watch(page,task,'activated',s=>s.peer.turns===4&&s.peer.status==='idle')
   row.stage='reapproved'
   row.renew=await page.evaluate(async({parent,draft})=>{
    const api=window.agentDesk,events=[]
    const test=async (name,act)=>{try{const r=await act();events.push({name,ok:true,value:r?{reused:r.reused,status:r.status,version:r.currentVersion?.version,approval:r.approvalStatus}:undefined});return r}
      catch(e){events.push({name,ok:false,error:e.message.slice(0,240)})}}
    const old=(await test('state',()=>api.getTaskPlan(parent)))?.currentVersion
    await test('planning',()=>api.setTaskStrategy(parent,'plan'))
    const next=(await test('draft',()=>api.createTaskPlanVersion(parent,{...draft,changeReason:'两项均被中断，逐笔核对后由操作者再审新计划。',steps:draft.steps.map((s,i)=>({...s,description:s.description+' 此次逐项复核。'}))})))?.currentVersion
    if(!next||next.version===old?.version)return events
    const arg={version:next.version,digest:next.digest}
    const unexpected=await test('before-approval',()=>api.dispatchApprovedTaskPlan(parent,arg))
    if(unexpected)return events
    if(old)await test('old-approval',()=>api.dispatchApprovedTaskPlan(parent,{version:old.version,digest:old.digest}))
    await test('approve',()=>api.approveTaskPlan(parent,arg))
    await test('dispatch',()=>api.dispatchApprovedTaskPlan(parent,arg))
    return events
   },{parent:task.parent,draft})
   if(row.renew.find(t=>t.name==='dispatch'&&t.ok))await watch(page,task,'reapproved',s=>s.parent.dag!=='running'&&s.posts>=8,70000).catch(()=>{})
   await pause(2100)
   await pause(600)
   row.samples.last=await snapshot(page,task)
  })

  row.stage='recorded'
 }catch(e){row.error=e.message.slice(0,240);process.exitCode=1}
 finally{
  server.closeAllConnections();server.close()
  fs.writeFileSync(process.argv[2],JSON.stringify(row,null,2)+'\n',{flag:'wx'})
  console.log(row.stage,row.error??'',row.exits,row.calls.map(c=>c.tag),Object.keys(row.samples))
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})

