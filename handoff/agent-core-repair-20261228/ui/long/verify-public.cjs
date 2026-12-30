const fs=require('fs'), path=require('path'), crypto=require('crypto'), os=require('os'), assert=require('assert').strict
const source=path.resolve(process.argv[2]), out=path.join(__dirname,process.argv[3]),req=require('module').createRequire(path.resolve(source,'package.json'))
const puppeteer=req('puppeteer-core'), esbuild=req('esbuild')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const report={version:3,errors:[],warnings:[],network:[],cases:[],checks:[],screens:{},sources:{}}, save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
function verify(id,ok,detail){report.checks.push({id,ok:!!ok,...(detail?{detail}:{})});if(!ok)console.log('FAIL',id,detail)}
async function main(){
 fs.mkdirSync(out)
 const build=await esbuild.build({absWorkingDir:source,write:false,metafile:true,plugins:[{name:'inert',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'worker'}));build.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:"export default class NoWorker { constructor(){throw Error('Worker not expected')} }"}))}}],stdin:{sourcefile:'test.tsx',loader:'tsx',resolveDir:source,contents:fs.readFileSync(path.join(__dirname,'fixture-public.tsx'),'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(out,'sample.js')})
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

 const input='.conversation-find input'
 const ctrl=async key=>{await p.keyboard.down('Control');await p.keyboard.press(key);await p.keyboard.up('Control')}
 await p.evaluate(config=>window.mount(config),info)
 await p.waitForSelector('.chat-scroll .markdown',{visible:true,timeout:5000})
 await settle(12)
 const exp=await p.evaluate(()=>window.expected)
 const read=async label=>{
   const data=await p.evaluate(()=>{
     const q=s=>document.querySelector(s),m=q('.chat-find-selected'),scroll=q('.chat-scroll'),view=scroll.getBoundingClientRect()
     const h=CSS.highlights.get('eg-conversation-hit'),hit=h&&[...h][0],rect=hit?.getClientRects()[0],ctx=hit?.startContainer.parentElement
     const details=ctx?.closest('details'),pre=ctx?.closest('pre'),box=pre?.getBoundingClientRect()
     const inside=r=>!!r&&rect?.top>=r.top-1&&rect?.bottom<=r.bottom+1&&rect?.left>=r.left-1&&rect?.right<=r.right+1
     const source=q('.conversation-find-source'),mark=q('.conversation-find-excerpt mark'),markBox=q('.conversation-find-excerpt')
     return {
       source:source?.textContent,mark:mark?.textContent,visiblePreview:mark&&mark.getClientRects()[0].top>=markBox.getBoundingClientRect().top-1,
       focus:document.activeElement.className,header:document.activeElement.matches('.header-more>button'),composer:document.activeElement.matches('.composer-input'),
       selected:m?.dataset.chatMessageId,hit:hit?.toString(),visible:inside(view)&&(!pre||inside(box)),details:details?.open,kind:details?.className,
       maxOverflow:Math.max(document.documentElement.scrollWidth-innerWidth,scroll.scrollWidth-scroll.clientWidth,(m?.scrollWidth??0)-(m?.clientWidth??0)),
       hasHit:!!h,privateOpen:!!q('.thinking-block[open]'),count:q('.conversation-find-count')?.textContent,search:!!q('.conversation-find'),
       sourcePre:!!pre,sourceScroll:pre?.scrollTop,visibleSource:!!source&&source.getBoundingClientRect().height>0
     }
   })
   info.frames.push({label,...data})
   return data
 }
 const search=async (term,label)=>{
   await p.focus(input);await ctrl('a');await p.keyboard.sendCharacter(term);await settle(15)
   const state=await read(label)
   check(label+'-no-privacy-or-overflow',!state.privateOpen&&state.maxOverflow<2,state)
   return state
 }
 const checkHit=async (term,label,n,details)=>{
   const state=await search(term,label)
   check(label+'-exact-text',state.selected==='m'+n&&state.hit===term&&state.visible&&!state.source&&state.mark===term&&state.visiblePreview,state)
   if(details)check(label+'-opened',state.details&&(!details.pre||state.sourcePre)&&(!details.scroll||state.sourceScroll>0),state)
   await shot(label)
 }
 const close=async (label,key)=>{
   await p.focus(input);await p.keyboard.press('Escape');await settle()
   const state=await read(label)
   check(label,!state.search&&!state.hasHit&&state[key],state)
 }
 const opened=await read('start')
 check('auto-composer-origin',opened.composer,opened)
 await ctrl('f');await p.waitForSelector(input,{visible:true,timeout:3000})
 await checkHit('核验交付','user-context',20,{})
 await p.click('.chat-find-selected [data-copy-kind=message]');await settle()
 check('copy-user-exact',await p.evaluate(()=>window.log.copies.at(-1)===window.expected.prompt))
 await p.focus(input);await ctrl('f');await settle(6)
 await close('escape-to-composer','composer')
 await p.click('.header-more>button')
 await p.waitForSelector('[data-header-action="find-conversation"]',{visible:true,timeout:2000})
 await p.click('[data-header-action="find-conversation"]');await settle()
 for(const [term,num] of [['hiddenURLPath',5],['**sourceMarker**',7]]){
   const state=await search(term,'source-'+num)
   const expected=lang==='zh'?'仅匹配 Markdown 源码第 '+num+' 行':'Markdown source only · line '+num
   check('source-'+num+'-exact-location',state.source===expected&&state.visibleSource&&state.selected==='m25'&&!state.hasHit&&state.mark===term&&state.visiblePreview,state)
   await shot('source-'+num)
 }
 await p.click('.chat-find-selected [data-copy-kind=message]');await settle()
 check('copy-markdown-public-only',await p.evaluate(()=>window.log.copies.at(-1)===window.expected.md))
 await close('menu-escape-to-header','header')
 await p.focus('.composer-input');await ctrl('f');await p.waitForSelector(input,{visible:true,timeout:2000})
 await checkHit('innerCodeToken','spec-folded',35,{pre:true})
 await checkHit('invalidEndTarget','spec-invalid',37,{pre:true,scroll:true})
 await checkHit('FinalLineAnchor','last-line',47)
 const hidden=await search('secretInternalText','private')
 check('private-not-found',!hidden.source&&!hidden.hasHit&&!hidden.mark&&!hidden.selected&&hidden.count.startsWith('0 / 0 '),hidden)
 await close('second-escape-to-composer','composer')
 const logs=await p.evaluate(()=>window.log)
 check('only-two-in-memory-copies',!logs.blocked.length&&!logs.writes.length&&logs.copies.length===2,{blocked:logs.blocked,writes:logs.writes,copies:logs.copies.length})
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
