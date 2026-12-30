const fs=require('fs'), path=require('path'), crypto=require('crypto'), os=require('os'), assert=require('assert').strict
const source=path.resolve(process.argv[2]), out=path.join(__dirname,process.argv[3]),req=require('module').createRequire(path.resolve(source,'package.json'))
const puppeteer=req('puppeteer-core'), esbuild=req('esbuild')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const report={version:3,errors:[],warnings:[],network:[],cases:[],checks:[],screens:{},sources:{}}, save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
function verify(id,ok,detail){report.checks.push({id,ok:!!ok,...(detail?{detail}:{})});if(!ok)console.log('FAIL',id,detail)}
async function main(){
 fs.mkdirSync(out)
 const build=await esbuild.build({absWorkingDir:source,write:false,metafile:true,plugins:[{name:'inert',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'worker'}));build.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:"export default class NoWorker { constructor(){throw Error('Worker not expected')} }"}))}}],stdin:{sourcefile:'test.tsx',loader:'tsx',resolveDir:source,contents:fs.readFileSync(path.join(__dirname,'fixture-tall.tsx'),'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(out,'sample.js')})
 for(const k of Object.keys(build.metafile.inputs).map(k=>k.split("?")[0]).filter(k=>/^(src|resources)\//.test(k)).sort())report.sources[k]=hash(path.join(source,k))
 const chrome=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-long-')),args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']})
 report.browser=await chrome.version()
 try{
 const configurations=[
 ['narrow',360,680,244,'en','dark','compact',1,false],
 ['desktop',1320,860,244,'zh','light','comfortable',1,false],
 ['small',320,700,101,'zh','light','comfortable',1.25,false],
 ['boundary',720,770,100,'en','dark','compact',1,true]]
 for(const [id,width,height,size,lang,theme,density,scale,task] of configurations.filter(c=>!process.argv[4]||process.argv[4].split(',').includes(c[0]))){
 const p=await chrome.newPage(),info={id,width,height,size,lang,theme,density,scale,task,frames:[]}
 report.cases.push(info)
 const check=(key,ok,desc)=>verify(id+'/'+key,ok,desc)
 p.on('pageerror',err=>{console.error('ERROR',String(err.stack||err).slice(0,270));report.errors.push(String(err).slice(0,350))})
 p.on('console',msg=>{if(['error','warn','warning'].includes(msg.type())){console.error('WARN',msg.text().slice(0,220));report.warnings.push(msg.text().slice(0,300))}})
 await p.setRequestInterception(true)
 p.on('request',r=>{if(r.url()==='http://localhost/test-eg')return r.respond({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id=root></div>'});if(r.url()==='http://localhost/favicon.ico')return r.respond({status:204,body:''});if(/^(?:data|blob):/i.test(r.url()))return r.continue();report.network.push('blocked');r.abort()})
 await p.setViewport({width,height,deviceScaleFactor:1})
 await p.goto('http://localhost/test-eg')
 await p.addStyleTag({content:build.outputFiles.find(f=>f.path.endsWith('.css')).text})
 await p.addScriptTag({content:build.outputFiles.find(f=>f.path.endsWith('.js')).text})
 const settle=async(frames=4)=>p.evaluate(frames=>new Promise(resolve=>{function step(){if(--frames<=0)resolve();else requestAnimationFrame(step)}requestAnimationFrame(step)}),frames)
 const shot=async(name)=>{const file=id+'-'+name+'.png';await p.screenshot({path:path.join(out,file),captureBeyondViewport:false});report.screens[file]=hash(path.join(out,file))}
 const state=async label=>{
 const data=await p.evaluate(()=>{
 const q=s=>document.querySelector(s),qa=s=>[...document.querySelectorAll(s)],scroll=q('.chat-scroll'),s=scroll.getBoundingClientRect(),virtual=q('.chat-virtual-list'),rows=qa('[data-chat-message-id]'),selected=q('.chat-find-selected'),find=q('.conversation-find'),input=q('.conversation-find input'),copy=q('.chat-find-selected .markdown-copy-code')
 const rect=e=>e.getBoundingClientRect(),visible=e=>!!e&&rect(e).top<s.bottom-3&&rect(e).bottom>s.top+3, overflow=e=>e?e.scrollWidth-e.clientWidth:0
 const bounds=e=>e&&Object.fromEntries(['top','left','width','height','bottom','right'].map(x=>[x,Math.round(rect(e)[x])]))
 const summary=e=>e&&{box:bounds(e),overflow:overflow(e),overflowX:getComputedStyle(e).overflowX,left:e.scrollLeft}
 const media=(sel)=>summary(selected?.querySelector(sel))
 const mark=q('.conversation-find-excerpt mark'),excerpt=q('.conversation-find-excerpt'),container=selected?.querySelector('.markdown-table-scroll'),last=selected?.querySelector('tr:last-child td:last-child')
 const inside=(r,box)=>!!r&&r.top>=box.top-1&&r.bottom<=box.bottom+1&&r.left>=box.left-1&&r.right<=box.right+1
 const markVisible=mark&&inside(mark.getClientRects()[0],rect(excerpt))
 const final=selected&&[...selected.querySelectorAll('.markdown p')].find(el=>el.textContent.includes('FinalLineAnchor'))
 const endInView=final&&inside(rect(final),s)
 const lastCell=last&&inside(rect(last),s)&&(!container||inside(rect(last),rect(container)))
 const shown=rows.filter(visible).map(r=>r.dataset.chatMessageId)
 const rowTops=Object.fromEntries(rows.filter(visible).map(r=>[r.dataset.chatMessageId,Number((rect(r).top-s.top).toFixed(2))]))
 return {rowTops,markVisible,endInView,lastCell,tableRegion:summary(container),doc:overflow(document.documentElement),scroll:summary(scroll),scrollTop:Math.round(scroll.scrollTop),remaining:Math.round(scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight),virtual:!!virtual,total:virtual?.dataset.totalMessages,mounted:rows.length,first:rows[0]?.dataset.chatMessageId,last:rows.at(-1)?.dataset.chatMessageId,shown,overlap:rows.some((r,i)=>i&&rect(rows[i-1]).bottom-rect(r).top>1),find:summary(find),input:summary(input),focus:input&&input===document.activeElement,count:q('.conversation-find-count')?.innerText,mark:q('.conversation-find-excerpt mark')?.textContent,selected:selected?.dataset.chatMessageId,selection:summary(selected),visible:visible(selected),pre:media('pre'),code:media('pre code'),table:media('table'),inline:media('p'),copy:summary(copy),copyHit:copy&&copy.contains(document.elementFromPoint(rect(copy).left+rect(copy).width/2,rect(copy).top+rect(copy).height/2))}
 })
 const f={label,...data}; info.frames.push(f);if(process.argv[4])console.log(label,f.selected,f.shown.join(','),'overflow',f.scroll.overflow,f.selection?.overflow,'table',f.table?.box?.width,'copy',f.copyHit,'remaining',f.remaining,'count',f.count,'mounted',f.mounted);return f
 }
 await p.evaluate(x=>window.mount(x),info)
 await p.waitForSelector('.chat-scroll .markdown',{visible:true,timeout:4000});await settle(11)
 let initial=await state('initial')
 await shot('initial')
 check('starts-at-last',initial.shown.includes('m'+(size-1))&&initial.remaining<80)
 check('threshold',size>100?initial.virtual&&+initial.total===size&&initial.mounted<size/2:!initial.virtual&&initial.mounted===size)
 const wheel=async deltaY=>{const r=await p.$eval('.chat-scroll',e=>{const r=e.getBoundingClientRect();return [r.left+r.width*.6,r.top+r.height*.55]});await p.mouse.move(...r);await p.mouse.wheel({deltaY});await settle(10)}
 await wheel(-2100)
 const earlier=await state('earlier')
 check('wheel-up',earlier.scrollTop<initial.scrollTop-500&&earlier.shown.length>0&&!earlier.shown.includes('m'+(size-1)))
 await wheel(-70000)
 const top=await state('first')
 check('first-reachable',top.shown.includes('m0')&&top.scrollTop<=1)
 await wheel(70000)
 const bottom=await state('last')
 check('last-reachable',bottom.shown.includes('m'+(size-1))&&bottom.remaining<80)
 const exp=await p.evaluate(()=>window.expected)
 const ctrl=async key=>{await p.keyboard.down('Control');await p.keyboard.press(key);await p.keyboard.up('Control')}
 const input='.conversation-find input'
 const find=async (query,label,expected)=>{
  await p.focus(input);await ctrl('a');await p.keyboard.sendCharacter(query);await settle(6)
  const f=await state(label)
  check(label+'-selected',f.selected==='m'+expected&&f.visible,{selected:f.selected,shown:f.shown})
  check(label+'-width',f.scroll.overflow<2&&(f.selection?.overflow??Infinity)<2&&f.doc<2&&f.find.overflow<2,{chat:f.scroll.overflow,row:f.selection?.overflow,window:f.doc,find:f.find.overflow})
  return f
 }
 await p.focus('.header-more>button')
 await ctrl('f');await p.waitForSelector(input,{visible:true,timeout:2200});await settle()
 const opened=await state('open')
 check('ctrl-f-focus',opened.focus&&opened.find?.overflow<2)
 const copy=async (kind,expect,tag,fail=false)=>{
 const sel='.chat-find-selected [data-copy-kind="'+kind+'"]'
 const before=await p.evaluate(f=>{window.rejectCopy=f;return window.log.copies.length},fail)
 if(!await p.$(sel)){check(tag,false,{reason:'no selected message was mounted'});return}
 await p.hover(sel);await p.click(sel);await settle(2)
 const after=await p.$eval(sel,(e,expected)=>({label:e.getAttribute('aria-label'),title:e.title,state:e.dataset.copyState,n:window.log.copies.length,exact:window.log.copies.at(-1)===expected}),expect)
 check(tag,after.label&&after.title===after.label&&(fail?after.state==='failed'&&after.n===before:after.state==='copied'&&after.n===before+1&&after.exact),after)
 }
 const first=await find(exp.mark.toLowerCase(),'literal',exp.a)
 check('counts-messages',first.count.startsWith('1 / 3 ')&&first.mark===exp.mark&&first.markVisible)
 await copy('message',exp.assistant,'copy-public-only')
 await p.focus(input)
 const move=async (method,expected,index)=>{
  if(method==='previous'||method==='next')await p.click('.conversation-find [title="'+(method==='previous'?'Shift+Enter':'Enter')+'"]')
  else {await p.focus(input);if(method==='back')await p.keyboard.down('Shift');await p.keyboard.press('Enter');if(method==='back')await p.keyboard.up('Shift')}
  await settle(7);if(!await p.$('.chat-find-selected'))await settle(30);const f=await state(method);if(method==='forward')await shot('second-match')
  check(method,f.visible&&f.selected==='m'+expected&&f.count.startsWith(index+' / 3 ')&&f.markVisible,{selected:f.selected,shown:f.shown,count:f.count})
 }
 await move('forward',exp.b,2)
 await copy('message',exp.user,'copy-user')
 await move('last-match',exp.c,3)
 await move('wrap-first',exp.a,1)
 await move('back',exp.c,3)
 await move('previous',exp.b,2)
 await move('next',exp.c,3)
 await p.focus(input);await ctrl('a');await p.keyboard.sendCharacter('privateFixtureOnly');await settle()
 const missing=await state('hidden')
 check('private-not-searched',missing.count.startsWith('0 / 0 ')&&!missing.selected&&!missing.mark&&await p.$$eval('.conversation-find [title*="Enter"]',arr=>arr.length===2&&arr.every(e=>e.disabled)))
 await p.keyboard.press('Escape');await settle()
 check('esc-restores-focus',await p.evaluate(()=>!document.querySelector('.conversation-find')&&document.activeElement.matches('.header-more>button')))
 await p.click('.header-more>button');await p.waitForSelector('[data-header-action="find-conversation"]',{visible:true,timeout:1500});await p.click('[data-header-action="find-conversation"]');await settle()
 check('menu-opens-search',await p.evaluate(()=>document.activeElement.matches('.conversation-find input')))
 const block=await find('LongCodeBlock','code',11)
 check('code-local-scroll',block.code?.overflow>0&&block.code.overflowX==='auto'&&block.copyHit,block.code)
 await shot('code')
 const end=await find('endLabel";','code-end',11)
 check('code-end-in-view',end.code.left>0&&Math.abs(end.code.overflow-end.code.left)<5&&end.copyHit,{left:end.code.left,overflow:end.code.overflow})
 await copy('code',exp.code,'copy-error',true)
 await copy('code',exp.code,'copy-retry')
 await shot('code-copied')
 const table=await find('WideEventGrid','table',21)
 await shot('table')
 const region='.chat-find-selected .markdown-table-scroll'
 const access=await p.evaluate(selector=>{const el=document.querySelector(selector);return el&&{index:el.tabIndex,label:el.getAttribute('aria-label'),role:el.getAttribute('role'),cols:el.querySelectorAll('th').length,headHeight:el.querySelector('thead')?.getBoundingClientRect().height}},region)
 check('wide-table-named',access?.index===0&&access.label&&access.role==='region'&&access.cols===30&&access.headHeight<50,access)
 let shift=0
 if(access?.index===0){await p.focus(region);await p.keyboard.press('ArrowRight');await settle(6);shift=await p.$eval(region,e=>e.scrollLeft)}
 check('table-arrow',shift>0,{shift})
 const lastCell=await find('C32','table-end',21)
 check('last-cell-visible',lastCell.lastCell&&lastCell.tableRegion?.left>0,{lastCell:lastCell.lastCell,region:lastCell.tableRegion})
 await shot('table-end')
 const short=await find('ShortGrid','small-table',23)
 check('small-table-no-extra-stop',short.table?.box.width<short.selection?.box.width&&await p.evaluate(()=>!document.querySelector('.chat-find-selected .markdown-table-scroll[tabindex]')))
 for(const [name,n] of [['LongInlinePath',31],['LongUserPath',40],['EventNoticeName',51],['EventErrorName',53],['LargeToken',55],['FinalLineAnchor',47]]){
  const f=await find(name,name,n)
  if(n===47){
   check('actual-final-line-visible',f.endInView,{endInView:f.endInView})
   check('preview-final-line-visible',f.markVisible,{markVisible:f.markVisible})
   await shot('last-line')
  }
 }
 await p.focus(input);await p.keyboard.press('Escape');await settle()
 const previous=await state('before-append')
 await p.evaluate(()=>window.append());await settle(9)
 const pushed=await state('while-reading')
 await shot('after-append')
 const anchor=previous.shown[0],oldTop=previous.rowTops[anchor],newTop=pushed.rowTops[anchor]
 check('preserve-reading',pushed.shown[0]===anchor&&Math.abs(oldTop-newTop)<=1&&!pushed.shown.includes('m'+size),{before:previous.shown,after:pushed.shown,oldTop,newTop})
 if(size===100)check('threshold-after-append',pushed.virtual&&+pushed.total===101&&pushed.mounted>0&&pushed.mounted<50)
 await wheel(70000)
 const arrived=await state('new-tail')
 check('append-reachable',arrived.shown.includes('m'+size)&&arrived.remaining<80,{shown:arrived.shown,remaining:arrived.remaining})
 await p.evaluate(()=>window.append());await settle(9)
 const next=await state('follow-tail')
 check('follow-newest',next.shown.includes('m'+(size+1))&&next.remaining<80,{shown:next.shown,remaining:next.remaining})
 check('no-overlap',info.frames.every(f=>!f.overlap&&f.shown.length),info.frames.filter(f=>f.overlap||!f.shown.length).map(f=>f.label))
 const logs=await p.evaluate(()=>window.log)
 info.calls=logs.calls
 check('only-three-clipboard-writes',!logs.blocked.length&&!logs.writes.length&&logs.copies.length===3,{blocked:logs.blocked,writes:logs.writes,copies:logs.copies.length})
 console.log(id,'done',info.frames.length)
 await p.close();save()
 }
 }finally{await chrome.close()}
 verify('product-loaded',['Markdown.tsx','conversation-find.tsx','conversation-find.css','ChatView.tsx','MessageItem.tsx','CopyButton.tsx','AppListView.tsx'].every(name=>Boolean(report.sources['src/renderer/src/components/'+name])))
 const drift=Object.keys(report.sources).filter(f=>hash(path.join(source,f))!==report.sources[f])
 verify('input-drift',!drift.length,drift)
 verify('page-errors',!report.errors.length)
 verify('console-errors',!report.warnings.length)
 verify('no-network',!report.network.length)
 report.summary={sources:Object.keys(report.sources).length,checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length,frames:report.cases.reduce((s,c)=>s+c.frames.length,0),images:Object.keys(report.screens).length}
 console.log(report.summary)
 save()
 if(report.summary.failed)process.exitCode=1
}
main().catch(e=>{console.error(e);report.errors.push(String(e));if(fs.existsSync(out))save();process.exitCode=2})
