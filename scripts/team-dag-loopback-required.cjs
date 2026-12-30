'use strict'
// Exercise canonical plan dispatch, overlapping child requests and local proofs.
// Real Electron IPC, synthetic loopback model protocol, temporary local project.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const {createServer}=require('node:http')
const {setTimeout:pause}=require('node:timers/promises')
const {profileEnvironment,withDesktop,listen,element,click}=require('./session-restart-loopback-required.cjs')
const {respond}=require('./workbench-followup-loopback-required.cjs')
const model='team-offline'
const hash=data=>crypto.createHash('sha256').update(data).digest('hex')
const names=['panel.js','service.js']
const roles=['frontend','backend','qa']
const tags=['TASK-FRONT-11','TASK-BACK-12','TASK-CHECK-13']
const old=['  return n > 5','  return n < 10']
const fixed=['  return n >= 5','  return n <= 10']
const code=(i,after=false)=>['module.exports = function (n) {',after?fixed[i]:old[i],'}',''].join('\n')
const objective='对齐前端和后端的边界条件。两项都成功后才核验，不合并不发布。'
const steps=[
  {id:'front',title:'更新前端',executionRole:'frontend',description:tags[0]+' 读取 panel.js，修复比较条件，包含阈值 5，只改 return 行并读回。',dependsOn:[],expectedArtifacts:[names[0]]},
  {id:'back',title:'更新后端',executionRole:'backend',description:tags[1]+' 读取 service.js，修复比较条件，包含阈值 10，只改 return 行并读回。',dependsOn:[],expectedArtifacts:[names[1]]},
  {id:'verify',title:'核验前后端',executionRole:'qa',description:tags[2]+' 核对上游记录和 panel.js、service.js 的实际条件。只读，不修改文件。',dependsOn:['front','back'],expectedArtifacts:['边界核验记录']}
]
const draft={objective,steps,expectedArtifacts:['代码变更和核验记录'],dataEgress:['隔离本机协议回环'],riskLevel:'low',
  acceptanceCriteria:['前端和后端均已成功','验证不得早于两个上游成功','不对外合并或发布']}
async function create(page,cwd,port) {
  const task=await page.evaluate(async({cwd,port,model,names,objective})=>{
    const api=window.agentDesk
    if((await api.listProviders()).length||(await api.listSessions()).length)throw Error('Not a fresh profile')
    const provider=await api.createProvider({name:'Local team',baseUrl:'http://127.0.0.1:'+port+'/v1',authMode:'none',engine:'openai',
      openaiProtocol:'chat',models:[model],advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:900},modelProfiles:[{model,contextWindow:32768,capabilities:['text','tools']}]}})
    if(!provider.ready||provider.hasToken)throw Error('Provider unavailable')
    const permissionRules=names.map((pathPattern,i)=>({id:'owned-'+i,enabled:true,effect:'allow',toolPattern:'search_replace',pathPattern,
      commandPattern:'',networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',mcpToolPattern:'',mcpArgumentPointer:'',
      mcpArgumentPattern:'',requirePostcondition:false,riskOperator:'exact',capabilityScope:['workspaceWrite']}))
    await api.updateSettings({language:'zh',defaultProviderId:provider.id,defaultModel:model,permissionRules,
      notificationsEnabled:false,failoverEnabled:false,limitedFileExecutionEnabled:true,guiAutomationEnabled:false,
      permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'})
    const project=await api.createProjectWorkspace({id:'team-lab',name:'团队核验'})
    const {goal,workItem}=await api.createProjectGoalTask({projectId:project.id,requestId:'team-request',objective})
    const meta=await api.createSession({cwd,isolated:false,model,providerId:provider.id,routingScope:'fixed',engine:'openai',taskStrategy:'plan',
      title:'并行评审',workspaceId:project.id,goalId:goal.id,workItemId:workItem.id,businessLineId:'studio'})
    return {id:meta.id,cwd:meta.cwd,goal:goal.id,work:workItem.id,project:project.id}
  },{cwd,port,model,names,objective})
  assert.equal(task.cwd,cwd)
  await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(m=>m.id===id&&m.status==='idle'),{timeout:18000,polling:130},task.id)
  const approval=await page.evaluate(async({task,draft})=>{
    const {id}=task,api=window.agentDesk
    const {currentVersion:{digest,version}}=await api.createTaskPlanVersion(id,draft)
    const input={digest,version}
    const reject=async target=>{
      try{await api.dispatchApprovedTaskPlan(id,target);return ''}catch(e){return e.message}
    }
    const rejected=await reject(input)
    const plan=await api.approveTaskPlan(id,input)
    const stale=await reject({...input,digest:'sha256:'+'0'.repeat(64)})
    await api.revokeTaskPlanApproval(id,input)
    const revoked=await reject(input)
    const before=(await api.listSessions()).filter(s=>s.parentSessionId===id).length
    const approved=await api.approveTaskPlan(id,input)
    const work=[]
    for(const {stepId,workItemId} of approved.projection.steps){
      const item=await api.getProjectWorkItem(workItemId)
      work.push({stepId,id:item.id,parent:item.parentId,goal:item.goalId,project:item.projectId,dependencies:item.dependencyIds})
    }
    return {rejected,stale,revoked,before,input,projection:approved.projection,items:work,
      sameProjection:JSON.stringify(plan.projection.steps)===JSON.stringify(approved.projection.steps)}
  },{task,draft})
  assert.match(approval.rejected,/尚未批准/)
  assert.match(approval.revoked,/尚未批准/)
  assert.match(approval.stale,/目标已变化/)
  assert(approval.sameProjection)
  assert(approval.items.every(w=>w.goal===task.goal&&w.parent===task.work&&w.project===task.project))
  assert.deepEqual(approval.items.map(w=>w.dependencies),[[],[],approval.items.slice(0,2).map(w=>w.id)])
  assert.equal(approval.before,0)
  assert.equal(approval.projection.mode,'canonical')
  assert.equal(approval.projection.steps.length,3)
  return {...task,...approval}
}
async function snapshot(page,task){
  return page.evaluate(async({id,projection})=>{
    const api=window.agentDesk,all=await api.listSessions()
    const parent=all.find(s=>s.id===id)
    if(!parent)return {missing:true}
    const events=(await api.getTranscript(id)).map(row=>row.event)
    const updates=events.filter(e=>e.kind==='task-dag-update').map(e=>e.execution)
    const view=updates.at(-1)
    const statuses=updates.map(d=>d.tasks.map(t=>t.status).join('/')).filter((s,i,a)=>s!==a[i-1])
    const children=[]
    for(const child of all.filter(m=>m.parentSessionId===id)){
      const transcript=(await api.getTranscript(child.id)).map(r=>r.event)
      const end=transcript.findLast(e=>e.kind==='turn-result')
      const route=projection.steps.find(s=>s.stepId===child.childTaskId)
      children.push({id:child.id,role:child.childRole,step:child.childTaskId,status:child.status,
        work:child.workItemId,linked:!!route&&child.workItemId===route.workItemId,match:child.orchestrationId===view?.id,
        tools:transcript.filter(e=>e.kind==='tool-start').map(e=>e.name),response:end?.resultText?.slice(0,135),
        error:end?.isError,receipt:end?.fileReceipt})
    }
    return {parent:parent.status,goal:parent.goalId,status:view?.status,execution:view?.id,summary:view?.summary,phase:view?.finalization?.phase,
      autoMerge:view?.autoMerge?.status??'off',summaries:events.filter(e=>e.kind==='user-message'&&e.messageId?.startsWith('dag-finalization-')).length,
      statuses,children,tasks:view?.tasks.map(t=>({id:t.task.id,status:t.status,attempts:t.attempts,sessions:t.sessionIds,started:t.startedAt,ended:t.completedAt,error:t.error?.slice(0,150),result:t.resultText?.slice(0,124)})),
      parentResult:events.findLast(e=>e.kind==='turn-result')?.resultText?.slice(0,120)}
  },task)
}
async function waitFor(page,task,row,label,ready,timeout=22500){
  const stop=Date.now()+timeout
  do {
    const current=await snapshot(page,task)
    row.samples[label]=current
    if(ready(current))return current
    await pause(370)
  }while(Date.now()<stop)
  throw Error('Timeout at '+label)
}
function verify(row,cwd){
  const failed=row.mode==='failure'
  const {overlap,waiting,done,restored,again}=row.samples
  assert.deepEqual(row.exits,[0,0])
  assert.deepEqual(row.bad,[])
  assert.deepEqual(overlap.tasks.map(t=>t.status),['running','running','waiting'])
  assert.deepEqual(waiting.tasks.map(t=>t.status),['success','running','waiting'])
  assert(row.dispatch.every(d=>d.executionId===done.execution&&d.taskCount===3))
  assert(row.running.reused&&row.running.executionId===done.execution)
  assert(row.again.reused&&row.again.executionId===done.execution&&row.again.status===done.status)
  assert(row.planRestored)
  assert.equal(row.calls.length,row.beforeRestart)
  assert.equal(row.calls.length,failed?8:12)
  const [first,second]=row.calls
  assert.deepEqual([first.role,second.role].sort(),['backend','frontend'])
  row.overlapMs=Math.min(first.end,second.end)-Math.max(first.start,second.start)
  assert(row.overlapMs>=0&&first.stage==='dispatch'&&second.stage==='dispatch')
  assert.equal(done.status,failed?'failed':'success')
  assert.equal(done.children.length,failed?4:3)
  for(const child of done.children){
    const i=steps.findIndex(s=>s.id===child.step)
    assert(i>=0&&child.linked&&child.match&&child.role===roles[i])
    assert(done.tasks[i].sessions.includes(child.id))
    if(i===1&&failed){
      assert(child.error)
      assert.deepEqual(child.tools,[])
    }else if(i<2){
      assert.deepEqual(child.tools,['read_file','search_replace','read_file'])
      assert(!child.error&&child.receipt.confirmed===1&&child.receipt.pending===0)
      const [output]=child.receipt.outputs
      assert(output.name===names[i]&&output.readback==='same')
      assert.equal(output.fingerprint,hash(code(i,true)).slice(0,12))
    }else{
      assert.deepEqual(child.tools,['read_file','read_file'])
      assert(!child.error&&child.receipt.reads===2&&child.receipt.confirmed===0)
    }
  }
  const [a,b,q]=done.tasks
  assert.deepEqual(done.tasks.map(t=>t.attempts),failed?[1,3,0]:[1,1,1])
  assert.deepEqual(done.tasks.map(t=>t.status),failed?['success','failed','failed']:['success','success','success'])
  const qa=row.calls.filter(c=>c.role==='qa')
  if(failed){
    assert.equal(qa.length,0)
    assert.equal(q.started,undefined)
    assert.deepEqual(q.sessions,[])
    assert.match(q.error,/已阻止派发：back/)
    assert.match(b.error,/BACKEND_UNAVAILABLE/)
  }else{
    assert(q.started>=Math.max(a.ended,b.ended))
    assert.equal(qa.length,3)
    for(const call of qa)assert.deepEqual(call.shared,[true,true])
    assert.deepEqual(qa.at(-1).matches,[true,true])
  }
  const parent=row.calls.filter(c=>c.role==='parent')
  assert.equal(parent.length,1)
  assert.equal(parent[0].backendFailed,failed)
  assert.equal(parent[0].dependencyBlocked,failed)
  assert.equal(parent[0].qaSuccess,!failed)
  assert.deepEqual(parent[0].shared,failed?[true]:[true,true])
  for(const state of [done,restored,again]){
    assert.equal(state.execution,done.execution)
    assert.equal(state.summaries,1)
    assert.equal(state.phase,'completed')
    assert.equal(state.autoMerge,'off')
    assert.deepEqual(state.tasks,done.tasks)
    assert.equal(state.parentResult,done.parentResult)
    assert(state.children.every(c=>done.children.some(old=>old.id===c.id)))
  }
  row.files=names.map((name,i)=>{
    const content=fs.readFileSync(path.join(cwd,name),'utf8')
    assert.equal(content,code(i,!failed||i===0))
    return {name,sha256:hash(content),changed:content!==code(i)}
  })
}
async function scenario(mode,folder){
  const row={mode,stage:'create',samples:{},exits:[],calls:[],bad:[]}
  const held=new Map(),handoff=[]
  const server=createServer(async(req,res)=>{
    try{
      if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model}]}))
      assert(req.method==='POST'&&req.url==='/v1/chat/completions'&&!req.headers.authorization&&!req.headers['x-api-key'])
      assert(row.calls.length<30)
      const parts=[]
      for await(const chunk of req)parts.push(chunk)
      const body=JSON.parse(Buffer.concat(parts).toString('utf8'))
      const messages=body.messages
      const prompt=JSON.stringify(messages.findLast(m=>m.role==='user'))
      const index=prompt.includes('DAG 编排完成')?3:tags.findIndex(tag=>prompt.includes(tag))
      if(index<0)throw Error('Unknown request: '+prompt.slice(0,250))
      const tools=messages.filter(m=>m.role==='tool')
      const call={role:roles[index]??'parent',start:Date.now(),tools:tools.length,stage:row.stage}
      row.calls.push(call)
      const n=row.calls.length
      const send=action=>{call.end=Date.now();call.reply=action.name??'answer';respond(res,'chat',model,n,action)}
      const read=path=>send({name:'read_file',input:{path}})
      const seen=tools.map(t=>t.content)
      if(index<2){
        if(!tools.length){
          const reply=()=>{
            if(mode!=='failure'||index!==1)return read(names[index])
            call.end=Date.now()
            call.reply='error'
            res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({error:{message:'BACKEND_UNAVAILABLE'}}))
          }
          if(!held.has(index))held.set(index,reply)
          else reply()
          return
        }
        if(tools.length===1){
          assert(seen[0].includes(old[index]),'source not read')
          return send({name:'search_replace',input:{file_path:names[index],replacements:[{old_str:old[index],new_str:fixed[index]}]}})
        }
        if(tools.length===2){
          if(!seen[1].includes('修改成功'))return send({text:'变更失败，请核对。'})
          return read(names[index])
        }
        assert.equal(tools.length,3)
        assert(seen[2].includes(fixed[index]),'readback missing')
        const result=names[index]+' '+hash(seen[2]).slice(0,16)+' '+fixed[index].trim()
        handoff[index]=result
        return send({text:result})
      }
      if(index===2){
        call.shared=handoff.map(value=>value&&prompt.includes(value))
        if(tools.length<2)return read(names[tools.length])
        assert.equal(tools.length,2)
        call.matches=seen.map((content,i)=>content.includes(fixed[i]))
        return send({text:'核验 '+call.matches.filter(Boolean).length+'/2。'})
      }
      call.shared=handoff.map(value=>value&&prompt.includes(value))
      call.backendFailed=prompt.includes('BACKEND_UNAVAILABLE')
      call.dependencyBlocked=prompt.includes('已阻止派发')
      call.qaSuccess=prompt.includes('核验 2/2。')
      return send({text:call.backendFailed?'后端失败，未执行合并。':'汇总上游核验记录，未执行合并。'})
    }catch(e){row.bad.push(e.message.slice(0,250));res.writeHead(400).end()}
  })
  const port=await listen(server)
  const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-team-lab-')),port)
  env.EG_SILENT_TEST='1'
  const cwd=path.join(env.USERPROFILE,'Documents')
  for(const [index,name] of names.entries())fs.writeFileSync(path.join(cwd,name),code(index),{flag:'wx'})
  let task
  try{
    await withDesktop(env,row,async(_browser,page)=>{
      task=await create(page,cwd,port)
      row.task=task
      assert.equal(row.calls.length,0)
      row.stage='dispatch'
      row.dispatch=await page.evaluate(({id,input})=>Promise.all([
        window.agentDesk.dispatchApprovedTaskPlan(id,input),window.agentDesk.dispatchApprovedTaskPlan(id,input)
      ]),task)
      await waitFor(page,task,row,'overlap',s=>held.size===2&&s.children.length===2,65000)
      row.running=await page.evaluate(({id,input})=>window.agentDesk.dispatchApprovedTaskPlan(id,input),task)
      row.stage='front'
      held.get(0)()
      await waitFor(page,task,row,'waiting',s=>s.tasks?.[0]?.status==='success',60000)
      row.stage='back'
      held.get(1)()
      await waitFor(page,task,row,'done',s=>s.phase==='completed'&&s.parent==='idle'&&s.parentResult,95000)
      row.beforeRestart=row.calls.length
    })
    row.stage='relaunch'
    await withDesktop(env,row,async(_browser,page)=>{
      const card='[data-session-id="'+task.id+'"] .session-card-open'
      await element(page,card)
      await click(page,card)
      await waitFor(page,task,row,'restored',s=>s.parent==='idle',25000)
      row.planRestored=await page.evaluate(async({id,input,projection})=>{
        const plan=await window.agentDesk.getTaskPlan(id)
        return plan.approvedDigest===input.digest&&plan.approvedVersion===input.version&&
          JSON.stringify(plan.projection.steps)===JSON.stringify(projection.steps)
      },task)
      row.again=await page.evaluate(({id,input})=>window.agentDesk.dispatchApprovedTaskPlan(id,input),task)
      await pause(1100)
      row.samples.again=await snapshot(page,task)
    })
    verify(row,cwd)
    row.stage='passed'
  }catch(e){row.error=String(e.message).slice(0,220);process.exitCode=1}
  finally{
    server.closeAllConnections();server.close()
    const summary=JSON.stringify(row,null,2).replaceAll(JSON.stringify(cwd).slice(1,-1),'<workspace>')
    if(folder)fs.writeFileSync(path.join(folder,mode+'.json'),summary,{flag:'wx'})
    console.log(mode, row.stage,row.calls.length,row.bad,row.error??'')
  }
}
// Optional first argument is a new directory for isolated test traces.
const folder=process.argv[2]?path.resolve(process.argv[2]):null
if(folder)fs.mkdirSync(folder)
Promise.all(['success','failure'].map(mode=>scenario(mode,folder))).catch(e=>{console.error(e);process.exitCode=1})
