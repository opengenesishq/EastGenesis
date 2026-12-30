'use strict'
// Deterministic races at the production IPC, turn, mission and indicator
// boundaries. No input devices, actual windows, credentials or provider calls.
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Module } = require('node:module')
const timers = require('node:timers/promises')
require('tsx/cjs')
const runtime = require('../src/main/desktop-assist/runtime.ts')
const { DesktopBridgeError } = require('../src/main/desktop-assist/windows-bridge.ts')
const { DesktopEvidence } = require('../src/main/desktop-assist/evidence.ts')
if (process.platform !== 'win32') throw Error('Windows desktop IPC required')
const deferred = () => {
  let resolve
  const promise = new Promise(r=>{resolve=r})
  return {promise,resolve}
}
const control = {x:2,y:3,width:40,height:18,key:'B'.repeat(64),scope:'C'.repeat(64),
  label:'Local check',role:'CheckBox',state:'Off',actions:['toggle']}
const preview = {x:0,y:0,width:300,height:120,version:'A'.repeat(64),truncated:false,controls:[control]}
const changed = {verified:'toggle',after:{...preview,version:'D'.repeat(64),controls:[{...control,state:'On'}]}}
const provider = {ready:true,id:'local',baseUrl:'http://127.0.0.1:1234',models:['demo']}
const identity = {generationId:'fixture',revision:1}
const settings = {guiAutomationEnabled:true,language:'zh',driveMode:'normal',sandboxMode:'host'}
let fixture, next = 0
class FakeWindow extends EventEmitter {
  constructor() {
    super()
    this.webContents=Object.assign(new EventEmitter(),{setWindowOpenHandler(){},ipc:{handle(){}},send(){}})
    fixture.monitor=this
  }
  isDestroyed(){return !!this.destroyed}
  destroy(){this.destroyed=true;this.emit('closed')}
  async loadURL(){fixture.loading?.()}
  setAlwaysOnTop(){}
  setIgnoreMouseEvents(){}
  showInactive(){fixture.shown=(fixture.shown??0)+1}
  isVisible(){return !this.destroyed}
  static fromWebContents(){return fixture.window}
}
class RecordingBridge {
  constructor(){
    this.worker=++fixture.workers
    fixture.workerStarted=performance.now()
    if(fixture.failWorker===this.worker)throw new DesktopBridgeError('unavailable')
  }
  async list(){fixture.listed++;return [fixture.native]}
  async observe(target,image){
    fixture.reads.push({target,image,worker:this.worker})
    return fixture.read ? fixture.read(target,image,this.worker) : preview
  }
  async checklistStates(){return ['Off']}
  async point(){return fixture.point()}
  async act(){
    fixture.writes++
    return fixture.pending ? fixture.pending.promise : changed
  }
  close(){fixture.closed++}
}
const manager = {
  async whenInitialized(){fixture.initializing?.()},
  async send(id,{messageId}){
    const f=fixture
    f.messageId=messageId
    if(f.queue){ f.entered.resolve();await f.queue.promise }
    f.canEnter=runtime.canSendDesktopTurn(f.meta,messageId)
    if(!f.canEnter)return false
    f.binding?.()
    runtime.bindDesktopSend(f.meta,messageId,f.run)
    if(f.rejectSend)return false
    f.sent++
    return true
  },
  async interrupt(){fixture.interrupts++}
}
const mocks = {
  'node:timers/promises':{...timers,setTimeout:(...args)=>(fixture?.pause ?? timers.setTimeout)(...args)},
  electron:{BrowserWindow:FakeWindow,screen:{
    getDisplayMatching:()=>({workArea:{x:0,y:0,width:900}}),
    getPrimaryDisplay:()=>({workArea:{x:0,y:0,width:900,height:600}}),
    screenToDipRect:(_win,rect)=>rect},
    globalShortcut:{register:()=>false}},
  '../desktop-window-registry':{desktopWindowRole:()=> 'main',registerDesktopWindow(){}},
  '../settings':{getSettings:()=>settings},
  '../permission/tool-permission':{evaluateToolPermission:(_settings,{toolName})=>({kind:fixture.denied===toolName?'deny':'ask'})},
  '../providers':{getProvider:()=>provider,listProviders:()=>[provider],getProviderConnectionIdentity:()=>({...identity})},
  '../provider/providerRuntimeTarget':{resolveProviderRuntimeTarget:()=>({model:'demo',baseUrl:provider.baseUrl})},
  '../sessionManager':{sessionManager:manager},
  '../desktop-assist/windows-bridge':{WindowsAssistBridge:RecordingBridge,DesktopBridgeError},
  '../desktop-assist/offline-speech':{offlineSpeech:(...args)=>fixture.speech(...args)},'../desktop-assist/practice-audio':{},
  './workflow-ledger-handlers':{assertTrustedWorkflowLedgerSender(){}},
  './unassigned-session':{createUnassignedSession:async options=>{
    fixture.creating?.()
    return fixture.meta={id:'s'+(++next),...options}
  }}
}
const load=Module._load
let handle,revoke
try {
  Module._load=function(name,...args){
    return Object.hasOwn(mocks,name)?mocks[name]:load.call(this,name,...args)
  }
  const handlers=require('../src/main/ipc/desktop-assist-handlers.ts')
  handle=handlers.handleDesktopAssistIpc
  revoke=handlers.revokeDesktopAccess
} finally {Module._load=load}

function createWindow(app='Fixture') {
  const updates=[]
  const owner=Object.assign(new EventEmitter(),{isDestroyed:()=>false,
    send:(name,data)=>{if(name==='desktop-assist:state')updates.push(data)}})
  const window=Object.assign(new EventEmitter(),{isVisible:()=>true,isMinimized:()=>false,getBounds:()=>({}),
    isDestroyed:()=>false,isFocused:()=>true})
  const ipc=(action,data)=>handle({sender:owner},action,data)
  return fixture={owner,window,ipc,run:'run',updates,writes:0,sent:0,interrupts:0,reads:[],closed:0,workers:0,listed:0,
    native:{hwnd:5,pid:process.pid+1,stamp:'D'.repeat(64),title:'Example',app}}
}
async function open(single=false) {
  const f=createWindow()
  const {ipc}=f
  const [target]=await ipc('list')
  let view=await ipc('observe',target.key),instruction='Toggle once'
  if(single){
    const plan=await ipc('checklist',{target:target.key,revision:view.revision,steps:[{ref:'1.1',goal:'on'}]})
    const review=await ipc('review-practice',{id:plan.id,ref:'1.1',goal:'on',mode:'assist'})
    view=review.view
    instruction=review.instruction
  }
  const request={target:view.target.key,revision:view.revision,point:'1.1',sharedRefs:['1.1'],
    mode:'assist',instruction,providerId:'local',model:'demo',expectedEndpoint:provider.baseUrl}
  f.request=request
  f.start=()=>ipc('start',request)
  f.click=(attempt,token='click',ref='1.1')=>runtime.runDesktopCall(f.meta,f.run,'gui_click',{ref},token,undefined,()=>true,attempt)
  f.stop=()=>ipc('stop',f.meta.id)
  return f
}
const rows=[]
async function check(name, body, single=false){
  try {
    const f=await open(single)
    await body(f)
    rows.push({name,passed:true})
  } catch(error) {
    rows.push({name,passed:false,reason:error.message,location:error.stack.split('\n').find(line=>line.includes('desktop-takeover-required.cjs'))?.trim().split('desktop-takeover-required.cjs').at(-1)})
    process.exitCode=1
  } finally {
    if(fixture.meta)runtime.endDesktopTurn(fixture.meta.id)
    revoke()
  }
}
async function checkPreview(name, body, app='chrome'){
  const f=createWindow(app)
  try {
    const [target]=await f.ipc('list')
    f.observe=()=>f.ipc('observe',target.key)
    f.read=()=>{throw new DesktopBridgeError('browser-pending')}
    await body(f,target)
    assert.equal(f.writes,0)
    assert.equal(f.sent,0)
    for(const event of ['blur','hide','minimize'])assert.equal(f.window.listenerCount(event),0)
    rows.push({name,passed:true})
  } catch(error){
    rows.push({name,passed:false,reason:error.message})
    process.exitCode=1
  } finally {revoke()}
}
async function initialPreviews(){
  await checkPreview('first Chrome document becomes ready on the same target',async f=>{
    f.read=()=>{if(f.reads.length<3)throw new DesktopBridgeError('browser-pending');return preview}
    assert.equal((await f.observe()).controls.length,1)
    assert.equal(f.reads.length,3)
    assert.deepEqual(f.reads.map(x=>x.worker),[1,1,2])
    assert.equal(f.closed,1)
    assert.equal(f.listed,1)
    for(const call of f.reads){
      assert(call.image)
      assert.deepEqual(call.target,f.native)
      assert.equal(call.target,f.reads[0].target)
    }
  })
  await checkPreview('cold document retries are bounded and one shot',async f=>{
    await assert.rejects(f.observe(),{code:'browser-pending'})
    assert.equal(f.reads.length,3)
    await assert.rejects(f.observe(),{code:'browser-pending'})
    assert.equal(f.reads.length,4)
    assert.deepEqual(f.reads.map(x=>x.worker),[1,1,2,2])
    assert.equal(f.listed,1)
    assert.equal(f.closed,1)
  })
  await checkPreview('a ready retry uses the original reader',async f=>{
    f.read=()=>{if(f.reads.length===1)throw new DesktopBridgeError('browser-pending');return preview}
    await f.observe()
    assert.deepEqual(f.reads.map(x=>x.worker),[1,1])
    assert.equal(f.closed,0)
  })
  await checkPreview('a fresh reader can recover a provider stuck without a document',async f=>{
    f.read=(target,image,worker)=>{if(worker===1)throw new DesktopBridgeError('browser-pending');return preview}
    assert.equal((await f.observe()).controls.length,1)
    assert.deepEqual(f.reads.map(x=>x.worker),[1,1,2])
    assert.equal(f.closed,1)
    assert.equal(f.listed,1)
  })
  await checkPreview('window changes during the second wait prevent a fresh reader',async f=>{
    f.read=()=>{if(f.reads.length===2)f.native.hwnd++;throw new DesktopBridgeError('browser-pending')}
    await assert.rejects(f.observe(),{code:'cancelled'})
    assert.equal(f.workers,1)
    assert.equal(f.closed,1)
  })
  await checkPreview('no rebind after a second read rejects a changed document',async f=>{
    f.read=()=>{throw new DesktopBridgeError(f.reads.length===1?'browser-pending':'changed')}
    await assert.rejects(f.observe(),{code:'changed'})
    assert.equal(f.workers,1)
    assert.equal(f.reads.length,2)
  })
  await checkPreview('startup failure closes the prior reader and expires the picker',async f=>{
    f.failWorker=2
    await assert.rejects(f.observe(),{code:'unavailable'})
    assert.equal(f.closed,1)
    assert.equal(f.reads.length,2)
    await assert.rejects(f.observe())
  })
  for(const event of ['blur','revoke','release','navigation','hidden','change'])await checkPreview('ignore late fresh-reader data after '+event,async (f,target)=>{
    const entered=deferred(),reply=deferred()
    f.read=(_t,_i,worker)=>{if(worker===1)throw new DesktopBridgeError('browser-pending');entered.resolve();return reply.promise}
    const pending=assert.rejects(f.observe())
    await entered.promise
    if(event==='blur')f.window.emit('blur')
    if(event==='revoke')revoke()
    if(event==='release')await f.ipc('release',target.key)
    if(event==='navigation')f.owner.emit('did-start-navigation',{},'',false,true)
    if(event==='hidden')f.window.isVisible=()=>false
    if(event==='change')f.native.stamp='Y'.repeat(64)
    reply.resolve(preview)
    await pending
    assert.equal(f.closed,2)
    assert.equal(f.workers,2)
    assert.equal(f.reads.length,3)
    await assert.rejects(f.observe())
  })
  await checkPreview('fresh reader does not restart the retry clock',async f=>{
    const entered=deferred(),reply=deferred()
    f.read=(_t,_i,worker)=>{if(worker===1)throw new DesktopBridgeError('browser-pending');entered.resolve();return reply.promise}
    const pending=assert.rejects(f.observe())
    await entered.promise
    await new Promise(resolve=>setTimeout(resolve,2000))
    const closed=f.closed
    reply.resolve(preview)
    await pending
    assert.equal(closed,2)
    assert.equal(f.reads.length,3)
    assert.equal(f.listed,1)
  })
  for(const code of ['unsupported','changed','target','unavailable','unconfirmed','timeout']){
    await checkPreview('no retry after '+code,async f=>{
      f.read=()=>{throw new DesktopBridgeError(code)}
      await assert.rejects(f.observe(),{code})
      assert.equal(f.reads.length,1)
    })
  }
  await checkPreview('another application cannot trigger browser warm-up',async f=>{
    await assert.rejects(f.observe(),{code:'browser-pending'})
    assert.equal(f.reads.length,1)
  },'Other')
  await checkPreview('a background owner has no retry',async f=>{
    f.window.isFocused=()=>false
    await assert.rejects(f.observe())
    assert.equal(f.reads.length,1)
  })
  for(const event of ['blur','hide','minimize','release','revoke','refresh','navigation']){
    await checkPreview('cancel warm-up on '+event,async (f,target)=>{
      const pending=assert.rejects(f.observe())
      await new Promise(resolve=>setImmediate(resolve))
      if(event==='release')await f.ipc('release',target.key)
      else if(event==='revoke')revoke()
      else if(event==='refresh')await f.ipc('list')
      else if(event==='navigation')f.owner.emit('did-start-navigation',{},'',false,true)
      else f.window.emit(event)
      await pending
      assert.equal(f.reads.length,1)
      assert.equal(f.closed,1)
      await assert.rejects(f.observe())
    })
  }
  for(const key of ['hwnd','pid','stamp','title','app'])await checkPreview('no retry when '+key+' changes',async f=>{
    const pending=assert.rejects(f.observe())
    await new Promise(resolve=>setImmediate(resolve))
    f.native[key]+=(typeof f.native[key]==='number'?1:'-changed')
    await pending
    assert.equal(f.reads.length,1)
  })
  await checkPreview('ignore a late preview after blur during re-read',async f=>{
    const reply=deferred(),entered=deferred()
    f.read=()=>{if(f.reads.length===1)throw new DesktopBridgeError('browser-pending');entered.resolve();return reply.promise}
    const pending=assert.rejects(f.observe())
    await entered.promise
    f.window.emit('blur')
    assert.equal(f.closed,1)
    reply.resolve(preview)
    await pending
    assert.equal(f.reads.length,2)
  })
  await checkPreview('no retry on follow-up polling',async f=>{
    f.read=()=>preview
    const view=await f.observe()
    f.read=()=>{throw new DesktopBridgeError('browser-pending')}
    await assert.rejects(f.ipc('poll',{target:view.target.key,revision:view.revision}),{code:'browser-pending'})
    assert.deepEqual(f.reads.map(r=>r.image),[true,false])
  })
}
async function run(){
  await initialPreviews()
  await check('close while send is queued',async f=>{
    f.queue=deferred();f.entered=deferred()
    const result=f.start().then(()=>true,()=>false)
    await f.entered.promise
    await f.ipc('release')
    f.queue.resolve()
    assert.equal(await result,false)
    assert.equal(f.sent,0)
    assert.equal(f.writes,0)
  })
  await check('ignore unrelated release while queued',async f=>{
    f.queue=deferred();f.entered=deferred()
    const result=f.start()
    await f.entered.promise
    await f.ipc('release','another-target')
    f.queue.resolve()
    assert.equal(await result,f.meta.id)
    assert.equal(f.sent,1)
  })
  for(const event of ['hide','minimize'])await check('step review invalidated on '+event,async f=>{
    f.window.emit(event)
    await assert.rejects(f.start())
    assert.equal(f.sent,0)
  },true)
  await check('missing takeover strip revokes control',async f=>{
    const id=await f.start()
    f.monitor.emit('hide')
    assert.equal(f.updates.at(-1).phase,'stopped')
    assert.deepEqual(runtime.desktopTools(id),[])
    await assert.rejects(f.click())
    assert.equal(f.writes,0)
  })
  await check('approval arriving after takeover',async f=>{
    const id=await f.start()
    const {approval}=runtime.inspectDesktopCall(f.meta,f.run,'gui_click',{ref:'1.1'})
    runtime.waitingForDesktopApproval(id,f.run,approval)
    await f.stop()
    await f.stop()
    assert.equal(f.interrupts,1)
    assert.equal(f.updates.at(-1).phase,'stopped')
    assert.equal(f.updates.at(-1).verification,undefined)
    await assert.rejects(f.click())
    assert.equal(f.writes,0)
  })
  for(const endEarly of [false,true])await check('late write after '+(endEarly?'final receipt':'takeover'),async f=>{
    const id=await f.start()
    const log=new DesktopEvidence('assist')
    const attempt=log.begin()
    attempt.describe(runtime.inspectDesktopCall(f.meta,f.run,'gui_click',{ref:'1.1'}).approval)
    f.pending=deferred()
    const action=f.click(attempt)
    assert.equal(f.writes,1)
    await f.stop()
    const stop=f.updates.at(-1)
    if(endEarly)runtime.endDesktopTurn(id)
    const terminal=f.updates.at(-1)
    f.pending.resolve(changed)
    assert.equal((await action).ok,false)
    attempt.settle('runtime-interrupted')
    assert.equal(log.receipt().steps[0].outcome,'unconfirmed')
    assert.equal(f.updates.at(-1).phase,'stopped')
    assert.equal(f.updates.at(-1),terminal)
    assert.equal(stop.verification,'unconfirmed')
    assert.equal(stop.ref,'1.1')
    assert.equal(stop.label,undefined)
    assert.equal(f.writes,1)
    assert(!f.updates.some(e=>e.phase==='acted'))
  })
  await check('changing mode invalidates pending action',async f=>{
    await f.start()
    f.meta.desktopAssistMode='guide'
    await assert.rejects(f.click())
    assert.equal(f.writes,0)
  })
  await check('changing mode invalidates provider destination',async f=>{
    await f.start()
    const verify=()=>runtime.assertDesktopDestination(f.meta,'local','demo',()=>identity,provider.baseUrl)
    verify()
    f.meta.desktopAssistMode='guide'
    assert.throws(verify)
  })
  await check('revoke blocks delayed approval and reopening',async f=>{
    const id=await f.start()
    revoke()
    await assert.rejects(f.click())
    runtime.endDesktopTurn(id)
    await assert.rejects(f.ipc('reopen',id))
    assert.equal(f.writes,0)
    assert.equal(f.updates.at(-1).returnUntil,undefined)
  })
  await check('fresh preview, no old action or replay',async f=>{
    const id=await f.start()
    await f.stop()
    runtime.endDesktopTurn(id)
    assert.equal(runtime.canSendDesktopTurn(f.meta,f.messageId),false)
    assert.equal(runtime.canSendDesktopTurn(f.meta),false)
    assert.throws(()=>runtime.bindDesktopSend(f.meta,f.messageId,'replay'))
    const view=await f.ipc('reopen',id)
    assert.equal(view.controls.length,1)
    await assert.rejects(f.ipc('reopen',id))
    await assert.rejects(f.start())
    assert.equal(f.sent,1)
    assert.equal(f.writes,0)
  })
  await check('duplicate action, wrong run and stale reference',async f=>{
    await f.start()
    assert.throws(()=>runtime.inspectDesktopCall(f.meta,'old','gui_click',{ref:'1.1'}))
    assert((await f.click()).ok)
    assert.equal((await f.click(undefined,'click','2.1')).ok,false)
    await assert.rejects(f.click(undefined,'different','1.1'))
    assert.equal(f.writes,1)
  })
  await check('normal one-step review accepted',async f=>{
    await f.start()
    assert((await f.click()).ok)
    assert.equal(f.writes,1)
    assert.equal(f.updates.at(-1).verification,'toggle')
    assert.equal(f.window.listenerCount('hide'),0)
    assert.equal(f.window.listenerCount('minimize'),0)
  },true)
  await check('engine shutdown while native write is outstanding',async f=>{
    const id=await f.start()
    f.pending=deferred()
    const action=f.click()
    runtime.endDesktopTurn(id,f.run)
    const end=f.updates.at(-1)
    f.pending.resolve(changed)
    assert.equal((await action).ok,false)
    assert.equal(f.updates.at(-1).phase,'ended')
    assert.equal(f.updates.at(-1),end)
    assert.equal(end.verification,'unconfirmed')
    assert.equal(f.writes,1)
  })
  await check('permission revoked after completing a turn',async f=>{
    const id=await f.start()
    runtime.endDesktopTurn(id,f.run)
    const end=f.updates.at(-1)
    assert(end.returnUntil>Date.now())
    revoke()
    assert.equal(f.updates.at(-1).phase,'ended')
    assert.equal(f.updates.at(-1).sequence,end.sequence+1)
    assert.equal(f.updates.at(-1).returnUntil,undefined)
    await assert.rejects(f.ipc('reopen',id))
  })
  console.log(JSON.stringify({scope:'IPC and turn runtime with fake Electron, UIA and send queue',
    passed:rows.filter(r=>r.passed).length,total:rows.length,rows},null,2))
}
if(require.main===module)run().catch(error=>{console.error(error);process.exitCode=1})
else module.exports={check,checkPreview,rows,deferred,preview,runtime,identity,provider,settings,DesktopBridgeError,revoke}
