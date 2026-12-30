'use strict'
const fs=require('node:fs'),os=require('node:os'),p=require('node:path'),url=require('node:url'),pp=require('puppeteer-core')
const file=p.resolve(process.argv[2]),dir=p.resolve(process.argv[3]),sleep=ms=>new Promise(s=>setTimeout(s,ms))
fs.mkdirSync(dir,{recursive:false})
const log={app:'EastGenesis review, independent offline QA. The 4 to 0 disabled state confirms a reproduced defect, not an acceptance pass.',startup:[],frames:[],errors:[],blocked:0,problems:[],photos:[],shots:[],exit:false}
const save=()=>fs.writeFileSync(p.join(dir,'checks.json'),JSON.stringify(log,null,2))
async function go(){
 const b=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',userDataDir:fs.mkdtempSync(p.join(os.tmpdir(),'eg-viewer-')),headless:true,args:['--disable-background-networking','--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
 const page=await b.newPage();page.setDefaultTimeout(6500);log.browser=await b.version()
 page.on('pageerror',e=>log.errors.push(e.message?.slice(0,130)))
 page.on('console',msg=>{if(msg.type()==='error')log.errors.push(msg.text().slice(0,200))})
 await page.setRequestInterception(true)
 page.on('request',r=>{if(/^(?:file|about|data|blob):/.test(r.url()))r.continue().catch(()=>{});else{log.blocked++;r.abort().catch(()=>{})}})
 const resize=async(width,height)=>{await page.setViewport({width,height,deviceScaleFactor:1});await sleep(100)}
 const shot=async n=>{await page.screenshot({path:p.join(dir,n+'.png')});log.shots.push(n)}
 const assert=(value,item)=>{if(!value)log.problems.push(item)}
 const nav=async k=>{await page.evaluate(id=>{location.hash='#'+id},k);await page.waitForFunction(k=>!document.querySelector('#'+k).hidden,{},k==='layout'?'evidence':k);await sleep(90)}
 const click=async sel=>{await page.click(sel);await sleep(90)}
 try{
  await resize(1400,944)
  await page.goto(url.pathToFileURL(file).href,{waitUntil:'load'});await sleep(390)
  await shot('home')
  log.startup=await page.evaluate(()=>({title:document.title,images:document.querySelectorAll('#pairs img').length,rows:document.querySelectorAll('.detailrow').length,source:document.querySelectorAll('#records button').length,links:document.querySelectorAll('.document a').length}))
  const images=await page.evaluate(async()=>{
    const c=JSON.parse(document.getElementById('bundle').textContent),broken=[]
    for(const [k,v]of Object.entries(c.gallery)){const img=new Image();img.src=v;try{await img.decode()}catch{broken.push(k)}}
    const expect=[...document.querySelectorAll('[data-json]')].every(el=>c.json[el.dataset.json])&&[...document.querySelectorAll('[data-photo]')].every(el=>c.gallery[el.dataset.photo])
    return {count:Object.keys(c.gallery).length,broken,expect}
  })
  log.images=images;assert(images.expect&&images.broken.length===0,'source references')
  await click('#pairSwitch button:nth-child(2)');await shot('sidebar')
  await click('#pairs .photo');assert(!!await page.$('dialog[open] img'),'open photo');await page.keyboard.press('Escape')
  await click('#mode');await shot('night');await click('#mode')
  await click('#pairSwitch button:first-child')
  await nav('list')
  const counts=[]
  for(const i of [1,2,3,4]){await click('#rowswitch button:nth-child('+i+')');counts.push(await page.$$eval('.detailrow',a=>a.length))}
  log.rowCounts=counts;assert(counts.join(',')==='8,36,5,24','list')
  await click('#rowswitch button:first-child');await shot('cases');await click('#dataRows button')
  assert(await page.$eval('dialog pre',el=>el.innerText.length)>100,'json dialog');await click('#close')
  await nav('evidence')
  for(const btn of await page.$$('#topics button')){
   await btn.click()
   for(const step of await page.$$('#steps button')){
    await step.click()
    await page.$eval('#figure img',im=>im.decode())
    const obj=await page.evaluate(()=>({id:document.querySelector('#figure button').dataset.photo,ref:document.querySelector('#observed button').dataset.json,ok:!!document.querySelector('#figure img').naturalWidth}))
    log.photos.push(obj);assert(obj.ok,obj.id)
   }
  }
  await nav('layout');await shot('evidence')
  await nav('report');await shot('report')
  await click('#report a[data-photo]');assert(!!await page.$('#viewer[open] img'),'report photo');await click('#close')
  await nav('task');await shot('task')
  await click('#task a[href="#checks"]')
  assert(await page.$$eval('.detailrow',a=>a.length===36)&&await page.$eval('#list',el=>!el.hidden),'task link to all 36')
  await nav('report')
  await click('#report a[href="#guide"]')
  assert(await page.$eval('#guide',el=>!el.hidden&&el.querySelectorAll('pre').length>=4),'guide from report')
  await shot('guide')
  await nav('sources')
  log.recordDialogs=0
  for(const btn of await page.$$('#records button')){
    await btn.click()
    const ok=await page.evaluate(()=>{const el=document.querySelector('dialog[open] pre');return !!el&&!!JSON.parse(el.textContent)})
    if(ok)log.recordDialogs++
    await page.keyboard.press('Escape')
    await page.waitForSelector('dialog[open]',{hidden:true})
  }
  assert(log.recordDialogs===log.startup.source&&log.recordDialogs===22,'all records open and parse')
  log.docLinks=await page.evaluate(()=>[...document.querySelectorAll('.document a')].filter(el=>!el.dataset.photo&&!el.dataset.json&&el.hash!=='#checks'&&!document.getElementById(el.hash.slice(1))).map(el=>el.hash))
  assert(!log.docLinks.length,'all outside document links')
  await click('nav a[href="#home"]')
  await click('.actions a[href="#sample"]')
  await page.waitForSelector('#sample:not([hidden])')
  const frame=async()=>{const t=await page.$('#preview');const box=await t.contentFrame();if(!box)throw Error('No sample iframe');await box.waitForSelector('.eg-approval',{timeout:6000});return box}
  const a=await frame()
  await shot('sample');await click('#widths button:nth-child(2)');await sleep(180);await shot('sample-thin')
  for(const n of [2,4])await a.click('.eg-ds-root header button:nth-child('+n+')')
  const readState=async f=>f.evaluate(()=>({density:document.querySelector('.eg-ds-root').dataset.density,theme:document.querySelector('.eg-ds-root').dataset.theme,width:innerWidth,state:document.querySelector('.eg-approval .eg-tag')?.innerText,buttons:document.querySelectorAll('.eg-approval button:enabled').length,hasModal:!!document.querySelector('.eg-dialog')}))
  log.before=await readState(a)
  await a.click('.eg-approval__actions button');await sleep(245);log.during=await readState(a)
  await a.click('.eg-dialog__close');await sleep(650);log.after=await readState(a)
  assert(log.before.buttons===4&&log.before.width===360&&log.before.theme==='light'&&log.before.density==='compact'&&log.during.hasModal&&!log.after.hasModal&&!log.after.buttons,'preview state')
  await a.click('.eg-approval__actions button:last-child')
  await a.click('.eg-approval+div+div button')
  await sleep(500);log.reset=await readState(a)
  assert(!log.reset.buttons&&log.reset.state==='待审批','reset reproduces locked pending')
  await shot('locked')
  await click('#fresh');await sleep(370);log.fresh=await readState(await frame());assert(log.fresh.buttons===4,'preview restart')
  for(const [w,h]of [[1280,820],[1024,768],[920,700],[768,900],[600,730],[390,844],[360,720],[320,640]]){
    await resize(w,h)
    for(const view of ['home','evidence','task','report','sample','list','sources','guide']){
     await nav(view)
     const data=await page.evaluate(()=>{
      const v=document.querySelector('.view:not([hidden])'),q=document.documentElement
      const near=[...document.querySelectorAll('nav a')].map(e=>e.getBoundingClientRect())
      const overlaps=near.some((b,i)=>i>0&&near[i-1].right>b.left+.3)
      return {w:innerWidth,view:v.id,dx:q.scrollWidth-q.clientWidth,overlaps,scrollY,heading:Math.round(v.getBoundingClientRect().top)}
     })
     log.frames.push(data);assert(!data.dx&&!data.overlaps&&data.scrollY<=1,data)
     if(w===360||w===1280&&view==='home'||w===920&&view==='home')await shot(w+'-'+view)
    }
  }
  log.exit=!log.blocked&&!log.errors.length&&!log.problems.length
 }catch(e){log.exception=e.message;console.error(e.message)}finally{save();await b.close()}
 console.log(JSON.stringify({startup:log.startup,images:log.images,blocked:log.blocked,errors:log.errors.slice(0,6),problems:log.problems,frames:log.frames.length,shots:log.shots.length,exit:log.exit}))
 if(!log.exit)process.exitCode=1
}
go().catch(e=>{console.error(e.message);process.exitCode=1})
