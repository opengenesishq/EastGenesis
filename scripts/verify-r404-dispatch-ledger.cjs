'use strict'
// node --import tsx scripts/verify-r404-dispatch-ledger.cjs
// Synthetic fetches. Exercise the actual SQLite attempts, holds, completions,
// restrictions on late callbacks, authoritative refusals and unknown charges.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { root, create, metaFor, task, updateSettings, queryPersistedModelAttempts } = require('./verify-r404-routing.cjs')
const { nativeRequestBudgetInput } = require('../src/main/model/native-request-budget.ts')
const { ModelRouteError } = require('../src/main/model/model-route-error.ts')
const { consumeWithNativeHttpRefusal } = require('../src/main/model/native-http-refusal.ts')
const { executePersistedModelAttempt, ModelAttemptPersistenceError, ModelAttemptOperationError } = require('../src/main/task/model-attempt-runtime.ts')
const { readBudgetDocument } = require('../src/main/budget/request-budget-store.ts')

const model='gpt-4o'
const provider = create({name:'Synthetic dispatcher',models:[model],advancedConfig:{schemaVersion:1,modelProfiles:[{
  model,capabilities:['text','tools'],contextWindow:128000,
  pricing:{currency:'USD',inputPerMillion:0.2,outputPerMillion:1,source:'user'}
}]}})
const providerId=provider.id
updateSettings({language:'zh',defaultProviderId:providerId,defaultModel:model})
let requests=0, network=0
const deny=()=>{network++;throw Error('No external transport')}
global.fetch=require('node:net').Socket.prototype.connect=require('node:net').Server.prototype.listen=deny
const body=JSON.stringify({model,max_tokens:2048,messages:[{role:'user',content:'Short synthetic response.'}]})
const refusal=()=>new ModelRouteError('ROUTING_MANUAL_TARGET_UNAVAILABLE','Synthetic local refusal')
const apparentRefusal=()=>new Error('Provider credential lease rejected: unavailable')
const results=[]
const cancelled=['cancelled','released',0]
const uncertain=['failed','unknown',1]
const successful=['succeeded','settled',1]
const expectations={
  'unavailable-before':cancelled,'unavailable-after-approval':cancelled,'masked-refusal':cancelled,
  'refusal-formatter-failed':cancelled,'unchecked-send':cancelled,'wire-change':cancelled,
  'cancel-before':cancelled,'budget-cut':cancelled,'budget-relaxed-with-new-spend':cancelled,
  'session-reused':cancelled,'project-change':cancelled,'different-goal':cancelled,'different-task':cancelled,
  'not-instrumented':['failed','unknown',0],'opaque-after-check':['failed','unknown',0],
  'sync-fetch-error':uncertain,'async-fetch-error':uncertain,'remote-route-error':uncertain,
  'fake-rate-limit':uncertain,'second-send':uncertain,'second-check':uncertain,
  'parse-error':uncertain,'partial-error':uncertain,'cancel-after':['cancelled','unknown',1],
  'rate-limit':['failed','settled',1],'accepted':successful,'late-abort-success':successful,
  'late-callback':successful,'stale-opaque':['failed','unknown',0],
  'completion-failed-before':['started','released',0],'completion-failed-after':['started','unknown',1]
}
function check(mode,part,action) {
  try{action();results.push({ok:true})}
  catch(e){results.push({ok:false,label:mode+' '+part});console.error('FAIL',mode,part,e.code??e.name)}
}
async function runOne(mode) {
  const meta=metaFor(providerId)
  Object.assign(meta,{model,routingScope:'fixed'})
  if(mode==='budget-relaxed-with-new-spend') meta.budgetUsd=1
  const run=await task(meta), abort=new AbortController()
  const input={runId:run.id,sessionId:meta.id,requestId:randomUUID(),rootDir:root,model,providerId,
    protocol:'openai.chat-completions',adapterVersion:'openai-engine-v1',context:body,routeReason:'synthetic',
    budgetScope:nativeRequestBudgetInput({meta,model,providerId,body,rootDir:root})}
  assert(input.budgetScope.estimatedUsd>0.001)
  let calls=0, reenter, caught, after, lateFailed=false
  global.fetch=()=>{
    calls++
    requests++
    switch(mode) {
      case 'sync-fetch-error': throw apparentRefusal()
      case 'async-fetch-error': return Promise.reject(apparentRefusal())
      case 'remote-route-error': throw refusal()
      case 'fake-rate-limit': throw Object.assign(new Error('429'),{status:429})
      case 'rate-limit': return Promise.resolve(new Response('',{status:429}))
      case 'cancel-after': abort.abort();throw abort.signal.reason
      case 'late-abort-success': abort.abort();break
    }
    return Promise.resolve(new Response('OK'))
  }
  async function operation(before,prepare){
    const submit=()=>prepare(async send=>{
      const sendOnce=()=>send('http://127.0.0.1:1/v1/chat/completions',{body,method:'POST'})
      after=sendOnce
      switch(mode){
        case 'unavailable-before':case 'refusal-formatter-failed':throw apparentRefusal()
        case 'unchecked-send':return sendOnce()
        case 'cancel-before':abort.abort();break
        case 'budget-cut':meta.budgetUsd=0.0001;break
        case 'budget-relaxed-with-new-spend':meta.costUsd=0.9999;meta.budgetUsd=100;break
        case 'session-reused':meta.createdAt++;break
        case 'different-task':meta.workItemId=randomUUID();break
        case 'different-goal':meta.goalId=randomUUID();break
        case 'project-change':meta.workspaceId=randomUUID();break
      }
      before(mode==='wire-change'?body+' ':body)
      if(['unavailable-after-approval','masked-refusal','completion-failed-before'].includes(mode))throw apparentRefusal()
      const response=await sendOnce()
      if(mode==='second-send')return sendOnce()
      if(mode==='second-check')before(body)
      if(mode==='rate-limit')return consumeWithNativeHttpRefusal(response,async()=>{throw Error('No response')})
      return response
    },()=>{if(mode==='refusal-formatter-failed')throw Error('Formatting failed');return refusal()})
    reenter=submit
    if(mode==='not-instrumented'||mode==='stale-opaque')throw apparentRefusal()
    if(mode==='opaque-after-check'){before(body);throw apparentRefusal()}
    if(mode==='masked-refusal'){
      try{await submit()}catch{return 'Fallback response'}
      throw Error('Missing rejection')
    }
    const result=await submit()
    if(mode==='parse-error'||mode==='partial-error')throw apparentRefusal()
    return result.text()
  }
  const options={
    signal:abort.signal,success:()=>({costUsd:0.001}),
    ...(mode==='partial-error'?{failure:()=>({status:'failed',outcome:'error',costUsd:0.0002})}:{}),
    ...(mode.startsWith('completion-failed')?{dependencies:{complete:async()=>{throw Error('Synthetic failure')}}}:{})
  }
  try{await executePersistedModelAttempt(input,operation,options)}catch(error){caught=error}
  if (mode==='late-callback'||mode==='stale-opaque'){
    try{await (mode==='late-callback'?after:reenter)()}catch{lateFailed=true}
  }
  global.fetch=deny
  const attempts=(await queryPersistedModelAttempts({runId:run.id},root)).attempts
  const bills=readBudgetDocument(root).reservations.filter(row=>row.id==='model:'+attempts[0]?.id)
  const [status,accounting,sends]=expectations[mode]
  check(mode,'attempt',()=>{
    assert.equal(attempts.length,1)
    assert.equal(attempts[0].status,status)
    if(accounting==='released'&&status==='cancelled')assert.equal(attempts[0].costUsd,0)
  })
  check(mode,'accounting',()=>{
    assert.equal(bills.length,1)
    assert.equal(bills[0].status,accounting)
    const actual=accounting==='unknown'?undefined:status==='succeeded'?0.001:0
    assert.equal(bills[0].actualUsd,actual)
    if(mode==='partial-error')assert.equal(bills[0].observedUsd,0.0002)
  })
  check(mode,'transport',()=>{
    assert.equal(calls,sends)
    if(mode==='late-callback'||mode==='stale-opaque')assert(lateFailed)
  })
  check(mode,'boundary',()=>{
    if(mode.startsWith('completion-failed')){
      assert(caught instanceof ModelAttemptPersistenceError)
      assert.equal(caught.operationStarted,sends===1)
    }else if(status==='succeeded')assert.equal(caught,undefined)
    else if(accounting!=='released')assert(caught instanceof ModelAttemptOperationError)
    else if(mode==='cancel-before')assert.equal(caught.name,'AbortError')
    else assert(caught instanceof ModelRouteError)
  })
}
async function detached(mode){
  const meta=metaFor(providerId)
  const run=await task(meta)
  const input={runId:run.id,sessionId:meta.id,requestId:randomUUID(),rootDir:root,model,providerId,
    protocol:'openai.chat-completions',adapterVersion:'openai-engine-v1',context:body,routeReason:'synthetic'}
  const resume=Promise.withResolvers()
  let calls=0, pending, late
  global.fetch=async()=>{calls++;requests++;return new Response('OK')}
  // No reservation, as allowed for legacy adapters. Finalized attempts cannot
  // authorize a later callback, even when nothing reaches the budget store.
  await executePersistedModelAttempt(input,async(before,prepare)=>{
    late=()=>prepare(async send=>{
      before(body)
      await resume.promise
      return send('http://127.0.0.1:1/v1/chat/completions',{method:'POST',body})
    },refusal)
    if(mode==='paused')pending=late()
    return 'complete'
  })
  resume.resolve()
  let failed=false
  try{await (pending??late())}catch{failed=true}
  global.fetch=deny
  check(mode,'detached',()=>{assert(failed);assert.equal(calls,0)})
}

async function run(){
  for(const mode of ['paused','retired'])await detached(mode)
  for(const mode of Object.keys(expectations))await runOne(mode)
  assert.equal(network,0)
  const failures=results.filter(r=>!r.ok).map(r=>r.label)
  console.log(JSON.stringify({passed:results.length-failures.length,total:results.length,failures,requests,network}))
  if(failures.length)process.exitCode=1
}
const timer=setTimeout(()=>{throw Error('Ledger verification did not finish')},180000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timer))
