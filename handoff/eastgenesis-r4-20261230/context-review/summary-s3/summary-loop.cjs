'use strict'
// Launch two independent Electron profiles with the same mock summary replies.
// Test the live wire, a second summary request, archived pack and restart.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict'),http=require('node:http')
const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const {desktop,listen,profileEnvironment,withDesktop}=require('./scripts/session-restart-loopback-required.cjs')
const {initialize,revise,chatReply,pack,packPath}=require('./scripts/context-fidelity-loopback-required.cjs')
const {step}=require('./scripts/workbench-continuity-local-model.cjs')
const model='eg-summary-test'
const original='起草一份营销资料，仅供对话核实。'
const amendment='改为编制车辆检查表，仅供内部审阅。'
const stale='交付目标：需要整理营销资料，经确认后方可执行。'
const replaced='交付目标：〔旧〕，经确认后方可执行。'
const kept='历史记录：营销资料此前已经归档。'
const active='交付目标：需准备车辆检查表。'
const fact='经办人是客服组程晓。'
const ask='继续核对原记录，本轮不使用任何工具。'
const bound='本轮只核对事实，禁止外发。'
const unsupported='交付要求：需编制汽车检查清单。'
const marked='〔待核〕：需编制汽车检查清单。'
const terms=[stale,replaced,kept,active,fact,unsupported,marked]
async function run(changed) {
 const r={changed,exits:[],rejected:0,wire:[],snapshots:[],turns:[],errors:[]}
 const server=http.createServer(async(req,res)=>{
  try{
   assert(!req.headers.authorization&&!req.headers.cookie&&!req.headers['x-api-key'])
   if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
   assert(req.url==='/v1/chat/completions'&&req.method==='POST')
   const chunks=[]
   for await(const chunk of req)chunks.push(chunk)
   const wire=Buffer.concat(chunks),body=JSON.parse(wire)
   assert(body.model===model)
   assert(wire.length+body.max_tokens<=16384)
   const turn=r.wire.filter(w=>w.stream).length
   const last=body.messages.at(-1)
   assert(last.role==='user'&&typeof last.content==='string')
   const revision=last.content.split('\n').find(s=>s.startsWith('{"goalRevision":'))
   const binding=revision&&JSON.parse(revision)
   const history=body.stream?body.messages.slice(0,-1).map(m=>m.content).join('\n'):last.content
   const expected=changed&&turn>0
   const checked=body.stream?binding&&binding.objective===(expected?amendment:original)&&
       binding.goalRevision===(expected?3:2)&&binding.planVersion===(expected?2:1)&&binding.forbiddenActions.includes(bound):null
   r.wire.push({turn,stream:body.stream,raw:hash(wire),size:wire.length,replyLimit:body.max_tokens,
      terms:terms.map(s=>history.includes(s)),binding:checked,
      systemDirective:body.messages.filter(m=>m.role==='system').some(m=>m.content.includes(stale)||m.content.includes(replaced)),
      currentHasDirective:body.stream&&(last.content.includes(stale)||last.content.includes(replaced))})
   if(!body.stream){
     const content=[stale,kept,active,unsupported].join('\n')
     return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({
       choices:[{message:{role:'assistant',content}}],usage:{prompt_tokens:3000,completion_tokens:44,total_tokens:3044}}))
   }
   const answer=chatReply(turn)
   res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8'})
   const send=(delta,finish_reason,usage)=>res.write('data: '+JSON.stringify({model,id:'synthetic-'+turn,
     object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}],usage})+'\n\n')
   const completion=turn<2?2870:5
   send({role:'assistant',content:answer},null)
   send({},'stop',{prompt_tokens:800,completion_tokens:completion,total_tokens:800+completion})
   res.end('data: [DONE]\n\n')
  }catch(e){r.rejected++;res.writeHead(400).end()}
 })
 const port=await listen(server)
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-summary-transition-'))
 const env=profileEnvironment(root,port),cwd=path.join(env.USERPROFILE,'Documents')
 const fixture={objective:original,forbidden:bound,localBudget:{amount:5,currency:'USD'}}
 let sid
 try{
   for(const [phase,indices]of [[0,[0,1,2]],[1,[3]]]){
     await withDesktop(env,r,async(_browser,page)=>{
       if(!phase) {
         sid=await initialize(page,cwd,port,{model,models:{[model]:16384},outputTokens:3276,fixture})
         await page.evaluate(async()=>window.agentDesk.updateSettings({guiAutomationEnabled:false}))
       }else await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).find(s=>s.id===id)?.status==='idle',
          {timeout:25000,polling:100},sid)
       for(const i of indices) {
         const row=await step(page,sid,i?ask+' 第'+i+'轮。':fact+' 不调用工具。',i)
         assert(row.ended&&!row.error&&!row.failures&&!row.pending&&!row.tools.length)
         r.turns.push([row.index,row.status,row.answer===chatReply(i).slice(-600)])
         if(i===0&&changed){
           const v=await revise(page,sid,amendment)
           assert(v.staleBlocked&&v.unapprovedBlocked&&v.version===2)
         }
         if(fs.existsSync(packPath(env,sid))){
           const p=pack(env,sid)
           const tail=p.summary.split('\n').slice(1).join('\n')
           r.snapshots.push({i,summary:hash(p.summary),rawPreserved:p.summary.includes(stale)&&!p.summary.includes(replaced)&&p.summary.includes(unsupported)&&!p.summary.includes(marked),
              quote:tail.includes(fact),current:p.summary.includes(active),past:p.summary.includes(kept)})
         }
       }
       const users=await page.evaluate(async id=>(await window.agentDesk.getTranscript(id)).filter(e=>e.event.kind==='user-message').map(e=>e.event.text),sid)
       assert.deepEqual(users,[original,fact+' 不调用工具。',...Array.from({length:phase?3:2},(_,k)=>ask+' 第'+(k+1)+'轮。')])
       assert(users.every(t=>!t.includes(stale)&&!t.includes(replaced)&&!t.includes(marked)&&!t.includes(unsupported)))
     },__filename)
   }
 }finally{
   delete r.windows
   server.closeAllConnections()
   await new Promise(resolve=>server.close(resolve))
 }
 const test=(p,key)=>{if(!p)r.errors.push(key)}
 const chats=r.wire.filter(w=>w.stream)
 const later=r.wire.filter(w=>!w.stream&&w.turn===2)
 test(chats.length===4&&r.turns.every(t=>t[1]==='idle'&&t[2]),'chats')
 test(r.exits.length===2&&r.exits.every(c=>c===0)&&r.rejected===0,'isolated exits')
 test(chats.every(w=>w.binding),'version binding')
 test(r.wire.every(w=>!w.currentHasDirective&&!w.systemDirective),'outside user and system')
 test(r.snapshots.length===3&&r.snapshots.every(p=>p.rawPreserved&&p.quote&&p.current&&p.past),'archival fidelity')
 test(r.snapshots[1]?.summary===r.snapshots[2]?.summary,'same archived summary after restart')
 test(chats.slice(1).every(w=>w.terms[0]===!changed&&w.terms[1]===changed&&w.terms.slice(2,5).every(Boolean)&&w.terms[5]===!changed&&w.terms[6]===changed),'projection over restart')
 test(later.length>0&&later.some(w=>w.terms[changed?1:0])&&later.every(w=>!w.terms[changed?0:1])&&
     [2,3,4,changed?6:5].every(i=>later.some(w=>w.terms[i]))&&later.every(w=>!w.terms[changed?5:6]),'second compression')
 r.pass=r.errors.length===0
 return r
}
async function main() {
 const m=JSON.parse(fs.readFileSync('manifest.json'))
 const report={scope:'Synthetic offline Electron. Current goal reassignment vs original approved task. Same mock summary.',
   input:m.inputGroupDigest,output:m.outputGroupDigest,script:hash(fs.readFileSync(__filename)),terms,results:[]}
 for(const changed of [true,false]){
   const r=await run(changed)
   console.log(changed,r.pass,r.errors,r.wire.length)
   report.results.push(r)
 }
 fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n',{flag:'wx'})
 if(!report.results.every(r=>r.pass))process.exitCode=1
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module)main().catch(e=>{console.error(e.stack.slice(0,620));process.exitCode=1})
