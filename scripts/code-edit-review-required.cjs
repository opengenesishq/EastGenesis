'use strict'
// Exercise the real file runtime, effect ledger, permissions and temporary files.
// The Node harness only supplies Electron's app paths. No provider or GUI is used.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { dirname,join } = require('node:path')
const { Module } = require('node:module')
const root = fs.mkdtempSync(join(require('node:os').tmpdir(),'eg-multi-edit-'))
const { profileEnvironment } = require('./session-restart-loopback-required.cjs')
const env = profileEnvironment(root, 0)
Object.assign(process.env,env)
globalThis.fetch=async()=>{throw new Error('Network disabled for file review tests')}
const profile=env.CAOGEN_USER_DATA_DIR
const orig = Module._load
Module._load = function(name,...args) {
  if(name==='electron')return {app:{getPath:()=>profile,isPackaged:false,getAppPath:()=>process.cwd()}}
  return orig.call(this,name,...args)
}
const { requestedCodeReviews,codeReviewTools } = require('../src/main/agent/code-edit-review.ts')
const { planSearchReplace } = require('../src/main/agent/tools/search-replace.ts')
const { FileTurnEvidence } = require('../src/main/agent/file-turn-receipt.ts')
const { NativeToolRuntime, ChoiceToolBlocked } = require('../src/main/native-tool-runtime.ts')
const { updateSettings } = require('../src/main/settings.ts')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
const { buildTaskSnapshot, saveTaskSnapshot } = require('../src/main/task/task-snapshot.ts')
const { TaskExecutionAuthorityStore, taskExecutionAuthorityBindingDigest } = require('../src/main/permission/task-execution-authority-store.ts')
const { reduceTaskRunEvent } = require('../src/main/task/task-run.ts')
const { reduceTaskExecutionEvent } = require('../src/main/task/task-execution.ts')
const { OPENAI_CODING_TOOLS } = require('../src/main/openaiTools.ts')
Module._load = orig
const text = '依次修复 a.js 和 b.js。每个文件先读取，修改后读回核对。'
const first='a.js'
const second='b.js'
const old = 'function test() {\r\n  return 1\r\n}\r\n'
const edit = file_path=>({file_path,replacements:[{old_str:'  return 1',new_str:'  return 2'}]})
const fixed=old.replace('return 1','return 2')
const names=[first,second]
async function fixture(id,source=old,request=text) {
  const sources=typeof source==='string'?Object.fromEntries(names.map(name=>[name,source])):source
  const files=Object.keys(sources)
  updateSettings({language:'zh',limitedFileExecutionEnabled:true,sandboxMode:'restrictedLocal',permissionRules:files.map((pathPattern,i)=>({
    id:'eg-'+i,enabled:true,effect:'allow',toolPattern:'search_replace',pathPattern,commandPattern:'',networkHostPattern:'',
    guiApplicationPattern:'',guiWindowPattern:'',mcpToolPattern:'',mcpArgumentPointer:'',mcpArgumentPattern:'',
    requirePostcondition:false,riskOperator:'exact',capabilityScope:['workspaceWrite']
  })),
    permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmodel_plan\ngenesis_orchestrate'})
  const cwd = join(root,id)
  fs.mkdirSync(cwd)
  for(const file of files) {
    fs.mkdirSync(dirname(join(cwd,file)),{recursive:true})
    fs.writeFileSync(join(cwd,file),sources[file],{flag:'wx'})
  }
  const meta = {id,cwd,model:'offline',engine:'openai',providerId:'offline',title:id,sdkSessionId:id,status:'idle',
    routingScope:'fixed',taskStrategy:'execute',permissionMode:'default',costUsd:0,createdAt:Date.now(),contextTokens:0,
    usage:{input:0,output:0,cacheRead:0,cacheCreation:0},digitalWorkerBinding:{kind:'unscoped'}}
  const run={schemaVersion:1,id:'run-'+id,sessionId:id,taskId:id,status:'executing',revision:1,attempt:1,recoveryCount:0,
    createdAt:meta.createdAt,updatedAt:meta.createdAt,steps:[],toolExecutions:[],effects:[],digitalWorkerBinding:{kind:'unscoped'}}
  const authority=new TaskExecutionAuthorityStore(profile)
  authority.grant(meta,{expectedRevision:authority.get(meta).revision,expectedBindingDigest:taskExecutionAuthorityBindingDigest(meta),
    pathPatterns:files,allowedWriteTools:['search_replace']},'local-user:review-fixture')
  await saveTaskSnapshot(buildTaskSnapshot({meta,run,transcript:[],lastSeq:0,eventCount:0,reason:'created'}),profile)
  taskRuntimeRegistry.set(id,run)
  let serial=0
  const emit = event=>{
    const time=Date.now()
    const state=reduceTaskExecutionEvent(taskRuntimeRegistry.get(id),event,cwd,time)
    taskRuntimeRegistry.set(id,reduceTaskRunEvent(state,event,time))
    if(event.kind==='permission-request') runtime.respondPermission(event.request.requestId,true)
  }
  const runtime=new NativeToolRuntime(meta,emit)
  runtime.beginFileTurn(request)
  const call = async(name,input)=>{
    const toolUseId='test-'+id+'-'+ ++serial
    runtime.checkChoiceBatch([{name}])
    emit({kind:'tool-start',toolUseId,name})
    emit({kind:'assistant-message',blocks:[{type:'tool_use',id:toolUseId,name,input}]})
    const reply=await runtime.executeToolWithPermission(name,input,toolUseId)
    emit({kind:'tool-result',toolUseId,content:reply.output,isError:!reply.ok,permissionOutcome:reply.permissionOutcome,effectStatus:reply.effectStatus})
    return reply
  }
  const disk=(file=first)=>fs.readFileSync(join(cwd,file),'utf8')
  const tools=()=>runtime.choiceTools(OPENAI_CODING_TOOLS).map(t=>t.function)
  const read=(path=first,page)=>call('read_file',{path,...(page===undefined?{}:{page})})
  const write=(file=first,options={})=>call('search_replace',{...edit(file),...options})
  const revoke=()=>authority.revoke(meta,{expectedRevision:authority.get(meta).revision},'local-user:review-fixture')
  return {runtime,call,cwd,disk,tools,read,write,revoke,receipt:()=>runtime.turnReceipts().fileReceipt}
}
const results=[]
async function check(name,fn) {
  try {await fn();results.push({name,pass:true})}
  catch(e){results.push({name,pass:false,reason:e.code??e.name??'error'}); console.error(name,String(e.message).slice(0,180))}
}
async function main() {
  const positive=[
    ['zh',text,names],
    ['en','Fix a.js and b.js in order. Read each file back.',names],
    ['directories','依次修改 src/第一.ts、app/second.test.tsx 与 lib/math.py。每个文件改后读回。',['src/第一.ts','app/second.test.tsx','lib/math.py']],
    ['markdown','依次修复 `a.js` 和 `b.js`。每个文件修改后读回。',names],
    ['guarded zh',text+'不要修改其他文件。',names],['guarded en','Edit a.js and b.js in order. Read each file back. Do not edit other files.',names],
    ['max files','依次修改 '+Array.from({length:8},(_,i)=>i+'.ts').join('、')+'。每个文件读回。',Array.from({length:8},(_,i)=>i+'.ts')]
  ]
  for(const [label,prompt,expected] of positive) await check('route '+label,()=>assert.deepEqual(requestedCodeReviews(prompt),expected))
  const excluded=[
    ['quoted','请翻译“'+text+'”'],['quoted EN',"Translate 'Fix a.js and b.js in order. Read each file back.'"],
    ['quoted zh','阅读『'+text+'』并解释含义'],['code block','请翻译\n```\n'+text+'\n```'],['block quote','> '+text],
    ['example','例如，'+text],['preview','预览一下，'+text],['conditional','若条件通过，再'+text],
    ['deferred','等我批准再'+text],['negated','不能'+text],['not requested','仅分析如何'+text],
    ['dry-run','Dry run only. Edit a.js and b.js in order. Read each file back.'],
    ['do not fix','Do not fix a.js and b.js in order. Read each file back.'],
    ['duplicate',text.replace(second,'A.JS')],['alias',text.replace(second,'./a.js')],
    ['extra alias',text.replace(second,'b.js 和 ./c.js')],['traversal',text.replace(second,'../b.js')],
    ['mixed list',text.replace(second,'b.js 和 c.json')],['mixed quoted',text.replace(second,'b.js 和 `c.json`')],['unlisted',text.replace(' 和 b.js','')],
    ['no readback','依次修改 a.js 和 b.js。'],['no per-file','修改 a.js 和 b.js。读回核对。'],
    ['ambiguous','依次修复 a.js 或 b.js。每个文件都读回。'],['too long',text+'x'.repeat(24000)],
    ['too many','依次修改 '+Array.from({length:9},(_,i)=>i+'.ts').join('、')+'。每个文件读回。']
  ]
  for(const [label,prompt] of excluded) await check('skip '+label,()=>assert.equal(requestedCodeReviews(prompt),undefined))
  await check('narrowing cannot grant a tool',()=>{
    const original=structuredClone(OPENAI_CODING_TOOLS)
    const inspect={path:first,action:'inspect',page:2}
    assert.deepEqual(codeReviewTools([],inspect),[])
    assert.deepEqual(codeReviewTools(original.filter(t=>t.function.name!=='search_replace'),{...inspect,action:'change'}),[])
    assert.deepEqual(codeReviewTools(original),[])
    const fn=codeReviewTools(original,inspect)[0].function
    assert.equal(fn.name,'read_file')
    assert.deepEqual(fn.parameters.properties.path.enum,[first])
    assert.deepEqual(fn.parameters.properties.page.enum,[2])
    assert.deepEqual(fn.parameters.required,['path','page'])
    assert.deepEqual(original,OPENAI_CODING_TOOLS)
  })
  await check('order, matching readback and completion',async()=>{
    const f=await fixture('positive')
    assert.match(f.runtime.fileReplyProblem(),/0\/2/)
    for(const [index,file] of names.entries()){
      assert.deepEqual(f.tools().map(t=>t.name),['read_file'])
      assert.deepEqual(f.tools()[0].parameters.properties.path.enum,[file])
      assert((await f.read(file)).ok)
      assert.deepEqual(f.tools().map(t=>t.name),['search_replace'])
      assert.deepEqual(f.tools()[0].parameters.properties.file_path.enum,[file])
      assert.equal((await f.write(file)).effectStatus,'confirmed')
      assert.equal(f.disk(file),fixed)
      assert.match(f.runtime.fileReplyProblem(),/尚未按要求完整读回/)
      assert.equal(f.receipt().outputs[index].readback,undefined)
      assert.deepEqual(f.tools()[0].parameters.properties.path.enum,[file])
      assert((await f.read(file)).ok)
      assert.equal(f.receipt().outputs[index].readback,'same')
      if(!index)assert.match(f.runtime.fileReplyProblem(),/1\/2/)
    }
    assert.equal(f.runtime.fileReplyProblem(),undefined)
    assert.deepEqual(f.tools(),[])
    assert.equal(f.receipt().confirmed,2)
    assert.equal(f.receipt().reads,4)
    assert(!JSON.stringify(f.receipt()).includes(root))
    f.runtime.beginFileTurn(text)
    assert.match(f.runtime.fileReplyProblem(),/0\/2/)
    assert.equal(f.receipt(),undefined)
  })
  // Held-out stacks vary path depth, file count, syntax, encodings and instructions.
  for (const [id,request,changes] of [
    ['py-utf8','Fix lib/order.py and lib/stock.py in order. Read each file back.',[
      ['lib/order.py','# cents\ndef charge(qty):\n    return qty + 1\n','    return qty + 1','    return qty * 2'],
      ['lib/stock.py','\uFEFF# units\r\ndef available(n):\r\n\treturn n > 1\r\n','\treturn n > 1','\treturn n > 0']
    ]],
    ['ui-mixed','逐一修改 src/names.ts、ui/Badge.vue 以及 ui/styles.css。每个文件修改后重新读回。不要修改其他文件。',[
      ['src/names.ts','export function label() {\n  return "Guest"\n}\n','  return "Guest"','  return "Visitor"'],
      ['ui/Badge.vue','<template>\n  <span>Guest</span>\n</template>','  <span>Guest</span>','  <strong>Visitor</strong>'],
      ['ui/styles.css','.badge {\n  color: black;\n}\n','  color: black;','  color: navy;']
    ]],
    ['nested-same-name','依次修正 「手机/标签.go」 和 「桌面/标签.go」。每个文件改后重读。',[
      ['手机/标签.go','package mobile\nfunc count() int {\n\treturn 8\n}\n','\treturn 8','\treturn 9'],
      ['桌面/标签.go','package desktop\nfunc count() int {\n\treturn 12\n}\n','\treturn 12','\treturn 10']
    ]]
  ])await check('transfer '+id,async()=>{
    const source=Object.fromEntries(changes.map(([file,content])=>[file,content]))
    const f=await fixture(id,source,request)
    for(const [index,[file,content,old_str,new_str]] of changes.entries()){
      assert.deepEqual(f.tools()[0].parameters.properties.path.enum,[file])
      assert((await f.read(file)).ok)
      assert.deepEqual(f.tools()[0].parameters.properties.file_path.enum,[file])
      const result=await f.write(file,{replacements:[{old_str,new_str}]})
      assert.equal(result.effectStatus,'confirmed')
      assert(f.runtime.unverifiedFileReply())
      assert((await f.read(file)).ok)
      assert.equal(f.disk(file),content.replace(old_str,new_str))
      assert.equal(f.receipt().outputs[index].readback,'same')
      for(const [other,before] of changes.slice(index+1))assert.equal(f.disk(other),before)
    }
    assert.equal(f.runtime.fileReplyProblem(),undefined)
    assert.equal(f.receipt().confirmed,changes.length)
    assert.equal(f.receipt().reads,changes.length*2)
    assert.equal(new Set(f.receipt().outputs.map(r=>r.fingerprint)).size,changes.length)
  })
  await check('batch rejected before dispatch',async()=>{
    const f=await fixture('batch')
    assert((await f.read()).ok)
    assert.throws(()=>f.runtime.checkChoiceBatch([{name:'search_replace'},{name:'search_replace'}]),ChoiceToolBlocked)
    assert.throws(()=>f.runtime.checkChoiceBatch([{name:'search_replace'},{name:'read_file'}]),ChoiceToolBlocked)
    assert.equal(f.disk(),old)
    assert.equal(f.receipt().confirmed,0)
    f.runtime.beginFileTurn('读取 a.js 和 b.js。')
    assert.doesNotThrow(()=>f.runtime.checkChoiceBatch([{name:'read_file'},{name:'read_file'}]))
  })
  for(const [label,attempt,before] of [
    ['before inspection',f=>f.write(),false],
    ['wrong file',f=>f.write(second),true],
    ['aliased name',f=>f.write('./a.js'),true],
    ['two paths',f=>f.write(first,{path:second}),true],
    ['string dry run',f=>f.write(first,{dry_run:'true'}),true],
    ['preview',f=>f.write(first,{dry_run:true}),true],
    ['injected digest',f=>f.write(first,{fileReadSha256:'a'.repeat(64)}),true],
    ['revoked grant',f=>{f.revoke();return f.write()},true],
    ['skip ahead',f=>f.read(second),false]
  ])await check('deny '+label,async()=>{
    const f=await fixture(label.replaceAll(' ','-'))
    if(before)assert((await f.read()).ok)
    const response=await attempt(f)
    assert.equal(response.ok,false)
    assert(!response.effectStatus||response.effectStatus==='abandoned')
    assert.equal(f.disk(),old)
    assert.equal(f.disk(second),old)
    assert.equal(f.receipt()?.confirmed??0,0)
    assert(f.runtime.unverifiedFileReply())
  })
  await check('string dry run outside sequence',async()=>{
    const f=await fixture('preview-single',old,'读取 a.js，预览修改。')
    assert((await f.read()).ok)
    const result=await f.write(first,{dry_run:'true'})
    assert.equal(result.reasonKind,'policy')
    assert.equal(f.disk(),old)
    assert.equal(f.receipt().confirmed,0)
  })
  for(const [label,replacements] of [
    ['unchanged',[{old_str:old,new_str:old}]],
    ['cancelled edits',[{old_str:old,new_str:fixed},{old_str:fixed,new_str:old}]]
  ])await check('reject '+label,async()=>{
    const f=await fixture(label.replaceAll(' ','-'))
    assert((await f.read()).ok)
    assert((await planSearchReplace(f.cwd,{file_path:first,replacements,dry_run:true})).ok)
    const response=await f.write(first,{replacements})
    assert.equal(response.ok,false)
    assert.equal(f.receipt().confirmed,0)
    assert.equal(f.disk(),old)
    assert(f.runtime.unverifiedFileReply())
  })
  await check('repeat write blocked before readback',async()=>{
    const f=await fixture('twice')
    assert((await f.read()).ok)
    assert.equal((await f.write()).effectStatus,'confirmed')
    assert.equal((await f.write()).ok,false)
    assert.equal(f.receipt().confirmed,1)
    assert.equal(f.receipt().outputs[0].readback,undefined)
    assert(f.runtime.unverifiedFileReply())
    assert.equal(f.disk(second),old)
  })
  await check('independent edit before write retained',async()=>{
    const f=await fixture('drift-before')
    assert((await f.read()).ok)
    const changed=old+'// independent change'
    fs.writeFileSync(join(f.cwd,first),changed)
    assert.equal((await f.write()).ok,false)
    assert.equal(f.disk(),changed)
    assert.equal(f.receipt().confirmed,0)
  })
  await check('independent edit after write withheld',async()=>{
    const f=await fixture('drift-after')
    assert((await f.read()).ok)
    assert.equal((await f.write()).effectStatus,'confirmed')
    fs.writeFileSync(join(f.cwd,first),'// private external notes')
    const response=await f.read()
    assert.equal(response.ok,false)
    assert(!response.output.includes('private external notes'))
    assert.equal(f.receipt().outputs[0].readback,'different')
    assert.deepEqual(f.tools(),[])
    assert.equal(f.disk(second),old)
    assert(f.runtime.unverifiedFileReply())
  })
  const long=old+'// long source\r\n'.repeat(550)
  await check('all pages required before and after a write',async()=>{
    const f=await fixture('paged',long)
    for(const phase of ['inspect','verify']) {
      const one=await f.read()
      assert(one.ok)
      assert.equal(JSON.parse(one.output).pages,2)
      assert.deepEqual(f.tools()[0].parameters.properties.page.enum,[2])
      if(phase==='verify')assert.equal(f.receipt().outputs[0].readback,undefined)
      assert((await f.read(first,2)).ok)
      if(phase==='inspect')assert.equal((await f.write()).effectStatus,'confirmed')
    }
    assert.equal(f.receipt().outputs[0].readback,'same')
    assert.equal(f.disk(),long.replace('return 1','return 2'))
    assert.deepEqual(f.tools()[0].parameters.properties.path.enum,[second])
  })
  await check('mixed versions do not cover all pages',async()=>{
    const f=await fixture('paged-drift',long)
    assert((await f.read()).ok)
    fs.appendFileSync(join(f.cwd,first),'// update')
    assert((await f.read(first,2)).ok)
    const [next]=f.tools()
    assert.equal(next.name,'read_file')
    assert.deepEqual(next.parameters.properties.path.enum,[first])
    assert.equal(next.parameters.properties.page,undefined)
    assert.equal((await f.write()).ok,false)
  })
  await check('uncertain outcome prevents completion',()=>{
    const evidence=new FileTurnEvidence({cwd:root,path:first,others:[second]})
    evidence.settle('search_replace',false,undefined,{ok:false,effectStatus:'waiting_reconciliation'})
    assert.equal(evidence.problem(),'uncertain')
    assert.equal(evidence.receipt().pending,1)
    assert.equal(evidence.receipt().confirmed,0)
  })
  console.log(JSON.stringify({suite:'code-edit-review',scope:'Node, temporary files and local task stores, synthetic calls',total:results.length,
    passed:results.filter(r=>r.pass).length,failed:results.filter(r=>!r.pass).map(r=>r.name),checks:results.map(r=>r.name)}))
  if(results.some(r=>!r.pass))process.exitCode=1
}
module.exports = { fixture }
if (require.main === module) main().catch(e=>{console.error(e);process.exitCode=1})
