'use strict'
// node --import tsx scripts/verify-r404-key-completion.cjs
// Hold one successful response over a newer refusal. Use the actual native
// run ledger, credential policy and backing file, with only synthetic secrets.
const assert = require('node:assert/strict')
const { setImmediate: tick } = require('node:timers/promises')
const { randomUUID } = require('node:crypto')
const { root, create, metaFor, task, usage, AnthropicEngine, OpenAIEngine, NativeProviderHttpError,
  updateSettings, getSettings,
  queryPersistedModelAttempts } = require('./verify-r404-routing.cjs')
const { providers:p } = require('./lib/provider-routing-fixture.cjs')
const h = require('../src/main/providerHealth.ts')
h.configureProviderHealthDir(root, undefined, 'background')
let network = 0, requests = 0
const deny = () => { network++; throw Error('No network in this test') }
require('node:net').Socket.prototype.connect = require('node:net').Server.prototype.listen = global.fetch = deny
const rows = []
function check(label, fn) {
  try { fn(); rows.push({label,ok:true}) }
  catch (error) {
    rows.push({label,ok:false})
    console.error('FAIL', label, error.code ?? error.name)
  }
}
function provider(protocol, extra = {}) {
  const messages = protocol === 'messages'
  const v = create({ name:'Synthetic ' + randomUUID(), credentialRoutingMode:'preferred',
    engine:messages?'anthropic':'openai', openaiProtocol:messages?undefined:protocol,
    models:[messages?'claude-sonnet-4-5':'gpt-4o'], ...extra })
  p.updateProvider(v.id,{keyUpdates:v.apiKeys.map(k => ({id:k.id,policy:{failureCooldownMinutes:7}}))})
  return { id:v.id, key:v.apiKeys[0].id, other:v.apiKeys[1]?.id, engine:v.engine, model:v.models[0] }
}
const read = (v, key = v.key) => {
  const row = p.listProviders().find(item=>item.id===v.id).apiKeys.find(item=>item.id===key)
  return { lastUsedAt:row.lastUsedAt, lastFailureAt:row.lastFailureAt,
    blocked:row.routingBlockedCode, retry:row.routingRetryAt }
}
const refuse = (v, now = Date.now(), key = v.key) => p.rotateProviderKey({
  providerId:v.id,failedKeyId:key,now,recordOnly:true,refusalOutcome:'rate_limited',
  expectedConnection:p.getProvider(v.id).connectionIdentity,reason:'429'
})
const chat = { choices:[{finish_reason:'stop',message:{ role:'assistant',content:'SIMULATED' }}],
  usage:{prompt_tokens:usage.input,completion_tokens:usage.output} }
const responses = {status:'completed',output_text:'SIMULATED',usage:{ input_tokens:usage.input,output_tokens:usage.output }}
async function begin(v, protocol, refused) {
  const messages = protocol === 'messages'
  const meta = metaFor(v.id,messages?'anthropic':'openai')
  meta.routingScope = 'fixed'
  meta.model = v.model
  const payload = {text:'A short chat-only reply.', messageId:meta.id+'-ask'}
  assert.equal(meta.providerId,v.id)
  const run = await task(meta)
  const events = [], sent = Promise.withResolvers(), resume = Promise.withResolvers()
  let calls = 0
  const record = e => events.push(e)
  async function receive() { calls++; requests++; sent.resolve(); await resume.promise }
  const streamMessage = async () => {
    await receive()
    if (refused) throw new NativeProviderHttpError(429,'429 synthetic rate limit')
    return {text:'SIMULATED',thinking:'',contentBlocks:[{type:'text',text:'SIMULATED'}],toolUses:[],stopReason:'end_turn',usage}
  }
  const engine = messages ? new AnthropicEngine(meta,record,undefined,0,{streamMessage}) : new OpenAIEngine(meta,record)
  if (!messages) engine.executeProviderFetch = async (_url, init, _auth, _operation, before, observe) => {
    before(init.body)
    await receive()
    const response = refused ? Response.json({error:{message:'429 rate limit'}},{status:429})
      : Response.json(protocol==='chat'?chat:responses)
    observe(response.status,4)
    return response
  }
  await engine.start()
  assert(engine.send(payload))
  const turn = engine.activeTurn
  const started = await Promise.race([sent.promise.then(()=>true),turn.then(()=>false)])
  if (!started) throw Error('No request for '+protocol+' '+events.map(e=>e.kind).join(','))
  return async () => {
    resume.resolve()
    await turn
    await engine.dispose()
    await h.flushProviderHealth()
    const attempts = (await queryPersistedModelAttempts({runId:run.id},root)).attempts
    const results = events.filter(e=>e.kind==='turn-result')
    assert.equal(calls,1)
    assert.equal(attempts.length,1)
    assert.equal(results.length,1)
    assert.equal(Boolean(results[0].isError),refused)
    assert(!events.some(e=>e.kind==='failover'))
  }
}
async function native(protocol) {
  const v = provider(protocol)
  updateSettings({language:'zh', defaultProviderId:v.id,defaultModel:v.model,
    failoverEnabled:true,fallbackProviderId:'',fallbackModel:'',
    routingExpertPolicy:{...getSettings().routingExpertPolicy,allowedProviderIds:[v.id]}})
  const older = await begin(v,protocol,false)
  let held
  try {
    const newer = await begin(v,protocol,true)
    await newer()
    held = read(v)
    check(protocol+' newer refusal recorded',() => {
      assert.equal(held.blocked,'cooldown')
      assert.equal(held.retry-held.lastFailureAt,420000)
    })
  } finally { await older() }
  check(protocol+' older success preserves cooldown',() => assert.deepEqual(read(v),held))
  check(protocol+' no fresh admission during cooldown',() => {
    assert(!p.selectProviderCredential(p.getProvider(v.id)).available)
  })
  p.reloadProviderProfileStoreFromDisk()
  check(protocol+' reload preserves cooldown',() => assert.deepEqual(read(v),held))
  check(protocol+' one success and one failure',() => {
    assert.equal(h.getHealth(v.id).successes,1)
    assert.equal(h.getHealth(v.id).failures,1)
  })
}
async function gateway() {
  const { Readable, Writable } = require('node:stream')
  const { EventEmitter } = require('node:events')
  const http = require('node:http')
  const { syncBuiltinESMExports } = require('node:module')
  const v = provider('chat')
  updateSettings({language:'zh', defaultProviderId:v.id, defaultModel:v.model,
    failoverEnabled:false, fallbackProviderId:'',fallbackModel:'',
    routingExpertPolicy:{ ...getSettings().routingExpertPolicy,allowedProviderIds:[v.id] }})
  const original = http.createServer
  let accept
  http.createServer = listener => {
    accept = listener
    return Object.assign(new EventEmitter(),{listen:(_,ready)=>ready(),close:fn=>fn(),closeIdleConnections(){},closeAllConnections(){}})
  }
  syncBuiltinESMExports()
  const service = require('../src/main/provider/providerGatewayService.ts')
  const store = require('../src/main/provider/providerGatewayStore.ts')
  const sent = Promise.withResolvers(), resume = Promise.withResolvers()
  try {
    const ready = await service.updateProviderGateway({enabled:true})
    assert.equal(ready.state,'running')
    assert.equal(typeof accept,'function')
    global.fetch = async url => {
      assert.equal(new URL(url).hostname,'127.0.0.1')
      requests++
      sent.resolve()
      await resume.promise
      return Response.json(chat)
    }
    const body = Buffer.from(JSON.stringify({ model:v.id+'/'+v.model, stream:false, messages:[{role:'user',content:'Example'}] }))
    const incoming = Object.assign(Readable.from([body]),{method:'POST',url:'/v1/chat/completions',
      headers:{authorization:'Bearer '+store.resolveProviderGatewayToken(),'content-length':String(body.length)}})
    const finished = Promise.withResolvers()
    const response = Object.assign(new Writable({write(chunk,encoding,done) { this.headersSent=true;done() }}),
      {statusCode:200,headersSent:false,setHeader(){}})
    response.once('finish',finished.resolve).once('error',finished.reject)
    accept(incoming,response)
    assert.equal(await Promise.race([sent.promise.then(()=>true),finished.promise.then(()=>false)]),true,'Gateway unavailable: '+response.statusCode)
    refuse(v)
    const held = read(v)
    assert.equal(held.blocked,'cooldown')
    resume.resolve()
    await finished.promise
    await tick()
    check('gateway success received',()=>assert.equal(response.statusCode,200))
    check('gateway preserves newer cooldown',()=>assert.deepEqual(read(v),held))
    p.reloadProviderProfileStoreFromDisk()
    check('gateway reload',()=>assert.deepEqual(read(v),held))
  } finally {
    resume.resolve()
    global.fetch = deny
    http.createServer = original
    syncBuiltinESMExports()
    await service.stopProviderGateway()
    await h.flushProviderHealth()
  }
}
function guards() {
  const begin = (v, at, key = v.key) => {
    const owner = {}
    p.markProviderKeyUsed(v.id,key,at,owner)
    return owner
  }
  const finish = (v, owner, at, key = v.key) => p.recordProviderKeySuccess(v.id,key,at,owner)
  const now = Date.now()
  const group = (label, init, verify) => {
    const v = provider('chat')
    const attempt = init(v)
    const saved = read(v)
    finish(v,attempt,now+200)
    check(label,() => verify(read(v),saved,v))
  }
  const preserved = (value,before) => assert.deepEqual(value,before)
  group('same tick older success cannot erase refusal',v => {
    const o = begin(v,now)
    refuse(v,now)
    return o
  },preserved)
  group('clock adjustment cannot erase refusal',v => {
    const o = begin(v,now)
    refuse(v,now-1000)
    return o
  },preserved)
  group('later use remains the latest',v => {
    const o = begin(v,now)
    begin(v,now+50)
    return o
  },preserved)
  group('connection revision switched',v => {
    const o = begin(v,now)
    p.updateProvider(v.id,{baseUrl:'http://127.0.0.1:1/v2'})
    return o
  },preserved)
  group('key disabled',v => {
    const o = begin(v,now)
    p.updateProvider(v.id,{keyUpdates:[{id:v.key,disabled:true}]})
    return o
  },preserved)
  group('unmatched completion',()=>({}),preserved)
  group('replayed completion',v => {
    const o = begin(v,now)
    finish(v,o,now+10)
    return o
  },preserved)
  group('wrong key owner',v => {
    begin(v,now)
    return begin(provider('chat'),now)
  },preserved)
  group('ordinary completion',v => begin(v,now),value => assert.equal(value.lastUsedAt,now+200))
  group('renamed display label',v => {
    const o = begin(v,now)
    p.updateProvider(v.id,{name:'New display name'})
    return o
  },value => assert.equal(value.lastUsedAt,now+200))
  group('expired refusal cleared by a new success',v => {
    refuse(v,now-500000)
    assert(p.selectProviderCredential(p.getProvider(v.id)).available)
    return begin(v,now)
  },value => {
    assert.equal(value.lastUsedAt,now+200)
    assert.equal(value.lastFailureAt,undefined)
    assert.equal(value.blocked,undefined)
  })
  group('new refusal after expiration retained',v => {
    refuse(v,now-500000)
    const o = begin(v,now)
    refuse(v,now+100)
    return o
  },preserved)
  const pair = provider('chat',{additionalTokens:[{token:randomUUID()}]})
  assert(pair.other)
  const first = begin(pair,now)
  const second = begin(pair,now,pair.other)
  refuse(pair,now+10)
  const frozen = read(pair)
  finish(pair,second,now+60,pair.other)
  check('different credential remains independent',() => assert.equal(read(pair,pair.other).lastUsedAt,now+60))
  finish(pair,first,now+70)
  check('a distinct credential does not alter the refusal',() => assert.deepEqual(read(pair),frozen))
}

async function run() {
  const only = process.argv[2]
  for (const protocol of ['chat','responses','messages','gateway']) {
    if (only && only!==protocol) continue
    if (protocol==='gateway') await gateway()
    else await native(protocol)
  }
  if (!only || only==='guards') guards()
  assert(rows.length)
  assert.equal(network,0)
  const failures = rows.filter(row=>!row.ok).map(row=>row.label)
  console.log(JSON.stringify({passed:rows.length-failures.length,total:rows.length,failures,requests,network}))
  if (failures.length) process.exitCode=1
}
const timer = setTimeout(()=>{ throw new Error('Key completion test did not finish') },240000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timer))
