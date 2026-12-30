'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const dir=__dirname,root=process.cwd(),req=require('node:module').createRequire(path.join(root,'package.json'))
const pp=req('puppeteer-core'),build=req('esbuild').build,hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const out=fs.mkdtempSync(path.join(dir,'run-')),work=fs.mkdtempSync(path.join(dir,'../../additional-headless-'))
const read=f=>fs.readFileSync(path.join(dir,f),'utf8'),wait=ms=>new Promise(res=>setTimeout(res,ms))
const result={scope:'Current DiffPanel, TestPanel and PluginRegistryPanel in offline Chrome. Real React components, CSS, translations, useProjectTests. Synthetic store fixture. In-memory plugin and command callbacks, no IPC, actual tests or Git.',errors:[],warnings:[],network:[],sources:{},checks:[],frames:[],screens:{}}
const save=()=>fs.writeFileSync(path.join(out,'additional.json'),JSON.stringify(result,null,2)+'\n')
const check=(name,value)=>{result.checks.push({name,pass:!!value});if(!value)console.error('failed',name)}
function readControl(b){
 const s=getComputedStyle(b),r=b.getBoundingClientRect(),svg=b.querySelector('svg'),i=svg&&getComputedStyle(svg)
 const label=b.querySelector('.eg-btn__label'),l=label&&getComputedStyle(label)
 return {text:b.innerText.trim(),aria:b.getAttribute('aria-label'),title:b.title,disabled:b.disabled,ariaBusy:b.getAttribute('aria-busy'),w:r.width,h:r.height,radius:s.borderRadius,border:s.borderTop,opacity:s.opacity,cursor:s.cursor,pressed:b.getAttribute('aria-pressed'),bg:s.backgroundColor,fg:s.color,hit:b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),focus:b.matches(':focus-visible'),hover:b.matches(':hover'),outline:s.outline,outlineOffset:s.outlineOffset,shadow:s.boxShadow,icon:svg?{label:svg.getAttribute('class'),width:i.width,height:i.height,stroke:i.strokeWidth,animation:i.animationName}:null,label:label?{width:label.clientWidth,height:label.clientHeight,line:parseFloat(l.lineHeight)/parseFloat(l.fontSize),wrapped:label.clientHeight>parseFloat(l.lineHeight)*1.4,clipped:label.scrollWidth>label.clientWidth+1||label.scrollHeight>label.clientHeight+1}:null}
}
async function run(){
 const built=await build({stdin:{contents:read('fixture.tsx'),loader:'tsx',resolveDir:root},bundle:true,jsx:'automatic',metafile:true,write:false,outdir:out,target:'chrome126',define:{'process.env.NODE_ENV':'"development"'},loader:{'.woff2':'dataurl','.ttf':'dataurl','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'offlineState',setup(b){
 b.onResolve({filter:/^((\.\.?\/)+store|fixtureState)$/},()=>({path:'fixtureState',namespace:'memory'}))
 b.onLoad({filter:/.*/,namespace:'memory'},()=>({contents:read('../state.ts'),loader:'tsx',resolveDir:root}))
 }}]})
 for(const name of Object.keys(built.metafile.inputs))if(name.startsWith('src/'))result.sources[name]=hash(name)
 for(const f of ['verify.cjs','fixture.tsx','../state.ts'])result.sources[f]=hash(path.join(dir,f))
 check('no production store, preload or main entry',Object.keys(result.sources).every(f=>!/^src\/(preload|main)\//.test(f)&&f!=='src/renderer/src/store.ts'))
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:path.join(work,'profile'),args:['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
 result.browser=await browser.version()
 const page=await browser.newPage()
 page.setDefaultTimeout(3500)
 page.on('pageerror',e=>result.errors.push(e.message))
 page.on('console',m=>{if(['warning','error'].includes(m.type()))result[m.type()==='warning'?'warnings':'errors'].push(m.text().slice(0,360))})
 await page.setOfflineMode(true);await page.setRequestInterception(true)
 page.on('request',r=>{if(/^(blob:|data:|about:)/.test(r.url()))return r.continue();result.network.push(r.resourceType());r.abort()})
 await page.setContent('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\'; style-src \'unsafe-inline\'; font-src data:; img-src data: blob:"></head><body><div id="mount"></div></body></html>')
 await page.addStyleTag({content:built.outputFiles.find(f=>f.path.endsWith('.css')).text})
 await page.addScriptTag({content:built.outputFiles.find(f=>f.path.endsWith('.js')).text})
 check('offline browser, no native bridge',await page.evaluate(()=>!navigator.onLine&&!window.require&&!window.process))
 const snap=async key=>{const file=key+'.png',f=path.join(out,file);await page.screenshot({path:f});result.screens[file]=hash(f)}
 const events=()=>page.evaluate(()=>window.events.slice())
 const clear=()=>page.evaluate(()=>window.events.length=0)
 const press=async(sel,key='Enter')=>{await page.focus(sel);await page.keyboard.press(key);await wait(80)}
 const styles=(x)=>JSON.stringify([x.h,x.radius,x.border,x.bg,x.fg,x.shadow,x.outline,x.outlineOffset,x.cursor,x.opacity])
 const iconSize=x=>x.w===28&&x.h===28&&x.icon?.width==='14px'&&x.icon.height==='14px'&&x.icon.stroke==='2px'
 const controls={plugin:'.plugin-registry-actions button.eg-btn--icon',diff:'.workspace-diff-top .workspace-diff-actions button:first-child',tests:'.test-panel .workspace-diff-actions button:first-child',git:'.git-commit-head > button.eg-btn--icon'}
 const launch=async(v,lang,theme,width,busy=false,id='alpha',long=false)=>{
  await page.setViewport({width,height:640,deviceScaleFactor:1});await page.mouse.move(1,1)
  await page.evaluate(x=>window.show(...x),[v,lang,theme,width,busy,id,long]);await page.waitForSelector(controls[v]);await wait(160)
 }
 for(const [width,lang,theme] of [[400,'zh','light'],[320,'en','dark'],[760,'zh','light']]){
  const name=lang+'-'+theme+'-'+width
  const measures={}
  for (const role of ['plugin','diff','git','tests']){
   const view=role==='git'?'diff':role,sel=controls[role],key=name+'-'+role
   await launch(view,lang,theme,width)
   const idle=await page.$eval(sel,readControl)
   check(key+' idle, named 28x28 14/2 icon',idle.hit&&!!idle.aria&&!!idle.title&&!idle.disabled&&iconSize(idle)&&idle.icon.label.includes('refresh'))
   if(role==='plugin'||role==='diff')await snap(key+'-initial')
   await page.hover(sel);await wait(230)
   const hover=await page.$eval(sel,readControl)
   check(key+' hover',hover.hover)
   await page.mouse.move(1,1)
   await page.focus(sel);await page.keyboard.press('Tab');await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift');await wait(210)
   const focus=await page.$eval(sel,readControl)
   check(key+' keyboard focus',focus.focus)
   await clear();await press(sel)
   const actual=await events(),expected={plugin:['plugin-refresh'],diff:['diff','git'],git:['git'],tests:['discover']}[role]
   check(key+' Enter dispatches correct in-memory callbacks once',JSON.stringify(actual)===JSON.stringify(expected))
   await launch(view,lang,theme,width,true)
   const busy=await page.$eval(sel,readControl)
   check(key+' disabled, name retained, aria-busy and loading glyph',iconSize(busy)&&busy.disabled&&busy.aria===idle.aria&&busy.ariaBusy==='true'&&busy.icon.label.includes('loader-circle')&&busy.icon.animation!=='none')
   await clear();await page.click(sel);await wait(60)
   check(key+' no duplicate refresh when disabled',!(await events()).length)
   measures[role]={idle,hover,focus,busy}
   result.frames.push({key,role,idle,hover,focus,busy,actual})
   save()
  }
  for(const phase of ['idle','hover','focus','busy']){
   const byRole=Object.fromEntries(Object.entries(measures).map(([k,v])=>[k,styles(v[phase])]))
   check(name+' refresh styles match in '+phase,new Set(Object.values(byRole)).size===1)
  }
  await launch('tests',lang,theme,width);await clear()
  const run='.test-command-row button',stop='.test-panel .workspace-diff-actions button:nth-child(2)'
  await press(run,'Space')
  const stopped=await page.$eval(stop,readControl)
  check(name+' running disables second test and keeps stop separate',iconSize(stopped)&&!stopped.disabled&&stopped.icon.label.includes('square')&&await page.$$eval(run,nodes=>nodes.length===2&&nodes.every(b=>b.disabled)&&nodes[0].getAttribute('aria-busy')==='true'&&nodes[1].getAttribute('aria-busy')!=='true'))
  await press(stop)
  const pending=await page.$eval(stop,readControl)
  await page.click(stop)
  check(name+' stop disabled while pending, no repeated cancel',pending.disabled&&pending.ariaBusy==='true'&&JSON.stringify(await events())===JSON.stringify(['run-one','cancel']))
  await snap(name+'-stop-pending')
  result.frames.push({key:name+'-stop',stopped,pending})
  for(const id of ['alpha','beta','gamma']){
   await launch('plugin',lang,theme,width,false,id,id==='alpha')
   const info=await page.evaluate(()=>{
    const root=document.querySelector('.plugin-registry-panel'),row=document.querySelector('.plugin-registry-row-active')
    const labels=[...root.querySelectorAll('.plugin-registry-row-actions .eg-btn__label')].map(l=>{
     const s=getComputedStyle(l);return {text:l.innerText,ratio:parseFloat(s.lineHeight)/parseFloat(s.fontSize),wrapped:l.clientHeight>parseFloat(s.lineHeight)*1.45,clipped:l.scrollWidth>l.clientWidth+1||l.scrollHeight>l.clientHeight+1}
    })
    const controls=[...root.querySelectorAll('.eg-btn')]
    const outside=controls.filter(el=>el.getBoundingClientRect().left<-.5||el.getBoundingClientRect().right>innerWidth+.5).map(el=>el.innerText)
    return {labels,outside,overflow:root.scrollWidth-root.clientWidth,approve:!!row.querySelector('.eg-btn--approve'),useDisabled:row.querySelector('.eg-btn--secondary').disabled,destructive:!!root.querySelector('.eg-btn--danger'),press:[...root.querySelectorAll('[data-plugin-surface]')].map(b=>b.getAttribute('aria-pressed'))}
   })
   result.frames.push({key:name+'-plugin-'+id,info})
   check(name+' '+id+' labels wrap without clipping or horizontal overflow',info.labels.length>0&&info.labels.every(e=>!e.clipped&&Math.abs(e.ratio-1.4)<.02)&&!info.outside.length&&info.overflow<=1)
   check(name+' '+id+' approval and use gates preserved',info.approve===(id==='beta')&&info.useDisabled===(id!=='alpha')&&info.destructive&&info.press.join(',')==='true,false')
   if(id==='alpha'){
    if(width<=400)check(name+' long sample button wraps',info.labels.some(x=>x.wrapped))
    await snap(name+'-long')
    await press('.plugin-registry-use-selected.eg-btn--danger')
    check(name+' rejecting confirmation never triggers uninstall',JSON.stringify(await events())===JSON.stringify(['confirm-cancel']))
    await press('[data-plugin-surface="catalog"]')
    check(name+' plugin catalog opens in memory',await page.$eval('[data-plugin-surface="catalog"]',b=>b.getAttribute('aria-pressed')==='true')&&!!(await page.$('[data-plugin-catalog]')))
   }
  }
  save()
 }
 await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
 await launch('diff','zh','light',400,true)
 const reduced=await page.$eval(controls.diff,readControl)
 result.frames.push({key:'reduced-motion',reduced})
 check('reduced motion loading icon keeps disabled state and does not spin',reduced.disabled&&reduced.icon.animation==='none')
 check('no errors warnings or external requests',!result.errors.length&&!result.warnings.length&&!result.network.length)
 check('source hashes unchanged',Object.entries(result.sources).every(([file,h])=>hash(file.startsWith('src/')?file:path.join(dir,file))===h))
 result.result=result.checks.every(c=>c.pass)?'passed':'failed'
 if(result.result!=='passed')process.exitCode=1
 }finally{await browser.close();save()}
 console.log({out,result:result.result,fail:result.checks.filter(c=>!c.pass),checks:result.checks.length,frameCount:result.frames.length,screens:Object.keys(result.screens).length,errors:result.errors,warnings:result.warnings,requests:result.network})
}
run().catch(e=>{result.errors.push(e.message);save();console.error(out,e);process.exitCode=1})

