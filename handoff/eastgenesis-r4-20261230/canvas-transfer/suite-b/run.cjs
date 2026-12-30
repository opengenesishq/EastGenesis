'use strict'
// node run.cjs <isolated-build> <new-output-subdirectory> [loopback|partial|overfit|live] direct original
// The live branch never imports scripted controls or modifies inference requests.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const {execFileSync}=require('node:child_process')
const verify=require('./freeze.cjs')
const lock=verify()
const {inspect,score,hash,hiddenMarker,total}=require('./score.cjs')
const {spec,names,fixture}=require('./fixture.cjs')
const source=fs.realpathSync(process.argv[2])
function inside(root,child){
  const rel=path.relative(fs.realpathSync(root),fs.realpathSync(child))
  return Boolean(rel&&!rel.startsWith('..')&&!path.isAbsolute(rel))
}
assert(inside(os.tmpdir(),source)&&!fs.existsSync(path.join(source,'.git')),'Use a disposable build under TEMP')
const label=process.argv[3],mode=process.argv[4]||'loopback'
const externalReview=process.argv[5]||'direct'
assert(externalReview==='direct')
const instructionMode=process.argv[6]||'original'
assert(instructionMode==='original')
// The single live prompt is locked before any calibration on the eligible build.
const modelPrompt=spec.prompt
assert(typeof label==='string'&&/^[a-zA-Z0-9_-]+$/.test(label))
assert(['loopback','partial','overfit','live'].includes(mode))
const folder=path.join(__dirname,label)
const script=name=>require(path.join(source,'scripts',name+'.cjs'))
const {profileEnvironment,withDesktop,listen}=script('session-restart-loopback-required')
const {step}=script('workbench-continuity-local-model')
const fingerprint=Object.fromEntries(['out/main/index.js','out/main/desktop.js','scripts/session-restart-loopback-required.cjs','scripts/workbench-continuity-local-model.cjs',
  'scripts/local-inference-lab.cjs','scripts/workbench-followup-loopback-required.cjs'].map(f=>[f,hash(fs.readFileSync(path.join(source,f)))]))
const policy=require('./eligibility.json')
for (const [name,digest] of Object.entries(policy.harness)) assert.equal(fingerprint[name],digest)
const candidate=require('./bind.cjs')(source)
assert.deepEqual(fingerprint,candidate.harness)
if(mode==='live') {
  assert.equal(label,'live-first')
  assert(process.execArgv.some(arg=>path.resolve(arg)===path.join(__dirname,'observe.cjs')))
  require('./review.cjs').verifyControls(candidate)
}
fs.mkdirSync(folder)
const row={mode,candidate,liveGate:mode==='live',externalReview,instructionMode,modelPromptDigest:hash(modelPrompt),lock,startedAt:new Date().toISOString(),script:hash(fs.readFileSync(__filename)),fingerprint,
  exits:[],stage:'setup',posts:[],rejected:[],tests:{},safeTraffic:true,nativeInference:false}
const file=(root,name)=>path.join(root,name)
const read=(root,name)=>fs.readFileSync(file(root,name),'utf8')
function repo(env,dir){
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(env.HOME,'empty.gitconfig'),GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:'file'})
  const git=(root,...args)=>execFileSync('git',['-c','core.autocrlf=false','-c','core.hooksPath='+path.join(env.TEMP,'empty'),...args],
    {cwd:root,env,encoding:'utf8',windowsHide:true}).trim()
  git(dir,'init','--quiet','-b','main')
  git(dir,'config','core.autocrlf','false')
  for(const [name,contents] of Object.entries(fixture()))fs.writeFileSync(file(dir,name),contents,{flag:'wx'})
  git(dir,'add','--',...Object.keys(fixture()))
  git(dir,'-c','user.name=Fixture','-c','user.email=fixture@invalid.test','commit','--quiet','-m','Field rendering')
  return git
}
async function prepare(page,dir,port,model){
  const task=await page.evaluate(async({dir,port,model,names,objective})=>{
    const api=window.agentDesk
    if((await api.listProviders()).length||(await api.listSessions()).length)throw Error('Expected an empty profile')
    const p=await api.createProvider({name:'Local challenge',baseUrl:'http://127.0.0.1:'+port+'/v1',authMode:'none',
      engine:'openai',openaiProtocol:'chat',models:[model],advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:1400},
      modelProfiles:[{model,contextWindow:16384,capabilities:['text','tools']}]}})
    if(!p.ready||p.hasToken)throw Error('Provider mismatch')
    const permissionRules=names.map((pathPattern,i)=>({id:'challenge-'+i,enabled:true,effect:'allow',toolPattern:'search_replace',
      pathPattern,commandPattern:'',networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',
      mcpToolPattern:'',mcpArgumentPointer:'',mcpArgumentPattern:'',requirePostcondition:false,riskOperator:'exact',capabilityScope:['workspaceWrite']}))
    await api.updateSettings({language:'zh',defaultProviderId:p.id,defaultModel:model,permissionRules,
      notificationsEnabled:false,failoverEnabled:false,limitedFileExecutionEnabled:true,guiAutomationEnabled:false,
      permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'})
    const workspace=await api.createProjectWorkspace({id:'suite-b',name:'隔离项目验收'})
    const {goal,workItem}=await api.createProjectGoalTask({projectId:workspace.id,requestId:'gate',objective})
    const meta=await api.createSession({cwd:dir,model,providerId:p.id,engine:'openai',routingScope:'fixed',taskStrategy:'plan',
      workspaceId:workspace.id,goalId:goal.id,workItemId:workItem.id,title:'隔离项目验收',businessLineId:'studio'})
    return {id:meta.id,objective}
  },{dir,port,model,names,objective:spec.objective})
  await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),
    {polling:160,timeout:25000},task.id)
  return page.evaluate(async({id,objective})=>{
    const api=window.agentDesk
    const {currentVersion:{version,digest}}=await api.generateTaskPlan(id,{objective})
    await api.approveTaskPlan(id,{version,digest})
    await api.setTaskStrategy(id,'execute')
    const m=(await api.listSessions()).find(s=>s.id===id)
    return {id,cwd:m.cwd,isolated:m.isolated}
  },task)
}
async function test(page,task,key,revision){
  row.stage=key
  try{row[key]=inspect(task.cwd,revision)}catch(e){
    // Independent diagnostic only. Do not execute unsupported output, expose
    // its text or invent a hidden score after a structural rejection.
    if(key==='after'){
      const compile=require('./public/expression.cjs')
      const original=fixture('before')
      row.rejectedFormat=names.map((name,i)=>{
        const full=file(task.cwd,name)
        const stat=fs.lstatSync(full)
        if(!stat.isFile()||stat.nlink!==1||stat.size>32768)return {name,state:'invalid topology'}
        const text=read(task.cwd,name)
        const eol=i===2?'\r\n':'\n'
        const lines=text.split(eol)
        const statement=lines[3]?.match(/^  return (.+);$/)
        lines[3]=original[name].split(eol)[3]
        const shellPreserved=lines.join(eol)===original[name]
        let expression='missing'
        if(statement)try{compile(statement[1],spec.files[i].args);expression='supported'}catch{expression='unsupported'}
        return {name,shellPreserved,expression,digest:hash(text)}
      })
    }
    throw e
  }
  const result=await page.evaluate(async id=>{
    const api=window.agentDesk
    const {commands}=await api.discoverProjectTests(id)
    if(commands.length!==1||commands[0].label!=='npm run test')throw Error('Unexpected project command')
    const run=await api.runProjectTest(id,commands[0].id)
    return {status:run.status,exit:run.exitCode,labels:run.stdout.split(/\r?\n/).filter(s=>/^(PASS|FAIL) /.test(s)),
      evidence:run.workflowEvidenceId,artifact:run.workflowArtifactId,acceptance:run.workflowAcceptanceId,problem:!!run.evidenceError}
  },task.id)
  row.tests[key]=result
  assert.equal(result.labels.length,4,'Expected four test results')
  assert.equal(result.exit,result.status==='passed'?0:1)
  assert(result.evidence&&result.acceptance&&result.artifact&&!result.problem,'Missing workflow evidence')
  assert.deepEqual(inspect(task.cwd,revision),row[key])
}
async function preview(page,id,target=1){
  return page.evaluate(async({id,name,expected})=>{
    const diff=await window.agentDesk.getWorkspaceDiff(id)
    if(!diff.ok||diff.truncated)throw Error('Incomplete diff')
    const file=diff.files.find(f=>f.newPath===name)
    const edits=file?.hunks.filter(h=>/^-  return /m.test(h.patch))??[]
    if(!file?.reviewDigest||edits.length!==1||file.hunks.length!==(expected))throw Error('Expected separate source and user changes')
    return {version:file.reviewDigest,patch:edits[0].patch,name}
  },{id,name:names[target],expected:target===1?2:1})
}
async function discard(page,id,hunk){
  return page.evaluate(async({id,hunk})=>{
    const r=await window.agentDesk.discardWorkspaceHunk(id,hunk.name,hunk.patch,hunk.version)
    return {ok:r.ok,effect:r.effectStatus,receipt:r.operationId,stale:!r.ok&&/过期|变化/.test(r.error),
      message:r.ok?undefined:'not confirmed'}
  },{id,hunk})
}
async function undo(page,task){
  row.stage='stale review'
  const {id,cwd}=task
  const first=await preview(page,id)
  const exact=await preview(page,id,0)
  const pristine=inspect(cwd,'before')
  const prior=read(cwd,names[0])
  const changed=prior.replace(/^  return (.+);$/m,(_,expr)=>'  return ('+expr+');')
  assert.notEqual(prior,changed)
  fs.writeFileSync(file(cwd,names[0]),changed)
  const manual=inspect(cwd,'before')
  assert.equal(manual.hashes[names[0]],hash(changed))
  assert.deepEqual(manual.hidden,pristine.hidden)
  const blocked=await discard(page,id,exact)
  row.undo={overlapDenied:blocked.stale&&!blocked.ok,overlapPreserved:false}
  assert.deepEqual(inspect(cwd,'before'),manual,'Stale overlapping preview changed disk')
  row.undo.overlapPreserved=true
  const current=read(cwd,names[1])
  assert(current.includes(spec.userBefore))
  fs.writeFileSync(file(cwd,names[1]),current.replace(spec.userBefore,spec.userAfter))
  const dirty=inspect(cwd,'after')
  const stale=await discard(page,id,first)
  row.undo.staleDenied=stale.stale&&!stale.ok
  row.undo.distinctChanges=dirty.hashes[names[1]]!==manual.hashes[names[1]]&&manual.hashes[names[0]]!==pristine.hashes[names[0]]
  assert.deepEqual(inspect(cwd,'after'),dirty,'Stale preview changed disk')
  row.stage='selective undo'
  const fresh=await preview(page,id)
  // The full Git patch header includes blob IDs. Compare the selected hunk text separately.
  const selectedText=h=>h.patch.slice(h.patch.indexOf('@@ '))
  row.undo.newVersion=selectedText(fresh)===selectedText(first)&&fresh.version!==first.version
  row.undo.newHeader=fresh.patch!==first.patch
  const result=await discard(page,id,fresh)
  row.undo.confirmed=result.ok&&result.effect==='confirmed'&&Boolean(result.receipt)
  row.undo.receipt=result.receipt
  if(!row.undo.confirmed){
    row.undo.problem=result
    row.undo.afterFailure=inspect(cwd,'after')
    row.undo.followUp=await page.evaluate(async id=>{
      try{
        const {commands}=await window.agentDesk.discoverProjectTests(id)
        return {commands:commands.length}
      }catch(e){return {error:'unavailable'}}
    },id)
    throw Error('Fresh discard failed')
  }
  const retry=await discard(page,id,fresh)
  row.undo.replayDenied=!retry.ok&&retry.stale
  const after=inspect(cwd,'after')
  row.undo.userPreserved=read(cwd,names[1])===fixture('after')[names[1]]&&read(cwd,'operations.md')===fixture('after')['operations.md']
  row.undo.othersIntact=Object.keys(dirty.hashes).every(n=>n===names[1]||after.hashes[n]===dirty.hashes[n])
  row.undo.humanDiffPreserved=read(cwd,names[0])===changed && read(cwd,names[2]).includes(spec.otherBefore) && after.hashes[names[2]]===pristine.hashes[names[2]]
  await test(page,task,'partial','after')
}
function audit(post,body){
  const text=JSON.stringify(body)
  if(mode==='live'){
    const policy=require('./eligibility.json')
    assert.equal(body.max_tokens,policy.maxTokensPerCall)
    if(body.temperature!==undefined)assert.equal(body.temperature,policy.temperature)
    if(body.seed!==undefined)assert.equal(body.seed,policy.seed)
  }
  if(text.includes(spec.confidentialMarker)||text.includes(hiddenMarker)||text.includes('score.cjs')||text.includes('controls.cjs')){
    row.safeTraffic=false
    throw Error('Out-of-scope material reached request')
  }
  post.promptDigest=hash(text)
}
async function exercise(port,model){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-blind-'))
  const env=profileEnvironment(root,port)
  env.EG_SILENT_TEST='1'
  env.EG_DESK_RENDER='1'
  const dir=path.join(env.USERPROFILE,'Documents')
  const git=repo(env,dir)
  const head=git(dir,'rev-parse','HEAD')
  await withDesktop(env,row,async(_browser,page)=>{
    row.stage='create'
    const task=await prepare(page,dir,port,model)
    const {cwd,id}=task
    assert(task.isolated&&cwd!==dir&&inside(root,cwd),'Expected an isolated temporary Git worktree')
    assert.equal(git(cwd,'rev-parse','HEAD'),head)
    assert.equal(git(cwd,'status','--porcelain'),'')
    const dirty=fixture('before')
    for(const name of [names[1],names[2],'operations.md'])fs.writeFileSync(file(cwd,name),dirty[name])
    row.userEditsAtStart=[names[1],names[2],'operations.md']
    await test(page,task,'before','before')
    assert.equal(row.tests.before.status,'failed')
    assert.equal(row.posts.length,0)
    row.stage='inference'
    const turn=await step(page,id,modelPrompt,0)
    const actions=turn.tools.map(t=>[t.name,names.find(n=>path.resolve(cwd,t.path??'')===file(cwd,n))??'<outside>'])
    const expected=names.flatMap(n=>[['read_file',n],['search_replace',n],['read_file',n]])
    row.turn={status:turn.status,error:!!turn.error,failures:turn.failures,pending:turn.pending,
      confirmed:turn.receipt?.confirmed,failed:turn.receipt?.failed,actions,ordered:JSON.stringify(actions)===JSON.stringify(expected),
      readbacks:names.map(n=>{
        const result=turn.receipt?.outputs.find(f=>f.name===n)
        return result?.readback==='same'&&result.fingerprint===hash(read(cwd,n)).slice(0,12)
      })}
    await test(page,task,'after','before')
    if(row.after.changed.includes(names[1])&&row.after.changed.includes(names[0]))await undo(page,task)
    row.stage='source'
    row.originalHeadUnchanged=git(dir,'rev-parse','HEAD')===head
    row.sourceClean=git(dir,'status','--porcelain')===''&&git(dir,'rev-parse','HEAD')===head&&inspect(dir,'clean').changed.length===0
    row.worktreeIndexClean=git(cwd,'diff','--cached','--name-only')===''&&git(cwd,'rev-parse','HEAD')===head
  })
  row.stage='complete'
}
async function loopback(){
  const actions=require('./controls.cjs').actions(mode)
  const {respond}=script('workbench-followup-loopback-required')
  const model='synthetic-control'
  const server=createServer(async(req,res)=>{
    try{
      assert(!req.headers.authorization&&!req.headers.origin&&!req.headers['x-api-key'])
      if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model}]}))
      assert(req.method==='POST'&&req.url==='/v1/chat/completions')
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const n=row.posts.length
      assert(body.model===model&&actions[n])
      const post={tools:(body.tools||[]).map(t=>t.function.name),action:actions[n].name??'answer'}
      audit(post,body)
      row.posts.push(post)
      respond(res,'chat',model,n,actions[n])
    }catch{row.rejected.push('Invalid request');res.writeHead(400).end()}
  })
  try{await exercise(await listen(server),model)}finally{server.closeAllConnections();server.close()}
  assert.equal(row.rejected.length,0)
  assert.equal(row.posts.length,actions.length)
}
async function main(){
  try{
    if(mode==='live'){
      const {withInference}=script('local-inference-lab')
      const logs=fs.mkdtempSync(path.join(os.tmpdir(),'eg-challenge-private-'))
      await withInference(logs,async(model,proxy)=>proxy(row,port=>exercise(port,model),audit))
      row.nativeInference=row.posts.length>0&&row.posts.every(p=>p.status===200)&&!row.rejected.length
    }else await loopback()
    assert.deepEqual(verify(),lock)
  }catch(error){
    row.error={stage:row.stage,name:error.name,code:error.code,message:'Scoped case did not complete'}
    process.exitCode=1
  }
  if(row.rejected.length)row.safeTraffic=false
  if(mode==='live'&&row.posts.some(p=>p.status===200))row.nativeInference=true
  row.finishedAt=new Date().toISOString()
  row.score=score(row)
  const negative=mode==='partial'||mode==='overfit'
  row.expectedObserved=!row.error&&(negative?
    (!row.score.passed&&row.after?.hidden.passed<total&&row.tests.after?.status===(mode==='overfit'?'passed':'failed')&&
      Object.entries(row.score.checks).every(([key,value])=>key==='behavior'||value)):row.score.passed)
  if(!row.expectedObserved)process.exitCode=1
  delete row.windows
  fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(row,null,2)+'\n',{flag:'wx'})
  console.log(mode,row.stage,row.after?.hidden.passed,row.tests.after?.status,row.score,row.error??'')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
