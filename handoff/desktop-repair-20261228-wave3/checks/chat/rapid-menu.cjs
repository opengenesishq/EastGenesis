'use strict'
const path=require('node:path'),fs=require('node:fs'),url=require('node:url'),os=require('node:os')
const local=require('node:module').createRequire(path.resolve('package.json')),pp=local('puppeteer-core')
const dir=path.join(__dirname,'rapid-menu')
fs.mkdirSync(dir,{recursive:true})
const log={scope:'Current workspace renderer components in a mock host, synthetic state and IPC, immediate Esc after direct clicks, ArrowDown, Enter or Space, no real grant/send.',results:[],blocked:0,errors:[],warnings:[]}
const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(log,null,2))
const pageURL=url.pathToFileURL(path.join(__dirname,'chat.html')).href
const sel='[data-header-action="density"]'
async function run(){
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
   args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--disable-default-apps','--disable-extensions','--no-default-browser-check','--disable-features=MediaRouter','--host-resolver-rules=MAP * ~NOTFOUND'],userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-chat-rapid-menu-'))})
 try{
  const page=await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url())) r.continue().catch(()=>{});else{log.blocked++;r.abort().catch(()=>{})}})
  page.on('pageerror',e=>log.errors.push(e.stack?.slice(0,500)||e.message))
  page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type()))log.warnings.push(msg.text().slice(0,400))})
  await page.evaluateOnNewDocument(()=>{try{localStorage.clear()}catch{}})
  page.setDefaultTimeout(5000)
  await page.evaluateOnNewDocument(()=>{
    window.menuEvidence=[]
    window.addEventListener('keydown',e=>{
      if(e.key!=='Escape')return
      const menu=document.querySelector('.composer-toolbar > details[open]')
      const row={open:menu?.className||null,focusInside:menu?.contains(document.activeElement)??false,isTrusted:e.isTrusted,time:performance.now()}
      window.menuEvidence.push(row)
      queueMicrotask(()=>{row.escDefaultPrevented=e.defaultPrevented})
      setTimeout(()=>{row.escDefaultPrevented=e.defaultPrevented},0)
    },true)
  })
  for(const view of ['main','task'])for(const w of [360,600,1320]){
    const scope=[view,w].join('-')
    await page.setViewport({width:w,height:790,deviceScaleFactor:1})
    await page.goto(pageURL+'?view='+view+'&theme=light&lang=en&density=compact',{waitUntil:'load'})
    await page.waitForSelector('.composer-context-menu',{visible:true})
    for(const menu of ['composer-permission-menu','composer-context-menu'])for(const mode of ['click','ArrowDown','Enter','Space']){
      const sel='.'+menu+' > summary'
      if(mode==='click')await page.click(sel)
      else {await page.focus(sel);await page.keyboard.press(mode)}
      await page.keyboard.press('Escape')
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      const evidence=await page.evaluate((sel,menu)=>{
        const row=window.menuEvidence.at(-1)
        return {row,closed:!document.querySelector('.composer-toolbar > details[open]'),restored:document.activeElement===document.querySelector(sel),events:window.tape.filter(x=>x[0]!=='sync'),focus:document.activeElement?.tagName}
      },sel,menu)
      const ok=evidence.row?.isTrusted&&evidence.row?.open===menu&&evidence.row?.focusInside&&evidence.row?.escDefaultPrevented&&evidence.closed&&evidence.restored&&evidence.events.length===0
      log.results.push({scope,menu,mode,ok:!!ok,evidence})
      if(!ok)console.error('FAIL',scope,menu,mode,JSON.stringify(evidence))
      if(!evidence.closed)await page.click('.composer-input')
    }
    save()
  }
 }catch(e){console.error(e.stack);log.errors.push(e.stack);process.exitCode=1}
 finally {save();await browser.close()}
 const failed=log.results.filter(r=>!r.ok)
 console.log({ok:log.results.length-failed.length,checks:log.results.length,errors:log.errors.length,warnings:log.warnings.length,external:log.blocked})
 if(log.results.length!==48||failed.length||log.errors.length||log.blocked)process.exitCode=1
}
run().catch(e=>{console.error(e.stack);process.exitCode=1})
