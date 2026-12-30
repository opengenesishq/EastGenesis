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
import WelcomeView from './src/renderer/src/components/WelcomeView'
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
 const run={id:'run-demo',sessionId:'synthetic-session-id',projectId:'project',workItemId:'work-item',taskId:'t-1',status:'failed',revision:1,attempt:1,taskRunDigest:'mock',createdAt:Date.now(),updatedAt:Date.now()}
 const workItem={id:run.workItemId, projectId:'project',title:'VeryLongRunTitle'.repeat(6),status:'failed',currentRunId:run.id,revision:1}
 const view=first?<FirstLaunch/>:kind==='activity'?<div className="experience-activity"><ActivityCenter active/></div>:kind==='run'?<div style={{overflow:'auto'}}><RunDetailPanel input={{runs:[run],workItems:[workItem]}} route={{kind:'run-detail',runId:'run-demo',section:'run'}} onNavigate={route=>window.navRoute=route} onRecover={id=>window.mockRecovery=id} onOpenDelivery={(p,i)=>window.delivery=[p,i]}/></div>:<WelcomeView/>
 reactRoot.render(<div key={Math.random()} className="app"><div className="caogen-desktop-shell"><main className="main">{view}</main></div></div>)
}
window.start()
`;
const report={errors:[],warnings:[],samples:[],interactions:{}, network:[]}
async function run(){
const built=await esbuild.build({write:false,metafile:true,stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(root,'surfaces.js')})
const sources=['components/composer/desktop-composer.css','components/useAutosizeTextarea.ts','components/WelcomeView.tsx','components/SettingsModal.tsx','components/experience/FirstLaunchProviderOnboarding.tsx','components/welcome-simple.css','components/codex-desktop-shell.css','components/settings/settings-layout.css','components/settings/ProviderList.tsx','design-system/components/Button.tsx','design-system/components/Fields.tsx','styles.css'].map(f=>'src/renderer/src/'+f)
report.sources=sources.map(name=>{const resolved=fs.realpathSync(name);assert.ok(resolved.startsWith(process.cwd()+path.sep)&&Object.keys(built.metafile.inputs).includes(name),name);return {name,sha256:crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')}})
report.root=process.cwd()
report.method='Headless Chrome. Fixed output dimensions divided by 1, 1.25, 1.5 or 2, rounded to integer CSS pixels and paired with the same deviceScaleFactor. This emulates CSS layout and rasterization; no live OS, Electron or Chrome browser zoom settings were changed.'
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
const tick = async()=>{await settle();await page.evaluate(()=>document.fonts.ready.then(()=>true))}
const change = async(...args)=>{await page.evaluate(args=>window.launch(...args),args);await tick()}
const click = async selector=>{await page.click(selector);await tick()}
const PNG=req('pngjs').PNG
report.labelInspect=[];report.method+=' First-launch action clips compare unmodified source output against a temporary overflow:visible applied to label descendants only. Differences count pixels with summed channel delta at least 32.'
const audit=async(name,sel)=>{
 const clip=await page.$eval(sel,el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})
 const measure=()=>page.$$eval(sel+' .eg-btn__label',els=>els.map(el=>{const r=el.getBoundingClientRect();return [el.textContent,r.x,r.y,r.width,r.height,getComputedStyle(el).lineHeight]}))
 const before=await measure()
 await new Promise(r=>setTimeout(r,200));await tick()
 const original=await page.screenshot({clip,path:path.join(img,name+'.png')})
 const rule=await page.addStyleTag({content:sel+' .eg-btn__label {overflow:visible !important}'})
 await tick()
 const after=await measure()
 const expanded=await page.screenshot({clip,path:path.join(img,name+'-visible.png')})
 await rule.evaluate(el=>el.remove())
 await tick()
 const a=PNG.sync.read(Buffer.from(original)),b=PNG.sync.read(Buffer.from(expanded))
 const rows=[]
 let diff=0
 for(let y=0;y<a.height;y++){
   let count=0
   for(let x=0;x<a.width;x++){
    let i=(y*a.width+x)*4
    if(Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2])>=32)count++
   }
   if (count>0){rows.push([y,count]);diff+=count}
 }
 report.labelInspect.push({name,before,after,stable:JSON.stringify(before)===JSON.stringify(after),width:a.width,height:a.height,diff,rows})
 console.log(name,'stable',JSON.stringify(before)===JSON.stringify(after),'changed px',diff,'rows',rows.slice(0,5))
}
for(const [width,height,dpr] of [[1320,860,1],[660,430,2]])for(const [lang,theme]of [['zh','light'],['en','dark'],['zh','dark'],['en','light']]){
 await page.setViewport({width,height,deviceScaleFactor:dpr})
 await change('first',lang,theme)
 const category=width+'-'+lang+'-'+theme
 await audit(category+'-first','.first-launch-onboarding-actions')
 await click('.first-launch-onboarding-cta')
 await audit(category+'-setup','.provider-editor-actions')
}
}finally{await browser.close();fs.writeFileSync(path.join(root,'line-box.json'),JSON.stringify(report,null,2))}
}
run().catch(e=>{console.error(e);process.exitCode=1})
