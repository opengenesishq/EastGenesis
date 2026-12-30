'use strict'
// From the EastGenesis root: node path/to/narrow-verify.cjs [new-evidence-folder] [--out-of-order]
// Adapted from test-results/phase3-independent-20261224/repro/project/pending.cjs.
// Two headless Chrome pages run real PermissionBar, useT and useStore. Only the
// in-memory NativeToolRuntime permission queue is used. There is no executor.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const assert = require('node:assert/strict'), {setTimeout:delay} = require('node:timers/promises')
const root=process.cwd(), local=require('node:module').createRequire(path.join(root,'package.json'))
const esbuild=local('esbuild'), puppeteer=local('puppeteer-core')
const dst=path.resolve(process.argv[2]||path.join(__dirname,'run-'+Date.now()))
fs.mkdirSync(dst)
const tmp=fs.mkdtempSync(path.join(dst,'local-'))
Object.assign(process.env,{TEMP:tmp,TMP:tmp,PUPPETEER_TMP_DIR:tmp})
const runtimeSource='src/main/native-tool-runtime.ts'
const outOfOrder=process.argv.includes('--out-of-order')
const report={
  delivery:outOfOrder?'Deliberate sequence inversion: newer sibling before older resolution':'Delayed, ordered delivery. Both views set to 360 x 520.',
  scope:'Two isolated headless Chrome pages, real PermissionBar + store + i18n + NativeToolRuntime queue, simulated agentDesk transport. Deny only.',
  limits:'No Electron windows, actual IPC, providers, capability policy evaluation, real audit files, tool executor, persistence, or desktop restart. Delayed events, failed submissions and rechecks are simulated in memory. The chat composer is a plain textarea fixture.',
  sha256:{},transport:[],rechecks:[],selectFailures:[],screens:[],states:[],checks:[],responses:[],audit:[],decisions:[],blocked:[],warnings:[],errors:[],executorAttempts:0,
  result:'incomplete'
}
const save=()=>fs.writeFileSync(path.join(dst,'result.json'),JSON.stringify(report,null,2)+'\n')
const hash=key=>crypto.createHash('sha256').update(fs.readFileSync(key)).digest('hex')
for(const file of [runtimeSource,'src/renderer/src/components/PermissionBar.tsx','src/renderer/src/store.ts','src/renderer/src/i18n.ts','src/renderer/src/styles.css','src/renderer/src/components/codex-desktop-shell.css','src/renderer/src/components/conversation-layout.css','src/renderer/src/design-system/components/Button.tsx','src/renderer/src/design-system/design-tokens.css','src/renderer/src/design-system/components.css','src/renderer/src/design-system/index.ts'])report.sha256[file]=hash(file)
report.sha256['narrow-verify.cjs']=hash(__filename)
function check(name,met,observed){report.checks.push({name,met:!!met,observed});save()}
const eq=(x,y)=>JSON.stringify(x)===JSON.stringify(y)
const loadRuntime=()=>{
 const module={exports:{}}
 const isolated={
   'node:crypto':{randomUUID:crypto.randomUUID},
   './permission/permission-manager':{GUI_TEMPORARY_GRANT_MESSAGE:'fixture-gui',TOOL_TEMPORARY_GRANT_MESSAGE:'fixture-tool'},
   './permission/tool-capabilities':{classifyToolCapabilities:()=>[]},
   './permission/audit-log':{writeSessionAuditLog:(meta,e)=>report.audit.push({session:meta.id,request:e.requestId,action:e.action,source:e.source,final:e.finalDecision})},
   './openaiTools':{executeCodingTool(){report.executorAttempts++;throw Error('No tool executor in this test')}}
 }
 const code=esbuild.transformSync(fs.readFileSync(runtimeSource,'utf8'),{loader:'ts',format:'cjs',target:'node24'}).code
 new Function('module','exports','require',code)(module,module.exports,id=>isolated[id]??{})
 return module.exports.NativeToolRuntime
}
const NativeToolRuntime=loadRuntime(),sessions=['A','B'].map(id=>({id,sdkSessionId:'demo-'+id,businessLineId:'assistant',taskStrategy:'execute',status:'running'}))
const logs={A:[],B:[]}, runtimes={}, pending=[], pages={}
for(const meta of sessions)runtimes[meta.id]=new NativeToolRuntime(meta,event=>{
 const session=meta.id, seq=logs[session].length+1
 logs[session].push({session,seq,eventId:session+'-event-'+seq,event})
})
report.events=logs
const names=list=>list.map(t=>t.toolUseId)
const queues=()=>Object.fromEntries(sessions.map(({id})=>[id,names(runtimes[id].pendingPermissions())]))
function ask(session,slot){
 // Permission-only fixture. No executable tool name, file, path or shell input.
 const promise=runtimes[session].requestToolPermission('review_example',{item:slot},slot,'仅核对示例，无执行器',undefined,false)
 pending.push(promise.then(d=>report.decisions.push({session,slot,allow:d.allow})))
 return logs[session].at(-1)
}
function reply(actor,session,id,allow,message){
 assert.equal(allow,false,'Only denials are accepted')
 assert.equal(message==null,true)
 assert.ok(sessions.some(s=>s.id===session))
 const count=logs[session].length
 runtimes[session].respondPermission(id,false)
 report.responses.push({actor,session,request:id,allow,producedResolution:logs[session].length>count})
}
const idOf=e=>e.event.request.requestId
const actorCalls=(event,actor)=>report.transport.filter(row=>row.request===idOf(event)&&(!actor||actor===row.actor))
const resolutions=event=>report.responses.filter(r=>r.request===idOf(event)&&r.producedResolution)
let failSelection=false, nextSubmit='accept', nextRead='normal', resumeSubmit, resumeRead
async function bridge(actor,session,id,allow,message){
  assert.equal(allow,false,'This fixture only supports denial')
  assert.equal(message==null,true)
  const mode=nextSubmit
  nextSubmit='accept'
  report.transport.push({actor,session,request:id,allow,mode})
  if(mode==='drop-before')throw Error('simulated lost outgoing message')
  if(mode==='hold')await new Promise(resolve=>{resumeSubmit=resolve})
  reply(actor,session,id,allow,message)
  if(mode==='drop-after')throw Error('simulated lost receipt')
}
async function read(actor,kind,session){
  if(kind==='transcript')return logs[session]
  assert.equal(kind,'pending')
  if(failSelection&&actor==='main'&&session==='A'){
    failSelection=false
    report.selectFailures.push({actor,session,kind})
    throw Error('simulated pending-list read failure while selecting A')
  }
  const mode=nextRead
  nextRead='normal'
  if(mode!=='normal')report.rechecks.push({actor,session,mode})
  if(mode==='hold-then-fail')await new Promise(resolve=>{resumeRead=resolve})
  if(mode==='hold-then-fail'||mode==='fail')throw Error('simulated lookup failure')
  return runtimes[session].pendingPermissions()
}
const entry = `
 import React from 'react'
 import {createRoot} from 'react-dom/client'
 import {useStore} from './src/renderer/src/store'
 import './src/renderer/src/design-system/design-tokens.css'
 import './src/renderer/src/styles.css'
 import './src/renderer/src/components/codex-desktop-shell.css'
 import './src/renderer/src/components/conversation-layout.css'
 import PermissionBar from './src/renderer/src/components/PermissionBar'
 window.uiLog=[]
 for(const kind of ['pointerdown','mousedown','click','focusin','focusout'])document.addEventListener(kind,e=>{
   const card=e.target.closest('.permission-card')
   const b=e.target.closest('button')
   const row={kind,element:e.target.tagName,name:b?b.innerText:e.target.className,disabled:b?.disabled,detail:e.detail,item:card?JSON.parse(card.querySelector('pre').textContent).item:null}
   window.uiLog.push(row)
 },true)
 let receive
 const noop=()=>{}, empty=async()=>[]
 window.agentDesk={
  onSessionEvent:fn=>{receive=fn},onMemorySuggestion:noop,onTerminalEvent:noop,onBrowserEvent:noop,onSettingsChanged:noop,onDesktopNotification:noop,
  listSessions:async()=>window.metas,getSettings:async()=>({experienceMode:'assistant',language:'zh'}),
  listPendingPermissions:id=>window.fixtureRead('pending',id),getTranscript:id=>window.fixtureRead('transcript',id),
  respondPermission:(...params)=>window.fixtureReply(...params),setBrowserContextVisible:empty,listHistory:empty,listProviders:empty,
  listProjects:empty,listProjectWorkspaces:empty,listTaskSnapshots:empty,listModelAttemptReconciliations:empty,listProjectWorkItems:empty,listSupervisorRuns:empty
 }
 window.deliver=({session,event,seq,eventId})=>receive(session,event,seq,eventId)
 window.pendingView=()=>Object.fromEntries(Object.entries(useStore.getState().sessions).map(([id,s])=>[id,s.pendingPermissions.map(t=>t.toolUseId)]))
 window.lastSeq=()=>Object.fromEntries(Object.entries(useStore.getState().sessions).map(([id,s])=>[id,s.lastSeq]))
 window.choose=id=>useStore.getState().selectSession(id)
 function View(){
   const active=useStore(s=>s.activeId)
   const list=useStore(s=>s.sessions[active]?.pendingPermissions)
   const [mountId,newBar]=React.useReducer(x=>x+1,0)
   window.remountBar=newBar
   return <main className="chat" data-mount={mountId} data-session={active} style={{maxWidth:'100%',padding:12,display:'block'}}>
    <h3 style={{margin:'12px 0'}}>{window.titleText} · 会话 {active}</h3>
    <PermissionBar key={mountId} sessionId={active} requests={list||[]} />
    {!list?.length&&<p>无待办</p>}
    <textarea className="composer-input" aria-label="模拟输入" style={{width:'80%',height:36,marginTop:14}} />
   </main>
 }
 window.ready=useStore.getState().init().then(()=>createRoot(document.getElementById('root')).render(<View/>))
`
async function main(){
 const bundle=await esbuild.build({stdin:{contents:entry,loader:'tsx',resolveDir:root},platform:'browser',jsx:'automatic',bundle:true,metafile:true,write:false,outfile:path.join(tmp,'view.js'),define:{'process.env.NODE_ENV':'"development"'},loader:{'.png':'empty','.svg':'empty','.woff2':'empty'}})
 assert.ok(Object.keys(bundle.metafile.inputs).every(k=>!k.includes('src/main/')))
 const browser=await puppeteer.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,protocolTimeout:9000,userDataDir:path.join(tmp,'profile'),args:['--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 const view=async (name)=>{
   const page=await browser.newPage()
   pages[name]=page
   page.setDefaultTimeout(4800)
   page.on('pageerror',e=>report.errors.push(name+' '+e.message))
   page.on('console',e=>{if(['warn','warning','error'].includes(e.type()))report.warnings.push(name+' '+e.text().slice(0,280))})
   await page.setOfflineMode(true)
   await page.setRequestInterception(true)
   page.on('request',r=>{
     if(/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{})
     else{ report.blocked.push({page:name,resourceType:r.resourceType()});r.abort().catch(()=>{}) }
   })
   await page.setViewport({width:360,height:520})
   await page.exposeFunction('fixtureRead',(kind,session)=>read(name,kind,session))
   await page.exposeFunction('fixtureReply',(...args)=>bridge(name,...args))
   await page.setContent('<!doctype html><html lang="zh-CN" data-theme="'+(name==='main'?'light':'dark')+'"><meta charset=utf-8><body><div id=root></div></body></html>')
   await page.evaluate((metas,title)=>{window.metas=metas;window.titleText=title},sessions,name==='main'?'主窗组件 · 离线复验':'独立窗组件 · 离线复验')
   await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text})
   await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text})
   await page.evaluate(()=>window.ready)
   await page.waitForSelector('main[data-session="A"]')
 }
 const deliver=(page,event)=>page.evaluate(t=>window.deliver(t),event)
 const both=async event=>Promise.all(Object.values(pages).map(page=>deliver(page,event)))
 const snap=async(label,png=false)=>{
   await delay(125)
   const row={label,runtime:queues(),views:{}}
   for(const [name,page] of Object.entries(pages)){
     await page.bringToFront()
     row.views[name]=await page.evaluate(()=>{

       function geometry(card) {
          const bar=card.closest('.permission-bar')
          const title=card.querySelector('.permission-title'), state=card.querySelector('[role="status"]'), actions=card.querySelector('.permission-actions')
          const rect=node=>{const {left,right,top,bottom,width,height}=node.getBoundingClientRect();return {left,right,top,bottom,width,height}}
          const textRects=el=>{const r=document.createRange();r.selectNodeContents(el);return [...r.getClientRects()].map(t=>({x:t.x,y:t.y,w:t.width,h:t.height}))}
          const buttons=[...actions.querySelectorAll('button')].map(button=>{
            const c=getComputedStyle(button),{left,right,top,bottom}=rect(button)
            return {text:button.innerText,disabled:button.disabled,background:c.backgroundColor,color:c.color,border:c.borderTopColor,box:rect(button),centerHit:button.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2))}
          })
          const m={width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.theme,bar:rect(bar),title:rect(title),actions:rect(actions),scrollTop:bar.scrollTop,barOverflow:bar.scrollWidth>bar.clientWidth,buttons}
          if(!state)return m
          const box=rect(state), a=rect(actions), b=rect(bar), c=getComputedStyle(state)
          const text=textRects(state)
          const hit=text.map(r=>[.05,.5,.95].map(x=>state.contains(document.elementFromPoint(r.x+x*r.w,r.y+r.h/2))))
          const inBox=box.width>0&&box.height>0&&box.top>=Math.max(0,b.top)&&box.bottom<=Math.min(b.bottom,innerHeight)&&box.left>=Math.max(0,b.left)&&box.right<=Math.min(innerWidth,b.right)
          const unobstructed=(box.bottom<=a.top||box.top>=a.bottom||box.right<=a.left||box.left>=a.right)&&hit.length>0&&hit.flat().every(Boolean)
          return {...m,status:{text:state.innerText,box,textRects:text,hit,inBox,unobstructed,visible:inBox&&unobstructed&&c.visibility==='visible'&&c.display!=='none'&&Number(c.opacity)>0,color:c.color}}
       }
       const screen=document.querySelector('main')
       const focused=document.activeElement, attached=focused?.closest('.permission-card')
       return {active:screen.dataset.session,mount:screen.dataset.mount,focus:{name:focused?.className,tag:focused?.tagName,item:attached?JSON.parse(attached.querySelector('pre').textContent).item:null},overflow:document.documentElement.scrollWidth>innerWidth,lastSeq:window.lastSeq(),queues:window.pendingView(),cards:[...document.querySelectorAll('.permission-card')].map(card=>{
         const b=card.querySelector('.permission-actions button:last-child'),box=b.getBoundingClientRect()
         return {geometry:geometry(card),item:JSON.parse(card.querySelector('pre').textContent).item,buttons:[...card.querySelectorAll('button')].map(x=>x.innerText),denyHit:b.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),disabled:b.disabled,allEG:[...card.querySelectorAll('button')].every(t=>t.classList.contains('eg-btn')&&t.type==='button'),status:card.querySelector('[role="status"]')?.innerText||null,disabledButtons:[...card.querySelectorAll('button:disabled')].map(t=>t.innerText)}
       })}
     })
     if(png){ const file=label+'-'+name+'.png';await page.screenshot({path:path.join(dst,file)}); report.screens.push(file)}
   }
   report.states.push(row);save();return row
 }
 const sameQueues=(s,want)=>eq(s.runtime,want)&&Object.values(s.views).every(v=>eq(v.queues,want)&&eq(v.cards.map(c=>c.item),want[v.active]))
 const deny='.permission-card:first-child .permission-actions button:last-child'
 const verify='.permission-card:first-child .permission-actions button:first-child'
 async function act(name,type,sel=deny){
   const page=pages[name]
   await page.bringToFront()
   const btn=await page.$eval(sel,b=>({text:b.innerText,disabled:b.disabled}))
   assert.equal(btn.text,sel===deny?'拒绝':'核对待办','Button must be a rejection or a read-only recheck')
   if(type==='double')await page.click(sel,{count:2,delay:24})
   else if(type==='mouse')await page.click(sel)
   else if(!btn.disabled){
     await page.focus(sel)
     await page.keyboard.press(type)
   }
   await delay(75)
 }
 async function focusOf(page){
   return page.evaluate(()=>{
     const el=document.activeElement,c=el.closest('.permission-card'),r=el.getBoundingClientRect()
     return {name:el.className,item:c?JSON.parse(c.querySelector('pre').textContent).item:null,visible:r.top>=0&&r.bottom<=innerHeight}
   })
 }
 async function select(page,id) {
   await page.bringToFront()
   await page.evaluate(id=>window.choose(id),id)
   await page.waitForSelector('main[data-session="'+id+'"]')
 }
 const locked=c=>c?.disabled&&c.disabledButtons.includes('允许')&&c.disabledButtons.includes('拒绝')
 const inspect=(page,x,y)=>page.evaluate(({x,y})=>{
    const el=document.elementFromPoint(x,y),b=el.closest('button'),c=el.closest('.permission-card')
    return {target:b?.innerText||el.tagName,item:c?JSON.parse(c.querySelector('pre').textContent).item:null,disabled:b?.disabled,focus:document.activeElement?.className}
 },{x,y})
 const wait=async(ready,description)=>{
    for(let i=0;i<120&&!ready();i++)await delay(8)
    assert.ok(ready(),description)
 }
 const status=async(page,text)=>page.waitForFunction(text=>{
    return document.querySelector('.permission-card [role="status"]')?.innerText===text
 },{},text)
 try {
   report.browser=await browser.version()
   await view('main')
   const first=ask('A','one'),second=ask('A','two'),other=ask('B','one')
   for(const event of [first,second,other])await deliver(pages.main,event)
   await view('task')
   const primary=pages.main, original={A:['one','two'],B:['one']}
   let s=await snap('pending',true)
   check('Live view and hydrated view match two requests in A and one in B',sameQueues(s,original))
   check('Both views use EG buttons in original decision order, all enabled',Object.values(s.views).every(v=>v.cards.length===2&&v.cards.every(c=>c.allEG&&eq(c.buttons,['允许','拒绝'])&&!c.disabledButtons.length)))
   check('The top reject buttons are clickable and neither view overflows',Object.values(s.views).every(v=>v.cards[0]?.denyHit&&!v.overflow))
   reply('wrong-session-probe','B',idOf(first),false)
   check('Foreign request ID in the other session has no effect',eq(queues(),original)&&report.audit.length===0)

   // Runtime has resolved the first request. Delivery of the event is withheld.
   await act('main','double')
   const firstFocus=await focusOf(primary)
   report.delayedDoubleClickLog=await primary.evaluate(()=>window.uiLog)
   await primary.focus('.composer-input')
   await act('task','Enter')
   await pages.task.keyboard.press('Enter')
   const taskFocus=await focusOf(pages.task)
   s=await snap('held-event',true)
   check('The same window sent one denial after two real mouse clicks',actorCalls(first,'main').length===1,actorCalls(first,'main'))
   check('Keyboard Enter and repeated Enter in the other window also sent once',actorCalls(first,'task').length===1,actorCalls(first,'task'))
   check('Two independent windows originate two calls but the runtime settles and audits only once',actorCalls(first).length===2&&resolutions(first).length===1&&report.audit.length===1)
   check('With delayed events both views keep the first decisions locked, leaving the sibling enabled',Object.values(s.views).every(v=>locked(v.cards[0])&&!v.cards[1]?.disabled&&v.cards[0]?.status))
   check('Actions move focus to a visible first title',firstFocus.name==='permission-title'&&firstFocus.item==='one'&&firstFocus.visible&&taskFocus.name==='permission-title'&&taskFocus.item==='one'&&taskFocus.visible,{firstFocus,taskFocus})
   const resolved=logs.A.at(-1),remain={A:['two'],B:['one']}
   await pages.task.bringToFront()
   await both(resolved)
   await delay(60)
   const focusAfter=await focusOf(pages.task)
   check('Removing the focused first request transfers focus to the title of the next request',focusAfter.name==='permission-title'&&focusAfter.item==='two'&&focusAfter.visible,focusAfter)
   check('Removing a request does not steal focus from an input in the other view',(await focusOf(primary)).name==='composer-input')
   s=await snap('one-rejected',true)
   check('Resolved first request disappears in both views, other requests persist',sameQueues(s,remain))
   await both(first)
   await both(resolved)
   s=await snap('stale-event')
   check('Delayed original and duplicate resolution do not restore an item',sameQueues(s,remain))
   await pages.task.close()
   await view('task')
   s=await snap('new-task-view')
   check('Recreated page reconciles transcript and live pending queue',sameQueues(s,remain))

   // Withhold the outgoing message before arrival at the runtime to test a true
   // in-flight state across session changes and a forced React remount.
   nextSubmit='hold'
   await act('main','Space')
   await wait(()=>resumeSubmit,'held bridge call was not observed')
   await select(primary,'B')
   const whenB=await primary.$eval(deny,b=>({disabled:b.disabled,text:b.innerText}))
   await select(primary,'A')
   const switched=await primary.$eval(deny,b=>b.disabled)
   await primary.evaluate(()=>window.remountBar())
   await primary.waitForSelector('main[data-mount="1"]')
   const mounted=await primary.$eval(deny,b=>b.disabled)
   await act('main','mouse')
   s=await snap('returned-to-pending')
   check('Quick A to B to A switching keeps the in-flight A request locked and leaves B enabled',!whenB.disabled&&whenB.text==='拒绝'&&switched&&sameQueues(s,remain),{whenB,switched})
   check('Recreating the card while waiting preserves the lock and blocks repeat dispatch',mounted&&locked(s.views.main.cards[0])&&actorCalls(second).length===1&&s.views.main.mount==='1')
   await select(primary,'B')
   failSelection=true
   await select(primary,'A')
   await wait(()=>report.selectFailures.length===1,'No pending-list read failure was observed while reselecting A')
   s=await snap('selection-read-failed',true)
   check('Failed pending-list read when returning to A keeps the visible item and in-flight lock',sameQueues(s,remain)&&s.views.main.active==='A'&&s.views.main.cards[0]?.item==='two'&&locked(s.views.main.cards[0])&&s.views.main.cards[0]?.status==='等待处理结果…',report.selectFailures)
   if(s.views.main.cards[0]?.item==='two')await act('main','double')
   check('Reselecting with a failed read cannot submit a duplicate from the retained card',actorCalls(second).length===1&&resolutions(second).length===0&&locked(s.views.main.cards[0]))
   await select(pages.task,'B')
   s=await snap('different-session',true)
   check('Independent session views show different pending requests',sameQueues(s,remain)&&s.views.task.active==='B'&&s.views.main.active==='A')
   await act('task','Enter')
   const lastFocusBefore=await focusOf(pages.task)
   await both(logs.B.at(-1))
   await delay(70)
   const lastFocus=await focusOf(pages.task)
   s=await snap('other-rejected')
   check('Rejecting B.one neither settles nor unlocks A.two',sameQueues(s,{A:['two'],B:[]})&&locked(s.views.main.cards[0]))
   check('The last focused request yields to the composer fixture',lastFocusBefore.name==='permission-title'&&lastFocus.name==='composer-input',{lastFocusBefore,lastFocus})
   resumeSubmit()
   await wait(()=>resolutions(second).length===1,'second request not delivered')
   await both(logs.A.at(-1))
   s=await snap('drained')
   check('Exactly three queued items settle once across the initial views',sameQueues(s,{A:[],B:[]})&&report.audit.length===3&&[first,second,other].every(e=>resolutions(e).length===1))

   // Failed outbound submission, failed lookup, then successful lookup.
   const retry=ask('A','retry')
   await both(retry)
   nextSubmit='drop-before'
   await act('main','Enter')
   await status(primary,'提交结果未知，请核对待办。')
   s=await snap('unknown',true)
   let c=s.views.main.cards[0]
   check('A failed outbound submission stays locked, exposes an explicit recheck and never retries on its own',locked(c)&&c.buttons.includes('核对待办')&&actorCalls(retry).length===1&&resolutions(retry).length===0&&eq(queues().A,['retry']))
   nextRead='hold-then-fail'
   await act('main','Enter',verify)
   await status(primary,'正在核对…')
   await wait(()=>resumeRead,'no recheck was observed')
   s=await snap('checking')
   c=s.views.main.cards[0]
   check('Lookup in progress keeps both decisions disabled without another submission',locked(c)&&!c.buttons.includes('核对待办')&&actorCalls(retry).length===1)
   resumeRead()
   await status(primary,'提交结果未知，请核对待办。')
   await act('main','mouse')
   s=await snap('lookup-failed')
   c=s.views.main.cards[0]
   check('A failed recheck keeps the lock and offers recheck again, not a second decision',locked(c)&&c.buttons.includes('核对待办')&&actorCalls(retry).length===1&&resolutions(retry).length===0)

   // At 360px the right edge of the recheck button becomes the left edge
   // of Reject after rechecking. Only if the second hit is Reject do we click.
   await primary.bringToFront()
   await primary.setViewport({width:360,height:520})
   await delay(150)
   const spot=await primary.$eval(verify,b=>{const r=b.getBoundingClientRect();return {x:r.right-9,y:r.top+r.height/2}})
   const verificationBefore=await inspect(primary,spot.x,spot.y)
   assert.equal(verificationBefore.target,'核对待办')
   nextRead='check-present'
   await primary.mouse.click(spot.x,spot.y,{clickCount:1})
   const verifyStarted=Date.now()
   await primary.waitForFunction(()=>document.querySelector('.permission-actions button:last-child')?.disabled===false)
   await delay(80)
   const verificationAfter=await inspect(primary,spot.x,spot.y)
   report.verificationPair={spot,before:verificationBefore,after:verificationAfter,intervalMs:Date.now()-verifyStarted}
   check('Confirmed pending restores only the controls, with zero automatic decisions',actorCalls(retry).length===1&&resolutions(retry).length===0&&!(await primary.$('.permission-card [role="status"]')))
   assert.equal(verificationAfter.target,'拒绝','A second click must never hit an approval control')
   await primary.mouse.click(spot.x,spot.y,{clickCount:2})
   await delay(60)
   report.verificationPair.finalFocus=await focusOf(primary)
   s=await snap('verified-pending',true)
   c=s.views.main.cards[0]
   check('After recheck the same pixel becomes Reject but a second rapid click does not submit',report.verificationPair.intervalMs<500&&c.status===null&&!c.disabledButtons.length&&!c.buttons.includes('核对待办')&&actorCalls(retry).length===1&&resolutions(retry).length===0&&report.verificationPair.finalFocus.name==='permission-title',report.verificationPair)
   await primary.setViewport({width:360,height:520})
   if(!resolutions(retry).length)await act('main','Enter')
   check('Only another deliberate user denial creates the second attempt',actorCalls(retry).length===2&&resolutions(retry).length===1)
   await both(logs.A.at(-1))

   // Resolution was accepted by the runtime but its bridge response was lost.
   // A sibling arrives before rechecking the first and must remain. The
   // optional reordered run injects it after the held resolution was generated.
   const absent=ask('A','absent')
   await both(absent)
   let silent
   if(!outOfOrder){ silent=ask('A','silent'); await both(silent) }
   nextSubmit='drop-after'
   await act('main','Space')
   await status(primary,'提交结果未知，请核对待办。')
   const absentResolved=logs.A.at(-1)
   if(outOfOrder){ silent=ask('A','silent'); await both(silent) }
   report.heldDelivery={siblingSeq:silent.seq,heldResolutionSeq:absentResolved.seq}
   nextRead='check-absent'
   await act('main','Enter',verify)
   s=await snap('verified-absent',true)
   check('Rechecking an absent item removes only that request locally without resending',eq(s.runtime.A,['silent'])&&eq(s.views.main.queues.A,['silent'])&&eq(s.views.main.cards.map(c=>c.item),['silent'])&&!s.views.main.cards[0]?.disabled&&actorCalls(absent).length===1&&resolutions(absent).length===1)
   check('A newly arrived sibling stays available and is not auto-decided',actorCalls(silent).length===0&&s.views.main.focus.name==='permission-title'&&s.views.main.focus.item==='silent',s.views.main.focus)
   await both(absentResolved)
   s=await snap('absent-resolved')
   check('The late event aligns both views and still preserves the sibling',sameQueues(s,{A:['silent'],B:[]}))
   const expectedSeq=Math.max(absentResolved.seq,silent.seq)
   check('Late settlement does not roll back either view sequence',Object.values(s.views).every(v=>v.lastSeq.A===expectedSeq),{expectedSeq,main:s.views.main.lastSeq.A,task:s.views.task.lastSeq.A})
   await both(absentResolved)
   await both(absent)
   s=await snap('late-duplicates')
   check('A duplicate old resolution and even older original request leave the sibling intact',sameQueues(s,{A:['silent'],B:[]})&&Object.values(s.views).every(v=>v.lastSeq.A===expectedSeq))
   if(outOfOrder){
      // This records whether changing back to the stale session triggers
      // pending-queue reconciliation. It does not hide any preceding failure.
      await select(pages.task,'A')
      await delay(200)
      s=await snap('foreground-recovery',true)
      check('Selecting the stale session reconciles its pending requests from the runtime',sameQueues(s,{A:['silent'],B:[]})&&s.views.task.active==='A')
      await select(pages.task,'B')
   }
   const started=Date.now()
   await act('main','Enter')
   const silentResolved=logs.A.at(-1)
   await delay(1000)
   s=await snap('before-timeout')
   c=s.views.main.cards[0]
   check('Accepted request without resolution event initially waits and stays locked',c?.status==='等待处理结果…'&&locked(c)&&!c.buttons.includes('核对待办')&&actorCalls(silent).length===1&&resolutions(silent).length===1)
   await primary.bringToFront()
   await status(primary,'提交结果未知，请核对待办。')
   report.unknownAfterMs=Date.now()-started
   s=await snap('after-timeout',true)
   c=s.views.main.cards[0]
   check('After three seconds without an event, offer recheck while keeping decisions locked',report.unknownAfterMs>=2950&&locked(c)&&c.buttons.includes('核对待办')&&actorCalls(silent).length===1&&resolutions(silent).length===1,report.unknownAfterMs)
   nextRead='check-timeout'
   await act('main','Enter',verify)
   s=await snap('timeout-verified')
   check('Manual timeout recheck removes an absent item in the current view only, without another decision',!s.views.main.cards.length&&!s.views.main.queues.A.length&&s.views.main.focus.name==='composer-input'&&actorCalls(silent).length===1)
   check('Four manual rechecks used the correct session in order',eq(report.rechecks.map(o=>o.mode),['hold-then-fail','check-present','check-absent','check-timeout'])&&report.rechecks.every(o=>o.session==='A'&&o.actor==='main'))
   await both(silentResolved)
   s=await snap('absent-removed')
   check('The late authoritative event clears remaining stale copies in both views',sameQueues(s,{A:[],B:[]}))
   // Two real clicks at the same pixel, with a real render of the second card
   // occupying the first card's position in between.
   const third=ask('A','fast-first'),fourth=ask('A','fast-next')
   await both(third);await both(fourth)
   await primary.bringToFront()
   await primary.waitForSelector('.permission-card:nth-child(2)')
   await delay(550)
   const {x,y}=await primary.$eval(deny,b=>{const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})
   const before=await inspect(primary,x,y)
   assert.equal(before.target,'拒绝')
   await primary.mouse.click(x,y,{clickCount:1})
   const start=Date.now()
   await wait(()=>resolutions(third).length===1,'no first rapid rejection')
   await both(logs.A.at(-1))
   await delay(100)
   const shifted=await inspect(primary,x,y)
   assert.equal(shifted.target,'拒绝','Only a second rejection is permitted')
   report.pair={x,y,before,shifted,intervalMs:Date.now()-start}
   await primary.mouse.click(x,y,{clickCount:2})
   await delay(90)
   report.pair.finalFocus=await focusOf(primary)
   check('The rejected second click does not leave focus on a new decision button',report.pair.finalFocus.name==='permission-title'&&report.pair.finalFocus.item==='fast-next',report.pair.finalFocus)
   if(resolutions(fourth).length)await both(logs.A.at(-1))
   s=await snap('after-pair',true)
   check('The next reject button actually lands on the first button pixel before the second click',before.item==='fast-first'&&shifted.item==='fast-next'&&!shifted.disabled&&report.pair.intervalMs<500,report.pair)
   check('Immediate first response and a second click do not reject the next item',sameQueues(s,{A:['fast-next'],B:[]})&&actorCalls(fourth).length===0&&actorCalls(third).length===1)
   if(!resolutions(fourth).length){
      await delay(550)
      await act('main','mouse')
      check('A later deliberate single click rejects the second item exactly once',actorCalls(fourth).length===1&&resolutions(fourth).length===1)
      await both(logs.A.at(-1))
   }
   s=await snap('finished',true)
   const all=[first,second,other,retry,absent,silent,third,fourth]
   check('Final UI and runtime queues are empty',sameQueues(s,{A:[],B:[]}))
   check('One denial event, one audit row and one resolved pending promise per item',
     report.decisions.length===all.length&&report.decisions.every(x=>x.allow===false)&&report.audit.length===all.length&&
     all.every(e=>resolutions(e).length===1&&report.audit.filter(a=>a.request===idOf(e)&&a.action==='deny'&&a.final==='denied').length===1&&logs[e.session].filter(a=>a.event.requestId===idOf(e)&&a.event.kind==='permission-resolved'&&a.event.behavior==='deny').length===1))
   check('No executor or external HTTP, no approval granted',!report.executorAttempts&&!report.blocked.length&&report.transport.every(a=>a.allow===false))
   check('No renderer warnings or errors',!report.errors.length&&!report.warnings.length)

   const allFirst=report.states.flatMap(row=>Object.entries(row.views).flatMap(([name,v])=>v.cards[0]?[{name,stage:row.label,...v.cards[0].geometry}]:[]))
   const visible=allFirst.filter(r=>r.status)
   const base=allFirst.filter(r=>r.stage==='pending')
   report.approvalGeometry={firstCards:allFirst.length,withStatus:visible.length,unobscured:visible.filter(r=>r.status.visible).length,used:[...new Set(visible.map(r=>r.status.text))],widths:[...new Set(allFirst.map(r=>[r.width,r.height].join('x')))]}
   check('Both views stay at 360x520 and keep the approval bar within its width',allFirst.every(r=>r.width===360&&r.height===520&&!r.barOverflow))
   check('Both light and dark initial views give Allow and Reject equal color, background and border',base.length===2&&base.every(r=>r.buttons.length===2&&['background','border','color'].every(k=>r.buttons[0][k]===r.buttons[1][k])),base.map(r=>({theme:r.theme,buttons:r.buttons})))
   check('Both views expose first waiting status below the title above the sticky actions',visible.filter(r=>r.stage==='held-event').length===2&&visible.filter(r=>r.stage==='held-event').every(r=>r.status.visible&&r.title.bottom<=r.status.box.top&&r.status.box.bottom<=r.actions.top))
   check('Waiting, unknown and checking states were each observed',report.approvalGeometry.used.length===3,report.approvalGeometry.used)
   check('All measured first status labels are visible at the start, middle and end of every line',visible.length>0&&visible.every(r=>r.status.visible),visible.filter(r=>!r.status.visible).map(r=>({name:r.name,stage:r.stage,top:r.status.box.top,bottom:r.status.box.bottom,actions:r.actions.top,scrollTop:r.scrollTop,hit:r.status.hit})))
   report.result=report.checks.every(c=>c.met)?'passed':'failed'
   if(report.result==='failed')process.exitCode=1
 } finally {save();await browser.close()}
}
main().catch(e=>{report.errors.push(e.stack);report.result='incomplete';process.exitCode=2}).finally(()=>{
 save()
 console.log(JSON.stringify({result:report.result,met:report.checks.filter(c=>c.met).length,tests:report.checks.length,failed:report.checks.filter(c=>!c.met),errors:report.errors,warnings:report.warnings,ui:report.uiCoalescing},null,2))
})
