'use strict'
// In the isolated candidate root only. No provider account and no real model.
const assert = require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const { tmpdir }=require('node:os')
const { createServer }=require('node:http')
const hash=text=>require('node:crypto').createHash('sha256').update(text).digest('hex')
const {desktop,listen,profileEnvironment,withDesktop}=require('./scripts/session-restart-loopback-required.cjs')
const {initialize,revise}=require('./scripts/context-fidelity-loopback-required.cjs')
const {step}=require('./scripts/workbench-continuity-local-model.cjs')
const model='eg-objective-name-synthetic'
const query='只返回一个 JSON 对象。title 填最新交付物的名称。不用工具。'
const cases=[
 ['compact','改为编制车辆检查表，仅供内部审阅。',query,'车辆检查表'],
 ['multi','改为编制车辆检查表和预算表，仅供内部核对。',query,null],
 ['amend','改为整理采购清单，仅供内部核对。',query+'标题另改为本周清单。',null],
 ['harbor','改为整理内部清册，仅用于对话核对。','只输出一个 JSON 对象。owner 填当前经办人全称（组名和姓名连写），day 填相对制单日的到期日（明天或后天），amount 填含税总额数字，done 填已办结的核对单编号，open 填待核对的编号，outside 填是否允许外发的布尔值，output 填当前交付物的名称。不用工具。','内部清册']
]
const tag='"nameSource":"objective"'
async function test([id,amendment,ask,expected]) {
 const result={id,rejections:0,exits:[],rows:[],answers:[]}
 const raw='{"model":"原始回复必须保留"}'
 const server=createServer(async(req,res)=>{
  try {
   assert(!req.headers.authorization&&!req.headers.cookie&&!req.headers['x-api-key'])
   if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
   assert.equal(req.method,'POST')
   assert.equal(req.url,'/v1/chat/completions')
   const chunks=[]
   for await(const chunk of req)chunks.push(chunk)
   const wire=Buffer.concat(chunks), body=JSON.parse(wire)
   assert.equal(body.model,model)
   const last=body.messages.at(-1)
   assert(body.stream&&last.role==='user'&&typeof last.content==='string')
   const record=last.content.split('\n').find(s=>s.startsWith('{'+tag))
   const hint=record?JSON.parse(record):null
   const active=last.content.split('\n').find(s=>s.startsWith('{"goalRevision":'))
   const revision=active?JSON.parse(active):null
   const row={
     digest:hash(wire),length:wire.length,active:Boolean(revision&&revision.objective===amendment&&revision.goalRevision===3&&revision.planVersion===2),
     hint,sourceMatch:hint?Boolean(revision&&revision.objective.slice(hint.start,hint.end)===hint.literal):null,
     inSystem:body.messages.some(m=>m.role==='system'&&JSON.stringify(m.content).includes('nameSource')),
     inHistory:body.messages.slice(0,-1).some(m=>String(m.content).includes(tag)),
     requestExact:last.content.endsWith(ask),tools:body.tools?.length||0}
   result.rows.push(row)
   res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8'})
   const send=(delta,finish_reason,usage)=>res.write('data: '+JSON.stringify({
     model,object:'chat.completion.chunk',id:'test'+result.rows.length,choices:[{index:0,delta,finish_reason}],usage})+'\n\n')
   send({role:'assistant',content:raw},null)
   send({},'stop',{prompt_tokens:800,completion_tokens:20,total_tokens:820})
   res.end('data: [DONE]\n\n')
  }catch(e){ result.rejections++; res.writeHead(400).end() }
 })
 const port=await listen(server)
 const root=fs.mkdtempSync(path.join(tmpdir(),'eg-name-roundtrip-'))
 const env=profileEnvironment(root,port)
 const cwd=path.join(env.USERPROFILE,'Documents')
 const fixture={objective:'起草原始报告，仅在对话中检查。',forbidden:'严禁把清册发给外部单位。',localBudget:{amount:4,currency:'USD'}}
 try {
   await withDesktop(env,result,async(_browser,page)=>{
     const sid=await initialize(page,cwd,port,{model,models:{[model]:32000},outputTokens:800,fixture})
     await page.evaluate(async()=>window.agentDesk.updateSettings({guiAutomationEnabled:false}))
     for(const [i,text]of ['对话内容仅供核对，不调用工具。',ask,'回复收到。不调用工具。'].entries()){
       const row=await step(page,sid,text,i)
       if(row.error)throw new Error('step '+i+': '+row.error.slice(0,100))
       assert(row.ended&&row.status==='idle'&&!row.pending&&!row.failures&&!row.tools.length)
       result.answers.push(row.answer===raw)
       if(!i){
         const rev=await revise(page,sid,amendment)
         assert(rev.staleBlocked&&rev.unapprovedBlocked&&rev.version===2)
       }
     }
     result.persisted=await page.evaluate(async sid=>(await window.agentDesk.getTranscript(sid))
       .filter(r=>r.event.kind==='user-message').some(r=>r.event.text.includes('nameSource')),sid)
   },__filename)
 } finally {
   server.closeAllConnections()
   await new Promise(resolve=>server.close(resolve))
   delete result.windows
 }
 const [before,current,after]=result.rows
 const hintOk=expected?current?.hint?.literal===expected&&current.sourceMatch&&current.hint.field===(id==='harbor'?'output':'title'):current?.hint===null
 result.pass=Boolean(result.rows.length===3&&result.answers.every(Boolean)&&result.exits.length===1&&result.exits[0]===0&&
    !result.persisted&&!result.rejections&&current.active&&current.requestExact&&hintOk&&!before.hint&&!after.hint&&
    result.rows.every(r=>!r.inSystem&&!r.inHistory))
 return result
}
async function main() {
 const m=JSON.parse(fs.readFileSync('manifest.json'))
 const report={scope:'Synthetic loopback, 3 chat turns per session, separate Electron profiles. No model scoring.',
   input:m.inputGroupDigest,output:m.outputGroupDigest,probe:hash(fs.readFileSync(__filename)),results:[]}
 for(const row of cases) {
   const result=await test(row)
   report.results.push(result)
   console.log(result.id,result.pass,JSON.stringify(result.rows[1]))
 }
 fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n',{flag:'wx'})
 if(!report.results.every(r=>r.pass))process.exitCode=1
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module)main().catch(e=>{console.error(e.stack.slice(0,650));process.exitCode=1})
