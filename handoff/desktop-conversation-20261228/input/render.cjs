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
  write:false,metafile:true,stdin:{loader:'tsx',resolveDir:cwd,contents:read(JS)},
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
  const measure=expected=>page.evaluate(expected=>{
   const input=document.querySelector('textarea[data-composer-autosize=true]')
   const row=input.closest('.welcome-composer,.composer-row')
   const toolbar=row.querySelector('.composer-toolbar'), action=toolbar.querySelector('[data-composer-action=send],[data-composer-action=save]')??toolbar.querySelector('[data-composer-action=stop]')
   const rect=el=>{
    const r=el.getBoundingClientRect(),cs=getComputedStyle(el)
    let x=Math.max(r.x,0),y=Math.max(r.y,0),a=Math.min(r.right,innerWidth),b=Math.min(r.bottom,innerHeight)
    for(let p=el.parentElement;p;p=p.parentElement){
     const pr=p.getBoundingClientRect(),pc=getComputedStyle(p)
     if(pc.overflowX!=='visible'){x=Math.max(x,pr.left);a=Math.min(a,pr.right)}
     if(pc.overflowY!=='visible'){y=Math.max(y,pr.top);b=Math.min(b,pr.bottom)}
    }
    return {x:r.x,y:r.y,w:r.width,h:r.height,clipX:Math.max(0,r.width-a+x),clipY:Math.max(0,r.height-b+y),hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
     innerH:el.clientHeight,scrollH:el.scrollHeight,scrollY:el.scrollTop,scrollX:el.scrollWidth-el.clientWidth,overflowY:cs.overflowY}
   }
   const style=getComputedStyle(input)
   const t=rect(input),c=rect(toolbar)
   return {
    width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density,lang:document.documentElement.lang,
    pageOverflow:document.documentElement.scrollWidth-innerWidth,
    focused:document.activeElement===input,autoSize:input.dataset.composerAutosize,common:input.classList.contains('eg-textarea'),aria:input.ariaLabel,
    typed:input.value.length,match:input.value===expected,lines:input.value.split('\n').length,draftMatch:window.probeDraftMatches(),selection:[input.selectionStart,input.selectionEnd],
    lineHeight:parseFloat(style.lineHeight),maxHeight:parseFloat(style.maxHeight),minHeight:parseFloat(style.minHeight),
    input:t,bottomGap:t.scrollH-t.innerH-t.scrollY,row:rect(row),toolbar:c,inputClearance:c.y-t.y-t.h,action:rect(action),disabled:action.disabled,actionName:action.dataset.composerAction
   }
  },expected)
  const list=lightRun?[[1320,820,'zh','light','comfortable'],[360,420,'en','dark','compact']]:[
   [1320,820,'zh','light','comfortable'],[1024,680,'en','dark','compact'],[820,620,'en','light','compact'],
   [720,460,'zh','dark','comfortable'],[360,520,'zh','light','compact'],[360,420,'en','dark','compact']
  ]
  for(const [w,h,lang,theme,density] of list)for(const surface of ['home','chat','running']){
   const key=[surface,w,h,lang,theme,density].join('-')
   const cfg={surface,lang,theme,density,id:'probe-'+report.samples.length}
   const r={key,cfg,steps:{},checks:[],issues:[],events:[]}
   report.samples.push(r)
   const check=(name,condition)=>{r.checks.push({name,pass:!!condition});if(!condition)r.issues.push(name)}
   const snap=async(name,expected,caret='end')=>{
    await settle()
    const row=await measure(expected)
    r.steps[name]=row
    const s=row.input,b=row.toolbar,a=row.action
    const active=row.actionName===(surface==='running'?(expected.trim()?'save':'stop'):'send')
    check(name+'-theme',row.theme===theme&&row.density===density&&row.lang.startsWith(lang))
    check(name+'-text',row.match&&row.draftMatch)
    check(name+'-focus',row.focused)
    check(name+'-native',row.common&&row.autoSize==='true'&&row.aria)
    check(name+'-action',active&&row.disabled===(surface!=='running'&&!expected.trim()))
    check(name+'-input',s.hit&&s.clipX<=1&&s.clipY<=1&&s.scrollX<=1&&row.pageOverflow<=1)
    check(name+'-rail',row.inputClearance>=-0.5&&a.hit&&a.clipX<=1&&a.clipY<=1&&b.clipX<=1&&b.clipY<=1&&b.scrollX<=1)
    if(caret==='end'){
     check(name+'-selection-end',row.selection.every(i=>i===expected.length))
     check(name+'-last-line',row.bottomGap<=2)
    }else if(caret==='start')check(name+'-selection-start',row.selection.every(i=>i===0)&&s.scrollY<=2)
    return row
   }
   await view(w,h)
   await mount(cfg)
   const initial=await snap('empty','')
   let value=lang==='zh'?'整理':'Review'
   await type(value)
   const short=await snap('short',value)
   await cdp.send('Input.imeSetComposition',{text:'fayan',selectionStart:5,selectionEnd:5})
   const ime=await page.evaluate(()=>{
    const el=document.querySelector('textarea[data-composer-autosize=true]')
    return [{isComposing:true,keyCode:13},{isComposing:false,keyCode:229}].map(sig=>{
     const event=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Enter',code:'Enter',...sig})
     const before=el.value
     el.dispatchEvent(event)
     return {isComposing:event.isComposing,keyCode:event.keyCode,prevented:event.defaultPrevented,sameText:before===el.value}
    })
   })
   r.ime=ime
   check('ime-guards',ime[0].isComposing&&ime[1].keyCode===229&&ime.every(x=>!x.prevented&&x.sameText))
   await type('发言')
   value+='发言'
   await snap('ime',value)
   await combo('Shift','Enter')
   await type('B')
   value+='\nB'
   await snap('shift',value)
   await page.evaluate(()=>window.probeShortcut('CommandOrControl+Enter'))
   await settle()
   await page.keyboard.press('Enter')
   await type('C')
   value+='\nC'
   const multiline=await snap('custom',value)
   check('grows',multiline.input.h>short.input.h&&multiline.lines===3)
   await page.evaluate(()=>window.probeShortcut(null))
   await settle()
   if(w===1320){
    const next=Array.from({length:9},(_,i)=>'line '+(i+4)).join('\n')
    await type('\n'+next)
    value+='\n'+next
    const lines=await snap('twelve',value)
    check('grows-before-overflow',lines.input.h>short.input.h+100&&lines.input.overflowY==='hidden'&&lines.input.scrollH<=lines.input.innerH+1)
   }
   const extra=Array.from({length:40},(_,i)=>String(i+1).padStart(2,'0')+(lang==='zh'?' · 汇总章节与讨论记录':' · Summarize the chapter and discussion')).join('\n')+'\n'+(lang==='zh'?'最后一行':'Last line')
   await type('\n'+extra)
   value+='\n'+extra
   const full=await snap('long',value)
   check('capped',full.input.h<=full.maxHeight+1&&full.input.scrollH>full.input.innerH&&full.input.overflowY==='auto')
   if(w===360||w===1320)await snapshot('long',r)
   await combo('Control','Home')
   await snap('top',value,'start')
   await combo('Control','End')
   await snap('bottom',value)
   await type('!')
   value+='!'
   await snap('append',value)
   if(w===1320||w===360)await snapshot('append',r)
   // Keep the camera on the active input as the user narrows the window, then expands it.
   if(w>=900)await view(360,420);else await view(1320,820)
   await snap('resize',value)
   if(w===1320)await snapshot('resize',r)
   await view(w,h)
   await snap('restore',value)
   if(w===360)await snapshot('restore',r)
   await type('?')
   value+='?'
   await snap('resume',value)
   // At the last caret position but deliberately scrolled up. A resize should not jump to the last line.
   await page.evaluate(()=>{document.querySelector('textarea[data-composer-autosize=true]').scrollTop=90})
   await settle()
   const manualStart=await snap('reading',value,'any')
   await view(w,Math.max(345,h-70))
   const manualEnd=await snap('reading-resize',value,'any')
   check('reading-preserved',manualStart.selection.every(x=>x===value.length)&&manualEnd.selection.every(x=>x===value.length)&&manualEnd.bottomGap>100&&Math.abs(manualEnd.input.scrollY-manualStart.input.scrollY)<=2)
   await view(w,h)
   // A selection ending at the final character must also remain intact when the viewport height changes.
   await page.evaluate(()=>{
    const el=document.querySelector('textarea[data-composer-autosize=true]')
    el.scrollTop=el.scrollHeight
    el.setSelectionRange(el.value.length-4,el.value.length,'forward')
   })
   await settle()
   const selectStart=await snap('selected',value,'any')
   await view(w,Math.max(345,h-70))
   const selectEnd=await snap('selected-resize',value,'any')
   check('selection-preserved',selectEnd.selection[0]===value.length-4&&selectEnd.selection[1]===value.length&&Math.abs(selectEnd.input.scrollY-selectStart.input.scrollY)<=2)
   await view(w,h)
   await combo('Control','End')
   await settle()
   await page.evaluate(()=>document.activeElement.blur())
   await settle()
   const blurBefore=await measure(value)
   await view(w,Math.max(345,h-70))
   const blurAfter=await measure(value)
   r.steps.blurred=blurAfter
   check('blur-preserved',!blurAfter.focused&&blurAfter.match&&Math.abs(blurAfter.input.scrollY-blurBefore.input.scrollY)<=2)
   await view(w,h)
   await page.focus('textarea[data-composer-autosize=true]')
   await empty()
   const clear=await snap('clear','')
   check('shrinks',Math.abs(initial.input.h-clear.input.h)<=1&&clear.input.scrollH<=clear.input.innerH+1&&clear.input.scrollY===0)
   value='ReviewChapter'.repeat(160)+'最后一项'
   await type(value)
   const token=await snap('unbroken',value)
   check('wraps',token.input.scrollX<=1&&token.input.scrollH>token.input.innerH)
   if(w===1320){
    // Programmatic click keeps focus on the native textarea while the actual split pane narrows it.
    await page.evaluate(()=>document.querySelector('[data-workbench-side-toggle]').click())
    await settle()
    const pane=await snap('pane',value)
    check('column-resized',pane.input.w<token.input.w-40&&pane.input.scrollH>token.input.scrollH&&pane.width===w)
    await page.evaluate(()=>{
     document.querySelector('[data-workbench-side-toggle]').click()
     document.querySelector('textarea[data-composer-autosize=true]').focus()
    })
    await settle()
    await snap('pane-closed',value)
   }
   await empty()
   value=(lang==='zh'?'草稿':'Draft')+' · '+surface
   await type(value)
   await snap('retype',value)
   r.events=await page.evaluate(()=>window.inputProbe.events.filter((e,i,all)=>e.kind!=='insertText'||e.length!==all[i-1]?.length))
   check('composition-record',r.events.some(e=>e.type==='compositionstart'&&!e.synthetic)&&r.events.some(e=>e.type==='compositionupdate'&&!e.synthetic)&&r.events.some(e=>e.type==='compositionend')&&r.events.some(e=>e.kind==='insertCompositionText'&&e.composing&&!e.synthetic))
   check('linebreak-events',r.events.filter(e=>e.kind==='insertLineBreak').length===2)
   await mount({...cfg,keepHome:true})
   await snap('remount',value,'any')
   if(surface!=='home'){
    await mount({...cfg,id:cfg.id+'-other'})
    await snap('other','')
    await mount({...cfg})
    await snap('back',value,'any')
   }
   check('no-effects',await page.evaluate(()=>window.inputProbe.attempts.length===0))
   console.log(key,JSON.stringify({checks:r.checks.length,issues:r.issues,heights:[initial.input.h,short.input.h,multiline.input.h,full.input.h,clear.input.h],gap:[full.bottomGap,r.steps.resize.bottomGap,r.steps.restore.bottomGap]}))
   save()
  }
  report.limits=[]
  for(const cap of [30,18]){
   await page.evaluate(cap=>window.probeLimit(cap),cap)
   await page.waitForSelector('#capped-input',{visible:true})
   await page.focus('#capped-input')
   await settle()
   const limits=()=>page.$eval('#capped-input',el=>({height:el.clientHeight,scrollHeight:el.scrollHeight,styleHeight:el.style.height,overflow:getComputedStyle(el).overflowY}))
   const line=await limits()
   await combo('Control','End')
   await combo('Shift','Enter')
   await type('two')
   await settle()
   const multi=await limits()
   await empty()
   await settle()
   const reset=await limits()
   const pass=line.height===Math.max(24,cap)&&line.overflow==='hidden'&&multi.height===line.height&&multi.overflow==='auto'&&multi.scrollHeight>multi.height&&reset.overflow==='hidden'&&line.height===reset.height&&parseFloat(line.styleHeight)===cap
   report.limits.push({cap,line,multi,reset,pass})
  }
  await wait(250)
  Object.assign(report,await page.evaluate(()=>({attempts:window.inputProbe.attempts,reads:window.inputProbe.reads})))
  const checks=report.samples.flatMap(x=>x.checks)
  report.totals={samples:report.samples.length,checks:checks.length,failed:checks.filter(x=>!x.pass).length,screens:report.screens.length}
  for(const [file,digest] of Object.entries(report.hashes))if(file.includes('/')&&hash(file)!==digest)report.errors.push('Source changed during run '+file)
  console.log(JSON.stringify({totals:report.totals,attempts:report.attempts,reads:report.reads,errors:report.errors.length,warnings:report.warnings.length,network:report.blockedNetwork.length}))
  if(report.totals.failed||report.limits.some(x=>!x.pass)||report.attempts.length||report.errors.length||report.warnings.length||report.blockedNetwork.length)process.exitCode=1
 }finally{await browser.close()}
}
execute().catch(err=>{report.errors.push(String(err.stack||err));console.error(err);process.exitCode=1}).finally(save)