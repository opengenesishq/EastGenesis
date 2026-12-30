'use strict'
const { setImmediate: tick } = require('node:timers/promises')
const { root, create, metaFor, task, OpenAIEngine, getSettings, updateSettings,
  queryPersistedModelAttempts } = require('./verify-r404-routing.cjs')
const { fixture, api, auth, routing, p, network } = require('./lib/r404-authorization-fixture.cjs')
const { startPersistedModelAttempt } = require('../src/main/task/model-attempt-api.ts')
const { readBudgetDocument } = require('../src/main/budget/request-budget-store.ts')
const h = require('../src/main/providerHealth.ts')
h.configureProviderHealthDir(root, undefined, 'background')
const deny = global.fetch
const changes = {
  revoke: c => c.revoke(),
  replace: c => c.replace(),
  disable: c => c.disable(),
  switch: c => c.bindState(),
  endpoint: c => p.updateProvider(c.id, {baseUrl:'http://127.0.0.1:2/v1'}),
  renamed: c => p.updateProvider(c.id, {name:'Local label'}),
  unchanged: () => {},
  automatic: () => {},
  wrongAccount: () => {}
}
async function exercise(protocol, stage, mode) {
  const model = 'gpt-4o'
  const c = fixture(create, { pair:true, input: { openaiProtocol:protocol, models:[model],
    advancedConfig:{schemaVersion:1,modelProfiles:[{model,capabilities:['text','tools'],contextWindow:128000,
      pricing:{currency:'USD',inputPerMillion:0.2,outputPerMillion:1,source:'user'}}]}}})
  const { id } = c
  if (mode === 'automatic') routing.updateProviderAuthorizationRoutingMode(id, 'preferred')
  updateSettings({language:'zh',defaultProviderId:id,defaultModel:model,failoverEnabled:true,
    fallbackProviderId:'',fallbackModel:'',routingExpertPolicy:{...getSettings().routingExpertPolicy,allowedProviderIds:[id]}})
  const meta = Object.assign(metaFor(id),{routingScope:'fixed',model})
  const run = await task(meta), events = []
  const engine = new OpenAIEngine(meta, event => events.push(event))
  const payload = {text:'A short chat-only reply.',messageId:meta.id+'-ask'}
  const first = api(mode === 'wrongAccount' ? c.b : c.a), second = api(c.b)
  let mutations = 0, calls = 0, reserved = 0, wrongRecipient = false, snapshot
  function before() {
    return [c.get().authorization, c.get().baseUrl, c.get().connectionIdentity, c.list(), c.present() && c.stored(), c.stored(c.b)]
  }
  function change() {
    if (mutations) return
    reserved = readBudgetDocument(root).reservations.find(row => row.providerId===id && row.status==='reserved')?.estimatedUsd ?? -1
    mutations++
    changes[mode](c)
    snapshot = JSON.stringify(before())
  }
  const tracker = engine.modelAttempts
  if (stage === 'reserved') {
    tracker.dependencies = {start:async(...args) => {
      const row = await startPersistedModelAttempt(...args)
      change()
      return row
    }}
  }
  if (stage === 'wire') {
    const original = tracker.fetch.bind(tracker)
    tracker.fetch = input => original({...input,executeFetch:(operationId, guard, ...rest) =>
      input.executeFetch(operationId,(...args) => { change(); return guard(...args) }, ...rest)})
  }
  global.fetch = async (url,init) => {
    const parsed = new URL(url)
    if (parsed.pathname.includes('well-known') || parsed.pathname==='/token') {
      const remote = calls ? second : first
      const response = await remote.fetch(url,init)
      if (stage === remote.calls.at(-1)) change()
      return response
    }
    if (!(parsed.pathname.endsWith('/chat/completions') || parsed.pathname.endsWith('/responses'))) throw Error('unexpected request')
    calls++
    const permitted = calls === 2 && mode === 'automatic' ? second : first
    if (new Headers(init.headers).get('authorization') !== 'Bearer '+permitted.token || parsed.port !== '1') wrongRecipient = true
    if (stage === 'refused' && calls===1) {
      change()
      return Response.json({error:{message:'rate limit'}},{status:429})
    }
    return Response.json(protocol==='chat'
      ? {choices:[{finish_reason:'stop',message:{role:'assistant',content:'OK'}}],usage:{prompt_tokens:10,completion_tokens:11}}
      : {status:'completed',output_text:'OK',usage:{input_tokens:10,output_tokens:11}})
  }
  try {
    await engine.start()
    if (!engine.send(payload)) throw Error('initial admission')
    await engine.activeTurn
    await tick()
  } finally {
    await engine.dispose()
    global.fetch = deny
    await h.flushProviderHealth()
  }
  const attempts=(await queryPersistedModelAttempts({runId:run.id},root)).attempts
  const bills=readBudgetDocument(root).reservations.filter(row=>row.providerId===id)
  const responses=events.filter(event=>event.kind==='hook-event' && event.event==='outbound-response')
  const results=events.filter(event=>event.kind==='turn-result')
  const name=[protocol,stage,mode].join('/')
  const row = { name, mutations, reserved, wrongRecipient, calls, phases:first.calls, other:second.calls,
    preserved:snapshot===JSON.stringify(before()), failedLogin:Boolean(c.list().find(row=>row.id===c.a)?.lastFailureAt),
    attempts:attempts.map(a=>[a.status,a.outcome,a.costUsd]), bills:bills.map(b=>[b.status,b.actualUsd]),
    activeUnchanged: c.active() === c.a,
    responses:responses.length, results:results.map(row=>[row.subtype,row.isError]) }
  auth.removeProviderAuthorizations(c.id)
  p.deleteProvider(c.id)
  return row
}

// Five independent observations for every turn. A real refusal must still
// have a refusal receipt even when that old login is no longer actionable.
const rows = []
let requests = 0, extra = 0, staleWrites = 0
function verify(row, stage, mode) {
  const check = (property, ok) => rows.push({name: row.name + '/' + property, ok:Boolean(ok)})
  const refused = stage === 'refused'
  const success = mode === 'renamed'
  const fallback = mode === 'automatic'
  const changed = !['unchanged','automatic','renamed'].includes(mode)
  const expected = fallback ? 2 : refused || success ? 1 : 0
  const phases = changed && stage === 'reserved' ? '' : changed && stage === 'metadata' ? 'metadata' : 'metadata,token'
  requests += row.calls
  extra += Math.max(0,row.calls-expected)
  if (changed && !row.preserved) staleWrites++
  check('pause', row.mutations === 1 && row.reserved > 0)
  check('destination', !row.wrongRecipient && row.calls === expected && row.responses === expected &&
    row.phases.join() === phases && row.other.join() === (fallback ? 'metadata,token' : ''))
  check('login', changed ? row.preserved && !row.failedLogin :
    row.failedLogin === refused && row.activeUnchanged)
  const ok = success || fallback
  check('turn', row.results.length === 1 && Boolean(row.results[0][1]) === !ok &&
    (refused || ok || ['routing-blocked','outbound-policy-denied'].includes(row.results[0][0])))
  const entries = row.attempts, bills = row.bills
  const length = fallback ? 2 : 1
  const accepted = !ok || entries.at(-1)?.[0] === 'succeeded' && bills.at(-1)?.[0] === 'settled' && bills.at(-1)[1] > 0
  const refusal = !refused || entries[0]?.[0] === 'failed' && entries[0]?.[1] === 'rate_limited' &&
    bills[0]?.[0] === 'settled' && bills[0][1] === 0
  const cancelled = expected || entries[0]?.[0] === 'cancelled' && entries[0]?.[2] === 0 &&
    bills[0]?.[0] === 'released' && bills[0][1] === 0
  check('ledger',entries.length === length && bills.length === length && accepted && refusal && cancelled)
}

async function run() {
  for (const protocol of ['chat','responses']) {
    for (const stage of ['reserved','metadata','token','wire','refused']) {
      const modes = ['revoke','replace','disable','switch','endpoint']
      if (stage === 'refused') modes.push('unchanged','automatic')
      else modes.push('renamed')
      if (stage === 'token') modes.push('wrongAccount')
      for (const mode of modes) {
        const row = await exercise(protocol,stage,mode)
        if (process.argv.includes('--inspect')) console.log(JSON.stringify(row))
        verify(row,stage,mode)
      }
    }
  }
  const failures = rows.filter(row=>!row.ok).map(row=>row.name)
  const passed = rows.length-failures.length
  const summary = {passed,checks:rows.length,requests,extra,staleWrites,network:network(),failures}
  console.log(JSON.stringify(summary))
  if (passed !== 320 || failures.length || summary.network) process.exitCode = 1
}

const timer = setTimeout(()=>{throw Error('Authorization dispatch fixture did not finish')},540000)
run().catch(()=>{console.error('Authorization dispatch fixture aborted');process.exitCode=2}).finally(()=>clearTimeout(timer))
