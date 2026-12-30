'use strict'
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const project=path.resolve(__dirname,'../../..'), lib=require('node:module').createRequire(path.join(project,'package.json'))
const fixture='test-results/desktop-button-repair-20261228/close/fixture.tsx'
const label=process.argv[2]||'run'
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
 .replace("if(name==='listBrowserTabs')","if(name==='setBrowserContextVisible')return; if(name==='listBrowserTabs')")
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
  for(const [theme,density,touch] of [['light','comfortable',true],['dark','compact',true],['light','comfortable',false],['dark','compact',false],['light','compact',false],['dark','comfortable',false]]){
   const key=[theme,density,touch?'touch':'mouse'].join('-'),run={key,rows:[],actions:[]}
   report.runs.push(run)
   const page=await browser.newPage()
   page.setDefaultTimeout(3500)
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
   await page.evaluate((t,d)=>window.launch(false,'zh',t,d),theme,density)
   await wait('.sidebar-collapse-toggle');await new Promise(r=>setTimeout(r,420))
   await page.evaluate((theme,density)=>Object.assign(document.documentElement.dataset,{theme,density}),theme,density)
   await tick()
   run.coarse=await page.evaluate(()=>matchMedia('(pointer: coarse)').matches)
   const side='.sidebar-collapse-toggle',more='.header-more > button',smore='[data-session-id="D"] .session-card-more',right='[data-workbench-side-toggle]',bottom='[data-workbench-dock-toggle]',arc='.sidebar-section-toggle:not(.sidebar-see-all)'
   const read=async(sel,full)=>page.$eval(sel,(e,full)=>{
    const i=e.querySelector('svg')
    for(const n of [e,i].filter(Boolean)){void getComputedStyle(n).color;for(const a of n.getAnimations())if(a instanceof CSSTransition)a.finish()}
    const b=e.getBoundingClientRect(),s=getComputedStyle(e),g=i&&getComputedStyle(i),cx=b.x+b.width/2,cy=b.y+b.height/2
    const hit=(x,y)=>e.contains(document.elementFromPoint(x,y)),rules=[]
    let width=0,height=0;const misses=[]
    for(let x=b.x+.5;x<b.right;x++)width+=Number(hit(x,cy))
    for(let y=b.y+.5;y<b.bottom;y++){
      height+=Number(hit(cx,y))
      if(!hit(cx,y)) {
       const el=document.elementFromPoint(cx,y)
       misses.push({y:y-b.y,owner:el?.closest('button')?.className||el?.tagName,ownerTop:el?.closest('button')?.getBoundingClientRect()?.top,controlBottom:b.bottom,integerOwner:document.elementFromPoint(cx,Math.floor(y))?.closest('button')?.className})
      }
    }
    const match=list=>{for(const r of list){
       if(r.selectorText&&e.matches(r.selectorText)){
        const p=['width','height','min-height','border-radius','background','color','opacity','outline','outline-offset','box-shadow','border','padding'].map(k=>[k,r.style.getPropertyValue(k)]).filter(x=>x[1])
        if(p.length)rules.push([r.selectorText,Object.fromEntries(p)])
       }else if(!r.selectorText&&r.cssRules&&(!r.media||matchMedia(r.conditionText).matches))match(r.cssRules)
    }}
    if(full)for(const sh of document.styleSheets)match(sh.cssRules)
    return {misses,box:[b.width,b.height],center:[cx,cy],hit:hit(cx,cy),integerAxes:[Array.from({length:Math.floor(b.width)},(_,i)=>hit(Math.ceil(b.x)+i,cy)).filter(Boolean).length,Array.from({length:Math.floor(b.height)},(_,i)=>hit(cx,Math.ceil(b.y)+i)).filter(Boolean).length],hitAxes:[width,height],opacity:s.opacity,bg:s.backgroundColor,color:s.color,radius:s.borderRadius,border:s.border,
     focused:e===document.activeElement,focusVisible:e.matches(':focus-visible'),outline:s.outline,offset:s.outlineOffset,shadow:s.boxShadow,hover:e.matches(':hover'),
     icon:i?.getAttribute('class'),svg:g&&[g.width,g.height,g.strokeWidth],transform:g?.transform,
     ...(full?{cls:e.className,expanded:e.getAttribute('aria-expanded'),label:e.getAttribute('aria-label')||e.innerText,sidebarActionHeight:s.getPropertyValue('--sidebar-action-height').trim(),rules}:{} )}
   },full)
   const measure=async(name,sel)=>{
    await wait(sel);await page.mouse.move(4,830);await page.evaluate(()=>document.activeElement?.blur?.());await tick()
    const base=await read(sel,true),row={name,sel,base}
    run.rows.push(row)
    const snap=async mode=>{
      if(!['light-comfortable-mouse','dark-compact-mouse','light-comfortable-touch','dark-compact-touch'].includes(key))return
      if(mode==='hover'&&touch)return
      const [cx,cy]=base.center
      let x=Math.floor(cx-30),y=Math.floor(cy-30)
      if(name.startsWith('archive-'))x=Math.floor(cx-base.box[0]/2-3)
      x=Math.min(Math.max(0,x),page.viewport().width-60);y=Math.min(Math.max(0,y),page.viewport().height-60)
      const clip={x,y,width:60,height:60}
      await page.screenshot({path:file(key+'-'+name+'-'+mode+'.png'),clip})
      row[mode].clip=clip
    }
    await page.mouse.move(...base.center);row.hover=await read(sel,false);await snap('hover')
    await page.mouse.move(4,830)
    await page.focus(sel);await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift');await page.keyboard.press('Tab')
    row.focus=await read(sel,false);await snap('focus')
    console.log(key,name,base.box,base.svg,base.hit,base.sidebarActionHeight,row.focus.focusVisible)
    save()
   }
   const trigger=async (name,sel,target)=>{
    const method=density==='compact'?'Enter':'Mouse'
    if(method==='Enter'){await page.focus(sel);await page.keyboard.press('Enter')}else await page.click(sel)
    await wait(target);await tick()
    const expected=name==='close-drawer'?'.desktop-open-sidebar':name==='open-drawer'?'.desktop-sidebar-drawer .sidebar-collapse-toggle':target
    const event=await page.evaluate(s=>({focusReturned:document.activeElement.matches(s),focusActual:document.activeElement.className,focusLabel:document.activeElement.getAttribute('aria-label')}),expected)
    run.actions.push({name,method,expected,...event})
   }
   const shot=async n=>page.screenshot({path:file(key+'-'+n+'.png')})
   await measure('side-collapse',side)
   if(touch){
    const rule='@media (pointer: coarse) { .sidebar.sidebar-navigation button.sidebar-collapse-toggle.panel-toggle {width:var(--sidebar-action-height);height:var(--sidebar-action-height)} }'
    const test=await page.addStyleTag({content:rule})
    await tick();const patched=await read(side,false)
    await test.evaluate(t=>t.remove());await tick();const restored=await read(side,false)
    run.experiment={rule,patched,restored}
   }
   const menu=async(name,sel,popup)=>{
    await measure(name,sel)
    await page.focus(sel);await page.keyboard.press('Enter');await wait(popup)
    const opened=await page.$eval(sel,e=>e.getAttribute('aria-expanded')==='true')
    const entered=await page.$eval(popup,e=>e.contains(document.activeElement))
    await page.keyboard.press('Escape');await page.waitForSelector(popup,{hidden:true});await tick()
    const ok=await page.$eval(sel,e=>e===document.activeElement)
    run.actions.push({name,method:'Enter/Escape',opened,entered,focusReturned:ok})
   }
   await menu('more-sidebar',smore,'.ctx-menu')
   await menu('more-header',more,'.header-more-menu')
   await measure('open-right',right)
   await measure('open-bottom',bottom)
   await shot('header')
   await measure('archive-open',arc)
   await trigger('open-archive',arc,arc+'[aria-expanded="true"]')
   await measure('archive-close',arc)
   await trigger('close-archive',arc,arc+'[aria-expanded="false"]')
   await trigger('collapse-sidebar',side,side+'[aria-expanded="false"]')
   await measure('side-expand',side)
   await trigger('expand-sidebar',side,side+'[aria-expanded="true"]')
   await trigger('expand-right',right,right+'[aria-expanded="true"]')
   await measure('close-right',right)
   const rc='.workbench-panel-close.panel-toggle'
   await measure('right-internal',rc)
   await trigger('collapse-right',rc,right+'[aria-expanded="false"]')
   await trigger('expand-bottom',bottom,bottom+'[aria-expanded="true"]')
   await measure('close-bottom',bottom)
   const bc='.terminal-panel .panel-toggle'
   await measure('bottom-internal',bc)
   await trigger('collapse-bottom',bc,bottom+'[aria-expanded="false"]')
   await page.focus(more);await page.keyboard.press('Enter');await wait('.header-more-menu');await page.click('[data-header-action="find-conversation"]');await tick()
   await measure('close-find','.conversation-find-controls button:last-child')
   await page.keyboard.press('Enter');await page.waitForSelector('.conversation-find-controls',{hidden:true});await tick()
   run.actions.push({name:'close-find',method:'Enter',focusReturned:await page.$eval(more,e=>e===document.activeElement)})
   await page.evaluate(()=>window.showExtra('tabs'));await tick()
   await measure('close-tab','.browser-tab-close')
   await page.evaluate(()=>window.showExtra('modal'));await tick()
   await measure('close-dialog','.eg-dialog__close')
   await page.keyboard.press('Enter');await page.waitForSelector('.eg-dialog__close',{hidden:true});await tick()
   run.actions.push({name:'close-dialog',method:'Enter',closed:true})
   await page.evaluate(()=>window.plans());await tick()
   await measure('close-panel','.routine-panel .eg-btn:has(.lucide-x)')
   await page.keyboard.press('Enter');await wait(right+'[aria-expanded="false"]')
   run.actions.push({name:'close-panel',method:'Enter',focusReturned:await page.$eval(right,e=>e===document.activeElement)})
   await page.setViewport({width:760,height:840,hasTouch:touch,deviceScaleFactor:1})
   await measure('drawer-open','.desktop-open-sidebar')
   await trigger('open-drawer','.desktop-open-sidebar','.desktop-sidebar-drawer .sidebar-collapse-toggle')
   await measure('drawer-close',side)
   await shot('drawer')
   await trigger('close-drawer',side,'.desktop-open-sidebar[aria-expanded="false"]')
   run.audit=await page.evaluate(()=>({unexpected:[...new Set(window.unexpected)],ipc:[...new Set(window.bridge)],mockDock:window.mockDock,theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density}))
   await page.close();save();console.log(key,'action mismatch',run.actions.filter(x=>x.focusReturned===false||x.opened===false||x.entered===false))
  }
 }finally{await browser.close();save()}
}
main().catch(e=>{console.error(e);process.exitCode=2})
