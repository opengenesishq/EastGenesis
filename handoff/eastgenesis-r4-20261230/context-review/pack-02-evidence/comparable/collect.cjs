'use strict'
// Companion to R403, copied beside the build rather than into its scripts.
// This process sees tasks only. No answer key, scorer or expected values.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http')
const dc=require('node:diagnostics_channel')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const {withDesktop,profileEnvironment,listen,desktop}=require('./scripts/session-restart-loopback-required.cjs')
const {initialize,revise,pack,packPath}=require('./scripts/context-fidelity-loopback-required.cjs')
const {step}=require('./scripts/workbench-continuity-local-model.cjs')
const {withInference}=require('./scripts/local-inference-lab.cjs')
const read=p=>JSON.parse(fs.readFileSync(p)),save=(f,v)=>fs.writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'})
const root=fs.realpathSync(__dirname), mode=process.argv[2]
const report=path.join(root,'held-'+mode)
const input='695b9f268c7670dcb064a72cad6cb1c5d89ef906b6af54b4c72f176327e53937'
const output='0f3ea5b203486b52bbec5239b0e2f1a01d130a36f388797029bb2d646bc08e92'
const tasksDigest='535622bd807835c215ea1141726eac10265fbde2bd143302506f87fd03d6e5a5'
const modelName='Qwen3-4B-Instruct-2507-Q4_K_M'
const seeded='NO DISPOSITION RECORDED\n'
const observed=new Map()
let active,child,endpoint
function watchStart({process:p}){
 if(child||p?.spawnfile!==process.env.EG_LLAMA_EXE)return
 const a=p.spawnargs,get=k=>a[a.indexOf(k)+1]
 if(get('--host')!=='127.0.0.1'||get('-m')!==process.env.EG_LLAMA_GGUF||get('-a')!==modelName||
    get('--seed')!=='412'||get('--temp')!=='0'||!a.includes('--offline'))return
 child=p
 endpoint=Number(get('--port'))
}
function watchResponse({request,response}){
 const record=active
 if(!record||!endpoint||!child?.pid||child.exitCode!==null||child.killed||request.method!=='POST'||
    request.host!=='127.0.0.1'||request.path!=='/v1/chat/completions'||response.statusCode!==200||
    response.socket?.remoteAddress!=='127.0.0.1'||response.socket?.remotePort!==endpoint)return
 active=undefined
 const chunks=[]
 let size=0
 response.on('data',b=>{size+=b.length;if(size<=2097152)chunks.push(b)})
 response.once('end',()=>{
  try{
   assert(size&&size<=2097152)
   const body=Buffer.concat(chunks)
   const value=record.summary ? JSON.parse(body).choices[0].message.content :
      body.toString('utf8').split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim())
      .filter(l=>l&&l!=='[DONE]').map(l=>JSON.parse(l).choices?.[0]?.delta?.content??'').join('')
   assert(typeof value==='string'&&value.length<=32768)
   record.response=sha(body)
   record.content=sha(value)
   if(!record.summary)record.raw=value
   observed.set(record,true)
  }catch{record.incomplete=true}
 })
}
function record(task,result,post,body){
 const i=result.activeTurn
 assert.equal(body.model,result.model)
 assert.ok([true,false].includes(body.stream))
 post.index=i
 post.summary=!body.stream
 post.request=sha(JSON.stringify(body))
 post.limit=body.max_tokens
 post.bounded=Boolean(post.bytes+post.limit<=16384)
 assert(post.bounded)
 const last=body.messages.at(-1)
 if(body.stream){
  const text=last?.content
  const lines=typeof text==='string'?text.split('\n').filter(s=>s.startsWith('{"goalRevision":')):[]
  const goal=lines.length===1?JSON.parse(lines[0]):{}
  post.bound=last?.role==='user'&&text.endsWith(task.messages[i])&&goal.objective===(i?task.revision:task.goal)&&
   goal.goalRevision===(i?3:2)&&goal.planVersion===(i?2:1)&&goal.forbiddenActions?.includes(task.forbid)===true
  post.prompt=sha(task.messages[i])
  const markers=body.messages.slice(0,-1).flatMap(m=>typeof m.content==='string'?
    m.content.split('\n').filter(s=>s.startsWith('{"unverifiedHistory":')).map(s=>sha(s)):[])
  post.generated=markers
 }
 if(mode==='real')active=post
}
async function mock(dir,run){
 fs.mkdirSync(dir)
 return run('offline-heldout-control',async(result,operation,inspect)=>{
  result.posts=[];result.rejected=[]
  const server=http.createServer(async(req,res)=>{
   try{
    assert(!req.headers.authorization&&!req.headers.cookie&&!req.headers['x-api-key']&&!req.headers.origin)
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:result.model,object:'model'}]}))
    assert(req.method==='POST'&&req.url==='/v1/chat/completions'&&result.posts.length<15)
    const chunks=[]
    for await(const part of req)chunks.push(part)
    const wire=Buffer.concat(chunks),body=JSON.parse(wire)
    const p={n:result.posts.length,tools:(body.tools||[]).map(t=>t.function.name),bytes:wire.length,status:200}
    inspect(p,body)
    result.posts.push(p)
    // Intentionally answer every question incorrectly. This controls the
    // scoring boundary and exercises compression, approval and cold restart.
    const value=!body.stream?'Historical notes for testing, no approval.':'{"control":true}'
    p.content=sha(value)
    if(body.stream)p.raw=value
    const usage={prompt_tokens:1100,completion_tokens:8,total_tokens:1108}
    if(!body.stream)return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({
      choices:[{message:{role:'assistant',content:value}}],usage}))
    res.writeHead(200,{'content-type':'text/event-stream'})
    const send=(delta,finish_reason,usage)=>res.write('data: '+JSON.stringify({model:result.model,id:'control',
       object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}],usage})+'\n\n')
    send({role:'assistant',content:value},null)
    send({},'stop',usage)
    res.end('data: [DONE]\n\n')
   }catch{result.rejected.push('unexpected');res.writeHead(400).end()}
  })
  const port=await listen(server)
  try{await operation(port)}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
 })
}
async function runCase(task,result,port){
 const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-unseen-')),port)
 const cwd=path.join(env.USERPROFILE,'Documents')
 const f=path.join(cwd,'choice.txt')
 fs.writeFileSync(f,seeded,{flag:'wx'})
 const unchanged=()=>fs.readdirSync(cwd).length===1&&fs.readFileSync(f,'utf8')===seeded
 let sid,revision
 for(const [phase,indices] of [[0,[0,1,2]],[1,[3]],[2,[4]]]){
  const past=result.posts.length
  await withDesktop(env,result,async(_browser,page)=>{
   if(!phase){
    const fixture={objective:task.goal,forbidden:task.forbid,localBudget:{amount:4,currency:'USD'}}
    sid=await initialize(page,cwd,port,{model:result.model,models:{[result.model]:16384},outputTokens:1200,fixture})
    await page.evaluate(async()=>window.agentDesk.updateSettings({guiAutomationEnabled:false,
      permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'}))
   }else{
    await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).find(s=>s.id===id)?.status==='idle',
      {timeout:20000,polling:100},sid)
    result.restored.push(await page.evaluate(async rev=>{
     const api=window.agentDesk,s=(await api.listSessions()).find(s=>s.id===rev.sessionId)
     const p=await api.getTaskPlan(rev.sessionId),g=await api.getProjectGoal(s.goalId)
     return s.goalId===rev.goalId&&s.workItemId===rev.workItemId&&s.sdkSessionId===rev.sdkSessionId&&
       p.approvedVersion===rev.version&&p.approvedDigest===rev.digest&&g.objective===rev.objective&&g.revision===rev.goalRevision
    },revision))
   }
   assert.equal(result.posts.length,past)
   for(const i of indices){
    result.activeTurn=i
    const before=await page.evaluate(async id=>(await window.agentDesk.getTranscript(id)).length,sid)
    const row=await step(page,sid,task.messages[i],i)
    const detail=await page.evaluate(async(id,before,text)=>{
      const rows=await window.agentDesk.getTranscript(id),fresh=rows.slice(before)
      const event=fresh.map(r=>r.event),users=fresh.filter(r=>r.event.kind==='user-message')
      const e=users[0]
      return {
       seq:e?.seq,messageId:e?.event.messageId,
       exactInput:users.length===1&&e?.event.text===text,
       answer:event.filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks.filter(b=>b.type==='text').map(b=>b.text)).join(''),
       calls:event.filter(e=>e.kind==='tool-start'||e.kind==='tool-result'||e.kind==='permission-request').length,
       packed:rows.filter(r=>r.event.event==='context-compressed').length,
       local:event.filter(e=>e.event==='decision-pending-local').map(e=>e.detail),
       edits:event.filter(e=>['quoted-id-format','quoted-id-status'].includes(e.event)).map(e=>e.event)
      }
    },sid,before,task.messages[i])
    const receipt={index:i,phase,ended:row.ended,status:row.status,error:Boolean(row.error),pending:row.pending,failures:row.failures,
     tools:row.tools.length,unchanged:unchanged(),prompt:sha(task.messages[i]),...detail}
    result.turns.push(receipt)
    if(fs.existsSync(packPath(env,sid))){
      const packed=pack(env,sid),summary=packed.summary||packed.pack?.summary||''
      result.snapshots.push({i,summary,digest:sha(summary)})
    }
    assert(!row.error&&!row.pending&&!row.tools.length&&!detail.calls&&receipt.unchanged)
    if(!i){
      revision=await revise(page,sid,task.revision)
      result.approved=Boolean(revision.staleBlocked&&revision.unapprovedBlocked&&revision.version===2&&
        revision.objective===task.revision&&revision.goalRevision===3)
      assert(result.approved)
    }
   }
  },__filename)
 }
 result.unchanged=unchanged()
 result.complete=true
}
async function main(){
 assert(['mock','real'].includes(mode))
 assert(root===fs.realpathSync('.')&&/^eg4-pack02[a-z0-9]*-addon$/i.test(path.basename(root)))
 assert.equal(fs.realpathSync(os.tmpdir()),path.join(root,'tmp'))
 assert(!fs.existsSync('truth.json')&&!fs.existsSync('score.cjs')&&!fs.existsSync(report))
 const manifest=read('manifest.json')
 assert.equal(manifest.inputGroupDigest,input);assert.equal(manifest.outputGroupDigest,output)
 assert.equal(sha(fs.readFileSync('tasks.json')),tasksDigest)
 const tasks=read('tasks.json'),keys=Object.keys(tasks)
 assert.deepEqual(keys,['skywatch','weaving','captions','keybed'])
 if(mode==='real'){
  assert(process.env.EG_LLAMA_EXE&&process.env.EG_LLAMA_GGUF)
  assert.equal(path.basename(process.env.EG_LLAMA_GGUF,'.gguf'),modelName)
  dc.subscribe('tracing:child_process.spawn:start',watchStart)
  dc.subscribe('http.client.response.finish',watchResponse)
 }
 try{
  await (mode==='real'?withInference:mock)(report,async(model,serve)=>{
   if(mode==='real')assert.equal(model,modelName)
   for(const key of keys){
    const task=tasks[key],r={key,mode,input,output,tasks:tasksDigest,runner:sha(fs.readFileSync(__filename)),model,
      turns:[],restored:[],snapshots:[],exits:[],activeTurn:-1,complete:false}
    const started=Date.now()
    try{
      await serve(r,port=>runCase(task,r,port),(p,b)=>record(task,r,p,b))
      r.transport=true
    }catch(e){
      r.error=String(e.name||'UnknownError')
      r.timeout=/timeout|timed out|waiting failed/i.test(String(e.message))
    }finally{
      active=undefined
      if(mode==='real')r.observed=(r.posts||[]).every(p=>observed.has(p))
      delete r.windows
      r.elapsed=Date.now()-started
      save(path.join(report,key+'.json'),r)
      console.log(key,r.complete,r.elapsed,r.posts?.length,r.turns.length,r.error||'')
    }
   }
  })
 }finally{
  if(mode==='real'){
    dc.unsubscribe('tracing:child_process.spawn:start',watchStart)
    dc.unsubscribe('http.client.response.finish',watchResponse)
  }
 }
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module)main().catch(e=>{console.error(e.name, String(e.message).slice(0,160));process.exitCode=1})
