'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const dir=__dirname,root=process.cwd(),req=require('node:module').createRequire(path.join(root,'package.json'))
const pp=req('puppeteer-core'),build=req('esbuild').build,hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const out=fs.mkdtempSync(path.join(dir,'run-')),work=fs.mkdtempSync(path.join(dir,'../headless-'))
const read=f=>fs.readFileSync(path.join(dir,f),'utf8'),wait=ms=>new Promise(res=>setTimeout(res,ms))
const result={scope:'Current DiffPanel and TestPanel in offline Chrome. Real React components, CSS, translations, useProjectTests. Synthetic store fixture. In-memory test command, no IPC, actual tests or Git.',errors:[],warnings:[],network:[],sources:{},checks:[],frames:[],screens:{}}
const save=()=>fs.writeFileSync(path.join(out,'buttons.json'),JSON.stringify(result,null,2)+'\n')
const check=(name,value)=>{result.checks.push({name,pass:!!value});if(!value)console.error('failed',name)}
function measure(view){
 const selectors={refresh:(view==='diff'?'.workspace-diff':'.test-panel')+' > .workspace-diff-top .workspace-diff-actions button:first-child',run:view==='diff'?'.project-review-actions button:first-child':'.test-command-row button'}
 const tidy=v=>Math.round(v*100)/100
 return Object.fromEntries(Object.entries(selectors).map(([role,selector])=>{
  const e=document.querySelector(selector),r=e.getBoundingClientRect(),s=getComputedStyle(e),svg=e.querySelector('svg'),d=svg?getComputedStyle(svg):null
  const item={selector,className:e.className,text:e.innerText.trim(),label:e.getAttribute('aria-label'),title:e.title,disabled:e.disabled,ariaBusy:e.getAttribute('aria-busy'),focused:e.matches(':focus-visible'),hovered:e.matches(':hover'),hit:e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),x:tidy(r.left),y:tidy(r.top),w:tidy(r.width),h:tidy(r.height),radius:s.borderRadius,border:s.borderTop,background:s.backgroundColor,fg:s.color,padding:s.padding,font:s.fontSize,outline:s.outline,outlineOffset:s.outlineOffset,shadow:s.boxShadow,cursor:s.cursor,opacity:s.opacity,icon:svg?{name:svg.getAttribute('class'),width:d.width,height:d.height,stroke:d.stroke,strokeWidth:d.strokeWidth,viewBox:svg.getAttribute('viewBox'),animation:d.animationName}:null}
  return [role,item]
 }))
}
async function run(){
 const built=await build({stdin:{contents:read('fixture.tsx'),loader:'tsx',resolveDir:root},bundle:true,jsx:'automatic',metafile:true,write:false,outdir:out,target:'chrome126',define:{'process.env.NODE_ENV':'"development"'},loader:{'.woff2':'dataurl','.ttf':'dataurl','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'offlineState',setup(b){
 b.onResolve({filter:/^((\.\.?\/)+store|fixtureState)$/},()=>({path:'fixtureState',namespace:'memory'}))
 b.onLoad({filter:/.*/,namespace:'memory'},()=>({contents:read('state.ts'),loader:'tsx',resolveDir:root}))
 }}]})
 for(const name of Object.keys(built.metafile.inputs))if(name.startsWith('src/'))result.sources[name]=hash(name)
 for(const f of ['audit.cjs','fixture.tsx','state.ts'])result.sources[f]=hash(path.join(dir,f))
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
 for(const [theme,density,width] of [['light','comfortable',400],['dark','comfortable',400],['light','compact',320]])for(const view of ['diff','tests']){
  const name=view+'-'+theme+'-'+width
  await page.setViewport({width,height:520,deviceScaleFactor:1})
  await page.mouse.move(1,1)
  await page.evaluate(x=>window.show(...x),[view,theme,density])
  if(view==='diff'){await page.waitForSelector('.git-review-toggle');await page.click('.git-review-toggle');await page.mouse.move(1,1)}
  await page.waitForSelector(view==='diff'?'.project-review-actions button:not(:disabled)':'.test-command-row button:not(:disabled)')
  const capture=async(state,shot=true)=>{
   await wait(220)
   const controls=await page.evaluate(measure,view)
   const events=await page.evaluate(()=>window.events)
   result.frames.push({name,state,width,theme,density,view,controls,events})
   if(shot){const file=name+'-'+state+'.png',dest=path.join(out,file);await page.screenshot({path:dest});result.screens[file]=hash(dest)}
   if(state==='idle')console.log(name,...Object.values(controls).map(c=>[c.text||c.label,c.w,c.h,c.radius,c.border,c.icon?.name,c.icon?.width,c.icon?.strokeWidth]))
   save()
   return controls
  }
  const idle=await capture('idle')
  check(name+' initial actions enabled and hit-tested',Object.values(idle).every(e=>e.hit&&!e.disabled))
  for(const role of ['refresh','run']){
   await page.hover(idle[role].selector)
   const hover=await capture(role+'-hover',theme==='light'&&width===400)
   check(name+' '+role+' hover',hover[role].hovered)
   await page.mouse.move(1,1)
   await page.focus(idle[role].selector)
   await page.keyboard.press('Tab');await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift')
   const focus=await capture(role+'-focus',theme==='light'&&width===400)
   check(name+' '+role+' keyboard focus',focus[role].focused)
  }
  await page.focus(idle.run.selector);await page.keyboard.press('Enter')
  if(view==='diff')await page.evaluate(()=>window.diffBusy())
  const busy=await capture('busy')
  check(name+' both actions disabled',busy.run.disabled&&busy.refresh.disabled)
  check(name+' only invoked same in-memory test id',await page.evaluate(()=>JSON.stringify(window.events)===JSON.stringify([['stub-run','test','mock-default']])))
 }
 check('no errors warnings or external requests',!result.errors.length&&!result.warnings.length&&!result.network.length)
 check('source hashes unchanged',Object.entries(result.sources).every(([file,h])=>hash(file.startsWith('src/')?file:path.join(dir,file))===h))
 result.result=result.checks.every(c=>c.pass)?'passed':'failed'
 if(result.result!=='passed')process.exitCode=1
 }finally{await browser.close();save()}
 console.log({out,result:result.result,fail:result.checks.filter(c=>!c.pass),checks:result.checks.length,frameCount:result.frames.length,screens:Object.keys(result.screens).length,errors:result.errors,warnings:result.warnings,requests:result.network})
}
run().catch(e=>{result.errors.push(e.message);save();console.error(out,e);process.exitCode=1})

