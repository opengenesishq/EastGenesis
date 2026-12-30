
'use strict'
const path=require('node:path'),fs=require('node:fs'),url=require('node:url'),os=require('node:os')
const local=require('node:module').createRequire(path.resolve('package.json')),pp=local('puppeteer-core')
const base=__dirname
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const log={scope:'Real React chat views and controls, synthetic workbench host, mock local store and IPC, mock clipboard and audio. No Electron shell, model or backend.',results:[],blocked:0,errors:[],warnings:[]}
const name=process.argv[2]||'smoke', dir=path.join(base,name)
fs.mkdirSync(dir,{recursive:true})
function save(){fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(log,null,2))}
const pageURL=url.pathToFileURL(path.join(base,'chat.html')).href
async function run(){
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
   args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--disable-default-apps','--disable-extensions','--no-default-browser-check','--disable-features=MediaRouter','--host-resolver-rules=MAP * ~NOTFOUND'],userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-chat-headless-'))})
 try{
  const page=await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url())) r.continue().catch(()=>{});else{log.blocked++;r.abort().catch(()=>{})}})
  page.on('pageerror',e=>{console.log('error',e.message);log.errors.push(e.stack?.slice(0,500)||e.message)})
  page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type())){log.warnings.push(msg.text().slice(0,250));console.log('Console',msg.type(),msg.text().slice(0,180))}})
  await page.evaluateOnNewDocument(()=>{try{localStorage.clear()}catch{}})
  page.setDefaultTimeout(3000)
  let scope=''
  const check=(tag,ok,data)=>{const t={scope,tag,ok:!!ok};if(data!==undefined)t.observed=data;log.results.push(t);if(!ok)console.log('FAIL',scope,tag,JSON.stringify(data)?.slice(0,430))}
  const boot=async (view='main',w=360,theme='light',lang='zh',density='comfortable',h=790)=>{
   scope=[view,w,theme,lang,density].join('-')
   await page.setViewport({width:w,height:h,deviceScaleFactor:1})
   await page.goto(pageURL+'?view='+view+'&theme='+theme+'&lang='+lang+'&density='+density,{waitUntil:'load'})
   await page.waitForSelector(view.includes('memory')?'.memory-group':'.composer-input',{visible:true})
   if(!view.includes('memory'))await page.waitForSelector('.composer-context-menu',{timeout:3500})
   await sleep(80)
  }
  const snap=async tag=>{await page.mouse.move(2,2);await sleep(95);await page.screenshot({path:path.join(dir,scope+'-'+tag+'.png')})}
  const click=async (sel,pause=45)=>{await page.click(sel);await sleep(pause)}
  const press=async (key,mod)=>{if(mod)await page.keyboard.down(mod);await page.keyboard.press(key);if(mod)await page.keyboard.up(mod);await sleep(55)}
  const type=async (sel,str)=>{await page.focus(sel);await press('a','Control');if(str)await page.keyboard.sendCharacter(str);else await press('Backspace');await sleep(45)}
  const count=s=>page.$$eval(s,els=>els.length)
  const text=s=>page.$eval(s,e=>e.innerText)
  const val=s=>page.$eval(s,e=>e.value)
  const active=s=>page.evaluate(sel=>document.activeElement.matches(sel),s)
  const disabled=s=>page.$eval(s,e=>e.matches(':disabled'))
  const events=name=>page.evaluate(n=>window.tape.filter(a=>a[0]===n),name)
  const noX=async(tag,sels)=>{
   const bad=await page.$$eval(sels,els=>els.filter(e=>e.getClientRects().length&&!e.closest('details:not([open]) > :not(summary)')&&(e.scrollWidth>e.clientWidth+1||e.getBoundingClientRect().left<-1||e.getBoundingClientRect().right>innerWidth+1)).map(e=>({cls:e.className,x:Math.round(e.getBoundingClientRect().left),w:e.clientWidth,scrollW:e.scrollWidth})))
   check(tag,!bad.length,bad)
  }
  const boxes=sel=>page.$$eval(sel,els=>els.filter(e=>e.getClientRects().length).map(e=>{
    const r=e.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
    return {cls:e.className,label:(e.getAttribute('aria-label')||e.innerText||'').slice(0,25),rect:[r.x,r.y,r.width,r.height].map(Math.round),hit:!!hit&&e.contains(hit),inside:r.x>=-1&&r.right<=innerWidth+1&&r.y>=-1&&r.bottom<=innerHeight+1}
  }))
  const hit=async(tag,sel)=>{const bs=await boxes(sel);check(tag,bs.length&&bs.every(r=>r.hit&&r.inside&&r.rect[2]>=24&&r.rect[3]>=24),bs)}
  const native=async tag=>{
   const unwrapped=await page.$$eval('button,input,select,textarea',els=>els.filter(e=>!e.matches('.eg-btn,.eg-btn-native,.eg-textarea,.eg-select,.eg-input-native,.eg-check-native,input[type=file],input[type=range]')).map(e=>e.outerHTML.slice(0,100)))
   check(tag,!unwrapped.length,unwrapped)
  }
  const ime=async (sel,key,code=0)=>page.$eval(sel,(e,key,code)=>e.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,isComposing:!code,keyCode:code})),key,code)
  const common='body,#root,.app,.main,.chat,.chat-controls,.chat-scroll,.workbench-chat,.composer,.composer-row,.composer-toolbar,.composer-extras,.task-window-toolbar,.task-window-toolbar>div,.conversation-find-controls,.composer-pending-inputs,.session-routing-fields,.task-execution-authority,.composer-permission-popover,.voice-draft-panel,.rewind-panel,.rewind-mode-row,.image-attachment-item,.document-attachment-item,.inline-viz'
  const toolbar='.composer-attach,.composer-model-trigger,.composer-toolbar > details > summary,[data-voice-start],[data-composer-action],.header-more > button,[data-task-sources-launcher],[data-task-window-pin],[data-task-window-main]'
  const search=async()=>{
   await click('.header-more > button')
   await noX('menu overflow','.header-more-menu,.header-more-item')
   const labelFit = await page.$$eval('.header-more-item[data-session-routing-open] > span, [data-header-action^="zoom-"] small',els=>els.map(e=>[e.innerText,e.clientWidth,e.scrollWidth]))
   check('menu label and zoom text fit',labelFit.length>=4&&labelFit.every(r=>r[1]>0&&r[2]<=r[1]+1),labelFit)
   check('menu direct columns',await count('.header-more-item > .header-icon-glyph')>=10)
   await click('[data-header-action="find-conversation"]',95)
   check('find is focused',await active('.conversation-find-controls input'))
   await type('.conversation-find-controls input',(await page.evaluate(()=>document.documentElement.lang))==='zh'?'季度':'quarterly')
   await hit('find hit targets','.conversation-find-controls button')
   const a=await text('.conversation-find-count')
   await ime('.conversation-find-controls input','Enter')
   const b=await text('.conversation-find-count')
   await press('Enter')
   const c=await text('.conversation-find-count')
   await press('Enter','Shift')
   const d=await text('.conversation-find-count')
   check('search results and IME Enter',[a,b,d].every(x=>x.startsWith('1 / 2'))&&c.startsWith('2 / 2'),[a,b,c,d])
   await noX('find overflow',common)
   await press('Escape')
   check('find Esc focus restoration',await active('.header-more > button')&&await count('.conversation-find')===0)
   await press('f','Control')
   check('Ctrl F',await active('.conversation-find-controls input'))
   await press('Escape')
   await click('.header-more > button');await press('Escape')
   check('menu Esc focus restoration',await active('.header-more > button')&&await count('.header-more-menu')===0)
  }
  const smoke=async (...args)=>{
   await boot(...args)
   await noX('rest overflow',common)
   await native('rest controls')
   await hit('toolbar',toolbar)
   await snap('rest')
   await search()
   await click('.composer-model-trigger')
   await noX('model picker overflow',common)
   await native('model picker controls')
   await snap('picker')
   await click('[data-session-model-picker] > button:last-child')
   await click('.composer-permission-menu > summary')
   await click('.task-execution-authority > summary')
   await noX('authority overflow',common)
   await native('authority controls')
   await snap('authority')
   await press('Escape')
   check('permission Esc',await active('.composer-permission-menu > summary')&&await count('.composer-permission-menu[open]')===0)
   await page.evaluate(()=>window.mutateMeta({status:'running'}));await sleep(125)
   await type('.composer-input','补充说明')
   await noX('running overflow',common)
   await hit('running controls',toolbar)
   await snap('running')
   save()
  }
  if(name==='smoke'||name==='matrix'){
    await smoke('main',360,'dark','zh','comfortable',730)
    await smoke('task',360,'light','en','compact',730)
    if(name==='matrix'){
     for(const w of [360,600,1320])for(const view of ['main','task'])for(const theme of ['dark','light']){
       if(w===360&&((view==='main'&&theme==='dark')||(view==='task'&&theme==='light')))continue
       await smoke(view,w,theme,theme==='dark'?'en':'zh',theme==='light'?'comfortable':'compact',w===600?560:820)
     }
    }
  }
  // TESTS
 } catch(e){console.error(e.stack);log.errors.push(e.stack);process.exitCode=1}
 finally {save();await browser.close()}
 const failed=log.results.filter(r=>!r.ok)
 console.log('passed',log.results.length-failed.length,'total',log.results.length,'errors',log.errors.length,'warnings',log.warnings.length,'blocked external',log.blocked)
 if(failed.length||log.errors.length||log.blocked)process.exitCode=1
}
run().catch(e=>{console.error(e.stack);process.exitCode=1})



