const fs=require('fs'), path=require('path'), assert=require('assert').strict;
const req=require('module').createRequire(path.join(process.cwd(),'package.json'));
const esbuild=req('esbuild'), puppeteer=req('puppeteer-core');
const root=process.argv[2]?path.resolve(process.argv[2]):path.join(__dirname,'recheck-'+Date.now());
const img=path.join(root,'screens');fs.mkdirSync(img,{recursive:true})
const crypto=require('node:crypto')
const fixture=`

import React from 'react'
import {createRoot} from 'react-dom/client'
import 'highlight.js/styles/github-dark.css'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import {useStore} from './src/renderer/src/store'
import {useThemeEffect} from './src/renderer/src/theme'
import AppListView from './src/renderer/src/components/AppListView'
import TaskWindowApp from './src/renderer/src/TaskWindowApp'
window.calls=[]
window.unimplemented=[]
const sid='demo'
const long='fixed-model-label-'.repeat(11)+'case-360'; const providers=[{id:'mock1',engine:'local',name:'演示模型',models:['small','alpha-2',long],ready:true,hasToken:false,authMode:'none'},{id:'mock2',engine:'local',name:'备用',models:['other'],ready:true,hasToken:false,authMode:'none'}]
window.agentDesk = new Proxy({}, {get(_,name){
 if(typeof name!=='string'||name==='then')return undefined
 if(name==='taskWindowSessionId')return window.surface==='task'?sid:null
 if(name.startsWith('on'))return ()=>()=>{}
 return async(...args)=>{
  window.calls.push(name)
  if(name==='getStudioResultSnapshot')return {state:'empty',scope:{sessionId:sid},artifacts:[],acceptances:[]}
  if(name==='getTaskWindowState')return {sessionId:sid,available:true,alwaysOnTop:false}
  if(name==='listTaskActivity')return {snapshotId:'test',unreadCount:0,items:[]}
  if(name==='getPreparationPermission')return {sessionId:sid,status:'revoked',revision:1}
  if(name==='getTaskExecutionAuthority')return {status:'revoked',revision:5,bindingDigest:'demo',pathPatterns:[],allowedCommandPatterns:[],allowedWriteTools:[]}
  if(name==='previewOutboundContext')return {receiver:{providerId:'mock1',model:'small',locality:'local'},items:[],dataClasses:[],blocked:false,blockReasons:[]}
  if(name.startsWith('list'))return []
  window.unimplemented.push(name)
  throw Error('IPC unavailable')
 }
}})
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{throw Error('no media')}}})
const reactRoot=createRoot(document.querySelector('#root'))
const state=useStore.getState()
window.renames=[]
window.revision=[]
window.copies=[]
window.chooseLong=()=>useStore.setState(s=>({welcomeDraft:{...s.welcomeDraft,model:long,routingMode:'fixed',providerId:'mock1',computeSelectionSource:'user'}}))
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copies.push(text); if(window.failing)throw Error('denied')}}})
const NoOp=()=>{}
function Main({home}){
 useThemeEffect()
 return <div className="app"><AppListView activeId={home?null:sid} experienceMode="assistant" hasActive={!home} language="zh" showNewSession={home} onExperienceModeChange={NoOp}/></div>
}
window.toggleRun=running=>useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,meta:{...s.sessions.demo.meta,status:running?'running':'idle'}}}}))
window.mountSample=(surface, theme='light',density='comfortable')=>{
 window.surface=surface
 const home=surface==='home'
 const meta={id:sid,title:'按钮尺寸检查',status:'idle',taskStrategy:'execute',engine:'local',providerId:'mock1',model:'auto',routingScope:'provider',usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,costUsd:0}
 const session={meta,items:[{id:'u',kind:'user',text:'检查本次结果',checkpointId:'mock',checkpointScope:'chat'},{id:'a',kind:'assistant',blocks:[{type:'text',text:'本次检查已完成。'}]}],streamThinking:'',streamText:'',toolResults:{},runningTools:{},pendingPermissions:[]}
 const settings={...state.settings,language:'zh',theme,layout:{...state.settings.layout,chatScale:1,chatDensity:density},defaultProviderId:'mock1'}
 const welcomeDraft={...state.welcomeDraft,computeSelectionSource:'user',routingMode:'provider',providerId:'mock1',text:'草稿内容'}
 useStore.setState({settings,providers,providersLoaded:true,projectsLoaded:true,projects:[],activeId:home?null:sid,order:home?[]:[sid],sessions:home?{}:{demo:session},showSettings:false,showNewSession:home,hydrated:true,welcomeDraft, init:async()=>{}, selectSession:id=>window.renames.push(id), restoreCheckpoint:(id,mode,preview)=>{window.revision.push({id,mode,preview}); if(!preview)throw Error('apply forbidden');return new Promise(resolve=>window.endRevision=()=>resolve({canRewind:false,note:'演示不提交'}))},syncSession:async()=>{},updateSettings:async()=>{},startSessionWithPrompt:()=>{throw Error('blocked')},interrupt:()=>{throw Error('blocked')},sendMessage:()=>{throw Error('blocked')}})
 reactRoot.render(<React.Fragment key={Math.random()}>{surface==='task'?<TaskWindowApp sessionId={sid}/>:<Main home={home}/>}</React.Fragment>)
}
`;
const report={errors:[],warnings:[],samples:[],interactions:{}, network:[]}
async function run(){
const built=await esbuild.build({write:false,metafile:true,plugins:[{name:'unopened-worker',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));build.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class NoWorker { constructor(){throw Error('unexpected worker')} }"}))}}],stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(root,'surfaces.js')})
const sources=['components/ChatHeaderIcons.tsx','components/SidebarFooter.tsx','design-system/components/ActionIcon.tsx','components/AppListView.tsx','components/workbench/WorkbenchRoot.tsx','TaskWindowApp.tsx','task-window.css','components/composer/ComposerAction.tsx','components/composer/ComposerMenu.tsx','components/composer/desktop-composer.css','components/Composer.tsx','components/ChatView.tsx','components/Sidebar.tsx','components/sidebar-navigation.css','components/conversation-layout.css','components/MessageItem.tsx','components/CopyButton.tsx','components/VoiceDraftInput.tsx','components/voice-draft-input.css','components/WelcomeView.tsx','components/welcome-simple.css','components/codex-desktop-shell.css','theme.ts','design-system/design-tokens.css','design-system/components.css','design-system/components/Button.tsx','styles.css'].map(f=>'src/renderer/src/'+f)
report.sources=sources.map(name=>{const resolved=fs.realpathSync(name);assert.ok(resolved.startsWith(process.cwd()+path.sep)&&Object.keys(built.metafile.inputs).includes(name),name);return {name,sha256:crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')}})
report.window={width:1320,height:800,deviceScaleFactor:2}
report.note='Input enabled with a synthetic draft. Running set through same renderer state. Hover via real mouse, focus via Shift+Tab then Tab from the target. Computed style after transitions settle. SVG stroke is computed in SVG units, not scaled visual pixels. No calls to microphone, user configuration, real task or IPC.'
report.method='Headless Chrome on specified CSS viewports, mocked local IPC only, native AppListView, WorkbenchRoot and WelcomeView, TaskWindowApp, ChatView, and Composer components. No real updates, browser zoom or OS scale changes. Unopened editor worker imports are inert.'
const browser=await puppeteer.launch({userDataDir:fs.mkdtempSync(path.join(__dirname,'..','..','chrome-')),executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']});
try{
const page=await browser.newPage();
page.on('pageerror',err=>{console.error('ERROR',String(err.stack||err).slice(0,850));report.errors.push(String(err))});
page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type())){console.error('WARN',msg.text().slice(0,220));report.warnings.push(msg.text().slice(0,300))}});
await page.setRequestInterception(true)
page.on('request',r=>{if(r.url()==='http://localhost/test-eg')return r.respond({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id=root></div>'});if(r.url()==='http://localhost/favicon.ico'){report.autoFaviconStub=true;return r.respond({status:204,body:''})}if(/^https?:/i.test(r.url())){report.network.push('blocked'); r.abort()}else r.continue()})
const resize=async width=>page.setViewport({width,height:800,deviceScaleFactor:1})
const settle=async()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
report.browser=await browser.version()
const mount=async (...args)=>{await page.evaluate(args=>window.start(...args),args);await settle()}
await page.setViewport(report.window)
await page.goto('http://localhost/test-eg');await page.setContent('<!doctype html><html data-theme="light"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>')
await page.addStyleTag({content:built.outputFiles.find(f=>f.path.endsWith('.css')).text})
await page.addScriptTag({content:built.outputFiles.find(f=>f.path.endsWith('.js')).text})

const delay=n=>new Promise(r=>setTimeout(r,n))
const setup=async(surface,theme,density)=>{
 await page.mouse.move(4,4)
 await page.evaluate((...args)=>window.mountSample(...args),surface,theme,density)
 await page.waitForSelector(surface==='home'?'.welcome-composer-input':'.composer-input',{timeout:3000})
 await settle()
 if(surface!=='home'){
  await page.focus('.composer-input')
  await page.keyboard.down('Control');await page.keyboard.press('a');await page.keyboard.up('Control');await page.keyboard.sendCharacter('草稿内容')
 }
 await delay(500);await settle()
}
const field={chatMore:'.header-more > .icon-btn',sideMore:'.session-card-more',copy:'.msg-assistant .copy-button',retry:'[data-message-action=regenerate]',edit:'[data-message-action=edit]'}

const read=field=>{
 const root=document
 const ret={}
 for(const [k,s]of Object.entries(field)){
  const el=root.querySelector(s)
  if(!el)continue
  const r=el.getBoundingClientRect(),st=getComputedStyle(el),svg=el.querySelector('svg'),i=svg?.getBoundingClientRect(),ist=svg&&getComputedStyle(svg)
  const hits=[[.5,.5],[.05,.5],[.95,.5],[.5,.05],[.5,.95]].map(([fx,fy])=>el.contains(document.elementFromPoint(r.x+r.width*fx,r.y+r.height*fy)))
  const f=v=>Number(v.toFixed(3))
  const box=r=>[r.x,r.y,r.width,r.height].map(f)
  const focus=el.matches(':focus-visible')
  ret[k]={
    ancestors:Array.from((function*(e){while(e){if(getComputedStyle(e).opacity!=='1')yield [e.className,getComputedStyle(e).opacity];e=e.parentElement}})(el)),label:el.getAttribute('aria-label')||el.title||el.textContent,text:el.textContent,tag:el.tagName,disabled:!!el.disabled,kind:el.className,
    dims:[r.width,r.height],box:box(r),hitCenterAndEdges:hits,focus,hover:el.matches(':hover'),active:document.activeElement===el,
    radius:st.borderRadius,bg:st.backgroundColor,color:st.color,outline:st.outline,outlineOffset:st.outlineOffset,shadow:st.boxShadow,
    filter:st.filter,opacity:st.opacity,font:[st.fontSize,st.fontWeight,st.lineHeight,st.fontFamily],padding:st.padding,gap:st.gap,
    svg:svg&&{class:svg.getAttribute('class'),icon:[i.width,i.height],attrs:[svg.getAttribute('width'),svg.getAttribute('height')],stroke:ist.strokeWidth,fill:ist.fill,strokeColor:ist.stroke,viewBox:svg.getAttribute('viewBox'),effectiveStroke:f(parseFloat(ist.strokeWidth)*i.width/Number(svg.viewBox.baseVal.width)),lineCap:ist.strokeLinecap},
  }
 }
 return ret
}

const capture=async (sel,key)=>{
 const clip=await page.$eval(sel,el=>{
  const r=el.getBoundingClientRect()
  const x=Math.max(0,Math.floor(r.x-6)),y=Math.max(0,Math.floor(r.y-6))
  return {x,y,width:Math.min(innerWidth-x,Math.ceil(r.right+6)-x),height:Math.min(innerHeight-y,Math.ceil(r.bottom+6)-y)}
 })
 await page.screenshot({clip,path:path.join(img,key+'.png')})
 return 'screens/'+key+'.png'
}

report.note='Keyboard, menu, mock clipboard, busy, truncated label, pointer/touch and forced color tests. All services are synthetic. No checkpoint apply, billing, microphone, user configuration, real tasks, IPC or network.'
report.checks=[]
const check=(name,pass,details)=>{report.checks.push({name,pass:!!pass,details});if(!pass)console.error('FAIL',name,String(JSON.stringify(details)).slice(0,580))}
const press=async k=>{await page.keyboard.press(k);await settle()}
const focusIs=async selector=>page.evaluate(sel=>document.activeElement===document.querySelector(sel),selector)
const visible=async selector=>page.evaluate(sel=>{const el=document.querySelector(sel);if(!el)return false;const r=el.getBoundingClientRect();return !!(r.width&&r.height&&getComputedStyle(el).visibility!=='hidden')},selector)
const menuCheck=async (control,menu,key,tag)=>{
 await page.focus(control)
 await press(key)
 await delay(180)
 const values=await page.$eval(control,el=>({expanded:el.getAttribute('aria-expanded'),bg:getComputedStyle(el).backgroundColor,opacity:getComputedStyle(el).opacity,pmenu:el.getAttribute('aria-haspopup')}))
 const visibleOpen=await visible(menu)
 check(tag+' open',visibleOpen&&values.expanded==='true'&&values.pmenu==='menu'&&values.opacity==='1'&&values.bg!=='rgba(0, 0, 0, 0)',values)
 if(control===field.sideMore){
   const before=await page.evaluate(()=>document.activeElement?.textContent)
   await press('ArrowDown')
   const after=await page.evaluate(()=>document.activeElement?.textContent)
   check(tag+' navigate',before&&after&&before!==after,{before,after})
 }
 await press('Escape')
 check(tag+' escape focus',!(await visible(menu))&&await focusIs(control)&&await page.$eval(control,e=>e.getAttribute('aria-expanded')==='false'))
}
const menu='.welcome-model-menu'
const model=menu+' > summary'
const screen=(name)=>page.screenshot({path:path.join(img,name+'.png')})
const focusStyle=sel=>page.$eval(sel,el=>{const st=getComputedStyle(el);return {focus:el.matches(':focus-visible'),outline:st.outline,outlineWidth:parseFloat(st.outlineWidth),shadow:st.boxShadow}})
const keyboardFocus=async sel=>{await page.focus(sel);await page.keyboard.down('Shift');await press('Tab');await page.keyboard.up('Shift');await press('Tab');await delay(200);return await focusStyle(sel)}
for(const [theme,density] of [['light','comfortable'],['dark','compact']]){
 const stamp=theme+'-'+density
 await setup('chat',theme,density)
 const before=await page.$eval(field.sideMore,el=>({opacity:getComputedStyle(el).opacity,hiddenButton:el.classList.contains('eg-btn--icon')}))
 check(stamp+' side hidden until focus',before.opacity==='0'&&before.hiddenButton,before)
 const selections=await page.evaluate(()=>window.renames.length)
 await menuCheck(field.sideMore,'.ctx-menu','Enter',stamp+' side')
 check(stamp+' more does not open row',await page.evaluate(()=>window.renames.length)===selections,await page.evaluate(()=>window.renames))
 await menuCheck(field.chatMore,'.header-more-menu','Space',stamp+' header')
 await page.click('[data-sidebar-action="personal-menu"]')
 await settle()
 const nav=await page.$$eval('.sidebar .sidebar-nav-item > svg, .sidebar-header-action svg',all=>all.map(s=>({name:s.parentElement.parentElement.title||s.parentElement.textContent,px:s.getAttribute('width'),h:s.getAttribute('height'),stroke:s.getAttribute('stroke-width'),hide:s.getAttribute('aria-hidden')})))
 check(stamp+' nav glyphs',nav.length>=7&&nav.every(g=>g.px==='16'&&g.h==='16'&&g.stroke==='1.8'&&g.hide==='true'),nav)
 await press('Escape')
 check(stamp+' profile escape focus',await focusIs('[data-sidebar-action="personal-menu"]'))
 await page.focus('.sidebar-header-action')
 await press('Enter')
 await delay(190)
 await page.keyboard.down('Shift');await press('Tab');await page.keyboard.up('Shift');await delay(200)
 const focused=await focusStyle('.sidebar-header-action')
 const expanded=await page.$eval('.sidebar-header-action',e=>e.getAttribute('aria-expanded'))
 check(stamp+' search open focus',expanded==='true'&&focused.focus&&(focused.outlineWidth>=2||focused.shadow!=='none'),{expanded,...focused})
 await screen(stamp+'-search')
 await press('Escape')
 await page.click(field.edit)
 await settle()
 check(stamp+' edit',await visible('.message-edit')&&await focusIs('.message-edit-input')&&await page.$eval('.message-edit-actions .message-action-button svg',el=>el.classList.contains('eg-action-icon')))
 await press('Escape')
 check(stamp+' cancel',!(await visible('.message-edit'))&&await visible(field.edit))
 await page.evaluate(()=>{window.failing=false})
 await page.click(field.copy);await settle()
 const copied=await page.$eval(field.copy,el=>({state:el.dataset.copyState,label:el.getAttribute('aria-label'),icon:el.querySelector('svg').getAttribute('class'),last:window.copies.at(-1)}))
 check(stamp+' mock copy succeeded',copied.state==='copied'&&copied.icon.includes('lucide-check')&&copied.last==='本次检查已完成。',copied)
 await page.evaluate(()=>{window.failing=true})
 await page.click(field.copy);await settle()
 const failed=await page.$eval(field.copy,el=>({state:el.dataset.copyState,label:el.getAttribute('aria-label'),icon:el.querySelector('svg').getAttribute('class')}))
 check(stamp+' mock denied feedback',failed.state==='failed'&&failed.icon.includes('lucide-copy')&&failed.label!==copied.label,failed)
 await page.evaluate(()=>window.revision=[])
 await page.click(field.retry);await settle()
 const busy=await page.$eval(field.retry,el=>({disabled:el.disabled,aria:el.getAttribute('aria-busy'),icon:el.querySelector('svg').getAttribute('class'),motion:getComputedStyle(el.querySelector('svg')).animationName,attempt:window.revision}))
 check(stamp+' mock pending',busy.disabled&&busy.aria==='true'&&busy.icon.includes('eg-action-icon--loading')&&busy.motion==='eg-spin'&&busy.attempt.length===1&&busy.attempt[0].preview===true,busy)
 await page.evaluate(()=>window.endRevision?.());await settle()
 const available=await page.$eval(field.retry,el=>({disabled:el.disabled,aria:el.getAttribute('aria-busy'),icon:el.querySelector('svg').getAttribute('class'),attempt:window.revision}))
 check(stamp+' mock rejection',!available.disabled&&available.aria==='false'&&available.icon.includes('lucide-refresh-cw')&&available.attempt.length===1,available)
 await setup('task',theme,density)
 await menuCheck(field.chatMore,'.header-more-menu','Enter',stamp+' task')
}
for(const width of [360,520,600,800,1024,1320]){
 const tag=width+'px'
 await resize(width)
 await setup('home',width%3===0?'dark':'light',width%5===0?'compact':'comfortable')
 await page.evaluate(()=>window.chooseLong())
 await settle()
 await delay(130)
 const before=await page.$eval(model,el=>{
   const r=el.getBoundingClientRect(),sp=el.querySelector('span'),svg=el.querySelector('svg'),sr=svg.getBoundingClientRect(),next=document.querySelector('.welcome-advanced-trigger').getBoundingClientRect(),bar=document.querySelector('.composer-toolbar')
   return {doc:document.documentElement.scrollWidth,bar:bar.scrollWidth,barClient:bar.clientWidth,arrow:sr.width,arrowEnd:sr.right,buttonEnd:r.right,next:next.left,span:sp.clientWidth,full:sp.scrollWidth,mode:getComputedStyle(sp).textOverflow,label:el.title.length}
 })
 check(tag+' long model truncation',before.doc<=width&&before.bar<=before.barClient+1&&before.arrow===14&&before.arrowEnd<=before.buttonEnd&&before.buttonEnd<=before.next&&before.span>0&&before.span<before.full&&before.mode==='ellipsis'&&before.label>100,before)
 await page.focus(model)
 await press('ArrowDown')
 const open=await page.$eval(menu,el=>{const r=el.querySelector('.welcome-model-options').getBoundingClientRect();return {open:el.open,focus:el.querySelector('.welcome-model-options').contains(document.activeElement),left:r.left,right:r.right,top:r.top,bottom:r.bottom}})
 check(tag+' open model',open.open&&open.focus&&open.left>=0&&open.right<=width&&open.top>=0&&open.bottom<=800,open)
 if([360,800,1320].includes(width))await screen('model-'+tag)
 await press('Escape')
 check(tag+' close model',await focusIs(model)&&!(await page.$eval(menu,el=>el.open)))
}
await resize(1320)
const cdp=await page.createCDPSession()
await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'}]})
check('forced color mode',await page.evaluate(()=>matchMedia('(forced-colors:active)').matches))
for(const [surface,controls]of [['chat',['.composer-model-trigger','.composer-permission-menu > summary','.composer-context-menu > summary',field.chatMore,field.sideMore]],['home',[model]],['task',['.composer-model-trigger']]]){
 await setup(surface,'light','comfortable')
 for(const sel of controls){
  const style=await keyboardFocus(sel)
  check('forced '+surface+' '+sel,style.focus&&style.outlineWidth>=2,style)
 }
}
await cdp.send('Emulation.setEmulatedMedia',{features:[]})
await page.setViewport({width:1320,height:800,deviceScaleFactor:1,hasTouch:true})
if(!await page.evaluate(()=>!!window.mountSample)){
 await page.addStyleTag({content:built.outputFiles.find(f=>f.path.endsWith('.css')).text})
 await page.addScriptTag({content:built.outputFiles.find(f=>f.path.endsWith('.js')).text})
}
await setup('chat','dark','compact')
const touch=await page.evaluate(read,{more:field.sideMore})
check('touch exposed target',touch.more.dims.every(n=>n===44)&&touch.more.opacity==='1'&&touch.more.hitCenterAndEdges.every(Boolean),touch.more)
await page.tap(field.sideMore)
await settle()
check('touch opens side menu',await visible('.ctx-menu'))
await press('Escape')
check('touch close side menu',!(await visible('.ctx-menu'))&&await focusIs(field.sideMore))
await setup('home','light','comfortable')
const touchModel=await page.evaluate(read,{model})
check('touch model height',touchModel.model.dims[1]===44,touchModel.model)
report.simulated=await page.evaluate(()=>({calls:[...new Set(window.calls)],blocked:[...new Set(window.unimplemented)]}))
}finally{
 await browser.close()
 report.summary={total:report.checks.length,failed:report.checks.filter(c=>!c.pass).map(c=>c.name),errors:report.errors.length,warnings:report.warnings.length,network:report.network.length,screens:fs.readdirSync(img).length}
 report.changedInputs=report.sources.filter(s=>crypto.createHash('sha256').update(fs.readFileSync(s.name)).digest('hex')!==s.sha256).map(s=>s.name)
 fs.writeFileSync(path.join(root,'interactions.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify(report.summary))
 if(report.summary.failed.length||report.errors.length||report.warnings.length||report.network.length)process.exitCode=1
}
}
run().catch(e=>{console.error(e);process.exitCode=1})
