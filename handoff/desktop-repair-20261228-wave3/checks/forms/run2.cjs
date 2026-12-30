const fs=require('fs'),p=require('path'),{pathToFileURL}=require('url')
const req=require('module').createRequire(p.resolve('package.json'))
const root=__dirname,out=p.join(root,process.argv[2]||'run1')
fs.mkdirSync(out)
const report={errors:[],blocked:[],views:[],tests:[]}
const mock={
 'useProjectDebugger':"export const useProjectDebugger=()=>({state:{status:'idle'},activeId:'s',targets:[],breakpoints:[],addBreakpoint:(...args)=>window.calls.push(['debug',...args])})",
 'useProjectRefactor':"export const useProjectRefactor=()=>({defaultPath:'src/sample.ts',activeId:'s',previewRename:(...args)=>window.calls.push(['rename',...args])})",
 'BrowserTabStrip':"export default ()=>null",
 'BrowserSiteControls':"export default ()=>null"
}
async function run(){
 const plugins=[{name:'mock',setup(build){
  build.onLoad({filter:/[\\/]StudioResultPanel\.tsx$/},({path})=>({contents:fs.readFileSync(path,'utf8')+'\nexport {ArtifactRow,ZH,EN}\n',loader:'tsx'}))
  build.onResolve({filter:/^\.\/(useProjectDebugger|useProjectRefactor|BrowserTabStrip|BrowserSiteControls)$/},({path})=>({path:path.slice(2),namespace:'mock'}))
  build.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mock[args.path],loader:'js'}))
 }}]
 await req('esbuild').build({plugins,stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fs.readFileSync(p.join(root,'fixture2.tsx'),'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:p.join(out,'app.js')})
 const index=p.join(out,'index.html')
 fs.writeFileSync(index,'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="app.css"></head><body><div id="root"></div><script src="app.js"></script></body></html>')
 const browser=await req('puppeteer-core').launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']})
 try{
 const page=await browser.newPage()
 page.on('pageerror',e=>{report.errors.push(e.message);console.log(e.message)})
 page.on('console',m=>{if(['error','warning','warn'].includes(m.type())){report.errors.push(m.text());console.log(m.text().slice(0,240))}})
 page.on('request',r=>{if(/^https?:/.test(r.url()))report.blocked.push('blocked')})
 page.setDefaultTimeout(2000)
 await page.setViewport({width:1180,height:1000})
 await page.setOfflineMode(true)
 await page.goto(pathToFileURL(index).href,{waitUntil:'load'})
 const cdp=await page.createCDPSession()
 const wait=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
 const click=async(s)=>{await page.click(s);await wait()}
 const press=async(s)=>{await page.focus(s);await page.keyboard.press('Enter');await wait()}
 const fill=async(s,val)=>{await page.click(s,{clickCount:3});await page.keyboard.press('Backspace');await page.type(s,val);await wait()}
 const mount=async(key,lang)=>{
   await page.evaluate((key,lang)=>window.mount(key,lang),key,lang)
   await wait()
   if(key==='studio') await click('[data-artifact-attach]')
   if(key==='evidence') await click('[data-acceptance-add-evidence]')
   await page.waitForSelector('form button[type=submit]')
   const view=await page.evaluate(()=>{
    const q=s=>[...document.querySelectorAll(s)]
    return {submits:q('form button[type=submit]').length,controls:q('form button,form input,form textarea,form select').length,
      unnamed:q('form input,form textarea,form select').filter(e=>!e.labels?.length&&!e.hasAttribute('aria-label')&&!e.hasAttribute('aria-labelledby')).map(e=>e.className)}
   })
   const {nodes}=await cdp.send('Accessibility.getFullAXTree')
   const buttons=nodes.filter(n=>!n.ignored&&n.role.value==='button')
   view.buttons=buttons.length;view.unnamedButtons=buttons.filter(n=>!n.name?.value?.trim()).length
   view.badEntries=nodes.filter(n=>!n.ignored&&['textbox','spinbutton','combobox','checkbox'].includes(n.role.value)&&!n.name?.value?.trim()).map(n=>n.role.value)
   report.views.push({key,lang,...view})
   if(view.unnamed.length||view.submits!==1||view.unnamedButtons||view.badEntries.length)console.log('AX',key,view)
 }
 const submit='form button[type=submit]'
 const check=async(label,fn)=>{
   const sample=await page.evaluate(()=>({submitted:window.submits,invalid:window.invalid,calls:window.calls}))
   const pass=Boolean(fn(sample))
   report.tests.push({label,pass,...sample})
   if(!pass)console.log('FAIL',label,sample)
 }
 const checkOne=async(label,call)=>check(label,s=>s.submitted.length===1&&s.submitted[0][1]&&s.calls.length===1&&s.calls[0][0]===call)
 const checkNone=async(label,invalid=false)=>check(label,s=>!s.submitted.length&&!s.calls.length&&(!invalid||!!s.invalid.length))
 const trigger=(key,field)=>key==='zh'?press(field):click(submit)
 for(const lang of ['zh','en']){
  const test=(k)=>mount(k,lang)
  const mode=lang==='zh'?'Enter':'Click'
  console.log('Start',mode)
  await test('author')
  await click(submit);await checkNone(mode+' criterion required',true)
  await fill('form textarea','valid');await press('form textarea');await checkNone(mode+' criterion newline')
  await click(submit);await checkOne(mode+' criterion submit','saveWorkflowAcceptance')
  await test('evidence');await click(submit);await checkNone(mode+' evidence required',true)
  await fill('form input','A');await press('form textarea');await checkNone(mode+' evidence newline')
  await trigger(lang,'form input');await checkOne(mode+' evidence submit','createWorkflowEvidence')
  await test('studio');await click(submit);await checkNone(mode+' artifact required',true)
  await fill('form input','B');await press('form textarea');await checkNone(mode+' artifact newline')
  await trigger(lang,'form input');await checkOne(mode+' artifact submit','onAttach')
  await test('prefs');await press('form input');await checkNone(mode+' origin empty')
  await fill('form input','https://'+lang+'.invalid'); await trigger(lang,'form input');await checkOne(mode+' origin submit','saveBrowserPreferences')
  await test('debug');await press('form input');await checkNone(mode+' path empty')
  await fill('form input','src/sample.ts');await fill('form input[type=number]','0');await trigger(lang,'form input');await checkNone(mode+' breakpoint min 1',true)
  await fill('form input[type=number]','7');await trigger(lang,'form input');await checkOne(mode+' breakpoint submit','debug')
  await test('plugins');await press('form input');await checkNone(mode+' source empty')
  await fill('form input','Source');await fill('form input[type=url]','broken');await trigger(lang,'form input[type=url]');await checkNone(mode+' url invalid',true)
  await fill('form input[type=url]','https://site.invalid/data.json');await trigger(lang,'form input[type=url]');await checkOne(mode+' source submit','addPluginCatalogSource')
  await test('refactor');await press('form input');await checkNone(mode+' rename empty')
  await fill('form .refactor-name-field input','name');await fill('form input[type=number]','0');await trigger(lang,'form input');await checkNone(mode+' refactor min 1',true)
  await fill('form input[type=number]','2');await trigger(lang,'form input');await checkOne(mode+' refactor submit','rename')
  await test('research');await press('form input');await checkNone(mode+' research empty')
  await fill('form input','sources');await trigger(lang,'form input');await checkOne(mode+' research submit','authorizeAssistantSearch')
  await test('browser');await press('form input');await checkNone(mode+' browser empty')
  await fill('form input','site.invalid');await trigger(lang,'form input');await checkOne(mode+' browser submit','navigateBrowser')
  await click('form button[type=button]');await check(mode+' browser back non-submit',s=>s.submitted.length===1&&s.calls.length===2&&s.calls[1][0]==='browserGoBack')
 }
 await page.evaluate(()=>window.mount('embedded'));await wait()
 report.embedded={}
 for(const [label,options] of Object.entries({composing:{isComposing:true},code229:{keyCode:229},repeat:{repeat:true},valid:{}})){
  await page.evaluate(opts=>{
    window.calls=[]
    const e=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Enter',...opts})
    document.querySelector('.browser-url').dispatchEvent(e)
    window.note={isComposing:e.isComposing,keyCode:e.keyCode,repeat:e.repeat,consumed:e.defaultPrevented}
  },options);await wait()
  report.embedded[label]=await page.evaluate(()=>({calls:window.calls.map(c=>c[0]),...window.note}))
 }
 console.log('embedded',report.embedded)
 console.log('Test count',report.tests.length,'pass',report.tests.filter(v=>v.pass).length,'Views',report.views.length,'errors',report.errors.length,'network',report.blocked.length)
 }finally{await browser.close();fs.writeFileSync(p.join(out,'report.json'),JSON.stringify(report,null,2))}
}
run().catch(e=>{console.error(e);process.exitCode=1})
