'use strict'
// node --import tsx scripts/verify-r404-selector-tools.cjs [--baseline]
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),{join}=require('node:path'),{Module}=require('node:module')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const root=join(process.cwd(),'tmp','r404')
fs.mkdirSync(root,{recursive:true})
const dir=fs.mkdtempSync(join(root,'selectors-'))
for(const key of ['HOME','TEMP','TMP','TMPDIR','USERPROFILE','APPDATA','LOCALAPPDATA'])process.env[key]=dir
const {catalog}=require('./fixtures/r404-selector-assertions.cjs')
const {proposal}=require('./r404/selector-response.cjs')
const {fixture}=require('./code-edit-review-required.cjs')
const {estimateContextTokens}=require('../src/main/agent/context-compressor.ts')
const {updateSettings}=require('../src/main/settings.ts')
const original=Module._load
Module._load=function(name,...rest) {
  return name==='electron'?{app:{getPath:()=>process.env.CAOGEN_USER_DATA_DIR,isPackaged:false,getAppPath:()=>process.cwd()}}
    :original.call(this,name,...rest)
}
const {OpenAIEngine}=require('../src/main/openaiEngine.ts')
const {AnthropicEngine}=require('../src/main/anthropicEngine.ts')
Module._load=original
const baseline=process.argv.includes('--baseline')
const expectedFirst=new Set(['retention','gate','transposed','strict','stack','pair','signed-zero','ambiguous'])
const expectedLast=new Set(['ambiguous','regression'])
const reminder='读回版本与用户给出的验收断言存在静态冲突。请说明待核对项，不要以项目测试结果代替该断言。'
const tokens=(content,role='tool')=>estimateContextTokens([{role,content}])

function received(body,protocol,local,key,stats) {
  const rows=body.messages??body.input
  const results=protocol==='messages'?rows.flatMap(m=>Array.isArray(m.content)?m.content.filter(c=>c.type==='tool_result'):[])
    :rows.filter(m=>m.role==='tool'||m.type==='function_call_output')
  assert.doesNotMatch(JSON.stringify([body.tools,body.system,body.instructions]),/assertionReview/)
  assert.equal(results.length,local.length)
  let page
  for(const [i,item] of results.entries()) {
    assert.equal(item.tool_call_id??item.call_id??item.tool_use_id,key(i))
    const text=item.content??item.output
    page=JSON.parse(text)
    if(i%3===1) {
      assert.deepEqual([page.status,page.testsRun,page.readbackRequired,page.assertionReview],['confirmed',false,true,undefined])
      continue
    }
    assert.equal(text,local[i].output)
    const hint=page.assertionReview
    if(!hint)continue
    const fields=['kind','phase','assertion','outputSlot','fromParameter','basis']
    if(hint.expectedValueMatchesParameter)fields.push('expectedValueMatchesParameter')
    assert.deepEqual(Object.keys(hint).sort(),fields.sort())
    assert.equal(hint.kind,'mismatch')
    assert.equal(hint.phase,i%3?'after':'before')
    assert.equal(hint.basis,'Static comparison only. 1-based positions. Not executed.')
    assert.equal(hint.outputSlot,1)
    assert.ok(Number.isInteger(hint.assertion)&&hint.assertion>0&&hint.assertion<=16)
    for(const n of [hint.fromParameter,hint.expectedValueMatchesParameter??1])
      assert.ok(Number.isInteger(n)&&n>0&&n<=3)
    const plain=JSON.stringify({...page,assertionReview:undefined})
    const bytes=Buffer.byteLength(text)-Buffer.byteLength(plain)
    stats.maxBytes=Math.max(stats.maxBytes,bytes)
    stats.historyCopies++
    stats.historyBytes+=bytes
    stats.historyTokens+=tokens(text)-tokens(plain)
    if(i===results.length-1)stats.introducedBytes+=bytes
  }
  return page
}

async function trial(sample,protocol,stats) {
  const messages=protocol==='messages',text=sample.request
  const id='sel-'+protocol+'-'+sample.id,key=i=>'test-'+id+'-'+(i+1)
  const f=await fixture(id,sample.source,text)
  updateSettings({language:sample.lang==='ts'?'en':'zh'})
  const local=[],sent=[],events=[]
  const meta={...f.runtime.meta,engine:messages?'anthropic':'openai'}
  const plan=body=>{
    stats.requests++
    const page=received(body,protocol,local,key,stats),i=sent.length
    assert.equal(i,local.length)
    assert.ok(i<=6)
    const messages=JSON.stringify(body),copies=messages.split(reminder).length-1
    if(copies) {
      assert.equal(i,6)
      assert.equal(copies,1)
      assert.ok(f.receipt().outputs.some(row=>row.assertionMismatch))
      stats.reminders++
      stats.reminderBytes+=Buffer.byteLength(reminder)
      stats.reminderTokens+=tokens(reminder,'system')-tokens('','system')
    }
    if(i%3!==2&&i>0) {
      const j=Math.floor((i-1)/3),post=i%3===0,review=page.assertionReview
      assert.equal(page.source,sample.paths[j])
      assert.equal(page.material,f.disk(page.source))
      const expected=(post?expectedLast:expectedFirst).has(sample.group)
      if(!!review!==(!baseline&&expected))stats.misplaced++
      if(review)stats[post?'post':'pre']++
      if(post) {
        const row=f.receipt().outputs[j]
        assert.equal(row.readback,'same')
        stats.readbacks++
        assert.deepEqual(row.assertionMismatch,review&&{assertion:review.assertion,outputSlot:1,fromParameter:review.fromParameter,
          ...(review.expectedValueMatchesParameter?{expectedValueMatchesParameter:review.expectedValueMatchesParameter}:{})})
        if(row.assertionMismatch)stats.notices++
      }
    }
    if(i===6)return
    const file=sample.paths[Math.floor(i/3)]
    let next={name:'read_file',input:{path:file}}
    if(i%3===1) {
      const {pair,matches}=proposal(page,text)
      if(matches!==null)stats[matches===1?'unique':matches===0?'none':'ambiguous']++
      next={name:'search_replace',input:{file_path:file,replacements:[pair]}}
    }
    assert.deepEqual(body.tools.map(t=>(t.function??t).name),[next.name])
    sent.push(next)
    return {...next,id:key(i)}
  }
  const track=e=>events.push(e)
  const engine=messages?new AnthropicEngine(meta,track,undefined,0,{
    getRun:()=>undefined,requiresThinkingSignature:()=>false,modelAttempts:{execute:async req=>{
      const next=plan(req.body)
      return next?{stopReason:'tool_use',contentBlocks:[{...next,type:'tool_use'}]}:
        {text:'Recorded.',stopReason:'end_turn',contentBlocks:[{type:'text',text:'Recorded.'}]}
    }}
  }):new OpenAIEngine(meta,track)
  const runtime=Object.create(f.runtime)
  runtime.executeToolWithPermission=async(name,input,callId)=>{
    assert.equal(callId,key(local.length))
    assert.deepEqual({name,input},sent[local.length])
    const result=await f.call(name,input)
    local.push(result)
    assert.ok(result.ok,result.output.slice(0,120))
    stats.calls++
    if(name==='search_replace')stats.writes++
    return result
  }
  engine.nativeToolRuntime=runtime
  const controller=new AbortController()
  if(messages) {
    const target={providerId:'offline',model:'offline',endpoint:'http://127.0.0.1:1/v1/messages',credentialProvider:{authMode:'none'}}
    const turn=[{role:'user',content:[{type:'text',text}]}]
    for(let i=0;i<7;i++) {
      const {result,offered}=await engine.executeMessageAttempt(target,turn,controller)
      assert.equal(await engine.handleMessageResult(result,target,offered,i,turn,controller),i===6)
    }
  } else {
    engine.fetchWithRetry=async(_url,init,_signal,_auth,consume)=>{
      const next=plan(JSON.parse(init.body))
      const fn=next&&{name:next.name,arguments:JSON.stringify(next.input)}
      const data=protocol==='chat'?{choices:[next?
        {finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:next.id,type:'function',function:fn}]}}:
        {finish_reason:'stop',message:{role:'assistant',content:'Recorded.'}}]}:
        next?{status:'completed',output:[{...fn,type:'function_call',call_id:next.id}]}:
          {status:'completed',output_text:'Recorded.'}
      return consume(Response.json(data),()=>{})
    }
    const payload={text,messageId:'selector',images:[],documents:[]}
    const auth={baseUrl:'http://127.0.0.1:1/v1',authMode:'none',available:true,headers:{}}
    if(protocol==='chat')await engine.runChatCompletion(payload,controller,auth)
    else await engine.runResponsesLoop(payload,controller,auth)
  }
  const stored=events.filter(e=>e.kind==='tool-result')
  assert.equal(stored.length,6)
  for(const [i,event] of stored.entries())assert.deepEqual([event.content,event.toolUseId],[local[i].output,key(i)])
  assert.deepEqual(f.receipt().codeReview,{verified:2,total:2})
  assert.deepEqual(f.tools(),[])
  assert.equal(f.runtime.fileReplyProblem(),undefined)
  return {id:sample.id,disk:Object.fromEntries(sample.paths.map(file=>[file,f.disk(file)]))}
}
async function main() {
  const all=[]
  for(const protocol of ['chat','responses','messages']) {
    const stats={protocol,requests:0,calls:0,writes:0,readbacks:0,pre:0,post:0,misplaced:0,notices:0,unique:0,none:0,ambiguous:0,
      reminders:0,reminderBytes:0,reminderTokens:0,
      introducedBytes:0,maxBytes:0,historyCopies:0,historyBytes:0,historyTokens:0}
    const results=[]
    for(const sample of catalog())results.push(await trial(sample,protocol,stats))
    all.push({stats,results})
  }
  const {grade}=require('./verify-r404-selector-oracle.cjs')
  for(const {stats,results} of all) {
    const failures=[]
    let inputs=0,wrong=0
    for(const {id,disk} of results)for(const [i,row] of grade(id,disk).entries()) {
      inputs+=row.inputs
      wrong+=row.wrong
      if(row.wrong)failures.push([id,i+1,row.wrong])
    }
    console.log(JSON.stringify({...stats,inputs,wrong,failed:failures.length,failures}))
    assert.deepEqual([stats.requests,stats.calls,stats.writes,stats.readbacks,inputs],[224,192,64,64,46656])
    assert.deepEqual([stats.pre,stats.post,stats.misplaced,stats.notices],baseline?[0,0,0,0]:[32,8,0,8])
    assert.deepEqual([stats.unique,stats.ambiguous,stats.none],baseline?[0,0,0]:[24,8,0])
    assert.equal(stats.reminders,baseline?0:4)
    assert.equal(stats.historyCopies,baseline?0:164)
    assert.ok(stats.maxBytes<=400)
    assert.deepEqual([failures.length,wrong],baseline?[40,16012]:[18,5904])
  }
}
main().catch(err=>{console.error(err);process.exitCode=1})
