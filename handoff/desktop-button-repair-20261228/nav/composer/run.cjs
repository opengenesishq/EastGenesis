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
const providers=[{id:'mock1',engine:'local',name:'演示模型',models:['small','alpha-2'],ready:true,hasToken:false,authMode:'none'},{id:'mock2',engine:'local',name:'备用',models:['other'],ready:true,hasToken:false,authMode:'none'}]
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
 const session={meta,items:[{id:'u',kind:'user',text:'示例'}],streamThinking:'',streamText:'',toolResults:{},runningTools:{},pendingPermissions:[]}
 const settings={...state.settings,language:'zh',theme,layout:{...state.settings.layout,chatScale:1,chatDensity:density},defaultProviderId:'mock1'}
 const welcomeDraft={...state.welcomeDraft,computeSelectionSource:'user',routingMode:'provider',providerId:'mock1',text:'草稿内容'}
 useStore.setState({settings,providers,providersLoaded:true,projectsLoaded:true,projects:[],activeId:home?null:sid,order:home?[]:[sid],sessions:home?{}:{demo:session},showSettings:false,showNewSession:home,hydrated:true,welcomeDraft, init:async()=>{}, selectSession:NoOp,syncSession:async()=>{},updateSettings:async()=>{},startSessionWithPrompt:()=>{throw Error('blocked')},interrupt:()=>{throw Error('blocked')},sendMessage:()=>{throw Error('blocked')}})
 reactRoot.render(<React.Fragment key={Math.random()}>{surface==='task'?<TaskWindowApp sessionId={sid}/>:<Main home={home}/>}</React.Fragment>)
}
`;
const report={errors:[],warnings:[],samples:[],interactions:{}, network:[]}
async function run(){
const built=await esbuild.build({write:false,metafile:true,plugins:[{name:'unopened-worker',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));build.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class NoWorker { constructor(){throw Error('unexpected worker')} }"}))}}],stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(root,'surfaces.js')})
const sources=['components/ChatHeaderIcons.tsx','components/SidebarFooter.tsx','design-system/components/ActionIcon.tsx','components/AppListView.tsx','components/workbench/WorkbenchRoot.tsx','TaskWindowApp.tsx','task-window.css','components/composer/ComposerAction.tsx','components/composer/ComposerMenu.tsx','components/composer/desktop-composer.css','components/Composer.tsx','components/ChatView.tsx','components/VoiceDraftInput.tsx','components/voice-draft-input.css','components/WelcomeView.tsx','components/welcome-simple.css','components/codex-desktop-shell.css','theme.ts','design-system/design-tokens.css','design-system/components.css','design-system/components/Button.tsx','styles.css'].map(f=>'src/renderer/src/'+f)
report.sources=sources.map(name=>{const resolved=fs.realpathSync(name);assert.ok(resolved.startsWith(process.cwd()+path.sep)&&Object.keys(built.metafile.inputs).includes(name),name);return {name,sha256:crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')}})
report.window={width:1320,height:800,deviceScaleFactor:2}
report.note='Input enabled with a synthetic draft. Running set through same renderer state. Hover via real mouse and sequential Tab from the textarea. Computed style after transitions settle. SVG stroke is computed in SVG units, not scaled visual pixels. No calls to microphone, user configuration, real task or IPC.'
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
const field={send:'[data-composer-action=send]',voice:'[data-voice-start]',attach:'.composer-attach',permission:'.composer-permission-menu > summary',context:'.composer-context-menu > summary',model:'.welcome-model-menu > summary,.composer-model-trigger',settings:'.welcome-advanced-trigger',stop:'[data-composer-action=stop]',save:'[data-composer-action=save]'}

const read=field=>{
 const root=document.querySelector('.composer-toolbar')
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
    label:el.getAttribute('aria-label')||el.title||el.textContent,text:el.textContent,tag:el.tagName,disabled:!!el.disabled,kind:el.className,
    dims:[r.width,r.height],box:box(r),hitCenterAndEdges:hits,focus,hover:el.matches(':hover'),active:document.activeElement===el,
    radius:st.borderRadius,bg:st.backgroundColor,color:st.color,outline:st.outline,outlineOffset:st.outlineOffset,shadow:st.boxShadow,
    filter:st.filter,opacity:st.opacity,font:[st.fontSize,st.fontWeight,st.lineHeight,st.fontFamily],padding:st.padding,gap:st.gap,
    svg:svg&&{class:svg.getAttribute('class'),icon:[i.width,i.height],attrs:[svg.getAttribute('width'),svg.getAttribute('height')],stroke:ist.strokeWidth,fill:ist.fill,strokeColor:ist.stroke,viewBox:svg.getAttribute('viewBox'),effectiveStroke:f(parseFloat(ist.strokeWidth)*i.width/Number(svg.viewBox.baseVal.width)),lineCap:ist.strokeLinecap},
  }
 }
 return ret
}
const small=info=>Object.fromEntries(Object.entries(info).filter(([k])=>['focus','hover','active','bg','color','outline','outlineOffset','shadow','filter','opacity','dims','radius','hitCenterAndEdges','svg'].includes(k)))
const settled=async key=>{
 await page.evaluate(async sel=>{
   const el=document.querySelector('.composer-toolbar').querySelector(sel)
   await new Promise(r=>requestAnimationFrame(r))
   getComputedStyle(el).color
   await Promise.allSettled(el.getAnimations().map(a=>a.finished))
 },field[key])
}
const targets=Object.keys(field)
const screenshot=async (sample,name,control)=>{
 const box=await page.evaluate(({sel})=>{
   const toolbar=document.querySelector('.composer-toolbar')
   const focus=sel?toolbar.querySelector(sel):toolbar.closest('.composer-row,.welcome-composer')
   const r=focus.getBoundingClientRect(), margin=sel?9:7
   const x=Math.max(0,Math.floor(r.x-margin)),y=Math.max(0,Math.floor(r.y-margin))
   return {x,y,width:Math.min(innerWidth-x,Math.ceil(r.right+margin)-x),height:Math.min(innerHeight-y,Math.ceil(r.bottom+margin)-y)}
 },{sel:field[control]})
 const filename=[sample.name,name,control].filter(Boolean).join('-')+'.png'
 await page.screenshot({clip:box,path:path.join(img,filename)})
 sample.images[name+(control?'-'+control:'')]='screens/'+filename
}
const inspect=async(surface,theme,density,running)=>{
 const name=[surface,theme,density,running?'running':'ready'].join('-')
 const sample={name,surface,theme,density,running,images:{},controls:{},issues:[],focusOrder:[]}
 await page.mouse.move(4,4);await page.focus(surface==='home'?'.welcome-composer-input':'.composer-input')
 await delay(210);await settle()
 const current=await page.evaluate(()=>({theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density,root:document.querySelector('.composer-toolbar').className,task:!!document.querySelector('.task-window-app'),home:!!document.querySelector('.welcome-composer'),view:[innerWidth,innerHeight,devicePixelRatio]}))
 sample.actual=current
 if(current.theme!==theme||current.density!==density||current.task!==(surface==='task')||current.home!==(surface==='home'))sample.issues.push('wrong-surface-theme-density')
 const controls=await page.evaluate(read,field)
 const keys=Object.keys(controls)
 const expected=surface==='home'?['model','settings','voice','send']:['attach','permission','context','model','voice',...running?['stop','save']:['send']]
 for(const k of expected)if(!keys.includes(k))sample.issues.push('missing-'+k)
 for(const k of keys){
  const data=controls[k]
  sample.controls[k]={rest:data}
  if(!data.hitCenterAndEdges.every(Boolean)||data.disabled)sample.issues.push('hit-'+k)
 }
 await screenshot(sample,'row')
 const representative=(theme==='light'&&density==='comfortable')||(theme==='dark'&&density==='compact')
 if(representative)for(const k of (running?['stop','save']:keys))if(keys.includes(k))await screenshot(sample,'rest',k)
 for(const k of keys){
  const [x,y,w,h]=controls[k].box
  await page.mouse.move(x+w/2,y+h/2)
  await settled(k)
  const measure=small((await page.evaluate(read,{[k]:field[k]}))[k])
  if(!measure.hover)sample.issues.push('hover-'+k)
  sample.controls[k].hover=measure
  if(representative&&(!running||['stop','save'].includes(k)))await screenshot(sample,'hover',k)
 }
 await page.mouse.move(4,4)
 await page.focus(surface==='home'?'.welcome-composer-input':'.composer-input')
 await delay(190)
 for(let j=0;j<keys.length+3;j++){
  await page.keyboard.press('Tab')
  const k=await page.evaluate(field=>{const root=document.querySelector('.composer-toolbar');return Object.keys(field).find(k=>root.querySelector(field[k])===document.activeElement)||''},field)
  if(!k||!sample.controls[k])continue
  await settled(k)
  sample.focusOrder.push(k)
  const measure=small((await page.evaluate(read,{[k]:field[k]}))[k])
  if(!measure.focus||!measure.active)sample.issues.push('focus-'+k)
  sample.controls[k].tab=measure
  if(representative&&(!running||['stop','save'].includes(k)))await screenshot(sample,'tab',k)
  if(keys.every(k=>sample.controls[k].tab))break
 }
 for(const k of keys)if(!sample.controls[k].tab)sample.issues.push('no-tab-'+k)
 report.samples.push(sample)
 console.log(name,keys.length,sample.issues.join(',')||'all sampled')
}
for(const [theme,density]of [['light','comfortable'],['dark','compact'],['dark','comfortable'],['light','compact']]){
 for(const surface of ['home','chat','task']){
  await setup(surface,theme,density)
  await inspect(surface,theme,density,false)
  if(surface!=='home'){
   await page.evaluate(()=>window.toggleRun(true))
   await page.waitForSelector('[data-composer-action=stop]',{timeout:1800})
   await inspect(surface,theme,density,true)
  }
  fs.writeFileSync(path.join(root,'measurements.json'),JSON.stringify(report,null,2))
 }
}
report.simulated=await page.evaluate(()=>({calls:[...new Set(window.calls)],blocked:[...new Set(window.unimplemented)]}))
}finally{
 await browser.close()
 const buttons=report.samples.flatMap(s=>Object.values(s.controls))
 report.summary={samples:report.samples.length,controls:buttons.length,hover:buttons.filter(b=>b.hover?.hover).length,tab:buttons.filter(b=>b.tab?.focus).length,hit:buttons.filter(b=>b.rest.hitCenterAndEdges.every(Boolean)).length,errors:report.errors.length,warnings:report.warnings.length,network:report.network.length,screens:report.samples.reduce((s,t)=>s+Object.keys(t.images).length,0),issues:report.samples.flatMap(s=>s.issues.map(k=>s.name+'/'+k))}
 report.changedInputs=report.sources.filter(s=>crypto.createHash('sha256').update(fs.readFileSync(s.name)).digest('hex')!==s.sha256).map(s=>s.name)
 fs.writeFileSync(path.join(root,'measurements.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify(report.summary))
}
}
run().catch(e=>{console.error(e);process.exitCode=1})
