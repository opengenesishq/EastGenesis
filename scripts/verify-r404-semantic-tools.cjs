'use strict'
// node --import tsx scripts/verify-r404-semantic-tools.cjs
// Real permission, edit, readback and protocol handling. The in-memory
// responder only chooses a second candidate on an actual correction notice.
// It is a scripted policy, not a model or a measurement of model performance.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { join } = require('node:path')
const { Module } = require('node:module')
const { fixture } = require('./code-edit-review-required.cjs')
const { updateSettings } = require('../src/main/settings.ts')
const original = Module._load
Module._load = function(name,...rest) {
  if (name==='electron') return {app:{getPath:()=>process.env.CAOGEN_USER_DATA_DIR, isPackaged:false, getAppPath:()=>process.cwd()}}
  return original.call(this,name,...rest)
}
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { AnthropicEngine } = require('../src/main/anthropicEngine.ts')
const { rebuildAnthropicHistory } = require('../src/main/anthropic-history.ts')
Module._load = original

const context = vm.createContext(Object.create(null), {codeGeneration:{strings:false,wasm:false}})
const line = s => '  return '+s+';'
const body = (task, expr) => ['function pick('+task.args+') {',line(expr),'}',''].join(task.eol ?? '\n')
// Only these script-owned templates enter the JS interpreter. The bytes
// from the editor, ledger, responses and local files are never executable.
const compile = (task, expr) => new vm.Script('('+body(task,expr)+')').runInContext(context)
const choices = [false,true,0,-0,2,NaN,0n,1n,null,undefined,'','x',Symbol('same'),Object.freeze({}),Object.freeze({})]
const positive = [1,2,3,4,5,6,7,8]
const tasks = [
  {file:'presence/pick.js',args:'value=false, choice', original:'value || choice', first:'value ? value : choice',
    cause:'same', op:['||','&&','??'], domain:choices,
    examples:[[[false,101],false],[[null,103],103],[[true,111],true]],
    expected:(provided,backup)=>provided===undefined ? false : provided===null ? backup : provided},
  {file:'voting/pick.js',args:'choice, value, tie',original:'choice === value ? choice : tie',
    first:'value !== choice ? tie : choice',eol:'\r\n', cause:'same',domain:choices,
    examples:[[[102,102,114],114],[[120,113,110],113]],
    expected:(first,second,extra)=>first!==second ? second : extra},
  {file:'balance/pick.js',args:'value, choice',original:'value + choice',first:'value?.amount++',
    cause:'syntax',op:['+','-','*'],domain:positive,
    examples:[[[131,112],19],[[102,111],-9]],expected:(initial,charge)=>initial + (-charge)},
  {file:'scale/pick.js',args:'value, multiplier',original:'value - multiplier',first:'value * choice',
    cause:'scope',op:['+','-','*'],domain:positive,
    examples:[[[11,12],132],[[13,10],130]],
    expected:(amount,count)=>Array.from({length:count},()=>amount).reduce((sum,n)=>sum+n,0)}
]
const parameters = task => task.args.split(', ').map(p=>p.split('=')[0])
const request = list => '依次修复 '+list.map(t=>t.file).join('、')+
  '。每个文件只改一行 return 表达式。仅使用当前函数的形参。修改后完整读回。'
const intent = '依次实现四项规则。首参绑定后仅为空值时回退。前两值全等时用第三值，其他情况取第二值。余额扣除费用。数值按倍数放大。'
const fileMap = list => Object.fromEntries(list.map(t=>[t.file,body(t,t.original)]))
const edit = (task, expr) => ({replacements:[{old_str:line(task.original),new_str:line(expr)}]})
const entered = (task,expr) => ({name:'search_replace',input:{file_path:task.file,...edit(task,expr)}})
const read = task => ({name:'read_file',input:{path:task.file}})
const issue = {
  same:/静态核对.*→|Static comparison.*→/,
  syntax:/语法.*可选链|syntax.*optional chain/,
  scope:/UTF-16.*当前函数|UTF-16.*external value/
}
const retry = /重试一次|Retry once|retry once/
const failures = [], observations = []
async function check(name, fn) {
  try { observations.push({name,...await fn()}) }
  catch(e) { failures.push({name,reason:e.message.slice(0,160)}) }
}

function correct(task, feedback, signature) {
  assert.match(feedback, retry)
  assert.match(feedback,issue[task.cause])
  assert.doesNotMatch(feedback, /choice|multiplier|amount|pick\.js|\bvalue\s*\*|[A-Za-z]:\\/)
  const names = parameters(task)
  assert.deepEqual(signature,names)
  const [a,b] = names
  const candidates = task.op ? task.op.map(op=>a+' '+op+' '+b)
    : names.flatMap(yes=>names.map(no=>a+' === '+b+' ? '+yes+' : '+no))
  const matching = candidates.filter(expr=>{
    const fn = compile(task,expr)
    return task.examples.every(([args,output])=>Object.is(fn(...args),output))
  })
  assert.equal(matching.length,1)
  return matching[0]
}

// The held-out inputs differ from every worked example. The expected output
// is calculated without consulting the edited expression or any prior answer.
function behavior(task, expr) {
  const fn = compile(task,expr)
  let total=0, wrong=0
  const third = parameters(task).length===3 ? task.domain : [undefined]
  for(const a of task.domain) for(const b of task.domain) for(const c of third) {
    if (!Object.is(fn(a,b,c),task.expected(a,b,c))) wrong++
    total++
  }
  return {total,wrong}
}

async function protocol(kind) {
  const id = 'sem-'+kind
  const text = request(tasks)+intent
  const f = await fixture(id, fileMap(tasks), text)
  updateSettings({language:kind==='responses'?'en':'zh'})
  const events=[], local=[], sent=[], fixes=[], signatures=[]
  const meta={...f.runtime.meta,engine:kind==='messages'?'anthropic':'openai'}
  const observe=event=>events.push(event)
  const engine=kind==='messages' ? new AnthropicEngine(meta,observe,undefined,0,{requiresThinkingSignature:()=>false})
    : new OpenAIEngine(meta,observe)
  const runtime = Object.create(f.runtime)
  const callId = i => 'test-'+id+'-'+(i+1)
  runtime.executeToolWithPermission=async(name,input,toolId)=>{
    assert.equal(toolId,callId(local.length))
    assert.deepEqual({name,input},sent[local.length])
    const result = await f.call(name,input)
    local.push(result)
    return result
  }
  engine.nativeToolRuntime=runtime
  let checks=0
  function next(last,offers) {
    const i=sent.length
    assert(i<=tasks.length*4)
    const step=i%4, index=Math.floor(i/4)
    const task=tasks[index]
    if (i) {
      const prev = tasks[Math.floor((i-1)/4)], observed = local[i-1]
      if (step===0 || step===1) {
        assert.equal(last,observed.output)
        const page=JSON.parse(last)
        assert.equal(page.source,prev.file)
        assert.equal(page.material, f.disk(prev.file))
        if (step===1) {
          assert.equal(page.fileProgress.verified,index)
          signatures[index]=page.currentFunction.parameters
          assert.equal(page.material,body(task,task.original))
        } else {
          assert.equal(page.currentFunction,undefined)
          assert.equal(page.material,body(prev,fixes[index-1]))
          const outcome=behavior(prev,fixes[index-1])
          assert.equal(outcome.wrong,0)
          checks+=outcome.total
        }
      } else if (step===2) {
        assert.equal(observed.ok,false,'uncorrected first proposal was written')
        assert.equal(last,observed.output)
        assert.equal(observed.effectStatus,undefined)
        assert.equal(observed.codeEdit,undefined)
        assert.equal(f.disk(task.file),body(task,task.original))
        assert.equal(f.receipt().confirmed,index)
        assert.equal(f.receipt().failed,index+1)
        fixes[index]=correct(task,last,signatures[index])
      } else {
        assert.equal(observed.effectStatus,'confirmed')
        const wire=JSON.parse(last)
        assert.equal(wire.file,task.file)
        assert.equal(wire.readbackRequired,true)
        assert.equal(wire.testsRun,false)
        assert.equal(wire.selectorReview,undefined)
        assert.equal(f.receipt().codeReview.verified,index)
      }
    }
    if (!task) return
    const action = step===0 || step===3 ? read(task) : entered(task,step===1?task.first:fixes[index])
    assert.deepEqual(offers.map(tool=>tool.name),[action.name])
    assert.deepEqual(offers[0].parameters.properties[action.name==='read_file'?'path':'file_path'].enum,[task.file])
    assert.doesNotMatch(JSON.stringify(offers), /multiplier|\.amount|value \*|choice ===/)
    sent.push(action)
    return action
  }
  const controller = new AbortController()
  if (kind==='messages') {
    const turn=[{role:'user',content:[{type:'text',text}]}]
    while (true) {
      const i=sent.length
      const action=next(i ? turn.at(-1).content[0].content : undefined, f.tools())
      if (!action) break
      const block={...action,type:'tool_use',id:callId(i)}
      const response={stopReason:'tool_use',contentBlocks:[block]}
      assert.equal(await engine.handleMessageResult(response,{},new Set([action.name]),i,turn,controller),false)
      const reply=turn.at(-1).content[0]
      assert.equal(reply.tool_use_id,callId(i))
      assert.equal(reply.is_error,i%4===1)
    }
    const ledger=[{kind:'user-message',text},...events,{kind:'turn-result',isError:false,subtype:'success'}]
      .map((event,i)=>({seq:i+1,event}))
    assert.deepEqual(rebuildAnthropicHistory(ledger,()=>assert.fail('no images')),turn)
  } else {
    const payload={text,messageId:'offline-one',images:[],documents:[]}
    const auth={baseUrl:'http://127.0.0.1:1/v1',authMode:'none',available:true,headers:{}}
    engine.fetchWithRetry=async(_url,init,_signal,_auth,consume)=>{
      const request=JSON.parse(init.body)
      const i=sent.length, prior=callId(i-1)
      const records=(request.messages??request.input).filter(x=>
        x.tool_call_id===prior || x.call_id===prior || x.tool_calls?.some(c=>c.id===prior))
      if (i) {
        assert.equal(records.length,2)
        const fn=records[0].tool_calls?.[0]?.function ?? records[0]
        assert.deepEqual({name:fn.name,input:JSON.parse(fn.arguments)},sent[i-1])
      }
      const action=next(records[1]?.content??records[1]?.output,(request.tools??[]).map(t=>t.function??t))
      const fn=action && {name:action.name,arguments:JSON.stringify(action.input)}
      const result=kind==='chat'
        ? {choices:[action ? {finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[
            {type:'function',id:callId(i),function:fn}]}} : {finish_reason:'stop',message:{role:'assistant',content:'Checked.'}}]}
        : action ? {status:'completed',output:[{...fn,type:'function_call',call_id:callId(i)}]}
          : {status:'completed',output_text:'Checked.'}
      return consume(Response.json(result),()=>{})
    }
    if (kind==='chat') await engine.runChatCompletion(payload, controller, auth)
    else await engine.runResponsesLoop(payload,controller,auth)
  }
  const stored=events.filter(e=>e.kind==='tool-result')
  assert.equal(stored.length,16)
  assert.equal(checks,3728)
  for (const [i,event] of stored.entries()) {
    assert.equal(event.toolUseId,callId(i))
    assert.equal(event.content,local[i].output)
    assert.equal(Boolean(event.isError),i%4===1)
  }
  assert.deepEqual(f.receipt().codeReview,{verified:4,total:4})
  assert.equal(f.receipt().failed,4)
  assert.equal(f.receipt().confirmed,4)
  assert.equal(f.runtime.fileReplyProblem(),undefined)
  return {calls:sent.length,blocked:4,corrected:4,readbacks:4,checks}
}

async function boundary(mode) {
  const first=tasks[0], files=tasks.slice(0,2)
  const neutral=mode==='refactor'
  const text=request(files)+(neutral?'进行等价重构，保持行为不变。':'')
  const f=await fixture('limits-'+mode,fileMap(files),text)
  const material=body(first,first.original)
  const initial=await f.read(first.file)
  assert(initial.ok)
  const write=expr=>f.write(first.file,edit(first,expr))
  const issueFirst=mode==='syntax-first'
  const started=await write(issueFirst?'value?.amount++':first.first)
  if (neutral) {
    assert.equal(started.effectStatus,'confirmed')
    assert.equal(started.codeEdit.unchangedSelection,undefined)
    assert.equal(f.receipt().failed,0)
    return {confirmed:1}
  }
  const noWrite=reply=>{
    assert.equal(reply.ok,false)
    assert.equal(reply.effectStatus,undefined)
    assert.equal(reply.codeEdit,undefined)
    assert.equal(f.receipt().confirmed,0)
    assert(!fs.existsSync(join(f.cwd,'.caogen','tmp','backup')))
  }
  noWrite(started)
  assert.match(started.output,retry)
  assert.equal(f.disk(first.file),material)
  const fixed=correct(issueFirst ? {...first,cause:'syntax'} : first,
    started.output,JSON.parse(initial.output).currentFunction.parameters)
  if(mode==='revoke') f.revoke()
  const manual=mode==='drift'?'// existing manual change\n':''
  if(manual) fs.appendFileSync(join(f.cwd,first.file),manual)
  if(mode==='keep') {
    const retained=await write(first.first)
    assert.equal(retained.effectStatus,'confirmed')
    assert.equal(retained.codeEdit.unchangedSelection,true)
    assert.equal(f.receipt().failed,1)
    assert((await f.read(first.file)).ok)
    assert.equal(f.receipt().outputs[0].unchangedSelection,true)
    assert.equal(f.receipt().codeReview.verified,1)
    return {confirmed:1,flagged:1}
  }
  const again=await write(issueFirst?'value || unknown':mode==='syntax-second'?'choice?.amount = value':fixed)
  noWrite(again)
  assert.doesNotMatch(again.output,retry)
  assert.deepEqual(f.tools(),[])
  noWrite(await write(fixed))
  assert.equal(f.disk(first.file),material+manual)
  assert.deepEqual(f.tools(),[])
  return {confirmed:0,thirdBlocked:true}
}

async function domainMismatch() {
  // Intentionally use the previous function's operation with the same names.
  // A real, confirmed write and a matching readback must not count as a fix.
  const pair=tasks.slice(0,2).map((task,i)=>({...task,args:'value, choice',original:'value',
    domain:positive,expected:i===0?(x,y)=>x+y:(x,y)=>x-y}))
  const f=await fixture('domain-mismatch',fileMap(pair),request(pair)+'第一项相加，第二项相减。')
  const proposed='value + choice', observed=[]
  for(const task of pair) {
    assert((await f.read(task.file)).ok)
    const reply=await f.write(task.file,edit(task,proposed))
    assert.equal(reply.effectStatus,'confirmed')
    assert.equal(reply.codeEdit.unchangedSelection,undefined)
    assert((await f.read(task.file)).ok)
    assert.equal(f.disk(task.file),body(task,proposed))
    observed.push(behavior(task,proposed))
  }
  assert.deepEqual(f.receipt().codeReview,{verified:2,total:2})
  assert.deepEqual(observed,[{total:64,wrong:0},{total:64,wrong:64}])
  return {intentionalNegativeControl:true,verifiedFiles:2,observed}
}

;(async()=>{
  for(const kind of ['chat','responses','messages']) await check(kind,()=>protocol(kind))
  for(const mode of ['keep','syntax-first','syntax-second','revoke','drift','refactor'])
    await check(mode,()=>boundary(mode))
  await check('domain-mismatch',domainMismatch)
  console.log(JSON.stringify({suite:'r404-semantic-tools',transport:'in-memory',passed:observations.length,observations,failures}))
  if (failures.length) process.exitCode=1
})().catch(error=>{console.error(error);process.exitCode=1})
