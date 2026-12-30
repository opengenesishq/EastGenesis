'use strict'
const path=require('node:path'),fs=require('node:fs'),url=require('node:url'),os=require('node:os')
const local=require('node:module').createRequire(path.resolve('package.json')),pp=local('puppeteer-core')
const theme=process.argv[2]==='dark'?'dark':'light'
const dir=path.join(__dirname,theme==='dark'?'density-dark':'density')
fs.mkdirSync(dir,{recursive:true})
const log={scope:'Current workspace renderer components in a mock host, synthetic state and IPC, density label geometry and Chrome CDP AX node values. This is not a real screen-reader session.',results:[],blocked:0,errors:[],warnings:[]}
const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(log,null,2))
const pageURL=url.pathToFileURL(path.join(__dirname,'chat.html')).href
const sel='[data-header-action="density"]'
async function run(){
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
   args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--disable-default-apps','--disable-extensions','--no-default-browser-check','--disable-features=MediaRouter','--host-resolver-rules=MAP * ~NOTFOUND'],userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-chat-density-'))})
 try{
  const page=await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url())) r.continue().catch(()=>{});else{log.blocked++;r.abort().catch(()=>{})}})
  page.on('pageerror',e=>log.errors.push(e.stack?.slice(0,500)||e.message))
  page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type()))log.warnings.push(msg.text().slice(0,400))})
  await page.evaluateOnNewDocument(()=>{try{localStorage.clear()}catch{}})
  page.setDefaultTimeout(5000)
  const cdp=await page.createCDPSession()
  await cdp.send('Accessibility.enable')
  for(const lang of ['en','zh'])for(const view of ['main','task'])for(const w of [360,600,1320])for(const density of ['compact','comfortable']){
   const scope=[view,w,theme,lang,density].join('-')
   await page.setViewport({width:w,height:790,deviceScaleFactor:1})
   await page.goto(pageURL+'?view='+view+'&theme='+theme+'&lang='+lang+'&density='+density,{waitUntil:'load'})
   await page.waitForSelector('.composer-context-menu',{visible:true})
   await page.evaluate(async()=>{await document.fonts.ready})
   const record={scope,view,width:w,theme,lang,density,states:[]}
   log.results.push(record)
   for(let pass=0;pass<2;pass++){
    const current=pass===0?density:density==='compact'?'comfortable':'compact'
    const checked=current==='compact'
    await page.click('.header-more > button')
    await page.waitForSelector(sel,{visible:true})
    await page.mouse.move(2,2)
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const dom=await page.$eval(sel,btn=>{
       const describe=el=>{
          const r=el.getBoundingClientRect(),b=btn.getBoundingClientRect()
          const range=document.createRange()
          range.selectNodeContents(el)
          const textWidth=range.getBoundingClientRect().width
          return {text:el.innerText,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,textWidth,spareWidth:r.width-textWidth,left:r.left,right:r.right,inside:r.left>=b.left-0.5&&r.right<=b.right+0.5&&r.left>=-0.5&&r.right<=innerWidth+0.5,overflow:getComputedStyle(el).textOverflow,visuallyShortened:el.scrollWidth>el.clientWidth||r.width+0.5<textWidth}
       }
       return {label:describe(btn.querySelector('span:not(.header-more-check)')),meta:describe(btn.querySelector('small')),role:btn.getAttribute('role'),checked:btn.getAttribute('aria-checked'),title:btn.getAttribute('title'),ariaLabel:btn.getAttribute('aria-label'),density:document.querySelector('.chat').dataset.density}
    })
    const {root}=await cdp.send('DOM.getDocument')
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:sel})
    const {nodes}=await cdp.send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false})
    const node=nodes[0]
    const ax={name:node?.name?.value,role:node?.role?.value,checked:node?.properties?.find(p=>p.name==='checked')?.value?.value,ignored:node?.ignored}
    const expectedLabel=lang==='zh'?'消息密度':'Message density'
    const expectedValue=lang==='zh'?(checked?'紧凑':'舒适'):(checked?'Compact':'Comfortable')
    const expectedName=expectedLabel+' '+expectedValue
    const visualOk=dom.label.text===expectedLabel&&dom.meta.text===expectedValue&&dom.label.clientWidth>0&&dom.meta.clientWidth>0&&!dom.label.visuallyShortened&&!dom.meta.visuallyShortened&&dom.label.inside&&dom.meta.inside&&dom.label.right<=dom.meta.left+0.5
    const ok=visualOk&&dom.density===current&&dom.role==='menuitemcheckbox'&&dom.checked===String(checked)&&!ax.ignored&&ax.role==='menuitemcheckbox'&&String(ax.checked)===String(checked)&&ax.name?.replace(/\s+/g,' ').trim()===expectedName
    record.states.push({stage:pass?'afterToggle':'initial',expectedName,current,ok,visualOk,dom,ax})
    if(pass===0){
       await page.screenshot({path:path.join(dir,scope+'.png')})
       await page.click(sel)
       await page.waitForSelector(sel,{hidden:true})
       await page.waitForSelector('.chat[data-density="'+(checked?'comfortable':'compact')+'"]')
    }
   }
   record.ok=record.states.length===2&&record.states.every(s=>s.ok)
   save()
  }
 }catch(e){console.error(e.stack);log.errors.push(e.stack);process.exitCode=1}
 finally {save();await browser.close()}
 const failed=log.results.filter(r=>!r.ok),states=log.results.flatMap(r=>r.states),shortened=states.filter(s=>s.dom.label.visuallyShortened)
 console.log({ok:log.results.length-failed.length,groups:log.results.length,states:states.length,labelsShortened:shortened.length,failed:failed.map(e=>e.scope),errors:log.errors.length,warnings:log.warnings.length,external:log.blocked})
 console.log('theme',theme,'visual failures',states.filter(s=>!s.visualOk).length,'min spare',Math.min(...states.map(s=>s.dom.label.spareWidth))); if(failed.length)console.log(JSON.stringify(failed[0],null,2))
 if(log.results.length!==24||failed.length||log.errors.length||log.blocked)process.exitCode=1
}
run().catch(e=>{console.error(e.stack);process.exitCode=1})

