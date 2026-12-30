'use strict'

// node --import tsx scripts/verify-r404-inline-tools.cjs [--baseline]
// Real file runtime and transport message builders. All model replies are
// simulated in memory. Never execute supplied assertions or call a provider.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {Module}=require('node:module')
const {join}=require('node:path')
const sandbox=join(process.cwd(),'tmp','r404')
fs.mkdirSync(sandbox,{recursive:true})
const scratch=fs.mkdtempSync(join(sandbox,'inline-'))
for(const key of ['TMP','TEMP','TMPDIR','APPDATA','LOCALAPPDATA','HOME','USERPROFILE'])process.env[key]=scratch
const {catalog}=require('./fixtures/r404-inline-assertions.cjs')
const {proposal}=require('./r404/inline-response.cjs')
const {fixture}=require('./code-edit-review-required.cjs')
const {updateSettings}=require('../src/main/settings.ts')
const {estimateContextTokens}=require('../src/main/agent/context-compressor.ts')
const original=Module._load
Module._load=function(name,...rest) {
  if(name==='electron')return {app:{getPath:()=>process.env.CAOGEN_USER_DATA_DIR,isPackaged:false,getAppPath:()=>process.cwd()}}
  return original.call(this,name,...rest)
}
const {OpenAIEngine}=require('../src/main/openaiEngine.ts')
const {AnthropicEngine}=require('../src/main/anthropicEngine.ts')
Module._load=original
const baseline=process.argv.includes('--baseline')
const protocols=['chat','responses','messages']
const counters=()=>({projects:0,requests:0,calls:0,writes:0,readbacks:0,pre:0,post:0,misplaced:0,
  introducedBytes:0,maxBytes:0,historyCopies:0,historyBytes:0,historyTokens:0})
const tokens=text=>estimateContextTokens([{role:'tool',content:text}])

function wireRecords(body,kind,stats) {
  const rows=body.messages??body.input
  const map=new Map()
  const outputs=kind==='messages'
    ? rows.flatMap(row=>Array.isArray(row.content)?row.content.filter(c=>c.type==='tool_result'):[])
    : rows.filter(row=>row.role==='tool'||row.type==='function_call_output')
  for (const row of outputs) {
    const id=row.tool_call_id??row.call_id??row.tool_use_id
    assert.ok(id && !map.has(id))
    const text=row.content??row.output
    map.set(id,text)
    if(!text.includes('"assertionReview"'))continue
    const page=JSON.parse(text)
    const hint=page.assertionReview
    assert.ok(hint && page.material)
    assert.deepEqual(Object.keys(hint).sort(),['kind','phase','assertion','outputSlot','fromParameter',
      'expectedValueMatchesParameter','basis'].sort())
    assert.equal(hint.basis,'Static comparison only. 1-based positions. Not executed.')
    for(const key of ['assertion','outputSlot','fromParameter','expectedValueMatchesParameter']) {
      assert.ok(Number.isInteger(hint[key])&&hint[key]>=1&&hint[key]<=(key==='assertion'?4:3))
    }
    delete page.assertionReview
    const clean=JSON.stringify(page)
    const bytes=Buffer.byteLength(text)-Buffer.byteLength(clean)
    stats.historyCopies++
    stats.historyBytes+=bytes
    stats.historyTokens+=tokens(text)-tokens(clean)
    stats.maxBytes=Math.max(stats.maxBytes,bytes)
  }
  assert.doesNotMatch(JSON.stringify([body.tools,body.system,body.instructions]),/assertionReview/)
  return map
}

async function replay(sample,kind,round,stats,f) {
  const text=sample.request
  const messages=kind==='messages'
  const local=[],events=[],sent=[]
  const meta={...f.runtime.meta,engine:messages?'anthropic':'openai'}
  const callId=i=>'test-'+meta.id+'-'+(i+1+(round-1)*6)
  const controller=new AbortController()
  if(round===2)f.runtime.beginFileTurn(text)
  assert.equal(f.receipt(),undefined)
  stats.projects++
  function plan(body) {
    stats.requests++
    const i=sent.length
    assert.ok(i<=6)
    const records=wireRecords(body,kind,stats)
    assert.deepEqual([...records.keys()],local.map((_,j)=>callId(j)))
    for(const [j,saved] of local.entries()) {
      if(j%3!==1)assert.equal(records.get(callId(j)),saved.output)
    }
    const last=i?records.get(callId(i-1)):undefined
    let page
    if (i) {
      const index=Math.floor((i-1)/3)
      const action=(i-1)%3
      const file=sample.paths[index]
      assert.ok(last)
      page=JSON.parse(last)
      if(action!==1) {
        assert.equal(last,local[i-1].output)
        assert.equal(page.source,file)
        assert.equal(page.material,f.disk(file))
        if(action===2) {
          assert.equal(f.receipt().outputs[index].readback,'same')
          stats.readbacks++
        }
        const hint=page.assertionReview
        if(hint) {
          assert.equal(hint.kind,'mismatch')
          assert.equal(hint.phase,action===0?'before':'after')
          const bytes=Buffer.byteLength(last)-Buffer.byteLength(JSON.stringify({...page,assertionReview:undefined}))
          stats.introducedBytes+=bytes
          if(action===0) stats.pre++
          else stats.post++
        }
        const expectedBefore=round===1?['rotation','different','record','scalar','hidden'].includes(sample.group):index===1
        const expectedAfter=round===1 && sample.group==='initially-right' && index===1
        if(Boolean(hint)!==(!baseline && (action===0?expectedBefore:expectedAfter)))stats.misplaced++
      } else {
        assert.equal(page.status,'confirmed')
        assert.equal(page.readbackRequired,true)
        assert.equal(page.testsRun,false)
        assert.equal(page.assertionReview,undefined)
        stats.writes++
      }
    }
    if(i===6)return
    const file=sample.paths[Math.floor(i/3)]
    const next=i%3===1
      ? {name:'search_replace',input:{file_path:file,replacements:[proposal(page,text,round)]}}
      : {name:'read_file',input:{path:file}}
    assert.deepEqual(body.tools.map(t=>(t.function??t).name),[next.name])
    sent.push(next)
    return {...next,id:callId(i)}
  }
  const track=e=>events.push(e)
  const engine=messages?new AnthropicEngine(meta,track,undefined,0,{
    getRun:()=>undefined,requiresThinkingSignature:()=>false,modelAttempts:{execute:async request=>{
      const action=plan(request.body)
      return action?{stopReason:'tool_use',contentBlocks:[{...action,type:'tool_use'}]}:
        {text:'Recorded.',stopReason:'end_turn',contentBlocks:[{type:'text',text:'Recorded.'}]}
    }}
  }):new OpenAIEngine(meta,track)
  const runtime=Object.create(f.runtime)
  runtime.executeToolWithPermission=async(name,input,toolId)=>{
    assert.equal(toolId,callId(local.length))
    assert.deepEqual({name,input},sent[local.length])
    const actual=await f.call(name,input)
    local.push(actual)
    assert.ok(actual.ok,actual.output.slice(0,160))
    stats.calls++
    return actual
  }
  engine.nativeToolRuntime=runtime
  if(messages) {
    const turn=[{role:'user',content:[{type:'text',text}]}]
    const target={providerId:'offline',model:'offline',endpoint:'http://127.0.0.1:1/v1/messages',credentialProvider:{authMode:'none'}}
    for(let i=0;i<7;i++) {
      const {result,offered}=await engine.executeMessageAttempt(target,turn,controller)
      const done=await engine.handleMessageResult(result,target,offered,i,turn,controller)
      assert.equal(done,i===6)
    }
  } else {
    engine.fetchWithRetry=async(_url,init,_signal,_auth,consume)=>{
      const next=plan(JSON.parse(init.body))
      const fn=next && {name:next.name,arguments:JSON.stringify(next.input)}
      const data=kind==='chat'?{choices:[next?
        {finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:next.id,type:'function',function:fn}]}}:
        {finish_reason:'stop',message:{role:'assistant',content:'Recorded.'}}]}:
        next?{status:'completed',output:[{...fn,type:'function_call',call_id:next.id}]}:
          {status:'completed',output_text:'Recorded.'}
      return consume(Response.json(data),()=>{})
    }
    const payload={text,messageId:'inline-'+round,images:[],documents:[]}
    const auth={baseUrl:'http://127.0.0.1:1/v1',authMode:'none',available:true,headers:{}}
    if(kind==='chat')await engine.runChatCompletion(payload,controller,auth)
    else await engine.runResponsesLoop(payload,controller,auth)
  }
  const stored=events.filter(e=>e.kind==='tool-result')
  assert.equal(stored.length,6)
  for(const [i,result] of stored.entries()) {
    assert.equal(result.content,local[i].output)
    assert.equal(result.toolUseId,callId(i))
  }
  assert.deepEqual(f.receipt().codeReview,{verified:2,total:2})
  assert.equal(f.receipt().confirmed,2)
  assert.equal(f.receipt().failed,0)
  assert.deepEqual(f.tools(),[])
  assert.equal(f.runtime.fileReplyProblem(),undefined)
  return Object.fromEntries(sample.paths.map(file=>[file,f.disk(file)]))
}

function results(stats,observations) {
  const {grade}=require('./verify-r404-inline-oracle.cjs')
  const failed=[]
  let cases=0,wrong=0
  for(const {id,disk} of observations) {
    for(const [i,row] of grade(id,disk).entries()) {
      if(row.wrong) failed.push([id,i+1,row.wrong])
      cases+=row.cases
      wrong+=row.wrong
    }
  }
  return {...stats,cases,wrong,failed:failed.length,failures:failed}
}
async function main() {
  const measured=[]
  for(const kind of protocols) {
    const counts=[counters(),counters()],cases=[[],[]]
    for(const sample of catalog()) {
      const id='inline-'+kind+'-'+sample.id
      const f=await fixture(id,sample.source,sample.request)
      updateSettings({language:sample.lang==='ts'?'en':'zh'})
      for(let i=0;i<(sample.group==='initially-right'?2:1);i++) {
        const disk=await replay(sample,kind,i+1,counts[i],f)
        cases[i].push({id:sample.id,disk})
      }
    }
    measured.push({kind,counts,cases})
  }
  // The private evaluator is loaded only when all transports have completed.
  for(const {kind,counts,cases} of measured) {
    const first=results(counts[0],cases[0]),second=results(counts[1],cases[1])
    console.log(JSON.stringify({kind,first,second}))
    for(const row of [first,second]) {
      assert.equal(row.requests,row.projects*7)
      assert.equal(row.calls,row.projects*6)
      assert.equal(row.readbacks,row.projects*2)
      assert.equal(row.writes,row.projects*2)
      assert.equal(row.misplaced,0)
      assert.ok(row.maxBytes<=400)
    }
    assert.equal(first.cases,2816)
    assert.deepEqual([first.pre,first.post,first.historyCopies],baseline?[0,0,0]:[20,2,92])
    assert.deepEqual([second.pre,second.post,second.historyCopies],baseline?[0,0,0]:[2,0,6])
    assert.equal(first.failed,baseline?22:8)
    assert.equal(second.failed,baseline?2:0)
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
