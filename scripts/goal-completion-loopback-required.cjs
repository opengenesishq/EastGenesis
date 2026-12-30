'use strict'
// Exercise the desktop completion boundary through normal project IPC. The two
// worktrees contain known passing fixture code, not a model-generated repair.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {tmpdir}=require('node:os')
const {join,resolve}=require('node:path')
const {createServer}=require('node:http')
const {setTimeout:delay}=require('node:timers/promises')
const {profileEnvironment,withDesktop,desktop,listen,click,element}=require('./session-restart-loopback-required.cjs')
const {create,snapshot,openPanel,enable,marker,model,area}=require('./goal-execution-loopback-required.cjs')
const {repoFixture,verifyDisk,checks,code,names}=require('./workbench-project-required.cjs')
const wait={polling:120,timeout:18000}
const objective='核对本地项目两组边界案例，交付全部通过的测试记录。'

async function testItems(page,task,dir,row) {
  const child=await page.evaluate(async({task,dir,model})=>{
    const api=window.agentDesk
    const items=(await api.listProjectWorkItems(task.workspace)).filter(w=>w.goalId===task.goal)
    if(items.length!==2)throw Error('Unexpected work items '+items.length)
    const item=items.find(w=>w.parentId===task.work)
    if(!item||item.status!=='backlog')throw Error('Missing projected work item')
    const providerId=(await api.listProviders())[0].id
    const m=await api.createSession({cwd:dir,model,providerId,engine:'openai',routingScope:'fixed',taskStrategy:'execute',
      workspaceId:task.workspace,goalId:task.goal,workItemId:item.id,title:'计划子项验收',businessLineId:'studio'})
    return {id:m.id,work:item.id,cwd:m.cwd}
  },{task,dir,model})
  await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(m=>m.id===id&&m.status==='idle'),wait,child.id)
  const roots=await page.evaluate(async ids=>Promise.all(ids.map(async id=>{
    const m=(await window.agentDesk.listSessions()).find(m=>m.id===id)
    return {cwd:m.cwd,isolated:m.isolated}
  })),[task.id,child.id])
  assert(roots.every(m=>m.isolated)&&new Set([dir,...roots.map(m=>m.cwd)]).size===3)
  task.cwd=roots[0].cwd
  child.cwd=roots[1].cwd
  for(const item of [child,task]) {
    const role=item===task?'parent':'child'
    row.stage='start '+role
    row.items[role]=await page.evaluate(async id=>{
      const api=window.agentDesk
      let w=await api.getProjectWorkItem(id)
      const rev=()=>({expectedRevision:w.revision})
      const owner={type:'human',id:'caogen:local-user'}
      if(w.status==='backlog')w=await api.transitionProjectWorkItem(id,'ready',rev())
      w=await api.updateProjectWorkItem(id,{owner},rev())
      w=await api.acquireProjectWorkItemLease(id,{ownerId:owner.id,durationMs:180000,...rev()})
      w=await api.transitionProjectWorkItem(id,'running',rev())
      return {id,status:w.status,owned:!!w.lease&&w.lease.ownerId===w.owner.id}
    },item.work)
    assert(row.items[role].owned&&row.items[role].status==='running')
    await checks(page,item,row,role,[true,true])
    if(role==='child')await complete(page,row,role)
  }
}

// Create a pending target review and submit real test results through the
// standard user review endpoint. An Artifact review alone cannot close a task.
async function complete(page,row,role) {
  row.stage='verify '+role
  const goal=role==='goal'
  const proof=row.tests[goal?'parent':role].proof
  const id=goal?row.goal:row.items[role].id
  const result=await page.evaluate(async({goal,proof,id})=>{
    const api=window.agentDesk
    let item=await api[goal?'getProjectGoal':'getProjectWorkItem'](id)
    const move=state=>api[goal?'transitionProjectGoal':'transitionProjectWorkItem'](id,state,{expectedRevision:item.revision})
    item=await move('verifying')
    const done=goal?'completed':'done'
    let gated=false
    try{await move(done)}catch(e){if(!/acceptance|验收/i.test(e.message))throw e;gated=true}
    if(!gated)throw Error('Completed without target review')
    const request=await api.saveWorkflowAcceptance({id:'finish-'+id,projectId:item.projectId,
      ...(goal?{goalId:id}:{workItemId:id}),criteria:[...new Set((goal?item.acceptance:item.acceptanceSpec).map(s=>s.criterion))],status:'pending'})
    const {acceptance}=await api.reviewWorkflowAcceptance({acceptanceId:request.id,decision:'passed',
      criterionEvidence:request.criteria.map((_,criterionIndex)=>({criterionIndex,evidenceRefs:[proof]}))})
    if(acceptance.status!=='passed'||!acceptance.verifier||!acceptance.verifiedAt||!acceptance.evidenceRefs.includes(proof))throw Error('Unverified proof')
    item=await api[goal?'setProjectGoalAcceptance':'setProjectWorkItemAcceptance'](id,{
      status:'passed',evidenceRefs:[proof],verifiedBy:acceptance.verifier,verifiedAt:acceptance.verifiedAt
    },{expectedRevision:item.revision})
    item=await move(done)
    return {id,gated,status:item.status,proof,acceptance:request.id,revision:item.revision}
  },{goal,id,proof})
  row.items[role]=result
  assert.equal(result.status,goal?'completed':'done')
}

async function reviewReport(page,task) {
  return page.evaluate(async({id,workspace,goal,work})=>{
    const api=window.agentDesk
    const r=(await api.listRoutines()).find(x=>x.executionTarget?.sessionId===id)
    const [run]=await api.listRoutineRuns(r.id)
    const ledger=await api.listWorkflowLedger({projectId:workspace,limit:100})
    const a=ledger.artifacts.items.find(x=>x.id===run.artifactId)
    if(!a||a.workItemId!==work||a.goalId!==goal||a.kind!=='report')throw Error('No matching routine artifact')
    const {acceptance}=await api.createWorkflowArtifactAcceptance({artifactId:a.id})
    const report=await api.verifyWorkflowArtifactIntegrity({artifactId:a.id})
    const digest='sha256:'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(run.resultText))))
      .map(byte=>byte.toString(16).padStart(2,'0')).join('')
    if(!report.locations.byteVerified||!report.lineage.current||a.digest!==digest||report.artifact.digest!==digest||
      run.resultText!=='本轮只核对已有测试记录，未修改文件。')throw Error('Report integrity mismatch')
    const evidenceId='check-'+a.id
    await api.createWorkflowEvidence({evidenceId,kind:'delivery_check',projectId:workspace,goalId:goal,
      workItemId:work,runId:a.runId,artifactId:a.id,title:'逐字核对收件内容及当前版本',contentDigest:digest.slice('sha256:'.length)})
    const reviewed=await api.reviewWorkflowAcceptance({acceptanceId:acceptance.id,decision:'passed',
      criterionEvidence:acceptance.criteria.map((_,criterionIndex)=>({criterionIndex,evidenceRefs:[evidenceId]}))})
    return {id:a.id,status:reviewed.acceptance.status,proof:evidenceId,acceptance:acceptance.id}
  },task)
}

async function audit(page,task,row,stage) {
  const data=await page.evaluate(async({workspace,goal,id,work})=>{
    const api=window.agentDesk
    const r=(await api.listRoutines()).find(x=>x.executionTarget?.sessionId===id&&x.goalContinuation)
    if(!r||r.enabled||r.goalContinuationState?.status!=='completed')throw Error('Completion was not persisted')
    const runs=(await api.listRoutineRuns(r.id)).filter(s=>s.routineId===r.id)
    if(runs.length!==1||!runs[0].workflowRunId||runs[0].resultText!=='本轮只核对已有测试记录，未修改文件。')throw Error('Unmatched final receipt')
    let rejected=false
    try{await api.runRoutineNow(r.id)}catch(e){if(!/暂停/.test(e.message))throw e;rejected=true}
    const supervisor=await api.getSupervisorRun(runs[0].workflowRunId)
    const ledger=await api.listWorkflowLedger({projectId:workspace,limit:100})
    const verify=await Promise.all([api.verifyWorkflowLedger(),api.verifyWorkflowEvidence(),api.verifyWorkflowArtifactGraph()])
    return {valid:verify.map(v=>v.valid),items:(await api.listProjectWorkItems(workspace)).filter(w=>w.goalId===goal).map(w=>w.status),
      supervisor:{owned:supervisor.goalId===goal&&supervisor.workItemId===work&&!!supervisor.workItemLease,status:supervisor.status},
      rejected,run:runs[0].id,observed:runs[0].resultObservedAt,report:runs[0].artifactId??null,
      artifacts:ledger.artifacts.items.map(a=>a.id).sort(),
      accepted:ledger.acceptances.items.map(a=>({id:a.id,status:a.status,proof:a.evidenceRefs,revision:a.revision})).sort((a,b)=>a.id.localeCompare(b.id))}
  },task)
  ;(row.audit??={})[stage]=data
  assert.deepEqual(data.valid,[true,true,true])
  assert.deepEqual(data.items,['done','done'])
  assert.deepEqual(data.supervisor,{owned:true,status:'completed'})
  assert(data.rejected&&data.observed)
  assert.equal(data.report,row.report?.id??null)
  assert.deepEqual(data.artifacts,[row.tests.child.artifact,row.tests.parent.artifact,...(row.report?[row.report.id]:[])].sort())
  const required=[...Object.values(row.tests),...Object.values(row.items),...(row.report?[row.report]:[])]
  assert.equal(data.accepted.length,required.length)
  for(const r of required)assert(data.accepted.some(a=>a.id===r.acceptance&&a.status==='passed'&&a.proof.includes(r.proof)))
  if(stage==='restored')assert.deepEqual(data,row.audit.stopped)
}

async function scenario(key,folder) {
  const row={key,stage:'start',exits:[],posts:[],unexpected:0,items:{},tests:{},disk:{},samples:{},errors:[]}
  let release,task
  const server=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization||req.headers['x-api-key']||row.posts.length){
      row.unexpected++
      return res.writeHead(400).end()
    }
    const parts=[]
    for await(const part of req)parts.push(part)
    const body=JSON.parse(Buffer.concat(parts).toString('utf8'))
    row.posts.push({stage:row.stage,auto:JSON.stringify(body.messages.findLast(m=>m.role==='user')).includes(marker)})
    const reply=()=>{
      if(res.destroyed)return
      res.writeHead(200,{'content-type':'text/event-stream;charset=utf-8'})
      const send=(delta,finish_reason,usage)=>res.write('data: '+JSON.stringify({id:'finish',object:'chat.completion.chunk',
        model,choices:[{index:0,delta,finish_reason}],usage})+'\n\n')
      send({role:'assistant',content:'本轮只核对已有测试记录，未修改文件。'},null)
      send({},'stop',{prompt_tokens:500,completion_tokens:250,total_tokens:750})
      res.end('data: [DONE]\n\n')
    }
    if(key==='late')release=reply
    else reply()
  })
  const port=await listen(server)
  const env=profileEnvironment(fs.mkdtempSync(join(tmpdir(),'eg-finish-')),port)
  env.EG_SILENT_TEST='1'
  env.EG_DESK_RENDER='1'
  const dir=join(env.USERPROFILE,'Documents')
  const cutoff=Date.now()+20*60*1000
  const observe=async(page,stage,ready=()=>true,timeout=20000)=>{
    row.stage=stage
    const until=Date.now()+timeout
    do {
      const s=row.samples[stage]=await snapshot(page,task)
      if(ready(s)){
        assert(s.same&&s.samePlan&&s.plan===1&&s.limitUsd===2.25&&s.billingDeadlineAt===cutoff&&s.tools===0,stage)
        return s
      }
      await delay(180)
    }while(Date.now()<until)
    throw Error('did not reach '+stage)
  }
  try{
    const git=repoFixture(env,dir)
    for(const [i,file] of names.entries())fs.writeFileSync(join(dir,file),code(i,true))
    git('add','--',...names)
    git('-c','user.name=Local Fixture','-c','user.email=fixture@invalid.test','commit','--quiet','-m','Passing fixture')
    await withDesktop(env,row,async(browser,page)=>{
      const built=await create(page,browser,{cwd:dir,model,port,cutoff,objective})
      task=built.task
      row.goal=task.goal
      const view=built.view
      view.on('pageerror',e=>row.errors.push(e.message.slice(0,170)))
      try{
        row.stage='plan'
        await testItems(page,task,dir,row)
        const before=await observe(page,'baseline')
        assert.equal(before.count+before.reservedCount+before.recordedSpentUsd,0)
        row.stage='dispatch'
        await element(view,enable)
        await click(view,enable)
        if(key==='late'){
          const sent=await observe(page,'sent',s=>!!release&&s.turns===1&&s.reservedCount===1)
          assert(sent.enabled&&sent.reservedUsd>0)
        }else{
          const first=await observe(page,'first',s=>s.settled&&s.status==='idle'&&s.reservedCount===0)
          assert(first.enabled&&first.turns===1)
          row.stage='review summary'
          row.report=await reviewReport(page,task)
          assert.equal(row.report.status,'passed')
        }
        await complete(page,row,'parent')
        await complete(page,row,'goal')
        const completeState=await observe(page,'completed')
        assert.equal(completeState.goalStatus,'completed')
        assert(!completeState.enabled&&completeState.phase==='completed'&&completeState.turns===1)
        if(key==='late'){
          assert(!completeState.settled&&completeState.reservedCount===1&&completeState.recordedSpentUsd===0)
          release()
        }
        const stopped=await observe(page,'stopped',s=>s.settled&&s.phase==='completed'&&!s.enabled&&s.status==='idle'&&!s.reservedCount,10000)
        assert.equal(stopped.goalStatus,'completed')
        assert(stopped.turns===1&&stopped.runs.length===1&&stopped.runs[0].observed&&stopped.runs[0].status==='succeeded')
        assert(stopped.uncertainCount===0&&Math.abs(stopped.recordedSpentUsd-.012)<1e-9)
        await audit(page,task,row,'stopped')
        await view.evaluate(()=>window.dispatchEvent(new Event('focus')))
        await element(view,'[data-goal-terminal]')
        await element(view,'[data-goal-mode-enable]:disabled')
        await view.screenshot({path:join(folder,key+'-stopped.png')})
      }catch(e){
        row.samples.failed=await snapshot(page,task).catch(()=>null)
        row.details=await page.evaluate(async projectId=>{
          const a=window.agentDesk
          const ledger=await a.listWorkflowLedger({projectId,limit:100})
          return {work:(await a.listProjectWorkItems(projectId)).map(x=>[x.id,x.status]),
            artifacts:ledger.artifacts.items.map(x=>[x.id,x.kind,x.workItemId]),reviews:ledger.acceptances.items.map(x=>[x.id,x.status,x.goalId,x.workItemId])}
        },task.workspace).catch(()=>null)
        await view.screenshot({path:join(folder,key+'-failure.png')}).catch(()=>{})
        throw e
      }
    },__filename)
    row.stage='restart'
    await withDesktop(env,row,async(_browser,page)=>{
      const card='[data-session-id="'+task.id+'"] .session-card-open'
      await element(page,card)
      await click(page,card)
      await element(page,'.composer-input')
      const restored=await observe(page,'restored',s=>s.status==='idle')
      for(const k of ['count','turns','phase','enabled','goalStatus','recordedSpentUsd','reservedCount','reservedUsd','uncertainCount','answers','runs','generation'])assert.deepEqual(restored[k],row.samples.stopped[k],k)
      await openPanel(page)
      await element(page,'[data-goal-terminal]')
      await element(page,'[data-goal-mode-enable]:disabled')
      await page.screenshot({path:join(folder,key+'-restored.png')})
      await audit(page,task,row,'restored')
    },__filename)
    assert.deepEqual(verifyDisk(task.cwd,[true,true]),row.disk.parent)
    assert.deepEqual(verifyDisk(dir,[true,true]),row.disk.parent)
    assert.equal(git('status','--porcelain'),'')
    assert.equal(row.posts.length,1)
    assert(row.posts[0].auto)
    assert.equal(row.unexpected,0)
    assert.deepEqual(row.exits,[0,0])
    assert.deepEqual(row.errors,[])
    row.stage='passed'
  }catch(e){
    row.failure=String(e.message).replaceAll(env.USERPROFILE,'<fixture>').slice(0,350)
    row.frame=String(e.stack).split('\n').find(l=>l.includes('goal-completion-loopback-required.cjs'))?.split(/[\\/]/).at(-1)
    process.exitCode=1
  }finally{
    delete row.windows
    server.closeAllConnections()
    await new Promise(done=>server.close(done))
  }
  return row
}

async function main(){
  const folder=resolve(process.argv[2]||join('test-results','goal-completion',new Date().toISOString().replaceAll(':','-')))
  assert(!fs.existsSync(folder),'Use a fresh evidence directory')
  fs.mkdirSync(folder,{recursive:true})
  const list=[]
  const keys=['settled','late']
  for(const key of process.argv.length>3?process.argv.slice(3):keys){
    assert(keys.includes(key))
    const row=await scenario(key,folder)
    list.push(row)
    fs.writeFileSync(join(folder,'results.json'),JSON.stringify(list,null,2)+'\n')
    console.log(key,row.stage,row.failure??'')
  }
  console.log(JSON.stringify({passed:list.filter(r=>r.stage==='passed').length,total:list.length}))
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
