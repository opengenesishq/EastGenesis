'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const local=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const out=path.join(__dirname,process.argv[2]||('recheck-'+Date.now()))
const built=process.argv.includes('--built')
fs.mkdirSync(out)
const tmp=fs.mkdtempSync(path.join(process.env.TEMP,'eg-flow-fixture-'))
Object.assign(process.env,{TEMP:tmp,TMP:tmp,PUPPETEER_TMP_DIR:tmp})
const report={built,source:'AppListView > WorkbenchRoot > ChatView > PermissionBar + Composer',hashes:{},errors:[],warnings:[],requests:[],forbidden:[],reads:[],checks:[],samples:[],screens:[]}
const input=p=>fs.readFileSync(p,'utf8')
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const save=()=>fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(report,null,2)+'\n')
const run=async()=>{
 const scene=path.join(__dirname,'scene.tsx')
 report.hashes['scene.tsx']=hash(scene);report.hashes['run.cjs']=hash(__filename)
 const build=await local('esbuild').build({write:false,metafile:true,plugins:[{name:'unused-editor',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));build.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class NoWorker { constructor(){throw Error('unexpected worker')} }"}))}}],stdin:{loader:'tsx',resolveDir:process.cwd(),contents:input(scene)},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(tmp,'surfaces.js')})
 const entries=Object.keys(build.metafile.inputs);assert.ok(!entries.some(x=>x.startsWith('src/main/')))
 for(const file of entries.filter(x=>x.startsWith('src/')))report.hashes[file]=hash(file)
 const css=[]
 if(built){
  const dir='out/renderer/assets/'
  for (const id of ['index','App','WorkbenchRoot','Markdown']){
   const files=fs.readdirSync(dir).filter(x=>x.startsWith(id+'-')&&x.endsWith('.css'))
   assert.equal(files.length,1,id);const key=dir+files[0]
   report.hashes[key]=hash(key);css.push(input(key))
  }
 }else css.push(build.outputFiles.find(f=>f.path.endsWith('.css')).text)
 const browser=await local('puppeteer-core').launch({headless:true,userDataDir:path.join(tmp,'profile'),executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
 report.browser=await browser.version()
 const page=await browser.newPage()
 page.setDefaultTimeout(3600)
 page.on('pageerror',e=>{report.errors.push(e.stack);console.error(e.stack?.slice(0,500))})
 page.on('console',e=>{if(['error','warn','warning'].includes(e.type())){report.warnings.push(e.text().slice(0,450));console.error(e.text().slice(0,200))}})
 await page.setOfflineMode(true);await page.setRequestInterception(true)
 page.on('request',r=>{if(/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{});else{report.requests.push(r.resourceType());r.abort().catch(()=>{})}})
 await page.setContent('<!doctype html><html lang="zh"><meta charset=utf-8><body><div id=root></div></body></html>')
 await page.evaluate(()=>{for(const n of ['localStorage','sessionStorage']){const data=new Map();Object.defineProperty(window,n,{value:{getItem:k=>data.get(k)??null,setItem(k,v){data.set(k,String(v))},removeItem(k){data.delete(k)},clear(){data.clear()}}})}})
 for(const text of css)await page.addStyleTag({content:text})
 await page.addScriptTag({content:build.outputFiles.find(f=>f.path.endsWith('.js')).text})
 const settle=()=>page.evaluate(async()=>{for(let pass=0;pass<3;pass++){await new Promise(requestAnimationFrame);for(const a of document.getAnimations())if(a.effect.getTiming().iterations!==Infinity)a.finish()}})
 const cases=[
  [1366,768,'light','comfortable','zh','full'],
  [1024,640,'light','comfortable','zh','blocked'],
  [800,620,'light','comfortable','zh','full'],
  [640,520,'dark','compact','en','full'],
  [520,580,'light','compact','en','blocked'],
  [360,520,'light','comfortable','zh','full'],
  [360,520,'dark','compact','en','full'],
  [360,520,'light','comfortable','zh','blocked'],
  [360,640,'light','comfortable','zh','pending'],
  [360,520,'dark','compact','en','multiple'],
  [600,600,'light','comfortable','zh','pending'],
  [360,520,'light','comfortable','zh','error'],
  [720,540,'dark','compact','en','error'],
  [1024,768,'light','comfortable','zh','long'],
  [360,520,'dark','comfortable','en','long'],
  [360,520,'dark','compact','en','running'],
  [1024,640,'light','comfortable','zh','running'],
  [800,460,'light','comfortable','zh','full'],
  [640,360,'light','comfortable','zh','full'],
  [360,420,'light','comfortable','zh','full'],
  [360,420,'dark','compact','en','full'],
  [360,420,'light','comfortable','zh','error'],
  [360,420,'dark','compact','en','running']
 ]
 const snap=async key=>{const file=key+'.png';await page.screenshot({path:path.join(out,file)});report.screens.push(file)}
 const measure=()=>page.evaluate(()=>{
   const one=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s))
   const read=x=>{
    const el=typeof x==='string'?one(x):x
    if(!el)return null
    const r=el.getBoundingClientRect(),style=getComputedStyle(el)
    let l=Math.max(r.x,0),t=Math.max(r.y,0),a=Math.min(r.right,innerWidth),b=Math.min(r.bottom,innerHeight)
    for(let p=el.parentElement;p;p=p.parentElement){
     const box=p.getBoundingClientRect(),cs=getComputedStyle(p)
     if(cs.overflowX!=='visible'){l=Math.max(l,box.left);a=Math.min(a,box.right)}
     if(cs.overflowY!=='visible'){t=Math.max(t,box.top);b=Math.min(b,box.bottom)}
    }
    const shownH=Math.max(0,b-t),shownW=Math.max(0,a-l)
    const visible=r.width>0&&r.height>0&&shownH>0&&shownW>0&&style.visibility==='visible'&&style.opacity!=='0'
    return {x:r.x,y:r.y,w:r.width,h:r.height,shownH,shownW,visible,whole:visible&&shownH+1>=r.height&&shownW+1>=r.width,
      hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),clipX:el.scrollWidth-el.clientWidth,clipY:el.scrollHeight-el.clientHeight,scroll:el.scrollTop,
      overflow:style.overflowY,disabled:el.disabled}
   }
   const status=one('.workbench-task-status')
   const t=one('.composer-input')
   const warning=one('.composer [data-outbound-blocked=true],.composer [role=alert]')
   const reason=warning&&[...warning.querySelectorAll('span,div,p,strong')].find(e=>e.textContent.includes('敏感信息')||e.textContent.includes('restricted attachment'))
   return {
    hasDraft:t.value===window.fixture.draft,lines:t.value.split('\n').length,
    rootOverflow:document.documentElement.scrollWidth-innerWidth,
    layout:{theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density,lang:document.documentElement.lang},
    viewport:read('.chat-scroll'),input:read(t),bar:read('.permission-bar'),
    title:read('.permission-title'),permissionInfo:read('.permission-info'),details:read('.permission-detail'),
    decisions:all('.permission-actions button').map(e=>({label:e.innerText,...read(e)})),
    redacted:all('.permission-detail').every(e=>!e.innerText.includes('NOT_FOR_DISPLAY')&&e.innerText.includes('[REDACTED]')),
    alert:read(warning),reason:read(reason||warning),reasonText:reason?.textContent??warning?.innerText,
    extras:read('.composer-extras'),row:read('.composer-row'),toolbar:read('.composer-toolbar'),
    send:read('[data-composer-action=send]'),save:read('[data-composer-action=save]'),stop:read('[data-composer-action=stop]'),
    removeImage:read('.image-attachment-remove'),removeDoc:read('.document-attachment-remove'),
    behavior:read('.composer-follow-up-choice select,select[aria-label="Follow-up behavior"],select[aria-label="运行中追问行为"]'),
    status:status?.getAttribute('title')||status?.innerText,statusBox:read(status),
    notice:read('.chat-message-row .notice-error,.chat .turn-result-error,.chat .notice-error'),
    stream:read('.assistant-text.streaming'),working:read('.working-indicator'),
    taskTitle:read('.chat-title'),runtime:read('.workbench-runtime-info'),
    isolated:window.forbidden.length===0
   }
 })
 const actions=async()=>page.evaluate(()=>{
   const active=document.activeElement
   const r=active.getBoundingClientRect()
   return {decision:[...document.querySelectorAll('.permission-actions button')].indexOf(active),
     part:active.closest('.permission-bar')!==null,role:active.getAttribute('aria-label')||active.className,
     hit:active.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
 })
 const isInside = elem=>!!(elem?.visible&&elem.hit)
 const everyFitted=elems=>elems.every(e=>isInside(e)&&e.whole&&e.clipX<=1)
 const ctrlKey=async k=>{await page.keyboard.down('Control');await page.keyboard.press(k);await page.keyboard.up('Control');await settle()}
 const backward=async()=>{await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift');await settle()}
 for(const [width,height,theme,density,lang,mode] of cases){
  const cfg={width,height,theme,density,lang,mode,short:height<520}
  const key=[width,height,theme,density,lang,mode].join('-')
  const check=(tag,value,extra)=>report.checks.push({key,tag,ok:!!value,...(!value?{extra}:{})})
  await page.setViewport({width,height,deviceScaleFactor:1})
  await page.evaluate(c=>window.mount(c),cfg)
  await page.waitForSelector('.chat .composer-input')
  await settle();await page.evaluate(()=>window.prepare());await settle()
  await page.waitForFunction(()=>window.reads.some(r=>r.sessionId===window.fixture.id&&r.blocked===window.fixture.hasFiles)&&document.querySelector('.composer-input')?.value===window.fixture.draft)
  await settle()
  const row=await measure(), sample={key,...cfg,...row}
  const hasFiles=['full','blocked'].includes(mode), pending=['full','pending','multiple'].includes(mode)
  const running=pending||mode==='running', long=['long','error','full','blocked'].includes(mode)
  report.samples.push(sample)
  await snap(key)
  check('render state and draft',row.layout.theme===theme&&row.layout.density===density&&row.layout.lang.startsWith(lang)&&row.hasDraft&&row.lines===(long?8:1))
  check('no horizontal page, conversation or toolbar overflow',row.rootOverflow<=1&&row.viewport.clipX<=1&&row.toolbar.clipX<=1)
  check('textarea and toolbar are reachable',isInside(row.input)&&row.input.whole&&row.toolbar.whole&&!row.input.disabled)
  check('conversation can display at least one line',row.viewport.shownH>=20,row.viewport.shownH)
  check('no operation outside local component state',row.isolated)
  if(running){
    check('stop remains available',isInside(row.stop)&&row.stop.whole&&!row.stop.disabled)
    check('running message cannot be sent as ordinary idle message',!row.send&&(long?isInside(row.save)&&row.save.whole&&!row.save.disabled:!row.save))
  }else{
    check('idle or failed run shows send without stop or queue',isInside(row.send)&&row.send.whole&&!row.stop&&!row.save)
    check('send disabled only for blocked draft',row.send.disabled===hasFiles)
  }
  if(running||mode==='error')check('task state remains identifiable',!!row.status&&row.statusBox?.visible)
  if(mode==='running')check('streaming text is visible',row.stream?.visible&&row.stream.shownH>=16)
  if(mode==='error')check('failure notice is visible',row.notice?.whole&&row.notice.clipX<=1)
  if(hasFiles){
    check('draft includes removable image and document',!!row.removeDoc&&!row.removeDoc.disabled&&!!row.removeImage&&!row.removeImage.disabled)
    check('blocked reason present and fully visible',row.reason?.whole&&/敏感信息|restricted attachment/.test(row.reasonText),{height:row.reason?.shownH})
  }
  if(pending){
    const count=mode==='multiple'?6:3
    check('exactly three decisions per request with redacted details',row.decisions.length===count&&row.redacted&&!!row.details)
    check('first request decision buttons initially in view',everyFitted(row.decisions.slice(0,3)),row.decisions.slice(0,3).map(r=>r.shownH))
    check('request title initially visible',row.title?.whole&&row.title.clipX<=1)
    const path=[]
    await page.focus('.permission-actions button');await settle();path.push(await actions())
    for(let i=1;i<count+8&&path.at(-1).decision!==count-1&&path.at(-1).part;i++){await page.keyboard.press('Tab');await settle();path.push(await actions())}
    await backward();path.push(await actions())
    sample.permissionFocus=path
    const visited=path.filter(f=>f.decision>=0)
    check('Tab and Shift+Tab reach every decision without activation',path.every(f=>f.part)&&visited.length===count+1&&visited.every((f,i)=>f.hit&&f.decision===(i<count?i:count-2)),path)
  }
  if(long){
   await page.focus('.composer-input')
   await ctrlKey('Home')
   const caret=()=>page.$eval('.composer-input',e=>({pos:e.selectionStart,len:e.value.length,top:e.scrollTop,tail:e.scrollHeight-e.scrollTop-e.clientHeight,same:e.value===window.fixture.draft}))
   const first=await caret();await ctrlKey('End');const last=await caret()
   sample.caret={first,last}
   check('user can reach start and end of unchanged eight-line draft',first.pos===0&&first.top<=2&&first.same&&last.pos===last.len&&last.same&&last.tail<=4,sample.caret)
   const scroll=await page.$eval('.chat-scroll',e=>{e.scrollTop=0;const first=e.scrollTop;e.scrollTop=e.scrollHeight;return {first,last:e.scrollTop,max:e.scrollHeight-e.clientHeight}})
   sample.conversation=scroll
   check('long conversation can scroll to its end',scroll.first===0&&Math.abs(scroll.last-scroll.max)<=1,scroll)
  }
  if(hasFiles){
    await page.focus('.image-attachment-remove');await settle()
    const image=await measure()
    await page.focus('.document-attachment-remove');await settle()
    const doc=await measure()
    sample.removal={imageHit:isInside(image.removeImage),docHit:isInside(doc.removeDoc),reasonAfterFocus:doc.reason?.shownH}
    check('blocked reason visible after focusing the document',doc.reason?.whole)
    check('attachment controls can receive focus in view',isInside(image.removeImage)&&isInside(doc.removeDoc),sample.removal)
    if(mode==='blocked'){
      const safe=await page.evaluate(()=>document.activeElement?.matches('button.document-attachment-remove'))
      assert.ok(safe,'Only synthetic document removal is permitted')
      await page.keyboard.press('Space')
      await page.waitForFunction(()=>window.reads.some(r=>r.sessionId===window.fixture.id&&!r.blocked&&r.images===1&&r.documents===0))
      await settle()
      const after=await measure()
      sample.unblocked={sendEnabled:!after.send?.disabled,image:!!after.removeImage,document:!!after.removeDoc,draft:after.hasDraft,alert:!!after.alert}
      check('local removal clears reason and preserves image and draft',!!after.send&&!after.send.disabled&&!after.removeDoc&&!!after.removeImage&&after.hasDraft&&!after.alert,sample.unblocked)
    }
  }
  if(running){
    const selector='.composer-follow-up-choice select,select[aria-label="Follow-up behavior"],select[aria-label="运行中追问行为"]'
    await page.focus(selector)
    await settle()
    const focused=await measure()
    sample.followUp={initial:row.behavior?.whole&&row.behavior.hit,withFiles:hasFiles,
      afterFocus:!!(await page.evaluate(s=>document.activeElement?.matches(s),selector))&&isInside(focused.behavior)&&focused.behavior.whole&&!focused.behavior.disabled,
      unchangedDraft:focused.hasDraft,reasonStillVisible:!hasFiles||focused.reason?.whole}
    if(mode==='multiple'||(mode==='full'&&width===360&&height===520&&lang==='zh'))await snap(key+'-followup')
  }
  const failures=report.checks.filter(c=>c.key===key&&!c.ok)
  console.log(key,Math.round(row.viewport.shownH),row.reason?.shownH??'-',failures.map(c=>c.tag))
  save()
 }
 report.reads=await page.evaluate(()=>window.reads)
 report.forbidden=await page.evaluate(()=>window.forbidden)
 report.summary={checks:report.checks.length,passed:report.checks.filter(c=>c.ok).length,failed:report.checks.filter(c=>!c.ok).length,samples:report.samples.length,screens:report.screens.length}
 console.log(JSON.stringify(report.summary))
 if(report.errors.length||report.warnings.length||report.forbidden.length||report.requests.length||(built&&report.summary.failed))process.exitCode=1
 }finally{await browser.close()}
}
run().catch(e=>{report.errors.push(e.stack);console.error(e);process.exitCode=1}).finally(save)
