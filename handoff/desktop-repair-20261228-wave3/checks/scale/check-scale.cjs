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
const assess = stage => {
 const q=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s))
 const rect=el=>el?.getBoundingClientRect()
 const present=el=>!!el&&el.offsetWidth>0&&el.offsetHeight>0
 const inside=el=>present(el)&&rect(el).top>=-1&&rect(el).left>=-1&&rect(el).right<=innerWidth+1&&rect(el).bottom<=innerHeight+1
 const visible=s=>inside(q(s))
 const accessible=s=>{const el=q(s); if(!inside(el))return false; const r=rect(el), center=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return el.contains(center)}
 const widthOk=s=>{const el=q(s);return present(el)&&el.scrollWidth<=el.clientWidth+1&&rect(el).right<=innerWidth+1&&rect(el).left>=-1}
 const fits=s=>{const els=all(s);return els.length>0&&els.every(el=>inside(el)&&el.scrollWidth<=el.clientWidth+1)}
 const labelLineBox=all('.first-launch-onboarding-actions .eg-btn__label,.provider-editor-actions .eg-btn__label').map(el=>[el.textContent,el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight]);const checks={documentFits:document.documentElement.scrollWidth<=innerWidth+1,rootFits:widthOk('#root')}
 const bounds={}
 function inspect(sel){for(const s of sel){const el=q(s);if(!el)continue;const r=rect(el);bounds[s]=[r.x,r.y,r.width,r.height,el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight].map(x=>Math.round(x*10)/10)}}
 if(stage==='home'){
  Object.assign(checks,{composer:widthOk('.welcome-composer'),titleVisible:visible('.welcome-ask'),input:accessible('.welcome-composer-input'),modelControl:accessible('.welcome-model-menu > summary'),settings:accessible('.welcome-advanced-trigger'),oneArrow:getComputedStyle(q('.welcome-model-menu > summary')).listStyleType==='none'&&all('.welcome-model-menu > summary svg').length===1})
  inspect(['.welcome-ask','.welcome-composer','.welcome-composer-input','.welcome-model-menu > summary','.welcome-composer-bar'])
 }else if(stage==='picker'){
  Object.assign(checks,{disclosure:q('.welcome-model-menu').open,providerFocus:document.activeElement===q('.welcome-provider-select'),menuFits:widthOk('.welcome-model-options'),menuVisible:visible('.welcome-model-options'),provider:accessible('.welcome-provider-select'),choices:all('[data-welcome-scope]').length===3})
  inspect(['.welcome-model-options','.welcome-provider-select','[data-welcome-scope=fixed]'])
 }else if(stage==='first'){
  Object.assign(checks,{fullDialog:widthOk('.first-launch-onboarding'),center:widthOk('.first-launch-onboarding-center'),primaryVisible:accessible('.first-launch-onboarding-cta'),skipVisible:accessible('.first-launch-onboarding-skip'),labelsFitWidth:fits('.first-launch-onboarding-actions .eg-btn__label'),focus:document.activeElement===q('.first-launch-onboarding-cta')})
  inspect(['.first-launch-onboarding-center','.first-launch-onboarding-cta','.first-launch-onboarding-skip','.first-launch-onboarding-footer'])
 }else if(stage==='setup'){
  Object.assign(checks,{dialog:widthOk('.first-launch-onboarding-setup'),body:widthOk('.provider-quick-setup'),setupFocus:q('.first-launch-onboarding-setup').contains(document.activeElement),back:accessible('.first-launch-onboarding-setup .provider-editor-back'),advanced:accessible('[data-provider-quick-action=advanced]'),connect:visible('[data-provider-quick-action=save]'),labelsFitWidth:fits('.provider-editor-actions .eg-btn__label')})
  inspect(['.first-launch-onboarding-setup','.provider-quick-setup','.provider-editor-actions','[data-provider-quick-action=advanced]','[data-provider-quick-action=save]'])
 }else if(stage==='directory'){
  Object.assign(checks,{tabs:all('[data-settings-tab]').length===21,directory:widthOk('.settings-tabs'),search:accessible('.settings-search-input'),layout:present(q('.settings-pane'))===(innerWidth>=780)})
  inspect(['.settings-tabs','.settings-pane','.settings-search-input'])
 }else if(stage==='providers'){
  const row=q('.provider-list .provider-row')
  Object.assign(checks,{pane:widthOk('.settings-pane'),content:widthOk('.settings-pane-content'),row:widthOk('.provider-list .provider-row'),actions:all('.provider-list .provider-row:first-child .provider-row-actions button').length===3&&all('.provider-list .provider-row:first-child .provider-row-actions button').every(el=>rect(el).right<=innerWidth+1),names:row.querySelector('.provider-name').title===window.longName,layout:present(q('.settings-tabs'))===(innerWidth>=780),back:innerWidth>=780||accessible('.settings-directory-back')})
  inspect(['.settings-pane','.settings-pane-content','.provider-list .provider-row','.provider-row-actions'])
 }else if(stage==='permissions'){
  Object.assign(checks,{pane:widthOk('.settings-pane'),content:widthOk('.settings-pane-content'),error:visible('.settings-save-error'),save:accessible('.settings-page-actions .btn-primary'),cancel:accessible('.settings-page-actions .btn-ghost'),errorFocus:document.activeElement===q('[data-rule-missing-selector] .permission-rule-targets input'),focusVisible:accessible('[data-rule-missing-selector] .permission-rule-targets input'),blocked:window.writes.length===0&&window.closedSettings===0})
  inspect(['.settings-page-actions','.settings-save-error','.settings-page-actions .btn-primary','[data-rule-missing-selector] .permission-rule-targets input'])
 }
 return {checks,bounds,labelLineBox,observed:[innerWidth,innerHeight,devicePixelRatio]}
}
const capture = async (info,stage,extra={})=>{
 const record={...info,stage,...await page.evaluate(assess,stage)}
 Object.assign(record.checks,extra)
 record.checks.measuredViewport=record.observed.every((n,i)=>n===[info.width,info.height,info.dpr][i])
 const issues=()=>Object.entries(record.checks).filter(([k,v])=>v!==true).map(([k])=>k)
 const take=issues().length>0||(info.physical[0]===1320&&((info.language==='zh'&&info.theme==='light')||(info.language==='en'&&info.theme==='dark'))&&['home','picker','first','setup','providers','permissions'].includes(stage))||(info.physical[0]===1920&&stage==='home'&&info.language==='en'&&info.theme==='light')
 if(take){
  const filename=info.name+'-'+stage+'.png'
  const bytes=Buffer.from(await page.screenshot({path:path.join(img,filename)}))
  record.png='screens/'+filename
  record.output=[bytes.readUInt32BE(16),bytes.readUInt32BE(20)]
  record.checks.outputSize=record.output.every((v,i)=>Math.abs(v-info.physical[i])<=1)
 }
 record.failed=issues()
 report.samples.push(record)
 if(record.failed.length)console.log('FAIL',info.name,stage,record.failed.join(','))
}
for(const physical of [[1320,860],[1920,1080]])for(const dpr of [2,1.5,1.25,1]){
 const [width,height]=physical.map(v=>Math.round(v/dpr))
 await page.setViewport({width,height,deviceScaleFactor:dpr})
 for(const [language,theme] of [['zh','light'],['en','dark'],['zh','dark'],['en','light']]){
  const name=[physical.join('x'),dpr*100,language,theme].join('-')
  const info={name,physical,dpr,width,height,language,theme}
  try{
    await change('home',language,theme)
    await capture(info,'home')
    await page.focus('.welcome-model-menu summary');await page.keyboard.press('ArrowDown');await tick()
    await capture(info,'picker')
    await page.keyboard.press('Escape');await tick()
    const pickerEscape=await page.evaluate(()=>!document.querySelector('.welcome-model-menu').open&&document.activeElement===document.querySelector('.welcome-model-menu summary'))
    await change('first',language,theme)
    await capture(info,'first',{pickerEscape})
    await click('.first-launch-onboarding-cta')
    await capture(info,'setup')
    await page.keyboard.press('Escape');await tick()
    const setupEscape=await page.evaluate(()=>!!document.querySelector('.first-launch-onboarding-cta')&&document.activeElement===document.querySelector('.first-launch-onboarding-cta'))
    await mount(language,theme,'general')
    await capture(info,'directory',{setupEscape})
    await click('[data-settings-tab=providers]')
    await capture(info,'providers')
    if(width<780)await click('.settings-directory-back')
    await click('[data-settings-tab=permissions]')
    await click('.permission-rule-section .settings-section-head button')
    await click('.settings-page-actions .btn-primary')
    await capture(info,'permissions')
  }catch(e){report.errors.push(name+' '+String(e));console.error('ERROR',name,String(e))}
 }
 console.log('FRAME',physical.join('x'),dpr,width,height,report.samples.length)
 fs.writeFileSync(path.join(root,'progress.json'),JSON.stringify(report))
}
report.simulated=await page.evaluate(()=>({calls:[...new Set(window.calls)],unimplemented:[...new Set(window.unimplemented)],unexpectedTask:!!window.forbidden,changes:window.writes.length}))
} finally {
 const counts=report.samples.reduce((m,s)=>{m[s.stage]??={passed:0,total:0};m[s.stage].total++;if(!s.failed.length)m[s.stage].passed++;return m},{})
 report.summary={count:report.samples.length,pass:report.samples.filter(s=>!s.failed.length).length,assertions:report.samples.reduce((n,s)=>n+Object.keys(s.checks).length,0),failures:report.samples.flatMap(s=>s.failed.map(f=>s.name+' '+s.stage+' '+f)),screenshots:report.samples.filter(s=>s.png).length,byStage:counts,errors:report.errors.length,warnings:report.warnings.length,network:report.network}
 fs.writeFileSync(path.join(root,'scale-report.json'),JSON.stringify(report,null,2))
 fs.writeFileSync(path.join(root,'scale-summary.json'),JSON.stringify({root:report.root,browser:report.browser,method:report.method,...report.summary,simulated:report.simulated},null,2))
 console.log(JSON.stringify(report.summary).slice(0,2500))
 await browser.close()
}
}
run().catch(e=>{console.error(e);process.exitCode=1})
