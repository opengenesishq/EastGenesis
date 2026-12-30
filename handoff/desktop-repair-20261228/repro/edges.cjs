'use strict'
// Use in a temporary copy. No IPC or actual operations. Incoming JS callers can provide an explicit native type. Callback is now optional in R4.
const fs=require('node:fs'),os=require('node:os'),p=require('node:path'),url=require('node:url'),pp=require('puppeteer-core'),esbuild=require('esbuild')
const dir=p.resolve(process.argv[2]),sleep=ms=>new Promise(s=>setTimeout(s,ms))
fs.mkdirSync(dir,{recursive:false})
const result={scope:'Isolated Chrome. Project EG components. Product PermissionBar is rendered for static comparison only. Stubbed translations and store, synthetic request, no real IPC or authority. No permission clicks.'}
const save=()=>fs.writeFileSync(p.join(dir,'result.json'),JSON.stringify(result,null,2)+'\n')
async function main(){
 const browser=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',userDataDir:fs.mkdtempSync(p.join(os.tmpdir(),'eg-controls-')),headless:true,args:['--disable-background-networking','--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage()
  result.browser=await browser.version()
  result.blocked=0;result.errors=[]
  page.on('pageerror',e=>result.errors.push(e.name))
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(?:file|about|data|blob):/.test(r.url()))r.continue().catch(()=>{});else{result.blocked++;r.abort().catch(()=>{})}})
  const size=async(width,height)=>{await page.setViewport({width,height,deviceScaleFactor:1});await sleep(220)}
  const click=async sel=>{await page.click(sel);await sleep(175)}
  const center=async sel=>{await page.$eval(sel,b=>b.scrollIntoView({block:'center'}));await sleep(175)}
  const snap=async name=>{await page.mouse.move(4,4);await sleep(160);await page.screenshot({path:p.join(dir,name+'.png')})}
  page.setDefaultTimeout(7000)

  result.warnings=[]
  page.on('console',async msg=>{
    if(msg.type()==='error'&&msg.text().includes('checked'))result.warnings.push(msg.text().replace(/file:\S+/g,'[bundle]').slice(0,690))
  })
  const raw=fs.readFileSync('src/renderer/src/i18n.ts','utf8')
  const tr={}
  for(const k of ['permissionRequest','permissionRequestCapabilities','allow','deny','allowTemporary']){
    tr[k]=raw.match(new RegExp('\\b'+k+": \\{ zh: '([^']+)'"))[1]
  }
  const stub={
    name:'no-IPC',setup(builder){
      builder.onResolve({filter:/^\.\.\/(store|i18n)$/},args=>args.importer.endsWith('PermissionBar.tsx')?{path:args.path,namespace:'static'}:undefined)
      builder.onLoad({filter:/.*/,namespace:'static'},()=>({contents:'const tr='+JSON.stringify(tr)+';export const useT=()=>k=>tr[k];export const useStore=read=>read({settings:{language:"zh"},respondPermission(){throw Error("No runtime")}});'}))
    }
  }
  const bundle=await esbuild.build({entryPoints:['edges.tsx'],bundle:true,platform:'browser',jsx:'automatic',minify:false,metafile:true,outfile:p.join(dir,'edges.js'),plugins:[stub],define:{'process.env.NODE_ENV':'"development"'}})
  if(Object.keys(bundle.metafile.inputs).some(x=>x.endsWith('store.ts')||x.includes('/main/')))throw Error('Fixture must not import production state')
  fs.writeFileSync(p.join(dir,'edges.html'),'<!doctype html><html lang="zh-CN" data-theme="light"><meta charset="UTF-8"><link rel="stylesheet" href="edges.css"><body><div id="root" style="height:auto"></div><script src="edges.js"></script>')
  await size(1090,880)
  await page.goto(url.pathToFileURL(p.join(dir,'edges.html')).href,{waitUntil:'load'});await sleep(430)
  await page.waitForSelector('#states')
  const keys=async sel=>{
    const v=async()=>page.$eval(sel,e=>({disabled:e.disabled,aria:e.getAttribute('aria-disabled'),count:window.clickLedger[e.id.slice(5)]||0,focused:e===document.activeElement}))
    const before=await v();await page.click(sel);const mouse=await v()
    await page.focus(sel);const focus=await v()
    if(focus.focused){await page.keyboard.press('Enter');await page.keyboard.press('Space')}
    const after=await v()
    return {before,mouse,focus,after}
  }
  result.aria={}
  for(const kind of ['yes','text','no','noText'])result.aria[kind]=await keys('#aria-'+kind)
  const state=async s=>page.$eval(s,el=>({status:el.querySelector('.eg-tag')?.innerText,request:el.querySelector('.eg-card__head span:nth-child(2)')?.innerText,buttons:[...el.querySelectorAll('.eg-btn')].map(b=>({text:b.innerText,disabled:b.disabled}))}))
  const clickBtn=async(s,i)=>{const b=(await page.$$(s+' .eg-btn'))[i];if(!b)return false;await b.click();await sleep(65);return true}
  await page.evaluate(()=>window.scrollTo(0,0))
  await snap('mixed')
  result.settled={}
  for(const end of ['approved','rejected','expired','failed']){
    const s='#mix-'+end
    result.settled[end]=await state(s)
    for(let i=0;i<3;i++)await clickBtn(s,i)
  }
  result.verify={}
  for(const name of ['bad-verify','good-verify','pending-verify','pending-explicit']){
    const s='#'+name,initial=await state(s),wasPresent=await clickBtn(s,0),after=await state(s)
    if(name.startsWith('pending'))await clickBtn(s,1)
    result.verify[name]={initial,wasPresent,after}
  }
  result.switches={}
  for(const name of ['swapped','stale','noid']){
    const s='#'+name,events=[]
    const read=async step=>{events.push({step,...await state(s)})}
    await read('before')
    await clickBtn(s,1);await sleep(540);await read('A-pending')
    await click(s+' [data-swap]');await read('B')
    if(name==='stale'){await click(s+' [data-settle]');await read('A-returned-while-B-active');await clickBtn(s,1);await read('B-pending')}
    await click(s+' [data-swap]');await read('show-A-again')
    if(name==='swapped')await clickBtn(s,1)
    result.switches[name]=events
  }
  result.counts=await page.evaluate(()=>window.clickLedger)
  result.fields=await page.$$eval('#field .eg-field',all=>all.map(field=>{const label=field.querySelector('label'),e=field.querySelector('input'),desc=e.getAttribute('aria-describedby');return {labelBound:label.control===e,id:e.id,required:e.required,star:!!field.querySelector('.eg-req'),ariaInvalid:e.getAttribute('aria-invalid'),desc,descExists:!!document.getElementById(desc)}}))
  result.legacy=await page.$$eval('#permission button',all=>all.map(b=>({host:b.closest('.caogen-desktop-shell')?'main-shell':'detached-wrapper',caption:b.innerText,cls:b.className,title:b.title,color:getComputedStyle(b).color,bg:getComputedStyle(b).backgroundColor})))
  await center('#permission');await snap('permission-fixture');save()
  console.log('counts',result.counts,'blocked',result.blocked,'warnings',result.warnings.length,'errors',result.errors)
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
