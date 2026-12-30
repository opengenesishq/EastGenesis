'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const local=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const cwd=process.cwd()
const args=process.argv.slice(2)
const label=args.find(x=>!x.startsWith('--'))||('run-'+Date.now())
const lightRun=args.includes('--pilot'), built=args.includes('--built')
assert.match(label,/^[a-z0-9_][a-z0-9_-]+$/i)
const out=path.join(__dirname,label)
fs.mkdirSync(out)
const tmp=fs.mkdtempSync(path.join(process.env.TEMP,'eg-offline-input-'))
Object.assign(process.env,{TEMP:tmp,TMP:tmp,PUPPETEER_TMP_DIR:tmp})
const read=f=>fs.readFileSync(f,'utf8')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const report={label,built,lightRun,entry:'AppListView → WorkbenchRoot → WelcomeView / ChatView + Composer',hashes:{},errors:[],warnings:[],blockedNetwork:[],attempts:[],reads:{},samples:[],screens:[]}
const save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')
const JS=path.join(__dirname,'fixture.tsx')
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function execute(){
 for(const file of [JS,__filename])report.hashes[path.basename(file)]=hash(file)
 const bundle=await local('esbuild').build({
  write:false,metafile:true,stdin:{loader:'tsx',resolveDir:cwd,contents:read(JS).replace("taskStrategy:'execute',providerId:'mock',model:'demo'","taskStrategy:'execute',providerId:'mock',model:'auto'")},
  plugins:[{name:'isolation',setup(build){
   build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}))
   build.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class NoWorker { constructor(){throw Error('unexpected worker')} }"}))
   build.onResolve({filter:/^\.\/experience\/welcome-personal-task$/},args=>args.importer.endsWith('WelcomeView.tsx')?{path:args.path,namespace:'sealed'}:undefined)
   build.onLoad({filter:/.*/,namespace:'sealed'},()=>({contents:"export const startWelcomeTask=(...args)=>window.blockStartWelcome(...args)"}))
  }}],
  loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},
  bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(tmp,'test.js')})
 const files=Object.keys(bundle.metafile.inputs)
 assert.ok(!files.some(x=>x.startsWith('src/main/')))
 assert.ok(files.some(x=>x.startsWith('sealed:')))
 for(const file of files.filter(x=>x.startsWith('src/')))report.hashes[file]=hash(file)
 const css=[]
 if(built){
  const dir='out/renderer/assets/'
  for (const id of ['index','App','WorkbenchRoot']){
   const names=fs.readdirSync(dir).filter(x=>x.startsWith(id+'-')&&x.endsWith('.css'))
   assert.equal(names.length,1,id)
   const file=dir+names[0]
   report.hashes[file]=hash(file);css.push(read(file))
  }
 }else css.push(bundle.outputFiles.find(f=>f.path.endsWith('.css')).text)
 const browser=await local('puppeteer-core').launch({headless:true,userDataDir:path.join(tmp,'profile'),
  executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage()
  report.browser=await browser.version()
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>{report.errors.push(String(e.stack||e).slice(0,700));console.error('pageerror',String(e).slice(0,180))})
  page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type())){report.warnings.push(msg.text().slice(0,360));console.error(msg.text().slice(0,200))}})
  await page.setOfflineMode(true)
  const shell=path.join(tmp,"offline.html")
  fs.writeFileSync(shell,'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body><div id=root></div></body></html>')
  const localUrl=require("node:url").pathToFileURL(shell).href
  await page.setRequestInterception(true)
  page.on('request',r=>{if(r.url()===localUrl||/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{});else{report.blockedNetwork.push(r.resourceType());r.abort().catch(()=>{})}})
  await page.goto(localUrl)
  await page.evaluate(()=>{for(const name of ['localStorage','sessionStorage']){
    const items=new Map()
    Object.defineProperty(window,name,{value:{get length(){return items.size},key:i=>Array.from(items.keys())[i]??null,getItem:key=>items.get(key)??null,setItem(key,value){items.set(key,String(value))},removeItem:key=>items.delete(key),clear:()=>items.clear()}})
  }})
  for(const style of css)await page.addStyleTag({content:style})
  await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text})
  const cdp=await page.createCDPSession()
  const settle=()=>page.evaluate(async()=>{for(let pass=0;pass<3;pass++){await new Promise(requestAnimationFrame);for(const a of document.getAnimations())if(a.effect.getTiming().iterations!==Infinity)a.finish()}})
  const view=async(width,height)=>{await page.setViewport({width,height,deviceScaleFactor:1});await settle()}
  const combo=async(mod,key)=>{await page.keyboard.down(mod);try{await page.keyboard.press(key)}finally{await page.keyboard.up(mod)}}
  const type=text=>cdp.send('Input.insertText',{text})
  const empty=async()=>{await combo('Control','a');await page.keyboard.press('Backspace')}
  const mount=async cfg=>{
   await page.evaluate(c=>window.probeMount(c),cfg)
   await page.waitForSelector(cfg.surface==='home'?'.welcome-composer-input':'.composer-input',{visible:true})
   await settle()
  }
  const snapshot=async (name,r)=>{
   const file=r.key+'-'+name+'.png'
   await page.screenshot({path:path.join(out,file),captureBeyondViewport:false})
   report.screens.push(file)
  }
  report.fixture='The mock session starts in provider auto mode to match home. No model choices saved.'
  const trigger='.welcome-model-menu > summary,.composer-model-trigger'
  const select='.welcome-model-menu[open] .welcome-model-options,[data-session-model-picker]'
  const readState=()=>page.evaluate(({trigger,select})=>{
   const one=s=>document.querySelector(s)
   const model=one(trigger),a=one('[data-composer-action=send],[data-composer-action=save]'),t=one('.composer-toolbar')
   const input=one('textarea[data-composer-autosize=true]')
   const box=el=>{
    if(!el)return null
    const b=el.getBoundingClientRect(),style=getComputedStyle(el)
    const hit=el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
    return {x:b.x,y:b.y,right:b.right,bottom:b.bottom,w:b.width,h:b.height,hit,overflowX:el.scrollWidth-el.clientWidth,overflowY:el.scrollHeight-el.clientHeight,font:style.font}
   }
   const m=box(model),btn=box(a),rail=box(t),arrow=box(model.querySelector('svg')),label=box(model.querySelector('span')),panel=box(one(select))
   return {model:m,action:btn,toolbar:rail,arrow,label,panel,labelText:model.querySelector('span')?.textContent,
    centerDelta:(m.y+m.h/2)-(btn.y+btn.h/2),buttonGap:btn.x-m.right,rightInset:rail.right-m.right,
    relativeX:m.x-rail.x,relativeY:m.y-rail.y,arrowInset:rail.right-arrow.right,
    expanded:model.tagName==='SUMMARY'?model.parentElement.open:model.getAttribute('aria-expanded')==='true',
    inPanel:!!one(select)?.contains(document.activeElement),focused:model===document.activeElement,focusTag:document.activeElement.tagName.toLowerCase(),focusClass:document.activeElement.className,
    pageOverflow:document.documentElement.scrollWidth-innerWidth,inputLength:input.value.length,scroll:input.scrollTop,draftMatch:window.probeDraftMatches(),
    panelShown:!!(panel&&panel.h>0&&panel.w>0),permissionOpen:!!one('.composer-permission-menu[open]'),contextOpen:!!one('.composer-context-menu[open]')}
  },{trigger,select})
  const check=(s,id,val)=>{s.checks.push({id,pass:!!val});if(!val)s.issues.push(id)}
  const near=(a,b)=>Math.abs(a-b)<=1
  const same=(a,b)=>['x','y','w','h'].every(k=>near(a.model[k],b.model[k]))&&near(a.buttonGap,b.buttonGap)&&near(a.rightInset,b.rightInset)&&near(a.arrowInset,b.arrowInset)
  const look=async(s,step,screen)=>{
   await settle()
   const r=s[step]=await readState()
   check(s,step+'-inline',Math.abs(r.centerDelta)<=1&&r.pageOverflow<=1&&r.model.hit&&r.action.hit)
   check(s,step+'-draft',r.inputLength===s.textLength&&r.draftMatch)
   if(screen)await snapshot(step,s)
   return r
  }
  for(const [w,h,lang,theme,density] of [[1320,820,'zh','light','comfortable'],[1024,680,'en','dark','compact'],[820,620,'en','light','compact'],[720,460,'zh','dark','comfortable'],[360,520,'zh','light','compact'],[360,420,'en','dark','compact']]){
   const rows=[]
   for(const surface of ['home','chat','running']){
    const key=[surface,w,h,lang,theme,density].join('-')
    const cfg={surface,lang,theme,density,id:'models-'+report.samples.length}
    const s={key,cfg,issues:[],checks:[]}
    rows.push(s);report.samples.push(s)
    await view(w,h)
    await mount(cfg)
    const text=Array.from({length:12},(_,i)=>(i+1)+(lang==='zh'?' · 整理活动安排':' · Prepare the reading list')).join('\n')
    await type(text)
    s.textLength=text.length
    await wait(260)
    const init=await look(s,'initial',false)
    await page.click(trigger)
    await page.waitForSelector(select,{visible:true})
    const shown=await look(s,'opened',w===1320||w===360)
    check(s,'opens',shown.panelShown)
    check(s,'trigger-while-open',same(init,shown))
    check(s,'panel-visible',shown.panel.x>=-1&&shown.panel.y>=-1&&shown.panel.right<=w+1&&shown.panel.bottom<=h+1&&shown.panel.overflowX<=1)
    check(s,'expanded-when-open',!init.expanded&&shown.expanded)
    check(s,'model-opener-focus',surface==='home'?shown.focused:shown.inPanel)
    const composing=await page.evaluate(()=>{
     const event=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true,isComposing:true})
     document.activeElement.dispatchEvent(event)
     return {prevented:event.defaultPrevented,isComposing:event.isComposing}
    })
    await settle()
    check(s,'no-escape-during-composition',composing.isComposing&&!composing.prevented&&(await readState()).panelShown)
    await page.keyboard.press('Escape')
    await settle()
    s.escapeClosed=!(await readState()).panelShown
    if(!s.escapeClosed){
     if(surface==='home')await page.click(trigger)
     else{
      const btn='[data-session-model-picker] > button:last-child'
      const name=await page.$eval(btn,x=>x.textContent.trim())
      assert.ok(['收起','Dismiss'].includes(name),name)
      await page.click(btn)
     }
    }
    await page.waitForSelector(select,{hidden:true})
    const closed=await look(s,'closed',w===360)
    check(s,'trigger-after-close',!closed.panelShown&&same(init,closed))
    check(s,'kept-scroll',near(init.scroll,closed.scroll))
    check(s,'escape-restored-opener',s.escapeClosed&&closed.focused&&!closed.expanded)
    // A second click on the same trigger closes without changing the current route.
    await page.click(trigger)
    await page.waitForSelector(select,{visible:true})
    await settle()
    await page.click(trigger)
    await page.waitForSelector(select,{hidden:true})
    const twice=await look(s,'twice',false)
    check(s,'repeat-returns-to-trigger',twice.focused&&!twice.expanded&&same(init,twice))
    if(surface==='home'){
     await page.keyboard.press('ArrowDown')
     await page.waitForSelector(select,{visible:true})
     await settle()
     check(s,'arrow-opens-first-control',(await readState()).inPanel)
     await page.keyboard.press('Escape')
     await page.waitForSelector(select,{hidden:true})
     await settle()
     check(s,'arrow-escape-returns-trigger',(await readState()).focused)
    }else{
     await page.click(trigger)
     await page.waitForSelector(select,{visible:true})
     await settle()
     await page.focus('textarea[data-composer-autosize=true]')
     await settle()
     await page.keyboard.press('Escape')
     await settle()
     const outside=await readState()
     check(s,'outside-escape-keeps-inline-model',outside.panelShown&&outside.focusTag==='textarea')
     const btn='[data-session-model-picker] > button:last-child'
     const name=await page.$eval(btn,x=>x.textContent.trim())
     assert.ok(['收起','Dismiss'].includes(name),name)
     await page.click(btn)
     await page.waitForSelector(select,{hidden:true})
     const dismissed=await look(s,'dismissed',false)
     check(s,'dismiss-restores-trigger',dismissed.focused&&!dismissed.expanded&&same(init,dismissed))
     const menuTrigger='.header-more > button[aria-haspopup=menu]'
     await page.click(menuTrigger)
     await page.waitForSelector('[data-session-routing-open]',{visible:true})
     await page.click('[data-session-routing-open]')
     await page.waitForSelector(select,{visible:true})
     await settle()
     check(s,'header-route-focuses-panel',(await readState()).inPanel)
     await page.keyboard.press('Tab')
     await settle()
     check(s,'tab-inside-panel',(await readState()).inPanel)
     await page.keyboard.press('Escape')
     await page.waitForSelector(select,{hidden:true})
     const fromHeader=await look(s,'from-header',false)
     check(s,'returns-to-more',await page.$eval(menuTrigger,x=>x===document.activeElement))
     check(s,'model-stable-from-header',same(init,fromHeader))
    }
    for(const menu of ['permission','context']){
     const target='.composer-'+menu+'-menu > summary'
     if(surface==='home'||!await page.$(target))continue
     await page.click(target)
     await page.waitForSelector('.composer-'+menu+'-menu[open]')
     const open=await look(s,menu+'-opened',false)
     await page.keyboard.press('Escape')
     await page.waitForSelector('.composer-'+menu+'-menu[open]',{hidden:true})
     const shut=await look(s,menu+'-closed',false)
     check(s,menu+'-stable',same(init,open)&&same(init,shut))
    }
    check(s,'no-writes',await page.evaluate(()=>!window.inputProbe.attempts.length))
    console.log(key,JSON.stringify({x:init.model.x,right:init.rightInset,arrow:init.arrowInset,gap:init.buttonGap,w:init.model.w,move:closed.model.x-init.model.x,shownY:shown.model.y-init.model.y,afterY:closed.model.y-init.model.y,escape:s.escapeClosed,focus:closed.focusTag,issues:s.issues}))
    save()
   }
   const [home,chat]=rows
   for(const step of ['initial','opened','closed']){
    const a=home[step],b=chat[step]
    check(chat,step+'-home-model-match',a.labelText===b.labelText&&near(a.model.w,b.model.w)&&near(a.model.h,b.model.h)&&near(a.rightInset,b.rightInset)&&near(a.arrowInset,b.arrowInset)&&near(a.buttonGap,b.buttonGap)&&near(a.relativeY,b.relativeY))
   }
   if(chat.issues.length)console.log('crossSurface',chat.issues)
  }
  Object.assign(report,await page.evaluate(()=>({attempts:window.inputProbe.attempts,reads:window.inputProbe.reads})))
  const checks=report.samples.flatMap(x=>x.checks)
  report.totals={samples:report.samples.length,checks:checks.length,failed:checks.filter(x=>!x.pass).length,screens:report.screens.length}
  for(const [file,digest] of Object.entries(report.hashes))if(file.includes('/')&&hash(file)!==digest)report.errors.push('Source changed during run '+file)
  console.log(JSON.stringify({totals:report.totals,attempts:report.attempts,reads:report.reads,errors:report.errors.length,warnings:report.warnings.length,network:report.blockedNetwork.length}))
  if(report.totals.failed||report.attempts.length||report.errors.length||report.warnings.length||report.blockedNetwork.length)process.exitCode=1
 }finally{await browser.close()}
}
execute().catch(err=>{report.errors.push(String(err.stack||err));console.error(err);process.exitCode=1}).finally(save)