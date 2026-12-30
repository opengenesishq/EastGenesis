'use strict'
// Standalone Node driver. Real engines and a sealed local ledger. One
// in-process read-only result, no file tool, socket, command or desktop.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, basename } = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const stream = require('./lib/r404-memory-stream.cjs')
const isolate = require('./lib/r404-context-recovery.cjs')
const resume = process.env.R404_DRAFT_PHASE === 'reopen'
const offline = isolate('draft-continuation', resume ? { root: process.env.R404_DRAFT_ROOT } : {})
const { root } = offline
const sha = x => createHash('sha256').update(x).digest('hex')
const write = (name, data) => fs.writeFileSync(join(root,name+'.json'),JSON.stringify(data),{flag:'wx'})
const read = name => JSON.parse(fs.readFileSync(join(root,name+'.json'),'utf8'))
for (const key of ['CAOGEN_TEMPORARY_PROFILE_ID','OPENAI_API_KEY','OPENAI_BASE_URL','ANTHROPIC_API_KEY','ANTHROPIC_BASE_URL']) delete process.env[key]
process.env.CAOGEN_HOME = root
process.env.CAOGEN_MEMORY_DIR = join(root,'memory')
process.env.CAOGEN_LEARNING_DIR = join(root,'learning')
const token = 'synthetic-'+sha(root)
const vault = require.resolve('../src/main/security/protected-storage-runtime')
const protectedStorage = {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
  encryptString(value) { assert.equal(value,token); return Buffer.from('fixture') },
  decryptString(value) { assert.equal(value.toString(),'fixture'); return token }
}
require.cache[vault] = {id:vault,filename:vault,loaded:true,exports:{protectedStorage}}
const { createProvider, getProvider } = require('../src/main/providers')
const { getSettings } = require('../src/main/settings')
const { OpenAIEngine } = require('../src/main/openaiEngine')
const { AnthropicEngine } = require('../src/main/anthropicEngine')
const { sessionHistoryEntry } = require('../src/main/session-history-entry')
const { listHistory, upsertHistory } = require('../src/main/history')
const { readTranscriptEntriesStrict, verifyConversationLedgerEntries } = require('../src/main/transcript')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot } = require('../src/main/task/task-snapshot')
const { startPersistedModelAttempt } = require('../src/main/task/model-attempt-api')
const { restoreRuntimeContinuation } = require('../src/main/session-runtime-continuation-store')
const { prepareRuntimeContinuation } = require('../src/main/session-runtime-continuation')
const { prepareSessionTurnRoute } = require('../src/main/model/session-turn-route')
const { rejectedDraftSequences } = require('../src/main/conversation-ledger-replay')
const { validateRuntimeContinuationContext } = require('../src/main/session-runtime-continuation-context')
const { configureProviderHealthDir, flushProviderHealth } = require('../src/main/providerHealth')
configureProviderHealthDir(root, undefined, 'background')
getSettings().autoSkillLearningEnabled = false
const create = (kind,meta,emit,sdk,seq) => new (kind==='openai'?OpenAIEngine:AnthropicEngine)(meta,emit,sdk,seq)
const model = 'harbor-model'
const providers = resume ? read('draft-providers') : {}
const modes = ['chat','responses','anthropic']
if (!resume) {
  for (const [i, protocol] of modes.entries()) {
    const { id } = createProvider({name:'Local '+protocol, models:[model], baseUrl:'http://127.0.0.1:'+(12010+i)+'/v1',
      ...(protocol==='anthropic'?{engine:'anthropic',authMode:'api-key',token}:{engine:'openai',authMode:'none',openaiProtocol:protocol}),
      advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:1000},modelProfiles:[{model,contextWindow:65536}]}})
    providers[protocol]=id
  }
  write('draft-providers',providers)
}
const cases = []
for (const [from,to] of [['chat','anthropic'],['responses','anthropic'],['anthropic','chat'],['anthropic','responses']]) {
  for (const tool of [true,false]) cases.push({from,to,tool,id:'draft-'+from+'-'+to+(tool?'-tool':'-text')})
}
const deny = global.fetch
const markers = ['VISIT_RIVER_08','NOT_SENT_91','ONLY_CANAL_36','HANDOVER_NOW_51','AFTER_REOPEN_14']
const results = []
async function exercise({id,from,to,tool}) {
  const cwd = join(root,id)
  if (!resume) fs.mkdirSync(cwd)
  const props = resume ? listHistory().find(row=>row.id===id) : {
    id,sdkSessionId:id,providerId:providers[from],engine:getProvider(providers[from]).engine,createdAt:Date.now(),title:'Local notes',
    cwd,taskStrategy:'execute',permissionMode:'default',costUsd:0,digitalWorkerBinding:{kind:'unscoped'},
    model:'auto',routingScope:'global',routingControl:{kind:'auto'}
  }
  assert.equal(props.sdkSessionId,id)
  const meta = {...props,status:'idle',contextTokens:0,usage:{input:0,output:0,cacheRead:0,cacheCreation:0}}
  if (resume) restoreRuntimeContinuation(meta)
  let events=[]
  const emit = e => events.push(e)
  let engine = create(meta.engine,meta,emit,resume?id:undefined)
  let run = resume ? (await getTaskSnapshot(id,root)).run : undefined
  const entries = () => readTranscriptEntriesStrict(id)
  async function snapshot(initial = false) {
    const transcript = initial ? [] : entries()
    await saveTaskSnapshot(buildTaskSnapshot({meta:engine.meta,transcript,run,
      lastSeq:transcript.at(-1)?.seq??0,eventCount:transcript.length,reason:initial?'created':'important-event'}),root)
  }
  const item={id:'visit-note',name:'read_file',input:{path:'river.txt'},body:'SIGNED_OBSERVATION_44'}
  let executed=0
  for (const step of resume?[4]:[0,1,2,3]) {
    const name = id+'/'+step
    const protocol = step<3?from:to
    const providerId = providers[protocol], providerName = getProvider(providerId).name, reason='Local continuation'
    const payload = {messageId: id+'-same', text:markers[step], images:[], documents:[]}
    prepareSessionTurnRoute(engine.meta,payload,{kind:'routed',providerId,providerName,model,reason,
      decision:{providerId,providerName,model,selectionReason:reason}})
    if(step===3) {
      try {
        engine = await prepareRuntimeContinuation({session:engine,payload,run,emit,create,install:async current=>{
          engine=current
          upsertHistory(sessionHistoryEntry(engine.meta))
          await snapshot()
        }})
      } catch {
        results.push({name,blocked:true})
        break
      }
    }
    run = {schemaVersion:1,id:'run-'+id+'-'+step,sessionId:id,taskId:id,status:'executing',revision:1,attempt:1,
      recoveryCount:0,createdAt:Date.now(),updatedAt:Date.now(),steps:[],toolExecutions:[],effects:[],digitalWorkerBinding:meta.digitalWorkerBinding}
    taskRuntimeRegistry.set(id,run)
    await snapshot(step===0)
    if (step===0) engine.emitSyntheticEvent({kind:'init',sdkSessionId:id,model})
    events=[]
    const tracker = protocol==='anthropic'?engine.dependencies.modelAttempts:engine.modelAttempts
    const dependencies = tracker.dependencies
    if(step===1) tracker.dependencies={...dependencies,start:async(...args)=>{
      const attempt=await startPersistedModelAttempt(...args)
      engine.meta.budgetUsd=0.000001
      return attempt
    }}
    engine.nativeToolRuntime.executeToolWithPermission=async (type,input,toolId)=>{
      executed++
      assert.ok(step===0&&tool&&type===item.name&&toolId===item.id)
      assert.deepEqual(input,item.input)
      return {ok:true,output:item.body}
    }
    const requests = []
    global.fetch=async (url,init)=>{
      const n=requests.length
      requests.push(init.body)
      assert.equal(new URL(url).origin,new URL(getProvider(providerId).baseUrl).origin)
      assert.ok(n<2)
      return stream(protocol,'resp_'+id+'_'+step+'_'+n,'OK_'+step,tool&&step===0&&!n?item:undefined,model)
    }
    try {
      if(engine.send(payload)) await engine.activeTurn
    } finally {
      global.fetch=deny
      tracker.dependencies=dependencies
      delete engine.meta.budgetUsd
    }
    const turns=events.filter(e=>e.kind==='turn-result'), result=turns.at(-1)
    const ledger=entries(), seal=verifyConversationLedgerEntries(ledger)
    const audits=events.filter(e=>e.event==='outbound-response').map(e=>e.outboundResponse)
    const unaccepted=ledger.filter(row=>rejectedDraftSequences(ledger).has(row.seq))
    const text=requests[0]??''
    const current=engine.meta
    let integrity=true
    if(step>=3) {
      try { validateRuntimeContinuationContext(current,ledger) } catch { integrity=false }
    }
    results.push({name,executed,attempts:requests.length,audited:requests.length===audits.length &&
      requests.every((body,i)=>audits[i].bodyDigest==='sha256:'+sha(body)&&audits[i].bodyBytes===Buffer.byteLength(body)),
      status:turns.length===1?result.subtype:'missing',error:Boolean(result?.isError),valid:seal.valid&&seal.mode==='sealed',
      users:ledger.filter(e=>e.event.kind==='user-message').length,
      unaccepted:unaccepted.length===1&&unaccepted[0].event.text===markers[1],
      counts:markers.map(marker=>text.split(marker).length-1),observations:text.split(item.body).length-1,
      wrong:requests.some(body=>body.includes(markers[1])),integrity,mode:current.runtimeContinuation?.contextMode,
      boundary:Boolean(current.runtimeContinuation)})
    run={...run,status:result?.isError?'failed':'completed',revision:2,updatedAt:Date.now(),completedAt:Date.now()}
    taskRuntimeRegistry.set(id,run)
    upsertHistory(sessionHistoryEntry(current))
    await snapshot()
  }
  await engine.retireForContinuation()
}

function score(live, restored) {
  const failures=[], unknown=[]
  let passed=0, blocked=0, drafts=0
  for(const {id,tool} of cases) for(let step=0;step<5;step++) {
    const key=id+'/'+step
    const input=step===4?restored:live
    const rows=input.filter(item=>item.name===key)
    const item=rows[0]
    const check=(property,ok)=>{
      if(rows.length!==1||item.invalid) unknown.push(key+'/'+property)
      else if(!item.blocked&&ok) passed++
      else failures.push(key+'/'+property)
    }
    if(item?.blocked) blocked++
    if(item?.wrong) drafts++
    const n=step===1?0:step===0&&tool?2:1
    check('turn',item?.attempts===n&&item.audited&&
      (step===1?item.status==='routing-blocked'&&item.error:item.status==='success'&&!item.error))
    check('ledger',item?.valid&&item.users===step+1&&item.unaccepted===(step>=1))
    check('history',item?.counts?.[1]===0&&!item.wrong&&
      (step!==1?item.counts[step]===1:true)&&
      (step<3||item.counts.every((count,i)=>count===(i<=step&&i!==1?1:0))))
    check('continuation',item?.integrity&&item.executed===(tool&&step!==4?1:0)&&
      (step<3||item.boundary&&item.mode===(tool?'completed_tools_v1':undefined)&&item.observations===(tool?1:0)))
  }
  return {passed,checks:passed+unknown.length+failures.length,blocked,drafts,failures,unknown}
}

async function run() {
  const input=resume?read('live').rows:[]
  for (const item of cases) {
    if(resume&&!input.some(row=>row.name===item.id+'/3'&&row.status==='success')) continue
    try { await exercise(item) } catch {
      results.push({name:item.id+'/capture',invalid:true})
    }
  }
  await flushProviderHealth()
  offline.verify()
  const saved={rows:results,network:offline.network(),pid:process.pid}
  write(resume?'restored':'live',saved)
  if(resume) return
  const child=spawnSync(process.execPath,[__filename],{windowsHide:true,encoding:'utf8',timeout:300000,
    env:{...process.env,R404_DRAFT_PHASE:'reopen',R404_DRAFT_ROOT:root}})
  assert.equal(child.status,0,'Recovery subprocess failed')
  const restored=read('restored')
  assert.notEqual(restored.pid,saved.pid)
  const summary={suite:'r404-draft-continuation',caseDir:basename(root),network:restored.network+saved.network,
    ...score(saved.rows,restored.rows)}
  write('summary',summary)
  console.log(JSON.stringify(summary))
  if(summary.passed!==160||summary.checks!==160||summary.network||summary.drafts||summary.unknown.length) process.exitCode=1
}
run().catch(error=>{console.error(error.name,'Local continuation capture failed');process.exitCode=2})
