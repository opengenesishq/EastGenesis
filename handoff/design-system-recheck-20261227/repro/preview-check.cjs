'use strict'
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url'),pp=require('puppeteer-core'),hash=v=>require('node:crypto').createHash('sha256').update(v).digest('hex')
const src=p.resolve(process.argv[2]||p.join(__dirname,'..'))
const pageFile=p.join(src,'preview/controls.html'),meta=JSON.parse(fs.readFileSync(p.join(src,'preview-build.json')))
const out={scope:'QA bundle of real React showcase, no Electron, no account, no IPC. Smoke only.',hash:hash(fs.readFileSync(pageFile)),errors:[],outbound:0,frames:[]}
assert.equal(out.hash,meta.sha256)
async function main(){
 const browser=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  out.browser=await browser.version()
  const tab=await browser.newPage()
  tab.setDefaultTimeout(4800)
  tab.on('pageerror',e=>out.errors.push(e.name))
  await tab.setRequestInterception(true)
  tab.on('request',r=>{if(/^(?:file:|about:|data:)/.test(r.url()))r.continue().catch(()=>{});else{out.outbound++;r.abort().catch(()=>{})}})
  const click=async t=>{
    const handle=await tab.evaluateHandle(t=>Array.from(document.querySelectorAll('.eg-ds-root button')).find(b=>b.innerText.trim()===t),t)
    if(!handle.asElement())throw Error('No button '+t)
    await handle.asElement().click();await handle.dispose()
    await new Promise(r=>setTimeout(r,100))
  }
  for(const width of [360,1320]){
   await tab.setViewport({width,height:width===360?520:860,deviceScaleFactor:1})
   await tab.goto(pathToFileURL(pageFile).href,{waitUntil:'load'})
   await tab.waitForSelector('.eg-ds-root .eg-approval')
   await click('浅色');await click('紧凑')
   const metric=()=>tab.evaluate(()=>{const b=document.querySelector('.eg-ds-root');return {theme:b.dataset.theme,density:b.dataset.density,dialogs:document.querySelectorAll('[role=dialog]').length,enabled:[...b.querySelectorAll('.eg-approval__actions button:enabled')].map(v=>v.innerText)}})
   const before=await metric()
   await click('查看差异')
   const during=await metric()
   await tab.keyboard.press('Escape');await tab.waitForSelector('[role=dialog]',{hidden:true})
   const after=await metric()
   out.frames.push({width,before,during,after,pass:before.theme==='light'&&before.density==='compact'&&during.dialogs===1&&after.dialogs===0&&before.enabled.length===4&&after.enabled.length===4})
  }
  out.pass=out.outbound===0&&out.errors.length===0&&out.frames.every(x=>x.pass)
  console.log(JSON.stringify(out,null,2))
  if(!out.pass)process.exitCode=1
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
