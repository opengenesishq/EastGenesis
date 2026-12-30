// node scripts/concurrent-agent-budget-required.mjs [fresh-result.json]
// Local-only CPU test. Real native budget, dispatcher, HTTP, durable reservations and SQL.js.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire, Module } from 'node:module'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { once } from 'node:events'
import initSqlJs from 'sql.js'
import 'tsx/cjs'
const require=createRequire(import.meta.url)
const source=name=>require(resolve('src/main',name+'.ts'))
const root=mkdtempSync(join(tmpdir(),'eg-parallel-'))
const provider={id:'synthetic',engine:'openai',authMode:'none',openaiProtocol:'chat',models:['fixture'],
 advancedConfig:{modelProfiles:[{model:'fixture',contextWindow:2000000,
 pricing:{currency:'USD',inputPerMillion:0,outputPerMillion:1000,source:'user'}}]}}
const settings={budgetUsdPerMonth:0,budgetUsdPerSession:0}
let failLedgerWrite=false
const old=Module._load
Module._load=function(name,...args){
 if(name==='../durable-file'){
 const dep=old.call(this,name,...args)
 return {...dep,writeDurableFileSync:(file,...rest)=>{
  if(failLedgerWrite&&file.endsWith('request-budget-reservations.json')){failLedgerWrite=false;throw Error('synthetic durable failure')}
  return dep.writeDurableFileSync(file,...rest)
 }}
 }
 if(name==='electron')return {app:{getPath:()=>root,isPackaged:false},safeStorage:{isEncryptionAvailable:()=>false}}
 if(name==='../providers')return {listProviders:()=>[provider],getProvider:()=>provider,providerAuthMode:()=> 'none'}
 if(name==='../history')return {listHistory:()=>[]}
 if(name==='../settings')return {getSettings:()=>settings}
 if(name==='./drive')return {settingsForCaoGenDrive:v=>v}
 if(name==='../council/council-request-guard')return {councilBudgetConstraints:()=>({budgets:[],observed:[]})}
 if(name==='./model-attempt-api')return {}
 return old.call(this,name,...args)
}
const store=source('budget/request-budget-store')
const {nativeRequestBudgetInput,nativeBudgetSnapshot}=source('model/native-request-budget')
const {OpenAIModelAttemptTracker}=source('task/openai-model-attempt-runtime')
const {messageUsage,usageTotals}=source('model/provider-token-usage')
const {startModelAttempt,completeModelAttempt,verifyModelAttemptLedger,getModelAttempt}=source('task/model-attempt-store')
Module._load=old
const SQL=await initSqlJs()
function verifyReboot(directory){
 const copy=mkdtempSync(join(root,'copy-'))
 const ledger='request-budget-reservations.json'
 copyFileSync(join(directory,ledger),join(copy,ledger))
 const code=`
  const store=require('./src/main/budget/request-budget-store.ts')
  const dir=process.argv[1]
  const seen=[store.recoverInterruptedRequestBudgets(dir),store.recoverInterruptedRequestBudgets(dir)]
  const status=store.readBudgetDocument(dir).reservations.find(x=>x.id==='model:a').status
  process.stdout.write(JSON.stringify({seen,status}))
 `
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(path|systemroot|windir|comspec)$/i.test(key)))
 Object.assign(env,{HOME:copy,USERPROFILE:copy,TEMP:copy,TMP:copy,TSX_DISABLE_CACHE:'1'})
 const out=execFileSync(process.execPath,['--require','tsx/cjs','-e',code,copy],{env,encoding:'utf8',timeout:20000,windowsHide:true})
 return JSON.parse(out)
}
function latch(){
 let release
 const promise=new Promise(done=>{release=done})
 return {release,promise}
}
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,String(x)+' != '+y)
const checks=[]
let accepted=0,external=0
const cases=new Map()
const server=createServer(async(req,res)=>{
 try{
  assert.equal(req.socket.remoteAddress,'127.0.0.1')
  assert.equal(req.method,'POST')
  const parts=[]
  for await(const part of req)parts.push(part)
  const raw=Buffer.concat(parts).toString('utf8')
  const item=cases.get(req.url)
  assert.ok(item)
  assert.equal(raw,item.raw)
  accepted++
  item.hits++
  item.log('received',item.name)
  item.enter.release()
  if(item.response)await item.response.promise
  const usage=item.observed===null?undefined:{prompt_tokens:10,completion_tokens:item.observed}
  res.writeHead(200,{'content-type':'application/json','connection':'close'})
  res.end(JSON.stringify({choices:[{message:{content:'synthetic'},finish_reason:'stop'}],usage}))
 } catch(error){res.writeHead(500);res.end('invalid fixture')}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const wireFetch=globalThis.fetch
const endpoint=(url,init)=>{
 if(!url.startsWith(origin+'/')||!cases.has(url.slice(origin.length))){external++;throw Error('Only fixture permitted')}
 return wireFetch(url,{...init,redirect:'error'})
}
globalThis.fetch=()=>{external++;throw Error('Unexpected call')}
async function test(key,fn){
 const directory=mkdtempSync(join(root,key+'-'))
 const events=[]
 const log=(type,name,data)=>events.push({type,name,data})
 const state={schemaVersion:1,revision:1,workspaces:[{id:'project',status:'active'}],
  goals:['one','other'].map(id=>({id,projectId:'project',budget:{amount:1,currency:'USD'}})),workItems:[],events:[]}
 const save=()=>writeFileSync(join(directory,'project-workspace.json'),JSON.stringify(state))
 const db=new SQL.Database()
 db.run('CREATE TABLE workflow_runs (id TEXT PRIMARY KEY, project_id TEXT, goal_id TEXT, work_item_id TEXT NOT NULL, status TEXT NOT NULL)')
 const tasks=[]
 function make(name,estimate,observed=estimate,opt={}){
  const sessionId='session-'+name
  const meta={id:sessionId,workspaceId:'project',goalId:opt.goal??'one',workItemId:'work-'+name,createdAt:Date.now(),sdkSessionId:'sdk-'+name,costUsd:0,providerId:provider.id,budgetUsd:10}
  state.workItems.push({id:meta.workItemId,projectId:meta.workspaceId,goalId:meta.goalId});save()
  const run={id:'run-'+name,sessionId,steps:[]}
  db.run('INSERT INTO workflow_runs VALUES (?,?,?,?,?)',[run.id,meta.workspaceId,meta.goalId,meta.workItemId,'executing'])
  const body={model:'fixture',messages:[{role:'user',content:'synthetic'}],max_tokens:estimate}
  const budgetScope=nativeRequestBudgetInput({meta,providerId:provider.id,model:'fixture',body,rootDir:directory})
  close(budgetScope.estimatedUsd,estimate/1000)
  if(opt.priceFailure)budgetScope.priceUsage=opt.priceFailure
  const path='/'+key+'/'+name
  const item={...opt,name,meta,run,budgetScope,raw:JSON.stringify(body),observed,log,hits:0,enter:latch(),ready:latch(),starting:latch(),completing:latch(),done:latch()}
  cases.set(path,item)
  tasks.push(item)
  const dependencies={
   randomId:()=>item.id??name,
   getRetryAuthorization:async()=>undefined,
   start:async input=>{
    item.starting.release();log('start',name)
    if(item.startGate)await item.startGate.promise
    if(item.startError)throw Error('synthetic start failure')
    return startModelAttempt(db,input)
   },
   complete:async (id,input)=>{
    item.completing.release();log('begin-complete',name,[input.status,input.costUsd])
    if(item.completionGate)await item.completionGate.promise
    if(item.completeError){if(item.failLedger)failLedgerWrite=true;throw Error('synthetic persistence failure')}
    const row=completeModelAttempt(db,id,input)
    if(item.failLedger)failLedgerWrite=true
    log('durable-complete',name,[row.status,row.costUsd])
    return row
   }
  }
  const tracker=new OpenAIModelAttemptTracker(dependencies)
  tracker.startTurn('turn-'+name)
  item.start=()=>{
   const init={method:'POST',body:item.raw,headers:{'content-type':'application/json'}}
   const signal=AbortSignal.timeout(10000)
   item.result=tracker.fetch({run,auth:{},providerId:provider.id,model:'fixture',protocol:'openai.chat-completions',
    budgetScope,url:origin+path,init,signal,
    executeFetch:async(_,before)=>{
     item.ready.release();log('ready',name)
     if(item.wireGate)await item.wireGate.promise
     before(item.different?'{}':item.raw)
     log('send',name)
     return endpoint(origin+path,{...init,signal})
    },
    consume:async(response,observe)=>{
     assert.equal(response.status,200)
     const data=await response.json()
     const usage=messageUsage(data.usage)
     if(usage)observe(usageTotals(usage),usage)
     if(item.cancel)throw Object.assign(Error('cancelled'),{name:'AbortError'})
     if(item.fail)throw Error('synthetic interrupted response')
     return data
    }
   }).then(()=>({ok:true}),error=>({ok:false,reason:error.code??error.name,message:String(error.message).slice(0,180)}))
   .then(result=>{log('done',name,result.ok||result.reason);item.done.release();return result})
   return item.result
  }
  return item
 }
 const ledger=()=>store.readBudgetDocument(directory)
 const snap=item=>nativeBudgetSnapshot(item.meta,{rootDir:directory},directory)
 const goal=item=>snap(item).aggregateUsage[0]
 const settle=(name,actualUsd)=>store.settleRequestBudget({rootDir:directory,id:'model:'+name,status:'settled',actualUsd})
 const reboot=()=>verifyReboot(directory)
 const attempt=id=>getModelAttempt(db,id)
 const restart=()=>store.recoverInterruptedRequestBudgets(directory)
 const release=name=>store.settleRequestBudget({rootDir:directory,id:'model:'+name,status:'released',actualUsd:0})
 const status=name=>ledger().reservations.find(r=>r.id==='model:'+name)?.status
 const info={key}
 let timer
 try{
  await Promise.race([fn({make,ledger,snap,goal,settle,status,restart,release,reboot,attempt,log,info,state,save}),new Promise((_,bad)=>{timer=setTimeout(()=>bad(Error('timeout '+key)),12000)})])
  info.passed=true
 }catch(e){info.passed=false;info.error=String(e.message).slice(0,260)}
 finally{
  clearTimeout(timer)
  for(const t of tasks)for(const g of [t.response,t.startGate,t.wireGate,t.completionGate])g?.release()
  await Promise.all(tasks.map(t=>t.result))
  info.events=events
  info.sends=tasks.reduce((n,t)=>n+t.hits,0)
  info.states=ledger().reservations.map(r=>[r.id,r.status,r.actualUsd??null,r.observedUsd??null])
  info.attempts=verifyModelAttemptLedger(db)
  if(!info.attempts.valid)throw Error('invalid SQL events')
  const file=join(directory,'attempts.db')
  writeFileSync(file,db.export())
  const recovered=new SQL.Database(readFileSync(file))
  assert.deepEqual(verifyModelAttemptLedger(recovered),info.attempts)
  recovered.close();db.close()
  console.log(key,info.passed?'PASS':'FAIL',info.sends,info.error??'')
  checks.push(info)
  settings.budgetUsdPerMonth=0
 }
}
try{
await test('concurrent-exact',async({make,goal,status})=>{
 const response=latch()
 const a=make('a',600,400,{response}),b=make('b',400,200,{response}),c=make('c',1)
 a.start();b.start();c.start()
 await Promise.all([a.enter.promise,b.enter.promise,c.done.promise])
 assert.equal((await c.result).ok,false)
 assert.equal(c.hits,0);assert.equal(status('c'),undefined)
 close(goal(c).reservedUsd,1);assert.equal(goal(c).reservedCount,2)
 response.release()
 assert.deepEqual(await Promise.all([a.result,b.result]),[{ok:true},{ok:true}])
 close(goal(c).recordedSpentUsd,.6)
})
for(const mode of ['overrun','partial','unpriced','normal','no-extra','peer-goal','month','failed-save'])await test('interleave-'+mode,async({make,goal,snap,status,info,log})=>{
 if(mode==='month')settings.budgetUsdPerMonth=1
 const completionGate=latch(),wireGate=latch()
 const peer=['peer-goal','month'].includes(mode)
 const a=make('a',500,mode==='unpriced'?null:mode==='partial'?200:mode==='normal'?350:mode==='no-extra'?500:850,
  {completionGate,fail:mode==='partial',completeError:mode==='failed-save'})
 const b=make('b',500,500,{wireGate,goal:peer?'other':'one'})
 a.start();b.start()
 await Promise.all([a.completing.promise,b.ready.promise])
 info.overlap={a:status('a'),b:status('b'),remaining:goal(b).remainingUsd,blocked:goal(b).admissionBlocked,monthly:snap(b).monthlyRemainingUsd}
 log('release-wire','b');wireGate.release()
 const rb=await b.result
 completionGate.release();const ra=await a.result
 info.results=[ra,rb]
 info.recorded=goal(a).recordedSpentUsd;info.monthly=snap(a).monthlySpentUsd
 const allow=['normal','no-extra','peer-goal'].includes(mode)
 assert.equal(b.hits,Number(allow),'peer posts while earlier completion awaits storage')
 assert.equal(rb.ok,allow)
 assert.equal(status('b'),allow?'settled':'released')
 assert.equal(status('a'),['partial','unpriced','failed-save'].includes(mode)?'unknown':'settled')
})
await test('after-overrun',async({make,goal,status})=>{
 const wireGate=latch(),a=make('a',500,900),b=make('b',500,400,{wireGate})
 a.start();b.start()
 await Promise.all([a.done.promise,b.ready.promise]);wireGate.release()
 assert.equal((await b.result).ok,false);assert.equal(b.hits,0);assert.equal(status('b'),'released')
 close(goal(a).recordedSpentUsd,.9)
})
await test('unknown-receipt',async({make,goal,status,settle})=>{
 const a=make('a',500,null),b=make('b',400),c=make('c',750)
 await a.start();assert.equal(status('a'),'unknown');assert.equal(goal(a).admissionBlocked,true)
 assert.equal((await b.start()).ok,false);assert.equal(b.hits,0)
 settle('a',.25);settle('a',.25);assert.throws(()=>settle('a',.3))
 assert.equal((await c.start()).ok,true);close(goal(c).recordedSpentUsd,1)
})
await test('cancel-start',async({make,status,goal})=>{
 const startGate=latch(),a=make('a',700,500,{startGate,startError:true}),b=make('b',400),c=make('c',1000,100)
 a.start();await a.starting.promise;assert.equal((await b.start()).ok,false)
 startGate.release();await a.result;assert.equal(status('a'),'released')
 assert.equal((await c.start()).ok,true);close(goal(c).recordedSpentUsd,.1)
})
await test('identity-replay',async({make,goal})=>{
 const response=latch(),a=make('a',400,100,{response}),b=make('b',400,100,{id:'a'})
 a.start();await a.enter.promise
 assert.equal((await b.start()).ok,false);assert.equal(b.hits,0)
 response.release();await a.result;close(goal(a).recordedSpentUsd,.1)
})
await test('wire-mismatch',async({make,status,goal})=>{
 const a=make('a',400,100,{different:true})
 assert.equal((await a.start()).ok,false);assert.equal(a.hits,0)
 assert.equal(status('a'),'released');close(goal(a).recordedSpentUsd,0)
})
await test('overlap-eight',async({make,goal})=>{
 const gate=latch()
 const tasks=Array.from({length:8},(_,i)=>make('w'+i,200,150,{response:gate}))
 tasks.forEach(t=>t.start())
 await Promise.all(tasks.map(t=>Promise.race([t.enter.promise,t.done.promise])))
 assert.equal(tasks.filter(t=>t.hits).length,5)
 close(goal(tasks[0]).reservedUsd,1)
 gate.release();await Promise.all(tasks.map(t=>t.result))
 close(goal(tasks[0]).recordedSpentUsd,.75)
})
await test('decimal-exact',async({make,goal,info})=>{
 const gate=latch()
 const tasks=[500,400,90,10].map((n,i)=>make('d'+i,n,n,{response:gate}))
 tasks.forEach(t=>t.start())
 await Promise.all(tasks.map(t=>Promise.race([t.enter.promise,t.done.promise])))
 info.reserved=goal(tasks[0]).reservedUsd
 assert.equal(tasks.filter(t=>t.hits).length,4)
 gate.release();await Promise.all(tasks.map(t=>t.result))
 close(goal(tasks[0]).recordedSpentUsd,1)
})
for(const mode of ['overrun','fits','partial','missing','cancelled','cheap','failed-write'])await test('new-admission-'+mode,async({make,goal,status,settle,info})=>{
 const completionGate=latch()
 const receipt=mode==='missing'?null:['partial','cheap','cancelled'].includes(mode)?200:850
 const a=make('a',500,receipt,{completionGate,fail:mode==='partial',cancel:mode==='cancelled',completeError:mode==='failed-write'})
 const b=make('b',mode==='fits'?150:mode==='cheap'?700:300)
 a.start();await a.completing.promise
 assert.equal(status('a'),'reserved')
 info.inFlight=goal(b)
 const result=await b.start()
 assert.equal(b.hits,Number(mode==='fits'))
 assert.equal(result.ok,mode==='fits')
 if(!result.ok)assert.equal(status('b'),undefined)
 completionGate.release();await a.result
 if(['partial','missing','cancelled','failed-write'].includes(mode)){
   assert.equal(status('a'),'unknown')
   const blocked=make('blocked',100)
   assert.equal((await blocked.start()).ok,false)
   settle('a',.2);settle('a',.2)
   assert.equal(status('a'),'settled')
 }
 if(mode!=='fits'){
  const c=make('c',mode==='overrun'?150:800)
  assert.equal((await c.start()).ok,true)
 }
 close(goal(a).recordedSpentUsd,1)
})
await test('cancel-while-queued',async({make,status,settle,goal})=>{
 const completionGate=latch(),wireGate=latch()
 const a=make('a',500,100,{completionGate,cancel:true}),b=make('b',400,350,{wireGate})
 a.start();b.start();await Promise.all([a.completing.promise,b.ready.promise])
 wireGate.release();await b.result;assert.equal(b.hits,0);assert.equal(status('b'),'released')
 completionGate.release();await a.result;assert.equal(status('a'),'unknown')
 assert.equal(goal(b).uncertainCount,1);settle('a',.1);close(goal(b).recordedSpentUsd,.1)
})
await test('queued-start',async({make,status,goal})=>{
 const completionGate=latch(),startGate=latch()
 const a=make('a',500,850,{completionGate}),b=make('b',500,450,{startGate})
 a.start();b.start();await Promise.all([a.completing.promise,b.starting.promise])
 startGate.release();await b.result;assert.equal(b.hits,0);assert.equal(status('b'),'released')
 completionGate.release();await a.result;close(goal(a).recordedSpentUsd,.85)
})
await test('double-cancel',async({make,goal,status,settle})=>{
 const completionGate=latch(),response=latch()
 const a=make('a',450,100,{response,completionGate,cancel:true}),b=make('b',400,200,{response,completionGate,cancel:true})
 a.start();b.start();await Promise.all([a.enter.promise,b.enter.promise]);response.release()
 await Promise.all([a.completing.promise,b.completing.promise])
 const c=make('c',100);assert.equal((await c.start()).ok,false);assert.equal(c.hits,0)
 completionGate.release();await Promise.all([a.result,b.result])
 assert.equal(status('a'),'unknown');assert.equal(status('b'),'unknown')
 assert.equal(goal(c).uncertainCount,2);settle('a',.1)
 assert.equal(goal(c).admissionBlocked,true);settle('b',.2);close(goal(c).recordedSpentUsd,.3)
})
await test('overrun-with-room',async({make,goal})=>{
 const completionGate=latch(),wireGate=latch()
 const a=make('a',500,850,{completionGate}),b=make('b',150,150,{wireGate})
 a.start();b.start();await Promise.all([a.completing.promise,b.ready.promise])
 wireGate.release();assert.equal((await b.result).ok,true);assert.equal(b.hits,1)
 completionGate.release();await a.result;close(goal(b).recordedSpentUsd,1)
})
await test('durable-hold',async({make,ledger,goal,status,settle,release})=>{
 const completionGate=latch()
 const a=make('a',600,900,{completionGate})
 a.start();await a.completing.promise
 assert.equal(status('a'),'reserved');close(ledger().reservations[0].estimatedUsd,.6)
 assert.throws(()=>release('a'))
 assert.throws(()=>settle('a',.01))
 completionGate.release();await a.result
 assert.equal(status('a'),'settled');close(goal(a).recordedSpentUsd,.9)
})
for(const mode of ['throw','nan','infinite','negative','undefined','sql-write','budget-write','partial-budget','both-fail'])await test(mode,async({make,status,ledger,goal,settle,restart,release,info,reboot,attempt})=>{
 const bad={throw:()=>{throw Error('synthetic price failure')},nan:()=>NaN,infinite:()=>Infinity,negative:()=>-.99,undefined:()=>undefined}
 const a=make('a',500,200,{priceFailure:bad[mode],completeError:['sql-write','both-fail'].includes(mode),failLedger:['budget-write','partial-budget','both-fail'].includes(mode),fail:mode==='partial-budget'})
 // Reset the write-failure injection before checking admission for the next request.
 const ra=await a.start()
 failLedgerWrite=false
 const b=make('b',100)
 info.before={status:status('a'),blocked:goal(a).admissionBlocked,recorded:goal(a).recordedSpentUsd,holds:goal(a).reservedCount,unknown:goal(a).uncertainCount}
 const rb=await b.start()
 info.peer={hits:b.hits,accepted:rb.ok}
 info.failure=ra.reason??'none'
 if(['budget-write','partial-budget','both-fail'].includes(mode)){
   info.newProcess=reboot()
   assert.deepEqual(info.newProcess,{seen:[1,0],status:'unknown'})
 }
 info.afterRecovery={recovered:restart(),a:status('a'),blocked:goal(a).admissionBlocked}
 if(status('a')==='unknown'){
  settle('a',.2);settle('a',.2)
  assert.throws(()=>release('a'))
  info.afterRecovery.known=goal(a).recordedSpentUsd
 }
 assert.equal(info.before.blocked,true)
 assert.equal(b.hits,0)
 assert.equal(info.afterRecovery.a,'unknown')
 if(bad[mode]){
  const row=attempt('a')
  assert.equal(row.status,'succeeded')
  assert.deepEqual(row.usage,{inputTokens:10,outputTokens:200})
  assert.equal(row.costUsd,undefined)
  assert.equal(info.before.status,'unknown')
 }
})
}finally{
 server.close();server.closeAllConnections()
}
assert.equal(external,0)
assert.equal(accepted,checks.reduce((sum,c)=>sum+c.sends,0))
const failed=checks.filter(c=>!c.passed).map(c=>c.key)
console.log('RESULT',JSON.stringify({checks:checks.length,failed,accepted,external}))
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({checks,failed,accepted,external},null,2)+'\n',{flag:'wx'})
if(failed.length)process.exitCode=1
