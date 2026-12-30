'use strict'
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const project=path.resolve(__dirname,'../../..'), lib=require('node:module').createRequire(path.join(project,'package.json'))
const fixture='test-results/desktop-button-repair-20261228/close/fixture.tsx'
const label=process.argv[2]||'final'
assert(/^[a-zA-Z0-9_-]+$/.test(label))
const dir=path.join(__dirname,label)
fs.mkdirSync(dir)
const file=x=>path.join(dir,x)
const digest=x=>crypto.createHash('sha256').update(fs.readFileSync(path.join(project,x))).digest('hex')
const report={app:'EastGenesis',date:new Date().toISOString(),fixture,fixtureSHA256:digest(fixture),runs:[],requests:[],errors:[],warnings:[]}
const save=()=>fs.writeFileSync(file('measurements.json'),JSON.stringify(report,null,2)+'\n')
async function main(){
 const contents=fs.readFileSync(path.join(project,fixture),'utf8')
 .replace("updateSettings:async()=>{throw Error('Do not save any settings')}","updateSettings:async patch=>useStore.setState(s=>({settings:{...s.settings,...patch}}))")
 .replace('history:[\'A\',\'B\'].map(entry)','history:[{...entry("A"),archived:true},entry("B")]')
 .replace("title:'示例任务 '+id","title:'长期计划核对 — Review all decisions before the next project meeting · 末尾序号 '+id")
 .replace("if(name==='listBrowserTabs')",`if(name==='setBrowserContextVisible')return;
  if(name==='closeBrowserTab'){
   if(args[0].tabId!=='local-1'||args[0].contextId!=='sample')throw Error('Unexpected tab')
   return {contextId:'sample',contextEpoch:'sample',revision:2,tabs:[]}
  }
  if(name==='listBrowserTabs')`)
 .replace("top:120px;left:370px;width:450px","top:150px;left:8px;width:min(calc(100vw - 16px),450px)")
 const built=await lib('esbuild').build({
  absWorkingDir:project,stdin:{loader:'tsx',contents,resolveDir:project},bundle:true,jsx:'automatic',platform:'browser',write:false,metafile:true,
  loader:{'.png':'dataurl','.jpg':'dataurl','.webp':'dataurl','.svg':'dataurl','.ttf':'dataurl','.woff2':'dataurl','.gif':'dataurl'},
  define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:file('memory.js'),
  plugins:[{name:'unopened-worker',setup(ctx){ctx.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));ctx.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class Unopened {constructor(){throw Error('unexpected worker')}}" }))}}]
 })
 const sources=Object.keys(built.metafile.inputs).filter(p=>p.startsWith('src/')&&fs.existsSync(path.join(project,p))).sort().map(p=>[p,digest(p)])
 report.sourceSHA256=crypto.createHash('sha256').update(JSON.stringify(sources)).digest('hex')
 fs.writeFileSync(file('sources.json'),JSON.stringify(Object.fromEntries(sources),null,2))
 const shell=file('surface.html')
 fs.writeFileSync(shell,'<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data:; script-src \'unsafe-inline\'; connect-src \'none\'"></head><body><div id="root"></div></body></html>')
 const browser=await lib('puppeteer-core').launch({channel:'chrome',headless:true,pipe:true,args:['--disable-background-networking','--disable-extensions','--no-first-run','--disable-default-apps','--disable-sync','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  report.browser=await browser.version()
  for(const [theme,density,touch,language] of [
    ['light','comfortable',true,'zh'],['dark','compact',true,'en'],
    ['light','compact',false,'en'],['dark','comfortable',false,'zh']
  ]){
   const key=[theme,density,touch?'touch':'mouse'].join('-'),run={key,language,rows:[],actions:[]}
   report.runs.push(run)
   const context=await browser.createBrowserContext()
   const page=await context.newPage()
   page.setDefaultTimeout(6000)
   page.on('pageerror',e=>{report.errors.push(e.message.split('\n')[0].slice(0,130));console.log('error',e.message.slice(0,140))})
   page.on('console',m=>{if(['error','warning'].includes(m.type()))report.warnings.push(m.text().split('\n')[0].slice(0,130))})
   await page.setOfflineMode(true)
   await page.setRequestInterception(true)
   page.on('request',r=>{if(/^(file:|data:|blob:|about:)/.test(r.url()))return r.continue();report.requests.push(r.resourceType());return r.abort()})
   await page.setViewport({width:1320,height:840,hasTouch:touch,deviceScaleFactor:1})
   await page.goto(pathToFileURL(shell).href)
   await page.addStyleTag({content:built.outputFiles.find(o=>o.path.endsWith('.css')).text})
   await page.addScriptTag({content:built.outputFiles.find(o=>o.path.endsWith('.js')).text})
   const tick=async()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
   const wait=async s=>{await page.waitForSelector(s,{visible:true});await tick()}
   await wait('.caogen-desktop-shell')
   await page.evaluate((t,d,l)=>window.launch(false,l,t,d),theme,density,language)
   await wait('.sidebar-collapse-toggle');await new Promise(r=>setTimeout(r,420))
   await page.evaluate((theme,density)=>Object.assign(document.documentElement.dataset,{theme,density}),theme,density)
   await tick()
   run.coarse=await page.evaluate(()=>matchMedia('(pointer: coarse)').matches)
   const side='.sidebar-collapse-toggle',more='.header-more > button',smore='[data-session-id="D"] .session-card-more',right='[data-workbench-side-toggle]',bottom='[data-workbench-dock-toggle]'

   assert.equal(run.coarse,touch)
   const draft='草稿'+'本地核对'.repeat(105)
   await wait('.composer-input')
   assert.equal(await page.$eval('.composer-input',e=>e.value.length),0)
   await page.focus('.composer-input')
   await page.keyboard.sendCharacter(draft)
   await tick()
   assert.equal(draft.length,422)
   const hidden=selector=>page.waitForSelector(selector,{hidden:true})
   const isFocused=selector=>page.evaluate(s=>document.activeElement.matches(s),selector)
   const activate=selector=>touch?page.tap(selector):page.click(selector)
   const dimensions=touch?44:28
   for(const width of [320,344,360,600,760,900,1320]){
    const state={width,samples:[]}
    run.rows.push(state)
    const shot=stage=>page.screenshot({path:file(key+'-'+width+'-'+stage+'.png'),captureBeyondViewport:false})
    const hit=async(name,selector,point='center')=>{
     await wait(selector)
     if(!touch)await page.hover(selector)
     const row=await page.$eval(selector,(e,{name,point})=>{
      for(const node of [e,e.querySelector('svg')]){
       void getComputedStyle(node).color
       for(const a of node.getAnimations())if(a instanceof CSSTransition)a.finish()
      }
      const r=e.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2
      const x=point==='left'?r.left+1:point==='right'?r.right-1:cx
      const y=point==='top'?r.top+1:point==='bottom'?r.bottom-1:cy
      const inside=(x,y)=>e.contains(document.elementFromPoint(x,y))
      const axes=[Array.from({length:r.width},(_,i)=>inside(Math.ceil(r.x)+i,cy)).filter(Boolean).length,
        Array.from({length:r.height},(_,i)=>inside(cx,Math.ceil(r.y)+i)).filter(Boolean).length]
      const overlaps=[]
      const host=e.closest('.desktop-view-header,.session-card,.conversation-find-controls,.eg-dialog__head,.browser-tabs-strip,.wb-panel-head')
      for(const sibling of host.querySelectorAll('button,input,select,.chat-heading,.wb-panel-heading,.eg-dialog__title')){
       if(sibling===e||sibling.contains(e)||!sibling.getClientRects().length)continue
       const b=sibling.getBoundingClientRect()
       const area=Math.max(0,Math.min(b.right,r.right)-Math.max(b.left,r.left))*Math.max(0,Math.min(b.bottom,r.bottom)-Math.max(b.top,r.top))
       if(area>.5)overlaps.push({sibling:sibling.className,area})
      }
      const glyph=e.querySelector('svg'),g=getComputedStyle(glyph),s=getComputedStyle(e)
      window.pressLog=[]
      for(const type of ['pointerdown','touchstart','pointerup','click']){
       document.addEventListener(type,event=>{
        const p=event.touches?.[0]||event
        window.pressLog.push({type,trusted:event.isTrusted,same:e.contains(event.target),x:p.clientX,y:p.clientY})
       },{once:true,capture:true})
      }
      return {name,point,x,y,box:[r.x,r.y,r.width,r.height],axes,hit:inside(x,y),overlaps,
       label:e.getAttribute('aria-label'),opacity:s.opacity,radius:s.borderRadius,
       icon:glyph.getAttribute('class'),svg:[g.width,g.height,g.strokeWidth]}
     },{name,point})
     state.samples.push(row)
     const expected=name==='terminal'&&!touch?(density==='compact'?28:32):dimensions
     assert.deepEqual(row.box.slice(2),[expected,expected],name)
     assert.deepEqual(row.axes,[expected,expected],name)
     assert.deepEqual(row.overlaps,[],name)
     assert(row.hit&&row.label&&row.opacity==='1'&&row.radius==='8px',name)
     const size=name.startsWith('close-')?'15px':'16px'
     assert.deepEqual(row.svg,[size,size,name==='terminal'?'1.8px':'2px'],name)
     if(touch)await page.touchscreen.tap(row.x,row.y)
     else await page.mouse.click(row.x,row.y)
     await tick()
     row.events=await page.evaluate(()=>window.pressLog)
     assert.deepEqual(row.events.map(e=>e.type),touch?['pointerdown','touchstart','pointerup','click']:['pointerdown','pointerup','click'],name)
     assert(row.events.every(e=>e.trusted&&e.same),name+' / '+point)
    }
    const menu=async(name,selector,popup,edge)=>{
     await hit(name,selector,edge)
     await wait(popup)
     assert(await page.$eval(popup,e=>e.contains(document.activeElement)),name+' focus')
     assert(await page.$eval(selector,e=>e.getAttribute('aria-expanded')==='true'),name+' opened')
     await page.keyboard.press('Escape')
     await hidden(popup);await tick()
     assert(await isFocused(selector),name+' returned')
    }
    try{
     await page.setViewport({width,height:840,hasTouch:touch,deviceScaleFactor:1})
     await tick();await tick()
     assert.equal(await page.$eval('.composer-input',e=>e.value),draft)
     if(width<900){await activate('.desktop-open-sidebar');await wait('.desktop-sidebar-drawer .sidebar-collapse-toggle')}
     await menu('more-sidebar',smore,'.ctx-menu','left')
     if(width<900){
      assert(await page.$('.desktop-open-sidebar[aria-expanded=true]'),'Esc closes only the menu')
      await activate(side);await wait('.desktop-open-sidebar[aria-expanded=false]')
     }
     await menu('more-header',more,'.header-more-menu','right')
     const title=await page.$eval('.chat-title',e=>e.title)
     await activate('.chat-title');await wait('.chat-full-title')
     await page.evaluate(()=>Promise.allSettled(document.querySelector('.eg-dialog').getAnimations().map(a=>a.finished)))
     assert(await page.$eval('.chat-full-title',(e,t)=>e.textContent===t&&e.scrollWidth<=e.clientWidth+1,title))
     await hit('close-dialog','.eg-dialog__close','bottom')
     await hidden('.chat-full-title')
     assert(await isFocused('.chat-title'))
     await activate(more);await wait('.header-more-menu')
     await activate('[data-header-action="find-conversation"]');await wait('.conversation-find-controls')
     if([320,1320].includes(width))await shot('find')
     await hit('close-find','.conversation-find-controls button:last-child','left')
     await hidden('.conversation-find-controls')
     assert(await isFocused(more))
     await page.evaluate(()=>window.showExtra('tabs'));await wait('.browser-tab-close')
     await hit('close-tab','.browser-tab-close','left')
     await hidden('.browser-tab-close')
     state.tabFocus=await page.evaluate(()=>window.describe(document.activeElement))
     assert(await isFocused('.browser-tab-add'))
     await page.evaluate(()=>window.showExtra(''));await tick()
     await page.evaluate(()=>window.plans());await wait('.routine-panel .eg-btn:has(.lucide-x)')
     if([320,1320].includes(width))await shot('panel')
     await hit('close-panel','.routine-panel .eg-btn:has(.lucide-x)','top')
     await wait(right+'[aria-expanded=false]')
     assert(await isFocused(right))
     const dock='.terminal-panel .panel-toggle'
     for(const point of touch?['top','bottom','center']:['top']){
      await activate(bottom);await wait(dock)
      if(point==='top'){
       const divider='.workbench-dock-gutter'
       const grip=await page.$eval(divider,e=>{
        const b=e.getBoundingClientRect()
        return {x:b.x+b.width/2,y:b.y,start:Number(e.getAttribute('aria-valuenow')),max:Number(e.getAttribute('aria-valuemax'))}
       })
       const dy=grip.start+20>grip.max?20:-20
       if(touch){
        await page.touchscreen.touchStart(grip.x,grip.y)
        await page.touchscreen.touchMove(grip.x,grip.y+dy)
        await page.touchscreen.touchEnd()
       }else{
        await page.mouse.move(grip.x,grip.y);await page.mouse.down()
        await page.mouse.move(grip.x,grip.y+dy,{steps:3});await page.mouse.up()
       }
       await tick()
       const end=await page.$eval(divider,e=>Number(e.getAttribute('aria-valuenow')))
       state.drag={...grip,dy,end}
       assert.equal(end,grip.start-dy,'terminal divider drag')
       state.docked=await page.evaluate(()=>{
        const box=s=>document.querySelector(s).getBoundingClientRect()
        const input=document.querySelector('.composer-input')
        return {draft:input.value.length,inputHeight:input.clientHeight,chat:box('.chat-scroll').height,
         gap:box('.workbench-dock-gutter').top-box('.composer-surface').bottom}
       })
       assert.equal(state.docked.draft,422)
       assert(state.docked.chat>=72&&state.docked.gap>=0,'readable conversation and clear divider')
       if([320,344,1320].includes(width))await shot('docked')
      }
      await hit('terminal',dock,point)
      await wait(bottom+'[aria-expanded=false]')
     }
     state.draftIntact=await page.$eval('.composer-input',(e,s)=>e.value===s,draft)
     state.noSelection=await page.evaluate(()=>window.log.select.length===0)
     assert(state.draftIntact&&state.noSelection)
     state.passed=true
     console.log(key,width,'passed',state.samples.length)
    }catch(error){
     state.error=error.message
     await shot('failed')
     throw error
    }finally{save()}
   }
   run.audit=await page.evaluate(()=>({unexpected:window.unexpected,ipc:[...new Set(window.bridge)],dock:window.mockDock,
    closedTabs:window.bridge.filter(x=>x==='closeBrowserTab').length,theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density}))
   assert.equal(run.audit.closedTabs,run.rows.length)
   assert.deepEqual(run.audit.unexpected,[])
   assert.equal(run.audit.dock.commands,0)
   assert.equal(run.audit.dock.stop,0)
   assert.equal(run.audit.theme,theme)
   assert.equal(run.audit.density,density)
   await context.close()
  }
  for(const issues of [report.errors,report.warnings,report.requests])assert.deepEqual(issues,[])
  report.passed=true
 }finally{await browser.close();save()}
}
main().catch(error=>{console.error(error);process.exitCode=1})

