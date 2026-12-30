'use strict'
// node --import tsx scripts/verify-r404-routing-preflight.cjs
// Pause actual native dispatch after reservation or at the final budget check.
// Never bind a port, read user credentials, or send a request to a provider.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setImmediate: tick } = require('node:timers/promises')
const { root, create, metaFor, task, AnthropicEngine, OpenAIEngine, getSettings, updateSettings,
  queryPersistedModelAttempts } = require('./verify-r404-routing.cjs')
const { providers:p, setAvailable } = require('./lib/provider-routing-fixture.cjs')
const { startPersistedModelAttempt } = require('../src/main/task/model-attempt-api.ts')
const { readBudgetDocument } = require('../src/main/budget/request-budget-store.ts')
const { replaceProviderCredentialMetricsForTest: metrics } = require('../src/main/provider/providerCredentialMetrics.ts')
const { credentialFingerprint } = require('../src/main/provider/providerCredentialIdentity.ts')
const h = require('../src/main/providerHealth.ts')
const stream = require('./lib/r404-memory-stream.cjs')
h.configureProviderHealthDir(root, undefined, 'background')
let requests = 0, network = 0
const deny = () => { network++; throw Error('Network forbidden') }
require('node:net').Socket.prototype.connect = require('node:net').Server.prototype.listen = global.fetch = deny
const rows = []
function check(label, fn) {
  try { fn(); rows.push({label,ok:true}) }
  catch (error) {
    rows.push({label,ok:false})
    console.error('FAIL',label,error.code ?? error.name)
  }
}
const changes = {
  disabled: ({id,key})=>p.updateProvider(id,{keyUpdates:[{id:key,disabled:true}]}),
  manual: ({id,other})=>p.updateProvider(id,{activeKeyId:other}),
  locked: ()=>setAvailable(false),
  balance: ({id,key})=>metrics(new Map(),new Map([[id+'\0'+key,2.99]])),
  exhausted: ({id,key})=>metrics(new Map([[credentialFingerprint(id,key),5]])),
  cooldown: ({id,key})=>p.rotateProviderKey({providerId:id,failedKeyId:key,reason:'429',recordOnly:true,
    now:Date.now(),refusalOutcome:'rate_limited',expectedConnection:p.getProvider(id).connectionIdentity}),
  endpoint: ({id})=>p.updateProvider(id,{baseUrl:'http://127.0.0.1:1/v2'}),
  replace: ({id})=>p.updateProvider(id,{token:randomUUID()}),
  protocol: ({id,protocol})=>p.updateProvider(id,protocol==='messages'
    ? {engine:'openai',openaiProtocol:'chat'}:{openaiProtocol:protocol==='chat'?'responses':'chat'}),
  policy: ()=>updateSettings({routingExpertPolicy:{...getSettings().routingExpertPolicy,allowedProviderIds:[randomUUID()]}}),
  budget: ({meta})=>{meta.budgetUsd=0.000001},
  anonymousChanged: ({id})=>p.updateProvider(id,{baseUrl:'http://127.0.0.1:2/v1'}),
  anonymous: ({id})=>p.updateProvider(id,{name:'Local display name'}),
  renamed: ({id})=>p.updateProvider(id,{name:'Synthetic alias'})
}
function setup(protocol,mode) {
  const messages=protocol==='messages'
  const model=messages?'claude-sonnet-4-5':'gpt-4o'
  const engine=messages?'anthropic':'openai'
  const anonymous=mode.startsWith('anonymous')
  const v = create({name:'Synthetic '+randomUUID(),engine,models:[model],credentialRoutingMode:'manual',
    openaiProtocol:messages?undefined:protocol,advancedConfig:{schemaVersion:1,modelProfiles:[{
      model,capabilities:['text','tools'],contextWindow:128000,
      pricing:{currency:'USD',inputPerMillion:0.2,outputPerMillion:1,source:'user'}
    }]},...(anonymous?{authMode:'none',token:undefined}:{additionalTokens:[{token:randomUUID()}]})})
  const [key,other]=(v.apiKeys??[]).map(k=>k.id)
  assert(anonymous?(!key&&!other):(key&&other))
  const id = v.id
  if(!anonymous) p.updateProvider(id,{activeKeyId:key,keyUpdates:[{id:key,policy:{
    failureCooldownMinutes:7,monthlyBudgetUsd:5,minimumBalanceUsd:3
  }}]})
  updateSettings({language:'zh',defaultProviderId:id,defaultModel:model,failoverEnabled:true,
    fallbackProviderId:'',fallbackModel:'',routingExpertPolicy:{...getSettings().routingExpertPolicy,allowedProviderIds:[id]}})
  const meta = metaFor(id,engine)
  Object.assign(meta,{routingScope:'fixed',model})
  return { id, key, other, meta, model, messages, protocol, anonymous }
}

async function exercise(protocol, stage, mode) {
  const config=setup(protocol,mode)
  const { id, meta, model, messages } = config
  const run=await task(meta), events=[]
  const payload={text:'A short chat-only reply.',messageId:meta.id+'-ask'}
  const engine=messages?new AnthropicEngine(meta,e=>events.push(e)):new OpenAIEngine(meta,e=>events.push(e))
  const tracker=messages?engine.dependencies.modelAttempts:engine.modelAttempts
  let mutations=0, calls=0, reserved=0
  const mutate=()=>{
    if (mutations) return
    const reservation=readBudgetDocument(root).reservations.find(r=>r.providerId===id && r.status==='reserved')
    reserved=reservation?.estimatedUsd ?? -1
    mutations++
    changes[mode](config)
  }
  if(stage==='reserved'){
    tracker.dependencies={start:async(...args)=>{
      const row=await startPersistedModelAttempt(...args)
      mutate()
      return row
    }}
  } else {
    const method=messages?'execute':'fetch', submit=messages?'operation':'executeFetch'
    const original=tracker[method].bind(tracker)
    tracker[method]=input=>original({...input,[submit]:(operationId,before,...rest)=>input[submit](operationId,(...args)=>{
      mutate()
      return before(...args)
    },...rest)})
  }
  let invalidAuth=false
  global.fetch=async (url,init)=>{
    const headers=new Headers(init.headers)
    invalidAuth=invalidAuth || config.anonymous===(headers.has('authorization')||headers.has('x-api-key'))
    calls++
    requests++
    if(messages) return stream('anthropic','resp-synthetic','OK',null,model)
    return Response.json(protocol==='chat'
      ? { choices:[{finish_reason:'stop',message:{role:'assistant',content:'OK'}}],usage:{prompt_tokens:10,completion_tokens:11} }
      : { status:'completed',output_text:'OK',usage:{input_tokens:10,output_tokens:11} })
  }
  try {
    await engine.start()
    assert(engine.send(payload))
    await engine.activeTurn
  } finally {
    setAvailable(true)
    metrics(new Map())
    await tick()
    await engine.dispose()
    global.fetch=deny
    await h.flushProviderHealth()
  }
  const label=protocol+' '+stage+' '+mode
  const attempts=(await queryPersistedModelAttempts({runId:run.id},root)).attempts
  const bills=readBudgetDocument(root).reservations.filter(r=>r.providerId===id)
  const responses=events.filter(e=>e.kind==='hook-event' && e.event==='outbound-response')
  const results=events.filter(e=>e.kind==='turn-result')
  const health=h.getHealth(id)
  const result=results[0]
  if (process.argv.includes('--inspect')) console.log(JSON.stringify({
    label,mutations,calls,reserved,responses:responses.length,attempts:attempts.map(a=>[a.status,a.outcome,a.costUsd]),
    bills:bills.map(b=>[b.status,b.actualUsd]),health:[health?.successes,health?.failures],subtype:result?.subtype,
    error:result?.isError,notice:result?.isError?result?.resultText?.replace(/[A-Za-z0-9_-]{20,}/g,'***').slice(0,125):undefined
  }))
  check(label+' reservation',()=>{
    assert.equal(mutations,1)
    assert(reserved>0)
  })
  const accept=mode==='renamed' || mode==='anonymous'
  check(label+' transport',()=>{
    assert.equal(calls,accept?1:0)
    assert(!invalidAuth)
    assert.equal(responses.length,calls)
    assert(!events.some(e=>e.kind==='failover'))
  })
  check(label+' result',()=>{
    assert.equal(results.length,1)
    assert.equal(Boolean(result.isError),!accept)
    if(!accept){
      const problem={
        disabled:/禁用/,manual:/手动|账户|凭据|连接/,locked:/解密|存储/,balance:/余额/,exhausted:/预算/,
        cooldown:/冷却/,endpoint:/连接|迁移|接收方/,replace:/凭据|连接|账户/,protocol:/连接|接收方|协议/,
        policy:/授权|策略|许可|权限|允许/,budget:/费用|预算/,anonymousChanged:/连接|接收方/
      }[mode]
      const changed=['manual','endpoint','replace','protocol','anonymousChanged'].includes(mode)
      if(changed) assert(['routing-blocked','outbound-policy-denied'].includes(result.subtype))
      else assert.equal(result.subtype,'routing-blocked')
      assert.match(result.resultText,problem)
      assert(!/Provider credential lease|Bearer |x-api-key/i.test(result.resultText))
    }
  })
  check(label+' ledger',()=>{
    assert.equal(attempts.length,1)
    assert.equal(bills.length,1)
    assert.equal(bills[0].id,'model:'+attempts[0].id)
    assert.equal(attempts[0].status,accept?'succeeded':'cancelled')
    if(accept){
      assert.equal(bills[0].status,'settled')
      assert(bills[0].actualUsd>0)
    } else {
      assert.equal(attempts[0].costUsd,0)
      assert.equal(bills[0].status,'released')
    }
  })
  check(label+' health',()=>{
    assert.equal(health?.successes??0,accept?1:0)
    assert.equal(health?.failures??0,0)
  })
}
async function run() {
  const pick=(k,fallback)=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1].split(',')??fallback
  for(const stage of pick('stage',['reserved','wire']))
    for(const mode of pick('mode',Object.keys(changes)))
      for(const protocol of pick('protocol',['chat','responses','messages'])){
        if(mode.startsWith('anonymous') && protocol==='messages') continue // Unsupported product configuration.
        await exercise(protocol,stage,mode)
      }
  assert(rows.length)
  assert.equal(network,0)
  const failures=rows.filter(r=>!r.ok).map(r=>r.label)
  console.log(JSON.stringify({passed:rows.length-failures.length,total:rows.length,failures,requests,network}))
  if(failures.length) process.exitCode=1
}
const timer=setTimeout(()=>{ throw Error('Preflight test did not finish') },360000)
run().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>clearTimeout(timer))
