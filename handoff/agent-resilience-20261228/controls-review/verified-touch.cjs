'use strict'
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const project=path.resolve(__dirname,'../../..'), lib=require('node:module').createRequire(path.join(project,'package.json'))
const fixture='test-results/desktop-button-repair-20261228/close/fixture.tsx'
const label=process.argv[2]||'touch-final'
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
 .replace("title:'示例任务 '+id","title:'演示长标题 — Review the complete weekly budget and team decisions · 末尾标志 '+id")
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
  for(const [theme,density,touch] of [['light','comfortable',true],['dark','compact',true]]){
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
   await page.evaluate((t,d)=>window.launch(false,t==='light'?'zh':'en',t,d),theme,density)
   await wait('.sidebar-collapse-toggle');await new Promise(r=>setTimeout(r,500))
   await page.evaluate((theme,density)=>Object.assign(document.documentElement.dataset,{theme,density}),theme,density)
   await tick()
   run.coarse=await page.evaluate(()=>matchMedia('(pointer: coarse)').matches)
   const side='.sidebar-collapse-toggle',more='.header-more > button',smore='[data-session-id="D"] .session-card-more',right='[data-workbench-side-toggle]',bottom='[data-workbench-dock-toggle]',arc='.sidebar-section-toggle:not(.sidebar-see-all)'
   const rules=report.rules={actual:''}
   const sample=async(state,width)=>{
    for(const [strategy,css] of Object.entries(rules)){
     
     await tick()
     const row=await page.evaluate(({state,width,strategy})=>{
      const sel=state==='drawer'?'.desktop-sidebar-drawer .sidebar-brand':'.sidebar-brand,.desktop-view-header,.workbench-panel-tabs,.terminal-panel .wb-panel-head'
      const nodes=Array.from(document.querySelectorAll(sel)).filter(e=>e.checkVisibility()&&e.clientWidth)
      const details=[],containers=[]
      const rect=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}
      const tag=e=>e?.className||e?.id||e?.tagName
      const overlap=(a,b)=>Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top))
      const marker=e=>e.matches('.sidebar-collapse-toggle')?'sidebar':e.matches('.desktop-open-sidebar')?'drawer-open':e.matches('[data-workbench-side-toggle]')?'right':e.matches('[data-workbench-dock-toggle]')?'bottom':e.matches('.workbench-panel-close')?'internal-side':e.closest('.terminal-panel')?'internal-terminal':tag(e)
      for(const n of nodes){
       containers.push({name:tag(n),box:rect(n),overflow:[n.scrollWidth-n.clientWidth,n.scrollHeight-n.clientHeight],children:[...n.querySelectorAll('.brand-mark,.brand-name,.chat-title,.chat-heading,.chat-controls,.header-more,[role=tablist],.wb-panel-heading,.wb-panel-actions')].filter(a=>a.checkVisibility()&&a.clientWidth).map(a=>({name:tag(a),box:rect(a),scrollX:a.scrollWidth-a.clientWidth}))})
       for(const e of n.querySelectorAll('button')){
        if(!e.checkVisibility()||!e.clientWidth)continue
        const b=e.getBoundingClientRect(),cx=b.x+b.width/2,cy=b.y+b.height/2
        const hit=(x,y)=>e.contains(document.elementFromPoint(x,y))
        const hitAxes=[0,0],integerAxes=[0,0],clipped=[],collisions=[],misses=[]
        for(let x=0;x<Math.floor(b.width);x++){hitAxes[0]+=Number(hit(b.x+x+.5,cy));integerAxes[0]+=Number(hit(Math.ceil(b.x)+x,cy))}
        for(let y=0;y<Math.floor(b.height);y++){hitAxes[1]+=Number(hit(cx,b.y+y+.5));integerAxes[1]+=Number(hit(cx,Math.ceil(b.y)+y))}
        for(let y=0;y<b.height;y++){
         const top=Math.ceil(b.y)+y
         if(!hit(cx,top)){
          const node=document.elementFromPoint(cx,top);misses.push({y,owner:node?.className||node?.tagName,before:node?getComputedStyle(node,'::before').inset:''})
         }
        }
        for(let p=e.parentElement;p;p=p.parentElement){
         const r=p.getBoundingClientRect(),s=getComputedStyle(p)
         if(s.display==='contents')continue
         const l=r.x+p.clientLeft,t=r.y+p.clientTop,ox=s.overflowX!=='visible',oy=s.overflowY!=='visible'
         const deltas=[ox?l-b.left:0,oy?t-b.top:0,ox?b.right-l-p.clientWidth:0,oy?b.bottom-t-p.clientHeight:0]
         if(Math.max(...deltas)>.51)clipped.push({parent:tag(p),deltas})
        }
        const neighbours=Array.from(n.querySelectorAll('button,.brand-mark,.brand-name,.chat-heading,.wb-panel-heading,[role=tablist]'))
        for(const p of neighbours){
         if(e===p||p.contains(e)||e.contains(p)||!p.checkVisibility()||!p.clientWidth||p.matches('[role=tab]'))continue
         const area=overlap(b,p.getBoundingClientRect())
         if(area>0.5)collisions.push({with:tag(p),area})
        }
        details.push({name:marker(e),panel:e.classList.contains('panel-toggle'),tab:e.matches('[role=tab]'),box:rect(e),svg:e.querySelector('svg')?.getAttribute('class'),hit:hit(cx,cy),hitAxes,integerAxes,clipped,collisions,misses})
       }
      }
      const title=document.querySelector('.chat-title')
      const titleText=title?.querySelector('.eg-btn__label')||title
      const titleState=titleText&&{text:titleText.innerText,box:rect(titleText),client:titleText.clientWidth,scroll:titleText.scrollWidth,ellipsis:getComputedStyle(titleText).textOverflow,fontSize:getComputedStyle(titleText).fontSize,tooltip:title.getAttribute('title')}
      return {state,width,strategy,containers,details,titleState}
     },{state,width,strategy})
     run.rows.push(row)
     const issues=row.details.filter(d=>d.panel&&(!d.hit||d.clipped.length||d.collisions.length||d.box[2]!==d.integerAxes[0]||d.box[3]!==d.integerAxes[1]))
     if(issues.length)console.log('issues',state,width,strategy,issues.map(i=>[i.name,i.box,i.integerAxes]))
     if([320,360,1320].includes(width)&&['actual'].includes(strategy)&&['default','drawer','collapsed','terminal','tabs'].includes(state)){
      const clip={x:0,y:0,width,height:state==='terminal'?840:state==='tabs'?210:120}
      if(state!=='terminal'||width===1320)await page.screenshot({path:file([key,width,state,strategy].join('-')+'.png'),clip})
     }
     
    }
    save()
   }
   for(const width of [1320,900,760,360,320]){
    await page.setViewport({width,height:840,deviceScaleFactor:1,hasTouch:true});await tick();await tick()
    await sample('default',width)
    const longTitle=await page.$eval('.chat-title',e=>e.title)
    await page.tap('.chat-title');await wait('.chat-full-title')
    const full=await page.$eval('.chat-full-title',e=>({value:e.innerText,noOverflow:e.scrollWidth<=e.clientWidth+1}))
    await page.keyboard.press('Escape');await page.waitForSelector('.chat-full-title',{hidden:true});await tick()
    const back=await page.$eval('.chat-title',e=>e===document.activeElement)
    run.actions.push({width,name:'full-title',exact:full.value===longTitle,noOverflow:full.noOverflow,focusReturned:back})
    await page.evaluate(()=>document.activeElement?.blur())
    if(width>=900){
     await page.tap(side);await wait(side+'[aria-expanded="false"]');await sample('collapsed',width)
     await page.tap(side);await wait(side+'[aria-expanded="true"]')
    }else{
     await page.tap('.desktop-open-sidebar');await wait('.desktop-sidebar-drawer .sidebar-collapse-toggle')
     await sample('drawer',width);await page.tap(side);await wait('.desktop-open-sidebar[aria-expanded="false"]')
    }
    await page.tap(right);await wait(right+'[aria-expanded="true"]');await wait('.workbench-panel-tabs')
    await sample('tabs',width);const insideSide=await page.$('.workbench-panel-tabs .panel-toggle')
    await page.tap(insideSide?'.workbench-panel-tabs .panel-toggle':right);await wait(right+'[aria-expanded="false"]')
    run.actions.push({width,name:'side-collapse',inner:!!insideSide,closed:true})
    await page.tap(bottom);await wait(bottom+'[aria-expanded="true"]');await wait('.terminal-panel .wb-panel-head')
    await sample('terminal',width);const insideDock=await page.$('.terminal-panel .panel-toggle')
    if(insideDock){
     for(const point of ['top','bottom','center']){
     const el='.terminal-panel .panel-toggle'
     const p=await page.$eval(el,(e,point)=>{
       const b=e.getBoundingClientRect()
       const x=b.x+b.width/2,y=point==='top'?b.top+1:point==='bottom'?b.bottom-1:b.top+b.height/2
       window.edgeEvents=[]
       for(const t of ['pointerdown','pointerup','touchstart','click'])document.addEventListener(t,evt=>{window.edgeEvents.push({type:evt.type,trusted:evt.isTrusted,target:evt.target.closest('button,[role=separator]')?.className||evt.target.tagName,x:evt.clientX,y:evt.clientY})},{once:true,capture:true})
       return {x,y,top:b.top,test: e.contains(document.elementFromPoint(x,y))}
     },point)
     await page.touchscreen.tap(p.x,p.y);await tick();await tick()
     const status=await page.$eval(bottom,e=>({closed:e.getAttribute('aria-expanded')==='false',events:window.edgeEvents}))
     run.actions.push({name:point,width,...p,...status})
     if(!status.closed){await page.tap(el)}
     if(point!=='center'){await wait(bottom+'[aria-expanded="false"]');await page.tap(bottom);await wait(el);await tick()}
     }
    }else await page.tap(bottom)
    await wait(bottom+'[aria-expanded="false"]')
    run.actions.push({width,name:'terminal-collapse',inner:!!insideDock,closed:true})
    console.log('done',key,width)
   }
   run.audit=await page.evaluate(()=>({unexpected:[...new Set(window.unexpected)],ipc:[...new Set(window.bridge)],mockDock:window.mockDock,theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density}))
   await page.close();save()
  }
 }finally{await browser.close();save()}
}
main().catch(e=>{console.error(e);process.exitCode=2})
