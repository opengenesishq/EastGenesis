'use strict'
// This entry is run by the local Electron binary. No product main process is loaded.
const {app,BrowserWindow,session,ipcMain}=require('electron')
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url')
const {randomUUID}=require('node:crypto'),assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const target=path.dirname(__dirname)
const report={
 scope:'Two hidden Electron BrowserWindows. Actual supervised ipcRenderer.invoke/ipcMain.handle and webContents.send transports. Real PermissionBar, store, useT and transformed NativeToolRuntime permission methods. Synthetic sessions and denial-only sandboxed agentDesk fixture.',
 limits:'No product shell, production bridge registrations, authorization policy, external service, real executor, audit file, desktop restart or OS input. Each denial uses an HTML button click in an offscreen renderer. A controlled main-process gate delays settlement and event delivery independently.',
 ...JSON.parse(fs.readFileSync(path.join(__dirname,'metadata.json'),'utf8')),
 electron:process.versions.electron,chrome:process.versions.chrome,mainPid:process.pid,
 result:'incomplete',windows:{},observations:[],requests:[],networkEvents:[],blocked:[],violations:[],checks:[],warnings:[],errors:[],
 transport:[],runtime:[],auditRows:[],decisions:[],callsToExecutor:0,eventDeliveries:[],reads:[],testClicks:[],screens:[]
}
const save=()=>fs.writeFileSync(path.join(target,'evidence.json'),JSON.stringify(report,null,2)+'\n')
let done=false
function finish(exit,reason){
 if(done)return
 done=true
 if(reason)report.errors.push(String(reason?.stack||reason).replaceAll(__dirname,'<test>').slice(0,1300))
 if(!exit&&report.checks.every(a=>a.pass)&&!report.errors.length&&!report.violations.length)report.result='passed'
 else {report.result='failed';exit=exit||1}
 save()
 app.exit(exit)
}
function forbidden(reason){
 report.violations.push(reason)
 finish(2,'Forbidden action, stopped.')
}
process.on('uncaughtException',e=>finish(2,e))
process.on('unhandledRejection',e=>finish(2,e))
setTimeout(()=>finish(2,'test deadline exceeded'),14500)
const check=(label,value,observed)=>{report.checks.push({label,pass:!!value,observed});save()}
const eq=(v,w)=>JSON.stringify(v)===JSON.stringify(w)
const wait=async(test,label)=>{
 for(let i=0;i<180&&!test();i++)await delay(20)
 assert.ok(test(),label)
}
app.disableHardwareAcceleration()
app.setPath('userData',path.join(__dirname,'empty-profile'))
app.setPath('sessionData',path.join(__dirname,'storage'))
app.setPath('temp',path.join(__dirname,'tmp'))
app.setPath('crashDumps',path.join(__dirname,'crashes'))
app.setAppLogsPath(path.join(__dirname,'logs'))
const shell=`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'"></head><body></body></html>`
const bootstrap='data:text/html;charset=utf-8,'+encodeURIComponent(shell)
const allowed=new Set(['fixture.html','view.js','view.css'].map(f=>pathToFileURL(path.join(__dirname,f)).href))
const secure=new Set()
function lockSession(s){
 if(secure.has(s))return
 secure.add(s)
 s.enableNetworkEmulation({offline:true})
 s.setPermissionRequestHandler((_wc,_p,cb)=>cb(false))
 s.setPermissionCheckHandler(()=>false)
 s.on('will-download',e=>{e.preventDefault();forbidden('attempted download')})
 s.webRequest.onBeforeRequest((d,cb)=>{
   if(d.url===bootstrap&&d.resourceType==='mainFrame')return cb({})
   if(allowed.has(d.url)){report.requests.push({type:d.resourceType,name:d.url.split('/').at(-1)});return cb({})}
   cb({cancel:true})
   if(!d.url.startsWith('data:')){
     report.blocked.push({type:d.resourceType,scheme:d.url.split(':')[0]})
     forbidden('unexpected resource request')
   }
 })
}
app.on('session-created',lockSession)
app.on('browser-window-created',(_e,w)=>{
 w.on('show',()=>forbidden('unexpected native show event'))
 w.on('focus',()=>forbidden('unexpected native focus event'))
 if(w.isVisible()||w.isFocused()||w.isFocusable())forbidden('native window was not hidden')
})
const windows={},owners=new Map(),loaded=new Set(),calls=new Map(),lastFrames={}
let seq=0
const who=e=>{
 const actor=owners.get(e.sender.id)
 assert.ok(actor&&windows[actor].webContents===e.sender&&e.senderFrame===e.sender.mainFrame,'unexpected IPC source')
 return actor
}
const queue=require('./queue.cjs')({
 'node:crypto':{randomUUID},
 './permission/permission-manager':{GUI_TEMPORARY_GRANT_MESSAGE:'unused-gui',TOOL_TEMPORARY_GRANT_MESSAGE:'unused-tool'},
 './permission/tool-capabilities':{classifyToolCapabilities:()=>[]},
 './permission/audit-log':{writeSessionAuditLog:(meta,event)=>report.auditRows.push({
   session:meta.id,request:event.requestId,action:event.action,source:event.source,final:event.finalDecision
 })},
 './openaiTools':{executeCodingTool(){report.callsToExecutor++;forbidden('unexpected executor call')}}
})
const metas=['A','B'].map(id=>({id,sdkSessionId:'offline-'+id,businessLineId:'assistant',taskStrategy:'execute',status:'running'}))
const histories={A:[],B:[]},runtime={},inFlight=[]
for(const meta of metas){
 const id=meta.id
 runtime[id]=new queue(meta,event=>{
   const log=histories[id],seq=log.length+1
   log.push({sessionId:id,seq,eventId:id+'-test-'+seq,event,occurredAt:Date.now()})
   report.runtime.push({session:id,seq,kind:event.kind,request:event.requestId??event.request?.requestId,slot:event.request?.toolUseId,behavior:event.behavior})
 })
}
const idOf=r=>r.event.request.requestId
function ask(id,slot){
 const long=slot==='two'
 const details=long?{item:slot,sample:'offline/'+('a'.repeat(180)),lines:Array.from({length:12},(_,i)=>'离线示例第 '+(i+1)+' 行') }:{item:slot}
 const reason=long?'请逐项核对本次离线演示的数据范围。'.repeat(22)+'说明结束。':'仅核对示例，无执行器'
 const promise=runtime[id].requestToolPermission('review_example',details,slot,reason,undefined,false)
 inFlight.push(promise.then(d=>report.decisions.push({id,slot,allow:d.allow})))
 return histories[id].at(-1)
}
function current(){
 return Object.fromEntries(metas.map(m=>[m.id,runtime[m.id].pendingPermissions().map(r=>r.requestId)]))
}
const awaiting=new Map()
function hold(id){
 let release
 const promise=new Promise(ok=>release=ok)
 awaiting.set(id,promise)
 return ()=>{awaiting.delete(id);release()}
}
let failPendingRead=false
function read(event,sessionId,field){
 const actor=who(event)
 assert.ok(['A','B'].includes(sessionId))
 if(failPendingRead&&field==='pending'&&actor==='main'&&sessionId==='A'){
  failPendingRead=false
  report.reads.push({actor,sessionId,field,failure:'expected simulated unavailable'})
  throw Error('Expected synthetic failure reading pending permissions')
 }
 report.reads.push({actor,sessionId,field})
 return field==='pending'?runtime[sessionId].pendingPermissions():histories[sessionId]
}
ipcMain.handle('fixture:sessions',e=>{who(e);return metas})
ipcMain.handle('settings-domain:get',e=>{who(e);return {language:'zh',experienceMode:'assistant'}})
ipcMain.handle('sessions:pendingPermissions',(e,id)=>read(e,id,'pending'))
ipcMain.handle('sessions:transcript',(e,id)=>read(e,id,'transcript'))
ipcMain.handle('sessions:permission',async(e,sessionId,requestId,allow,message)=>{
 const actor=who(e)
 if(allow!==false||message!=null||!['A','B'].includes(sessionId))return forbidden('unexpected permission value')
 const entry={actor,sessionId,requestId,allow,gated:awaiting.has(requestId),arrived:Date.now()}
 report.transport.push(entry)
 if(entry.gated)await awaiting.get(requestId)
 const count=histories[sessionId].length
 runtime[sessionId].respondPermission(requestId,false)
 entry.settled=histories[sessionId].length===count+1
 entry.returned=Date.now()
})
ipcMain.on('fixture:ready',e=>loaded.add(who(e)))
ipcMain.on('fixture:error',(e,message)=>finish(2,who(e)+' renderer error: '+message))
ipcMain.on('fixture:violation',(e,message)=>forbidden(who(e)+': '+message))
ipcMain.on('fixture:answer',(e,response)=>{
 const row=calls.get(response.id)
 if(!row||row.actor!==who(e))return forbidden('unexpected test reply')
 calls.delete(response.id)
 clearTimeout(row.timer)
 if(response.error)row.fail(Error(response.error))
 else row.ok(response.data)
})
const command=(actor,task,params={})=>new Promise((ok,fail)=>{
 const id=++seq
 const timer=setTimeout(()=>fail(Error(actor+' timed out: '+task)),3800)
 calls.set(id,{actor,ok,fail,timer})
 windows[actor].webContents.send('fixture:command',{id,task,...params})
})
function deliver(event,targets=Object.keys(windows)){
 for(const actor of targets){
  const {sessionId,seq,eventId}=event
  report.eventDeliveries.push({actor,sessionId,seq,eventId})
  windows[actor].webContents.send('session:event',event)
 }
}
function nativeState(w){
 return {id:w.id,visible:w.isVisible(),focused:w.isFocused(),focusable:w.isFocusable(),offscreen:w.webContents.isOffscreen(),
  persistent:w.webContents.session.isPersistent(),rendererPid:w.webContents.getOSProcessId(),webContentsId:w.webContents.id}
}
const concealed=o=>!o.visible&&!o.focused&&!o.focusable&&o.offscreen&&!o.persistent
async function create(name,width){
 const partition='hidden-test-'+name
 const s=session.fromPartition(partition,{cache:false})
 lockSession(s)
 const w=new BrowserWindow({
  width,height:580,show:false,focusable:false,skipTaskbar:true,frame:false,resizable:false,closable:false,
  webPreferences:{offscreen:true,session:s,sandbox:true,contextIsolation:true,webSecurity:true,nodeIntegration:false,
   spellcheck:false,devTools:false,webviewTag:false,backgroundThrottling:false,
   preload:path.join(__dirname,'hidden-preload.cjs')}
 })
 const wc=w.webContents
 assert.ok(concealed(nativeState(w)),'Window must remain hidden, non-focusable, offscreen, in-memory')
 owners.set(wc.id,name)
 windows[name]=w
 wc.setWindowOpenHandler(()=>{forbidden('unexpected child window');return {action:'deny'}})
 wc.on('will-navigate',e=>{e.preventDefault();forbidden('unexpected navigation')})
 wc.on('render-process-gone',(_e,d)=>{if(!done)finish(2,'renderer exited: '+d.reason)})
 wc.on('preload-error',(_e,_f,error)=>finish(2,error))
 wc.on('console-message',d=>{
   if(['warning','error'].includes(d.level)){
     const note=name+': '+String(d.message).slice(0,220)
     if(d.level==='error')report.errors.push(note)
     else report.warnings.push(note)
   }
 })
 wc.on('paint',(_e,_region,image)=>{if(image&&!image.isEmpty())lastFrames[name]=image})
 // The session switch may leave navigator.onLine reporting the host state.
 // Enforce offline for the renderer target as well, via Electron's in-process
 // transport only. This does not create a listener or any remote-debugging port.
 report.stage='initialize empty renderer '+name
 await w.loadURL(bootstrap)
 report.stage='network attachment '+name
 wc.debugger.attach()
 wc.debugger.on('message',(_e,method,params)=>{
   if(method!=='Network.requestWillBeSent')return
   const url=params.request.url
   if(url.startsWith('data:'))return
   if(!allowed.has(url))return forbidden('non-fixture request: '+url.split(':')[0])
   report.networkEvents.push({actor:name,type:params.type,file:url.split('/').at(-1)})
 })
 report.stage='network enable '+name
 await wc.debugger.sendCommand('Network.enable')
 report.stage='network offline '+name
 await wc.debugger.sendCommand('Network.emulateNetworkConditions',{
   offline:true,latency:0,downloadThroughput:0,uploadThroughput:0,connectionType:'none'
 })
 report.stage='fixture load '+name
 await w.loadFile(path.join(__dirname,'fixture.html'))
 // Navigation may replace the initial empty renderer. Apply the same offline
 // policy to the final document without opening any external target.
 await wc.debugger.sendCommand('Network.emulateNetworkConditions',{
   offline:true,latency:0,downloadThroughput:0,uploadThroughput:0,connectionType:'none'
 })
 await wait(()=>loaded.has(name),name+' UI ready')
 if(name==='task')await command(name,'theme',{theme:'dark'})
 report.windows[name]=nativeState(w)
 save()
}

async function observe(label,saveFrames=false){
 await delay(80)
 const state={label,runtime:current(),views:{},native:{}}
 for(const [actor,w] of Object.entries(windows)){
   state.views[actor]=await command(actor,'snapshot')
   state.native[actor]=nativeState(w)
   if(!concealed(state.native[actor]))return forbidden('window visibility invariant broken')
   if(saveFrames&&lastFrames[actor]){
     const file=label+'-'+actor+'.png'
     fs.writeFileSync(path.join(target,file),lastFrames[actor].toPNG())
     report.screens.push(file)
   }
 }
 report.observations.push(state)
 save()
 return state
}
const views=s=>Object.values(s.views)
const match=(state,want)=>eq(state.runtime,want)&&views(state).every(v=>eq(v.queues,want)&&eq(v.cards.map(c=>c.slot),
  runtime[v.active].pendingPermissions().map(r=>r.toolUseId)))
const locked=c=>c&&eq(c.disabled,[true,true])&&c.status==='等待处理结果…'
const enabled=c=>c&&eq(c.disabled,[false,false])&&eq(c.names,['允许','拒绝'])&&c.componentButtons
const sameStyle=c=>{
 const [a,b]=c.buttonStyle
 return a.weight==='500'&&['weight','bg','fg','border'].every(k=>a[k]===b[k])&&
   ['width','height'].every(k=>a.box[k]===b.box[k])
}
const inspectBoth=async()=>Promise.all(['main','task'].map(actor=>command(actor,'layout')))
const commandBoth=async(task,params)=>Promise.all(['main','task'].map(actor=>command(actor,task,params)))
const readAll=part=>part.seen===part.total&&part.total>0&&part.scrollWidth<=part.clientWidth+1&&part.infoScrollWidth<=part.infoWidth+1
const dispatch=(actor,session,slot,count)=>{
 report.testClicks.push({actor,session,slot,count})
 return command(actor,'deny',{session,slot,count})
}
const attempts=(req,actor)=>report.transport.filter(x=>x.requestId===idOf(req)&&(!actor||x.actor===actor))
const settled=r=>attempts(r).filter(a=>a.settled)
const audits=r=>report.auditRows.filter(a=>a.request===idOf(r))
const resolutions=r=>histories[r.sessionId].filter(h=>h.event.kind==='permission-resolved'&&h.event.requestId===idOf(r))
const once=r=>settled(r).length===1&&audits(r).length===1&&audits(r)[0].final==='denied'&&audits(r)[0].action==='deny'&&
 resolutions(r).length===1&&resolutions(r)[0].event.behavior==='deny'&&
 report.decisions.filter(d=>d.id===r.sessionId&&d.slot===r.event.request.toolUseId&&d.allow===false).length===1
async function run(){
 lockSession(session.defaultSession)
 await create('main',900)
 const one=ask('A','one'),two=ask('A','two'),other=ask('B','one')
 for(const event of [one,two,other])deliver(event,['main'])
 await create('task',600)
 const original={A:[idOf(one),idOf(two)],B:[idOf(other)]}
 const remain={A:[idOf(two)],B:[idOf(other)]}
 const empty={A:[],B:[]}
 let s=await observe('pending',true)
 check('Two independent hidden renderers and a separate main process',
   Object.values(report.windows).every(concealed)&&new Set([process.pid,report.windows.main.rendererPid,report.windows.task.rendererPid]).size===3,report.windows)
 check('Live events and an initial hydration agree with the runtime for both sessions',match(s,original)&&views(s).every(v=>v.active==='A'))
 check('Two real PermissionBar cards show two EG actions in each renderer',views(s).every(v=>v.cards.length===2&&v.cards.every(enabled)))
 check('Hydration reads pending and transcript over IPC', ['A','B'].every(id=>['pending','transcript'].every(field=>report.reads.some(r=>r.actor==='task'&&r.field===field&&r.sessionId===id))))
 const full=await inspectBoth()
 await commandBoth('column',{width:360})
 const small=await observe('narrow-pending',true)
 const narrow=await inspectBoth()
 await commandBoth('lastActions')
 await observe('narrow-last',true)
 await commandBoth('column',{width:0})
 report.layout={full,narrow}
 const probes=[...full,...narrow]
 check('Allow and Deny use the same weight, colors, borders and dimensions in light and dark',
   [s,small].every(state=>views(state).every(v=>v.cards.length===2&&v.cards.every(sameStyle))))
 check('At 900, 600 and 360px the queue scrolls vertically with two independent non-overlapping cards',
   probes.every(x=>x.queue.scrollHeight>x.queue.clientHeight&&x.queue.scrollWidth===x.queue.clientWidth&&x.trace.length===2)&&
   [s,small].every(state=>views(state).every(v=>v.cards[0].cardBox.top+v.cards[0].cardBox.height<=v.cards[1].cardBox.top)))
 check('Actions are in normal flow, beside the information where it fits and below it in a 360px chat column',
   probes.every(p=>p.trace.every(c=>c.position==='static'&&c.disjoint&&c.wrapped===(p.width===360)))&&
   probes.every((p,i)=>Math.abs(p.width-[900,600,360,360][i])<=(i<2?1:0)))
 check('All text lines in the short and long descriptions are reachable without overlap or horizontal clipping',
   probes.every(p=>p.trace.every(c=>readAll(c.description))&&p.trace[1].description.total>5))
 check('All input lines are reachable including the long unbroken path inside a scrollable parameter preview',
   probes.every(p=>p.trace.every(c=>readAll(c.parameters))&&p.trace[1].parameters.scrollHeight>Math.min(p.trace[1].parameters.clientHeight,p.trace[1].parameters.infoHeight)))
 check('All enabled buttons have unobstructed hit targets after scrolling both cards, without activating Allow',
   probes.every(p=>p.trace.every(c=>c.buttons.length===2&&c.buttons.every(b=>b.enabled&&b.hit)))&&report.transport.length===0)
 const release=hold(idOf(one))
 await Promise.all(['main','task'].map(actor=>dispatch(actor,'A','one',3)))
 await wait(()=>attempts(one).length>=2,'did not observe two requests')
 await Promise.all(['main','task'].map(actor=>dispatch(actor,'A','one',2)))
 s=await observe('settlement-held',true)
 check('Each renderer sends exactly one rejection across five same-card DOM activations',
   attempts(one,'main').length===1&&attempts(one,'task').length===1&&attempts(one).every(r=>r.gated&&r.allow===false),attempts(one).map(x=>x.actor))
 check('The main queue has not settled or written any in-memory audit row while gated',
   match(s,original)&&!settled(one).length&&!audits(one).length&&!report.decisions.length)
 check('Both first cards are locked, both sibling cards remain actionable',views(s).every(v=>locked(v.cards[0])&&enabled(v.cards[1])))
 report.layout.waiting=await inspectBoth()
 await commandBoth('column',{width:360})
 const waitingSmall=await observe('narrow-waiting',true)
 report.layout.waitingNarrow=await inspectBoth()
 await commandBoth('column',{width:0})
 check('The first pending actions and waiting status remain in view in the narrow column, with a stable button row',
   narrow.every(p=>p.trace[0].initial.buttons.every(Boolean))&&report.layout.waitingNarrow.every((p,i)=>
     p.trace[0].initial.status&&p.trace[0].initial.buttons.every(Boolean)&&p.trace.every(c=>c.disjoint&&readAll(c.description)))&&
   ['main','task'].every(k=>small.views[k].cards[0].actionsBox.top===waitingSmall.views[k].cards[0].actionsBox.top))
 check('Locked and sibling cards preserve equal button weights, the status precedes the input and explanations stay readable',
   views(s).every(v=>v.cards.every(sameStyle)&&v.cards[0].titleBox.top+v.cards[0].titleBox.height<=v.cards[0].statusStyle.box.top&&
    v.cards[0].statusStyle.box.top+v.cards[0].statusStyle.box.height<=v.cards[0].preBox.top)&&
   report.layout.waiting.every(p=>p.trace.every(c=>c.disjoint&&readAll(c.description))&&p.trace[1].buttons.every(b=>b.enabled&&b.hit)))
 release()
 await wait(()=>attempts(one).every(x=>x.returned),'completion of both permission invocations')
 await Promise.all(['main','task'].map(actor=>dispatch(actor,'A','one',2)))
 s=await observe('events-held')
 check('Concurrent denials produce exactly one runtime event, promise and in-memory audit row',once(one)&&eq(s.runtime,remain))
 check('Completed invoke alone does not re-enable either card or dispatch again',
   attempts(one).length===2&&views(s).every(v=>eq(v.queues,original)&&locked(v.cards[0])&&enabled(v.cards[1])))
 const doneEvent=resolutions(one)[0]
 deliver(doneEvent,['task'])
 s=await observe('one-received')
 check('An independently delayed event removes the item only where received',
   eq(s.views.task.queues,remain)&&eq(s.views.main.queues,original)&&locked(s.views.main.cards[0]))
 deliver(doneEvent,['main'])
 s=await observe('first-denied',true)
 check('Both windows converge, other pending items remain enabled',match(s,remain)&&views(s).every(v=>enabled(v.cards[0])))
 deliver(one)
 deliver(doneEvent)
 s=await observe('replayed-event')
 check('A stale request and duplicate delivery do not restore the item',match(s,remain)&&once(one))
 const releaseTwo=hold(idOf(two))
 await dispatch('main','A','two',3)
 await wait(()=>attempts(two).length>=1,'A.two submission in flight')
 await command('main','select',{session:'B'})
 const switched=await command('main','snapshot')
 failPendingRead=true
 await command('main','select',{session:'A'})
 await wait(()=>!failPendingRead,'pending read failure injected')
 const preserved=await command('main','snapshot')
 check('Failed pending read during a session switch retains the request and its local lock',
   eq(preserved.queues,remain)&&locked(preserved.cards[0])&&attempts(two).length===1)
 await command('task','select',{session:'B'})
 await dispatch('main','A','two',2)
 s=await observe('isolated-sessions',true)
 check('A to B to A preserves the in-flight A lock while a second session remains usable',
   switched.active==='B'&&enabled(switched.cards[0])&&match(s,remain)&&s.views.main.active==='A'&&
   locked(s.views.main.cards[0])&&s.views.task.active==='B'&&enabled(s.views.task.cards[0])&&attempts(two).length===1)
 await dispatch('task','B','one',2)
 await wait(()=>resolutions(other).length===1,'B.one dispatch')
 deliver(resolutions(other)[0])
 s=await observe('second-session-cleared')
 check('Denying B.one settles only its session, leaving the in-flight A.two locked',
   once(other)&&match(s,{A:[idOf(two)],B:[]})&&locked(s.views.main.cards[0])&&!s.views.task.cards.length&&!settled(two).length)
 releaseTwo()
 await wait(()=>resolutions(two).length===1,'A.two settlement')
 deliver(resolutions(two)[0])
 await Promise.all(inFlight)
 await command('task','select',{session:'A'})
 s=await observe('finished',true)
 check('Both renderers and the runtime finish with no pending requests or cards',match(s,empty)&&views(s).every(v=>v.active==='A'&&!v.cards.length))
 check('Four denial invocations total, exactly three unique denials settle once each',
   report.transport.length===4&&report.transport.every(x=>x.allow===false)&&[one,two,other].every(once)&&
   report.auditRows.length===3&&report.decisions.length===3&&report.callsToExecutor===0)
 const late=ask('A','late')
 deliver(late)
 await observe('before-late')
 await dispatch('main','A','late',2)
 await wait(()=>resolutions(late).length===1,'late resolution recorded')
 const later=ask('A','newer')
 deliver(later)
 s=await observe('newer-arrived')
 const oldEvent=resolutions(late)[0]
 check('Both renderers have a newer sequence before a delayed settlement',
    oldEvent.seq<later.seq&&views(s).every(v=>v.lastSeq.A===later.seq&&eq(v.queues.A,[idOf(late),idOf(later)])))
 deliver(oldEvent)
 s=await observe('late-settlement',true)
 check('Late settlement removes only its target without rolling back the newer sequence',
   once(late)&&match(s,{A:[idOf(later)],B:[]})&&views(s).every(v=>v.lastSeq.A===later.seq&&enabled(v.cards[0])))
 await dispatch('task','A','newer',2)
 await wait(()=>resolutions(later).length===1,'newer settlement recorded')
 await command('main','select',{session:'B'})
 failPendingRead=true
 await command('main','select',{session:'A'})
 await wait(()=>!failPendingRead,'second failure injected')
 const fromHistory=await command('main','snapshot')
 check('When pending read fails a recorded resolution still removes the settled request',
    eq(fromHistory.queues,empty)&&fromHistory.cards.length===0&&report.reads.filter(r=>r.failure).length===2)
 deliver(resolutions(later)[0])
 await Promise.all(inFlight)
 s=await observe('final',true)
 check('All five requests settle once and both renderers end empty after late and failed reads',
    [one,two,other,late,later].every(once)&&match(s,empty)&&report.auditRows.length===5&&report.transport.length===6)
 report.stage='final checks'
 check('Both native windows stayed hidden, offscreen, non-focusable and isolated',
   !report.violations.length&&report.observations.every(o=>Object.values(o.native).every(concealed)))
 check('Renderers were offline and loaded only explicitly allowed fixture files',
   report.requests.length>0&&!report.blocked.length&&report.observations.every(o=>views(o).every(v=>v.offline&&v.noNode&&v.rendered)))
 check('Independent per-window network events match the six local WebRequest files',
   report.requests.length===6&&report.networkEvents.length===6&&['main','task'].every(actor=>
   eq(report.networkEvents.filter(e=>e.actor===actor).map(e=>e.file).sort(),['fixture.html','view.css','view.js'])))
 check('No renderer exceptions, warnings or horizontal overflow',
   !report.errors.length&&!report.warnings.length&&report.observations.every(o=>views(o).every(v=>!v.overflow)))
 finish(0)
}
app.whenReady().then(run).catch(e=>finish(2,e))
