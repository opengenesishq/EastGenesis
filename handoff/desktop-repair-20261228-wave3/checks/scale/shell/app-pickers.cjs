const fs=require('fs'), path=require('path'), assert=require('assert').strict;
const req=require('module').createRequire(path.join(process.cwd(),'package.json'));
const esbuild=req('esbuild'), puppeteer=req('puppeteer-core');
const root=__dirname;
const img=path.join(root,'screens');fs.mkdirSync(img,{recursive:true})
const crypto=require('node:crypto')
const fixture=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import SettingsPage from './src/renderer/src/components/SettingsModal'
import {useStore} from './src/renderer/src/store'
window.calls = []
window.unimplemented=[]
window.agentDesk = new Proxy({}, { get(_, prop){
if(typeof prop!=='string' || prop==='then')return undefined;
if(prop.startsWith('on'))return ()=>()=>{};
return async(...args)=>{
window.calls.push(prop)
if(prop==='getProviderProfileSyncStatus')return {enabled:false}
if(prop==='getProviderProfileWebDavConfig'||prop==='getProviderProfileS3Config')return {enabled:false}
if(prop==='getBrowserPreferences')return {preferences:{recordHistory:false,retentionDays:30,askDownloadLocation:true,downloadDirectory:'',defaultSiteAccess:'block',siteRules:[]}}
if(prop==='listMigrationHistory')return {entries:[],warnings:[]}
if(prop==='listBrowserHistory')return {items:[]}
if(prop==='getFeedbackAppInfo')return {version:'1.0.0',platform:'win32',arch:'x64',isPackaged:false}
if(prop==='getProviderGatewayStatus')return {running:false}
if(prop==='scanPluginRegistry')return {items:[],warnings:[], scannedRoots:[]}
if(prop==='getTaskEffectRecovery')return {sessionId:args[0],runId:args[1],taskId:args[2],snapshots:[]}
if(prop==='setDesktopShortcutCapture') { (window.captureCalls ??= []).push(args[0]);return }
if(prop==='queryProviderUsage'){
 const {from,to}=args[0], row={requests:1,succeeded:1,failed:0,inputTokens:11,outputTokens:22,cacheReadTokens:0,cacheWriteTokens:0,costUsd:0, pricedRequests:0, unpricedRequests:1, costSources:[{source:'unpriced',requests:1,costUsd:0}]}
 return {from,to,requests:1,truncated:false,nativeRequests:1,historicalRequests:0,...row,latencySamples:1,averageLatencyMs:22,requestsByProvider:[{...row,id:'mock1',label:window.longName}],requestsByModel:[{...row,id:'small',label:'small'}],requestsByProviderModel:[{...row,id:'pair',label:'mock · small',providerId:'mock1',model:'small'}],requestsByCredential:[],sources:[],buckets:[{...row,from,to}],recentOffset:0,recentTotal:1,recentHasMore:false,recentRequests:[{attemptId:'test-1',providerId:'mock1',model:'small',source:'fixture',status:'succeeded',startedAt:from+300,costSource:'unpriced'}]}
}
if(prop==='listProviderAuthorizationAccounts')return [{id:'demo',label:window.longName,requiresReauth:false}]
if(prop==='reconcileProviderBilling')return []
if(prop==='inspectProviderBillingQuery')return {supported:false,providerId:'mock1'}
if(prop==='inspectProviderBalance')return {providerId:args[0],supported:true}
if(prop==='queryProviderBalance')return {providerId:args[0],status:'ready',queriedAt:0,items:[{remaining:5,label:'Items',unit:'credits'}]}
if(prop==='listTaskActivity')return {snapshotId:'demo',unreadCount:window.items.filter(x=>x.unread).length,items:window.items}
if(prop==='markTaskActivity'){ window.markArgs=args[0]; window.items=window.items.map(x=>args[0].itemIds.includes(x.id)?{...x,unread:!args[0].read}:x); return }
if(prop==='resolveTaskActivity')return {kind:'record',sessionId:'empty'}
if(prop==='readTaskActivityRecord')return {title:window.longName,sessionId:'test',messages:[{role:'user',text:'offline verification'}]}
if(prop.startsWith('list'))return []
window.unimplemented.push(prop)
throw new Error('Offline')
}
}})
window.longName='ExampleModelProviderWithoutAnySpaces'.repeat(4)
window.mockProviders = [{id:'mock1',name:window.longName,baseUrl:'https://mock.example.invalid/'+('long-segment'.repeat(16)),models:['small'],hasToken:false,ready:true,authMode:'none',authorization:{method:'fixture',accountId:'demo',accountLabel:window.longName,status:'authorized'}},{id:'mock2',name:'备用A',baseUrl:'',models:['backup'],ready:true,hasToken:false,authMode:'none'}]
window.live=useStore
window.writes=[]
window.closedSettings=0
const reactRoot=createRoot(document.getElementById('root'))
const initial=useStore.getState().settings
window.start=(language='zh',theme='light',settingsTab='general')=>{
document.documentElement.dataset.theme=theme
useStore.setState({providers: window.mockProviders,settings:{...initial,language,theme}, settingsTab,showSettings:true,refreshProviders:async()=>{}, setShowSettings:()=>{window.closedSettings++}, updateSettings:async patch=>{if(window.saveMustFail)throw new Error("Offline IPC error");window.writes.push(patch);await new Promise(resolve=>setTimeout(resolve,100))}})
reactRoot.render(<div className="app"><SettingsPage key={Math.random()}/></div>)
}
import AppListView from './src/renderer/src/components/AppListView'
import FirstLaunch from './src/renderer/src/components/experience/FirstLaunchProviderOnboarding'
import ActivityCenter from './src/renderer/src/components/studio/ActivityCenter'
import RunDetailPanel from './src/renderer/src/components/studio/RunDetailPanel'
import './src/renderer/src/components/codex-desktop-shell.css'
window.items=['running','waiting','idle'].map((status,i)=>({id:'item'+i,sessionId:'demo-session-'+i,status,title:i===0?window.longName:'Example Activity '+i,sessionAliases:[],unread:i!==2,updatedAt:Date.now(),archived:i===2}))
window.launch=(kind,language='zh',theme='light')=>{
 document.documentElement.dataset.theme=theme
 const first = kind==='first'
 if(first)window.localStorage.setItem('caogen.first-launch-provider-onboarding.v1','opened')
 const welcomeDraft={...useStore.getState().welcomeDraft,computeSelectionSource:'user',routingMode:'provider',providerId:'mock1',text:'draft'}
 useStore.setState({settings:{...initial,language,theme,defaultProviderId:'mock1'},providersLoaded:true,projectsLoaded:true,providers:first?[]:window.mockProviders, showSettings:false,welcomeDraft,order:[],sessions:{},showNewSession:true,startSessionWithPrompt:()=>{window.forbidden=true;throw Error('unexpected task')}})
 reactRoot.render(<div key={Math.random()} className="app"><AppListView activeId={null} experienceMode="assistant" hasActive={false} language={language} showNewSession={true} onExperienceModeChange={()=>{}} /></div>)
}
window.start()
`;
const report={errors:[],warnings:[],samples:[],interactions:{}, network:[]}
async function run(){
const built=await esbuild.build({write:false,metafile:true,plugins:[{name:'unopened-worker',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));build.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class NoWorker { constructor(){throw Error('unexpected worker')} }"}))}}],stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(root,'surfaces.js')})
const sources=['components/composer/desktop-composer.css','components/useAutosizeTextarea.ts','components/AppListView.tsx','components/workbench/WorkbenchRoot.tsx','components/workbench/modern-workbench.css','components/composer/ComposerMenu.tsx','components/WelcomeView.tsx','components/SettingsModal.tsx','components/welcome-simple.css','components/codex-desktop-shell.css','components/settings/settings-layout.css','components/settings/ProviderList.tsx','design-system/components/Button.tsx','design-system/components/Fields.tsx','styles.css'].map(f=>'src/renderer/src/'+f)
report.sources=sources.map(name=>{const resolved=fs.realpathSync(name);assert.ok(resolved.startsWith(process.cwd()+path.sep)&&Object.keys(built.metafile.inputs).includes(name),name);return {name,sha256:crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')}})
report.root=process.cwd()
report.method='Headless Chrome on specified CSS viewports, mocked local IPC only, native AppListView, WorkbenchRoot and WelcomeView components. No real updates, browser zoom or OS scale changes. Unopened editor worker imports are inert.'
const browser=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']});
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
await resize(1320)
await page.goto('http://localhost/test-eg');await page.setContent('<!doctype html><html data-theme="light"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>')
await page.addStyleTag({content:built.outputFiles.find(f=>f.path.endsWith('.css')).text})
await page.addScriptTag({content:built.outputFiles.find(f=>f.path.endsWith('.js')).text})
await page.waitForSelector('[data-settings-tab]',{timeout:3000})

const tick=async()=>{await settle();await page.evaluate(()=>document.fonts.ready.then(()=>true))}
const key=async k=>{if(k==='BackTab'){await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift')}else await page.keyboard.press(k);await tick()}
const inspect=(stage)=>{
 const q=s=>document.querySelector(s)
 const scope=q('.welcome-model-menu'), menu=q('.welcome-model-options'),view=q('.welcome'),header=q('.desktop-view-header'),trigger=q('.welcome-model-menu summary')
 const active=document.activeElement,field=q('.welcome-model-select')
 const rect=el=>el?.getBoundingClientRect()
 const round=v=>Math.round(v*100)/100
 const box=el=>{const r=rect(el);return r?[r.x,r.y,r.width,r.height].map(round):null}
 const visible=(el,zone)=>{if(!el)return false;const r=rect(el),p=rect(zone),n=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width>0&&r.height>0&&r.x>=p.x-1&&r.y>=p.y-1&&r.right<=p.right+1&&r.bottom<=p.bottom+1&&el.contains(n)}
 const focused=active.dataset.welcomeScope||active.dataset.welcomeRoutingControl||active.tagName
 const mode=q('[data-welcome-scope][aria-pressed=true]')?.dataset.welcomeScope
 const classes=stage==='provider'||stage==='model'||stage==='fixed-reopen'
 const checks={header:rect(header).height===48,shell:!!q('.experience-session .workbench-chat .welcome'),viewInWindow:rect(view).top>=rect(header).bottom-1&&rect(view).bottom<=innerHeight+1,rootFits:document.documentElement.scrollWidth<=innerWidth+1}
 if(stage!=='closed'){
  Object.assign(checks,{open:scope.open,menuVisible:visible(menu,view),widthFits:menu.scrollWidth<=menu.clientWidth+1,focusInside:menu.contains(active),focusVisible:visible(active,menu)&&visible(active,view)})
  if(classes)Object.assign(checks,{selectFocused:field===active,fieldVisible:visible(field,menu)&&visible(field,view)})
  if(stage==='provider')Object.assign(checks,{mode:mode==='provider',provider:field?.dataset.welcomeRoutingControl==='provider'})
  if(stage==='tab-fixed')Object.assign(checks,{fixed:focused==='fixed'})
  if(stage==='fixed')Object.assign(checks,{mode:mode==='fixed',selected:field?.value==='small'})
  if(stage==='model'||stage==='fixed-reopen')Object.assign(checks,{mode:mode==='fixed',selected:field?.dataset.welcomeRoutingControl==='model'})
  if(stage==='global')Object.assign(checks,{mode:mode==='global',hint:!!q('.welcome-scope-hint')?.textContent?.length&&q('.welcome-scope-hint').scrollWidth<=q('.welcome-scope-hint').clientWidth+1})
 }else Object.assign(checks,{closed:!scope.open,restored:active===trigger,summary:visible(trigger,view)})
 return {stage,checks,mode,focused,geometry:{view:box(view),menu:box(menu),active:box(active),select:box(field),hint:box(q('.welcome-scope-hint'))},menuOverflow:[menu.scrollTop,menu.scrollHeight-menu.clientHeight],issues:Object.keys(checks).filter(k=>!checks[k])}
}
const samples=[
[660,430,2],[360,520,1],[600,520,1],[660,520,1],[960,540,2],[880,560,1.5],[880,561,1.5],[880,573,1.5],[360,561,1],[360,573,1],[1320,561,1],[1320,573,1],[1320,590,1],[1320,640,1],[1056,688,1.25],[1320,860,1]
]
for(const [w,h,dpr]of samples){
 await page.setViewport({width:w,height:h,deviceScaleFactor:dpr})
 for(const [lang,theme]of [['en','dark'],['zh','light'],['zh','dark'],['en','light']]){
  const name=[w+'x'+h,dpr,lang,theme].join('-')
  const run={name,w,h,dpr,lang,theme,steps:[]}
  const snap=async stage=>{
   const shot=await page.evaluate(inspect,stage)
   if((shot.issues.length>0&&stage==='provider')||((lang==='en'&&theme==='dark'||lang==='zh'&&theme==='light')&&[430,520,573,860].includes(h)&&['provider','global','model'].includes(stage))){
    const filename=name+'-'+stage+'.png'
    await page.screenshot({path:path.join(img,filename)})
    shot.image='screens/'+filename
   }
   run.steps.push(shot)
  }
  try{
   await page.evaluate((l,t)=>window.launch('home',l,t),lang,theme);await tick()
   await page.focus('.welcome-model-menu summary');await key('ArrowDown');await snap('provider')
   await key('Tab');await key('Tab');await key('Tab');await snap('tab-fixed')
   await key('Enter');await snap('fixed')
   await key('BackTab');await key('BackTab');await key('BackTab');await snap('model')
   await key('Escape');await snap('closed')
   await key('ArrowDown');await snap('fixed-reopen')
   await key('Tab');await key('Tab');await key('Enter');await snap('global')
   await key('Escape');await snap('closed')
  }catch(e){report.errors.push(name+' '+String(e));console.error('ERROR',name,String(e))}
  run.issues=run.steps.flatMap(s=>s.issues.map(f=>s.stage+'/'+f))
  if(run.issues.length)console.log(name,run.issues.slice(0,14).join(' '))
  report.samples.push(run)
 }
 console.log('FRAME',w,h,dpr,report.samples.length)
 fs.writeFileSync(path.join(root,'progress.json'),JSON.stringify(report))
}
report.simulated=await page.evaluate(()=>({calls:[...new Set(window.calls)],unimplemented:[...new Set(window.unimplemented)],unexpectedTask:!!window.forbidden,changes:window.writes.length}))
}finally{
 const steps=report.samples.flatMap(s=>s.steps)
 report.summary={frames:report.samples.length,passedFrames:report.samples.filter(s=>!s.issues.length).length,steps:steps.length,passedSteps:steps.filter(s=>!s.issues.length).length,assertions:steps.reduce((s,t)=>s+Object.keys(t.checks).length,0),screens:steps.filter(s=>s.image).length,byIssue:steps.flatMap(t=>t.issues.map(iss=>t.stage+'/'+iss)).reduce((m,iss)=>{m[iss]=(m[iss]??0)+1;return m},{}),errors:report.errors.length,warnings:report.warnings.length,network:report.network.length}
 fs.writeFileSync(path.join(root,'app-pickers.json'),JSON.stringify(report,null,2))
 fs.writeFileSync(path.join(root,'app-pickers-summary.json'),JSON.stringify({root:report.root,browser:report.browser,method:report.method,...report.summary,simulated:report.simulated},null,2))
 console.log(JSON.stringify(report.summary))
 await browser.close()
}
}
run().catch(e=>{console.error(e);process.exitCode=1})
