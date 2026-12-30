
'use strict'
// Run node test-results/agent-core-repair-20261228/strict-restart.cjs. The mock only echoes observed labels.
// Local fixtures only. No attachment bytes, credentials, Electron app or HTTP access.
const fs=require('node:fs'), path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict')
const root=process.cwd(), project=path.join(root,'src/main')
const {transformSync} = require(require.resolve('esbuild',{paths:[root]}))
const [step,dir,scenario] = process.argv.slice(2)
const writeRecord=(p,x)=>fs.writeFileSync(p,JSON.stringify(x,null,2)+'\n')
if(!step){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'eg-pack-offline-'))
 const cases=['packOnly','normalReply','extraTurn']
 const result={kind:'chat-compression-offline-probe',runtime:process.version,transport:'in-memory fetchWithRetry replacement. No HTTP, no credentials. Node processes with mock Electron app path, synthetic turns, no tools.',cases:[]}
 for (const name of cases) {
    const folder=path.join(tmp,name)
    fs.mkdirSync(folder)
    const stage=(action)=>JSON.parse(cp.execFileSync(process.execPath,[__filename,action,folder,name],{cwd:root,encoding:'utf8',windowsHide:true}))
    const before=stage('write'),after=stage('read')
    result.cases.push({name,before,after})
 }
 writeRecord(path.join(tmp,'result.json'),result)
 console.log(JSON.stringify({resultPath:path.join(tmp,'result.json'),...result},null,2))
} else {
 assert.ok(['write','read'].includes(step))
 assert.ok(['packOnly','normalReply','extraTurn'].includes(scenario))
 assert.ok(path.resolve(dir).startsWith(path.join(os.tmpdir(),'eg-pack-offline-')))
 globalThis.fetch=()=>{throw Error('network disabled')}
 delete process.env.CAOGEN_CONTEXT_WINDOW_TOKENS
 const allow=new Set(['openaiEngine','openAiEngineTypes','model/provider-token-usage','provider-chat-checkpoint','transcript','security/secret-redaction','checkpointRestorePlan','agent/context-compressor','agent/context-pack-persistence','durable-file','openai-text-history','session-runtime-continuation-context','completed-tool-replay','conversation-ledger-replay','model/context-handoff-error','model/llm-providers/china-provider-adapter','provider/openai-provider-utils','provider/providerRequestOverrides','model/native-output-limit','model/native-request-cost','model/model-route-error'])
 const stubs={
  'provider/openAiProviderModelRecovery':{OpenAiRecoveryState:class {}},'task/openai-model-attempt-runtime':{OpenAIModelAttemptTracker:class {discardPendingFailover(){}}},
  'task/model-attempt-runtime':{isModelAttemptPersistenceError:()=>false},
  'native-tool-runtime':{NativeToolRuntime:class {}},
  'providers':{getProvider:()=>undefined},'openaiTools':{OPENAI_CODING_TOOLS:[]},
  'task/task-runtime-registry':{taskRuntimeRegistry:new Map()},
  '../shared/types':{AUTO_MODEL:'auto'}
 }
 const cache=new Map(),hashes={}
 function source(name) {
   if(!allow.has(name))return stubs[name]||{}
   if(cache.has(name))return cache.get(name).exports
   const file=path.join(project,name+'.ts'),src=fs.readFileSync(file,'utf8'),mod={exports:{}}
   hashes[name]=crypto.createHash('sha256').update(src).digest('hex')
   cache.set(name,mod)
   const localRequire=key=>{
     if(key==='electron')return {app:{getPath:k=>{assert.equal(k,'userData');return dir}}}
     if(['node:fs','node:fs/promises','node:path','node:crypto'].includes(key))return require(key)
     return source(path.posix.normalize(path.posix.join(path.posix.dirname(name),key)))
   }
   const js=transformSync(src,{loader:'ts',format:'cjs',target:'node22'}).code
   Function('module','exports','require',js)(mod,mod.exports,localRequire)
   return mod.exports
 }
 const {OpenAIEngine}=source('openaiEngine')
 const {restoreContextPack}=source('agent/context-pack-persistence')
 const {estimateContextTokens,evaluateContextUsage,planCompressionBoundary}=source('agent/context-compressor')
 const {boundedOpenAiRequestBody}=source('model/native-output-limit')
 const {assertNativeRequestContext}=source('model/native-request-cost')
 const id='fixture-chat',sdkId='synthetic-001'
 const EARLY='important-first-objective-1742',SUMMARY='only-in-summary-2364',LATEST='late-reply-7413',EXTRA='extra-user-3217',FOLLOW='next-user-9274',TAIL='summary-tail-3435'
 const auth={baseUrl:'https://offline.invalid',headers:{}}
 const system={role:'system',content:'Local probe.'}
 function user(value,id,txt){
   value.emitSyntheticEvent({kind:'user-message',messageId:id,text:txt})
   value.chatHistory.push({role:'user',content:txt})
 }
 function assistant(value,txt){
   value.emitSyntheticEvent({kind:'assistant-message',blocks:[{type:'text',text:txt}]})
   value.chatHistory.push({role:'assistant',content:txt})
 }
 const trace={phase:step}
 async function run(){
  const engine=new OpenAIEngine({id,providerId:'local-fixture',model:'fixture-32k',engine:'openai',status:'idle',routingScope:'fixed',cwd:dir,taskStrategy:'execute',permissionMode:'default',usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,costUsd:0,createdAt:1},()=>{},step==='read'?sdkId:undefined)
  engine.systemMessage=()=>system
  engine.fetchWithRetry=async(_url,init,_signal,_auth,consume)=>{
    const body=JSON.parse(init.body)
    if(!body.stream){
      const summarySource=body.messages[1].content
      trace.segments=(trace.segments??0)+1;trace.summaryRequestChars=(trace.summaryRequestChars??0)+summarySource.length
      trace.summaryInputEarly||=summarySource.includes(EARLY)
      trace.summaryInputTail||=summarySource.includes(TAIL)
      return consume({ok:true,json:async()=>({choices:[{message:{content:[SUMMARY+trace.segments,...[EARLY,TAIL].filter(label=>summarySource.includes(label))].join(' ')}}]})})
    }
    const bodyText=JSON.stringify(body.messages)
    trace.requestMessageCount=body.messages.length
    trace.requestChars=bodyText.length
    trace.requestHasSummary=bodyText.includes(SUMMARY);trace.counts=[EARLY,TAIL,FOLLOW].map(label=>bodyText.split(label).length-1);assert.deepStrictEqual(trace.counts,[1,1,1]);assert(trace.requestHasSummary)
    trace.requestHasOriginalEarlyGoal=bodyText.includes(EARLY)
    trace.requestHasRecentReply=bodyText.includes(LATEST)
    trace.requestHasExtraTurn=bodyText.includes(EXTRA)
    trace.requestHasNextQuestion=bodyText.includes(FOLLOW)
    trace.requestHasReplayNotice=bodyText.includes('persisted conversation context')
    trace.requestHasCompressionEvent=bodyText.includes('[context_compressed]')
  }
  if(step==='write'){
   engine.emitSyntheticEvent({kind:'init',sdkSessionId:sdkId,model:'fixture-32k'})
   for(let i=0;i<21;i++){
     user(engine,'usr-'+i,(i===0?EARLY:i===13?TAIL:'user'+i)+' '+'a'.repeat(2120))
     assistant(engine,'reply'+i+' '+'b'.repeat(2120))
   }
   user(engine,'last','latest synthetic input')
   trace.beforeMessages=engine.chatHistory.length
   trace.beforeEstimatedTokens=engine.currentContextUsage(system).usedTokens
   trace.beforeWindowTokens=engine.currentContextUsage(system).windowTokens
   await engine.compressHistoryIfNeeded(auth,system)
   const pack=restoreContextPack(dir,id)
   trace.packWritten=Boolean(pack)
   trace.oldCount=pack?.sourceMessageCount
   trace.afterMessages=engine.chatHistory.length
   trace.afterEstimatedTokens=engine.currentContextUsage(system).usedTokens
   assert(trace.summaryInputEarly && trace.summaryInputTail);trace.historyAfterCompressionHasSummary=JSON.stringify(engine.chatHistory).includes(SUMMARY)
   if(scenario!=='packOnly'){
      engine.assistantText=LATEST
      engine.chatHistory.push({role:'assistant',content:LATEST})
      engine.finishTurn(false)
   }
   if(scenario==='extraTurn'){
      user(engine,'extra',EXTRA)
      engine.assistantText='another answer'
      engine.chatHistory.push({role:'assistant',content:engine.assistantText})
      engine.finishTurn(false)
   }
   trace.eventsAfterBoundary=engine.transcript.readAll().filter(e=>e.seq>pack.boundarySeq).map(e=>e.event.kind)
   assert(trace.historyAfterCompressionHasSummary)
  } else {
   const pack=restoreContextPack(dir,id)
   trace.packStillHasSummary=pack?.summary.includes(SUMMARY)
   trace.historyAtConstructionHasSummary=JSON.stringify(engine.chatHistory).includes(SUMMARY)
   trace.historyAtConstructionHasEarlyGoal=JSON.stringify(engine.chatHistory).includes(EARLY)
   trace.historyAtConstructionCount=engine.chatHistory.length
   trace.replayFlag=engine.responsesReplayRequired
   engine.emitSyntheticEvent({kind:'user-message',messageId:'postrestart',text:FOLLOW})
   await engine.runChatCompletion({messageId:'postrestart',text:FOLLOW,images:[],documents:[]},new AbortController(),auth)
   assert.equal(trace.requestHasNextQuestion,true)
   if(scenario!=='packOnly')assert.equal(trace.requestHasRecentReply,true)
   if(scenario==='extraTurn')assert.equal(trace.requestHasExtraTurn,true)
   const single=[{role:'user',content:'x'.repeat(99000)}],singleUsage=evaluateContextUsage({usedTokens:estimateContextTokens(single),model:'fixture-32k'})
   trace.singleOverWindow={usage:singleUsage.usedTokens,limit:singleUsage.windowTokens,shouldCompress:singleUsage.shouldCompress,boundary:planCompressionBoundary(single).canCompress}
   const msg=[{role:'user',content:'x'.repeat(100)}]
   const shape=boundedOpenAiRequestBody(JSON.stringify({messages:msg}),'openai.chat-completions',auth.baseUrl)
   const state=evaluateContextUsage({model:'fixture-8k',usedTokens:estimateContextTokens(msg)})
   trace.explicitWindow={estimate:state.usedTokens,estimatedPressure:state.pressure,configuredWindow:8000,output:JSON.parse(shape).max_tokens}
   try{assertNativeRequestContext(shape,8000);trace.explicitWindow.blocked=false}catch(e){trace.explicitWindow.blocked=true;trace.explicitWindow.reason=e.message}
  }
  if(step==='write'){
   trace.phase='write'
   await engine.runChatCompletion({messageId:'same-process',text:FOLLOW,images:[],documents:[]},new AbortController(),auth)
   trace.sameProcessControl={...Object.fromEntries(Object.entries(trace).filter(([k])=>k.startsWith('request')))}
   for(const key of Object.keys(trace))if(key.startsWith('request'))delete trace[key]
   assert(trace.sameProcessControl.requestHasSummary)
   assert(trace.sameProcessControl.requestHasOriginalEarlyGoal)
   assert(trace.sameProcessControl.requestHasNextQuestion)
   if(scenario==='packOnly')trace.sourceHashes=hashes
  }
  process.stdout.write(JSON.stringify(trace))
 }
 run().catch(err=>{console.error(err);process.exitCode=1})
}

