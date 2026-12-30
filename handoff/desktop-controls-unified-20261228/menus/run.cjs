const fs=require('fs'), path=require('path'), assert=require('assert').strict;
const req=require('module').createRequire(path.join(process.cwd(),'package.json'));
const esbuild=req('esbuild'), puppeteer=req('puppeteer-core');
const root=path.resolve(process.argv[2]||path.join(__dirname,'recheck-'+Date.now()));
const baseline=process.argv[3]==='before'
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
window.calls=[];window.selects=[];window.writes=[];window.copied=[]
window.unimplemented=[]
const sid='demo'
const providers=[{id:'mock1',engine:'local',name:'Demo provider',models:['small','alpha-2','very-long-catalog-model-id-'.repeat(6)],ready:true,hasToken:false,authMode:'none'},{id:'mock2',engine:'local',name:'Backup',models:['other'],ready:true,hasToken:false,authMode:'none'}]
window.agentDesk = new Proxy({}, {get(_,name){
 if(typeof name!=='string'||name==='then')return undefined
 if(name==='taskWindowSessionId')return window.surface==='task'?sid:null
 if(name.startsWith('on'))return ()=>()=>{}
 return async(...args)=>{
  window.calls.push(name)
  if(name==='copyDocumentAttachment'){
    window.copied.push(args[1])
    return {ok:true,id:'stub',hash:'sample',path:args[1],name:args[1].split('/').at(-1),bytes:80,mime:'text/plain; charset=utf-8',createdAt:new Date(0).toISOString(),dataClass:'S2'}
  }
  if(name==='suggestFiles')return Array.from({length:21},(_,i)=>'docs/reference/' + 'example-'.repeat(i%3===1?14:1) + 'preview-'+(i+1)+'.md')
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
 return <div className="app"><AppListView activeId={home?null:sid} experienceMode="assistant" hasActive={!home} language={window.lang} showNewSession={home} onExperienceModeChange={NoOp}/></div>
}
window.toggleRun=running=>useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,meta:{...s.sessions.demo.meta,status:running?'running':'idle'}}}}))
window.mountSample=(surface, theme='light',density='comfortable',lang='zh')=>{
 window.lang=lang
 window.selects=[]
 window.surface=surface
 const home=surface==='home'
 const meta={id:sid,title:lang==='zh'?'界面复验':'Review UI menus',status:'idle',taskStrategy:'execute',engine:'local',providerId:'mock1',model:'auto',routingScope:'provider',usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,costUsd:0}
 const session={meta,items:[{id:'u',kind:'user',text:'检查本次结果',checkpointId:'mock',checkpointScope:'chat'},{id:'a',kind:'assistant',blocks:[{type:'text',text:'本次检查已完成。'}]}],streamThinking:'',streamText:'',toolResults:{},runningTools:{},pendingPermissions:[]}
 const settings={...state.settings,language:lang,theme,layout:{...state.settings.layout,chatScale:1,chatDensity:density},defaultProviderId:'mock1'}
 const welcomeDraft={...state.welcomeDraft,computeSelectionSource:'user',routingMode:'provider',providerId:'mock1',text:'草稿内容'}
 useStore.setState({settings,history:[{id:sid,title:meta.title,cwd:'/demo',updatedAt:1}],providers,providersLoaded:true,projectsLoaded:true,projects:[],activeId:home?null:sid,order:home?[]:[sid],sessions:home?{}:{demo:session},showSettings:false,showNewSession:home,hydrated:true,welcomeDraft, init:async()=>{}, selectSession:(id)=>window.selects.push(id),syncSession:async()=>{},updateSettings:async()=>{},startSessionWithPrompt:()=>{throw Error('blocked')},interrupt:()=>{throw Error('blocked')},sendMessage:()=>{window.writes.push('send');throw Error('blocked')}})
 reactRoot.render(<React.Fragment key={Math.random()}>{surface==='task'?<TaskWindowApp sessionId={sid}/>:<Main home={home}/>}</React.Fragment>)
}
`;
const report={errors:[],warnings:[],samples:[],interactions:{}, network:[]}
async function run(){
const built=await esbuild.build({write:false,metafile:true,plugins:[{name:'unopened-worker',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));build.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class NoWorker { constructor(){throw Error('unexpected worker')} }"}))}}],stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(root,'surfaces.js')})
const sources=['components/SessionContextMenu.tsx','components/desktop-action-surfaces.css','components/ChatHeaderIcons.tsx','components/composer/SessionModelPicker.tsx','components/composer/SessionRoutingFields.tsx','components/composer/session-inputs.css','components/composer/session-routing-controls.css','components/disclosure-summary.css','components/workbench/modern-workbench.css','components/AppListView.tsx','components/workbench/WorkbenchRoot.tsx','TaskWindowApp.tsx','task-window.css','components/composer/ComposerAction.tsx','components/composer/ComposerMenu.tsx','components/composer/desktop-composer.css','components/Composer.tsx','components/ChatView.tsx','components/Sidebar.tsx','components/sidebar-navigation.css','components/conversation-layout.css','components/MessageItem.tsx','components/CopyButton.tsx','components/VoiceDraftInput.tsx','components/voice-draft-input.css','components/WelcomeView.tsx','components/welcome-simple.css','components/codex-desktop-shell.css','theme.ts','design-system/design-tokens.css','design-system/components.css','design-system/components/Button.tsx','styles.css','i18n.ts',...(fs.existsSync('src/renderer/src/components/desktop-menus.css')?['components/desktop-menus.css']:[])].map(f=>'src/renderer/src/'+f)
report.sources=sources.map(name=>{const resolved=fs.realpathSync(name);assert.ok(resolved.startsWith(process.cwd()+path.sep)&&Object.keys(built.metafile.inputs).includes(name),name);return {name,sha256:crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')}})
report.window={width:1320,height:800,deviceScaleFactor:1}
report.note='Menus and input suggestions in a synthetic task. All data is local. No tasks are executed or sessions modified.'
report.method='Headless Chrome on specified CSS viewports, mocked local IPC only, native AppListView, WorkbenchRoot and WelcomeView, TaskWindowApp, ChatView, and Composer components. No real updates, browser zoom or OS scale changes. Unopened editor worker imports are inert.'
const browser=await puppeteer.launch({userDataDir:fs.mkdtempSync(path.join(__dirname,'..','chrome-')),executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']});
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

report.checks=[]
const cases=[
 [360,640,'en','dark','compact'],
 [1320,820,'zh','light','comfortable'],
 [360,640,'zh','light','comfortable'],
 [600,720,'en','light','comfortable'],
 [800,460,'zh','dark','compact'],
 [1024,720,'en','dark','comfortable'],
 [1320,820,'en','light','compact'],
 [520,580,'zh','dark','comfortable']
]
const check=(tag,pass,detail)=>{report.checks.push({tag,pass:!!pass,detail});if(!pass&&!baseline)console.log('MISSED',tag,String(JSON.stringify(detail)).slice(0,160))}
const focus=sel=>page.focus(sel)
const active=sel=>page.evaluate(s=>document.activeElement===document.querySelector(s),sel)
const visible=sel=>page.evaluate(s=>{const el=document.querySelector(s);return !!el?.getClientRects().length&&getComputedStyle(el).visibility==='visible'&&!el.closest('details:not([open])')},sel)
const press=async key=>{await page.keyboard.press(key);await settle()}
async function type(value){
 await focus('.composer-input');await page.keyboard.down('Control');await page.keyboard.press('a');await page.keyboard.up('Control')
 await page.keyboard.sendCharacter(value);await settle()
}
async function capture(cfg,key,selector,rowSelector){
 await settle()
 const row=await page.$eval(selector,(e,rowSelector)=>{
  function dims(node){const r=node.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}}
  const rr=dims(e),style=getComputedStyle(e)
  const rows=[...e.querySelectorAll(rowSelector)].filter(item=>item.getClientRects().length>0).map(item=>{
    const s=getComputedStyle(item),sbox=dims(item),svg=item.querySelector('svg')
    return {box:sbox,icon:svg&&dims(svg).w,kind:item.tagName,selected:item.matches('.active,[aria-pressed="true"],[aria-checked="true"],[open]>summary'),cursor:s.cursor,opacity:s.opacity,text:item.innerText.slice(0,78),font:s.fontSize,radius:s.borderRadius,padding:s.padding,bg:s.backgroundColor,fg:s.color,focus:item.matches(':focus-visible'),outline:s.outline,offset:s.outlineOffset,shadow:s.boxShadow,disabled:item.disabled||false,overflow:item.scrollWidth-item.clientWidth,clipped:[...item.querySelectorAll(':scope > span:not(.header-more-check),.eg-btn__label')].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.innerText)}
  })
  const current=e.querySelector('.active'),selected=current&&dims(current)
  return {box:rr,rows,selected,view:[innerWidth,innerHeight],active:document.activeElement?.className,layerTop:document.elementFromPoint(rr.x+rr.w/2,rr.y+10)?.closest('.header-more-menu,.ctx-menu,.slash-popup,.mention-popup,.welcome-model-options,.composer-permission-popover,.composer-context-popover,.session-routing-picker')===e,rootOverflow:document.documentElement.scrollWidth-innerWidth,overflow:e.scrollWidth-e.clientWidth,vertical:e.scrollHeight-e.clientHeight,scrollTop:e.scrollTop,rowHeight:getComputedStyle(e).getPropertyValue('--eg-row-h').trim(),padding:style.padding,radius:style.borderRadius,bg:style.backgroundColor}
 },rowSelector)
 const tag=cfg.name+' '+key
 const f=row.box
 check(tag+' viewport',f.x>=0&&f.y>=0&&f.right<=cfg.width+1&&f.bottom<=cfg.height+1&&row.overflow<=1&&row.rootOverflow<=1&&row.layerTop,{box:f,overflow:row.overflow,page:row.rootOverflow,top:row.layerTop})
 if(!key.startsWith('routing'))check(tag+' frame',row.padding==='4px'&&row.radius==='12px'&&row.bg===(cfg.theme==='light'?'rgb(255, 255, 255)':'rgb(22, 22, 22)'),{padding:row.padding,radius:row.radius,bg:row.bg})
 if(['header','taskHeader','sidebar'].includes(key)){
  check(tag+' icons',row.rows.length>0&&row.rows.every(r=>r.icon===16),row.rows.map(r=>r.icon))
 }
 if(['header','taskHeader'].includes(key)){
  const disabled=row.rows.find(r=>r.disabled)
  check(tag+' disabled',disabled&&disabled.cursor==='not-allowed'&&Number(disabled.opacity)<1,disabled)
 }
 if(['slash','mention','longMention','model','fixed','permissionOpen'].includes(key)){
  const chosen=row.rows.filter(r=>r.selected)
  check(tag+' selected',chosen.length===1&&chosen[0].bg.includes('0.09'),chosen.map(r=>r.bg))
 }
 if(['model','fixed','routing','routingAlternative'].includes(key)){
  const selects=row.rows.filter(r=>r.kind==='SELECT'&&!r.disabled)
  check(tag+' select colors',selects.length>0&&selects.every(r=>r.bg===(cfg.theme==='light'?'rgb(255, 255, 255)':'rgb(16, 16, 20)')&&r.padding==='0px 12px'),selects.map(r=>[r.bg,r.padding]))
 }
 if(!['context','longContext'].includes(key)){
  check(tag+' rows',row.rows.length>0&&row.rows.every(r=>r.font==='13px'&&r.radius==='8px'&&r.box.h>=(cfg.density==='compact'?28:32)&&!r.clipped.length),row.rows.filter(r=>r.font!=='13px'||r.radius!=='8px'||r.box.h<(cfg.density==='compact'?28:32)||r.clipped.length))
 }
 if(['header','taskHeader','sidebar','model','permissions'].includes(key)){
  const focused=row.rows.find(r=>r.focus)
  check(tag+' focus',focused&&/2px solid/.test(focused.outline)&&focused.offset==='-2px'&&focused.shadow==='none',focused)
 }
 if(cfg.image){
  const x=Math.max(0,Math.floor(f.x)-10),y=Math.max(0,Math.floor(f.y)-10)
  const clip={x,y,width:Math.min(cfg.width,Math.ceil(f.right)+10)-x,height:Math.min(cfg.height,Math.ceil(f.bottom)+10)-y}
  const file=cfg.name+'-'+key+'.png'
  await page.screenshot({path:path.join(img,file),clip,captureBeyondViewport:false})
  row.image='screens/'+file
 }
 report.samples.push({cfg,key,...row})
}
async function open(cfg,surface) {
 await page.mouse.move(1,1)
 await page.evaluate((surface,c)=>window.mountSample(surface,c.theme,c.density,c.lang),surface,cfg)
 await page.waitForSelector(surface==='home'?'.welcome-composer-input':'.composer-input',{visible:true,timeout:2400})
 await settle()
 if(surface!=='home')await type(cfg.lang==='zh'?'菜单演示':'Check menus')
 await delay(230)
 await settle()
}
async function header(cfg,key){
 const trigger='.header-more > button',menu='.header-more-menu'
 await focus(trigger);await press('Enter');await press('Tab')
 await capture(cfg,key,menu,'.header-more-item')
 await page.hover('.header-more-item');await delay(188)
 const bg=await page.$eval('.header-more-item',el=>getComputedStyle(el).backgroundColor)
 check(cfg.name+' '+key+' hover',bg.includes('0.05'),bg)
 await page.mouse.move(1,1)
 await press('Escape')
 check(cfg.name+' '+key+' Esc focus',!await visible(menu)&&await active(trigger))
}
let idx=0
for(const [width,height,lang,theme,density]of cases.slice(0,Number(process.argv[4])||cases.length)){
 const cfg={width,height,lang,theme,density,name:[width,height,lang,theme,density].join('-'),image:idx<2}
 idx++
 await page.setViewport({width,height,deviceScaleFactor:1})
 console.log('CHECK',cfg.name)
 await open(cfg,'chat')
 await header(cfg,'header')
 if(width<900){await page.click('.desktop-open-sidebar');await settle()}
 const sid='.session-card-more'
 await focus(sid);await press('Enter');await press('ArrowDown')
 await capture(cfg,'sidebar','.ctx-menu','.ctx-menu-item')
 await press('End')
 check(cfg.name+' ctx End',await active('.ctx-menu-item:last-child'))
 await press('Home');check(cfg.name+' ctx Home',await active('.ctx-menu-item:first-child'))
 await press('ArrowUp');check(cfg.name+' ctx wrap',await active('.ctx-menu-item:last-child'))
 await press('Escape')
 check(cfg.name+' ctx Esc focus',!await visible('.ctx-menu')&&await active(sid)&&await page.evaluate(()=>window.selects.length===0),await page.evaluate(()=>window.selects))
 if(width<900){check(cfg.name+' drawer preserved',await visible('.desktop-sidebar-drawer'));await press('Escape')}
 const permission='.composer-permission-menu > summary'
 await focus(permission);await press('Enter');await press('Tab')
 await capture(cfg,'permissions','.composer-permission-popover','.preparation-permission > summary')
 await press('Enter');await settle()
 await capture(cfg,'permissionOpen','.composer-permission-popover','.preparation-permission > summary')
 await press('Escape')
 check(cfg.name+' permissions Esc focus',!await visible('.composer-permission-popover')&&await active(permission))
 const context='.composer-context-menu > summary'
 await focus(context);await press('Space')
 await capture(cfg,'context','.composer-context-popover','button')
 await press('Escape')
 check(cfg.name+' context Esc focus',!await visible('.composer-context-popover')&&await active(context))
 for(const [prefix,key] of [['/','slash'],['@','mention']]){
  await type(prefix)
  const popup='.'+key+'-popup',item='.'+key+'-item'
  await page.waitForSelector(popup,{visible:true,timeout:1600})
  await capture(cfg,key,popup,item)
  await press('ArrowUp')
  const last=await page.$eval(popup,(el,sel)=>{
   const active=el.querySelector('.active')?.getBoundingClientRect(),r=el.getBoundingClientRect()
   return {last:el.querySelector('.active')===el.querySelector(sel+':last-child'),top:active?.top,bottom:active?.bottom,outerTop:r.top,outerBottom:r.bottom,scroll:el.scrollTop}
  },item)
  check(cfg.name+' '+key+' last visible',last.last&&last.top>=last.outerTop-1&&last.bottom<=last.outerBottom+1,last)
  await press('ArrowDown')
  check(cfg.name+' '+key+' first active',await page.$eval(popup,(e,sel)=>e.querySelector(sel)===e.querySelector('.active'),item))
  await press('Escape');await delay(65)
  check(cfg.name+' '+key+' Esc focus',!await visible(popup)&&await active('.composer-input'),await page.evaluate(s=>({open:!!document.querySelector(s),focus:document.activeElement?.className}),popup))
  if(key==='mention'){
   await press('Shift')
   check(cfg.name+' mention remains dismissed',!await visible(popup)&&await page.$eval('.composer-input',el=>el.value)==='@')
  }
  await type('Plain draft')
 }
 await page.click('.composer-model-trigger');await settle()
 await capture(cfg,'routing','.session-routing-picker','.eg-select')
 await page.select('[data-session-routing-mode]','preferred')
 await settle();await page.click('[data-session-routing-add-alternative]');await settle()
 await page.select('[data-session-routing-provider]','mock1')
 await settle();await page.select('[data-session-routing-model]','very-long-catalog-model-id-'.repeat(6));await settle()
 await delay(235)
 await capture(cfg,'routingAlternative','.session-routing-picker','.eg-select')
 check(cfg.name+' routing alternative',await page.$$eval('.session-routing-alternative',els=>els.length===1)&&await page.$eval('[data-session-routing-model]',el=>el.value==='very-long-catalog-model-id-'.repeat(6)))
 await page.click('.session-routing-picker > button:last-child')
 check(cfg.name+' routing dismiss',!await visible('.session-routing-picker'))
 await type('Long draft\n'.repeat(32))
 await delay(250);await focus(permission);await press('Enter')
 await capture(cfg,'longPermissions','.composer-permission-popover','.preparation-permission > summary')
 await press('Escape');await focus(context);await press('Space')
 await capture(cfg,'longContext','.composer-context-popover','button')
 await press('Escape')
 await type('Long draft\n'.repeat(32)+'@')
 await page.waitForSelector('.mention-popup',{visible:true,timeout:1600})
 await capture(cfg,'longMention','.mention-popup','.mention-item')
 await press('ArrowDown')
 const want=await page.$eval('.mention-item.active',el=>el.innerText)
 const chosen=await page.evaluate(()=>window.copied.length)
 await press(idx%2?'Tab':'Enter')
 const inserted=await page.evaluate(()=>({copied:window.copied.length,selected:window.copied.at(-1),sent:window.writes.length,trigger:document.activeElement?.className}))
 check(cfg.name+' reference inserted',inserted.copied===chosen+1&&inserted.selected===want&&!inserted.sent&&await active('.composer-input')&&!await visible('.mention-popup')&&await page.$eval('.composer-input',(el,path)=>el.value.endsWith('@'+path+' ')&&el.selectionStart===el.value.length,want),inserted)
 if(await visible('.document-attachment-remove'))await page.click('.document-attachment-remove')
 await open(cfg,'task')
 await header(cfg,'taskHeader')
 await open(cfg,'home')
 const welcome='.welcome-model-menu > summary'
 await focus(welcome);await press('ArrowDown');await delay(235)
 await capture(cfg,'model','.welcome-model-options','.welcome-scope-option,.welcome-model-select')
 await page.click('[data-welcome-scope="fixed"]')
 await settle()
 const fixed='.welcome-model-select[data-welcome-routing-control="model"]'
 const values=await page.$$eval(fixed+' option',opts=>opts.map(n=>n.value))
 if(values.length)await page.select(fixed,values.at(-1))
 await delay(235)
 await capture(cfg,'fixed','.welcome-model-options','.welcome-scope-option,.welcome-model-select')
 await press('Escape');check(cfg.name+' model Esc focus',!await visible('.welcome-model-options')&&await active(welcome))
 await press('Enter')
 check(cfg.name+' selection retained',!!values.length&&await page.$eval(fixed,el=>el.value)===values.at(-1))
 const external=await page.evaluate(()=>!document.elementFromPoint(3,innerHeight-4)?.closest('.welcome-model-menu'))
 check(cfg.name+' outside point',external)
 await page.mouse.click(3,height-4);await settle()
 check(cfg.name+' model outside click',!await visible('.welcome-model-options'))
 fs.writeFileSync(path.join(root,'menus.json'),JSON.stringify(report,null,2))
}
report.simulated=await page.evaluate(()=>({calls:[...new Set(window.calls)],unexpected:[...new Set(window.unimplemented)],writes:window.writes,copied:window.copied.length}))
}finally{
 await browser.close()
 report.summary={baseline,cases:report.samples.filter(s=>s.key==='header').length,menus:report.samples.length,checks:report.checks.length,failed:report.checks.filter(c=>!c.pass).length,errors:report.errors.length,warnings:report.warnings.length,network:report.network.length,screens:report.samples.filter(s=>s.image).length}
 report.changedInputs=report.sources.filter(s=>crypto.createHash('sha256').update(fs.readFileSync(s.name)).digest('hex')!==s.sha256).map(s=>s.name)
 fs.writeFileSync(path.join(root,'menus.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify(report.summary))
 if(!baseline&&(report.summary.failed||report.summary.errors||report.summary.warnings||report.summary.network||report.simulated?.unexpected.length||report.simulated?.writes.length))process.exitCode=1
}
}
run().catch(e=>{console.error(e);process.exitCode=1})
