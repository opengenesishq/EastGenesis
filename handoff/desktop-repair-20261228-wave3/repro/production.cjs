'use strict'
// Run from a temporary project copy, with a fresh npm run build output.
// Results are local only. No external provider or real task is used.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net')
const {spawn}=require('node:child_process'),pp=require('puppeteer-core')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const log={scope:'Windows Electron, fresh user data, own build. Pre-document flag only for the positive control. No live approval or provider.'}
const base=p.resolve(process.argv[2])
fs.mkdirSync(base,{recursive:false})
const report=()=>fs.writeFileSync(p.join(base,'electron.json'),JSON.stringify(log,null,2)+'\n')
const shot=(t,name)=>t.screenshot({path:p.join(base,name+'.png')})
const tmp=fs.mkdtempSync(p.join(os.tmpdir(),'eg-ui-isolated-'))
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|homedrive|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
for(const key of ['TEMP','TMP','LOCALAPPDATA','APPDATA','USERPROFILE','HOME','CAOGEN_USER_DATA_DIR','CAOGEN_MEMORY_DIR']){
 env[key]=p.join(tmp,key==='HOME'?'USERPROFILE':key)
 fs.mkdirSync(env[key],{recursive:true})
}
for(const name of ['Documents','Desktop','Downloads','Pictures','Videos','Music','AppData/Local','AppData/Roaming']) fs.mkdirSync(p.join(env.USERPROFILE,name),{recursive:true})
Object.assign(env,{CAOGEN_RUN_REAL_PROVIDER:'',CAOGEN_DISABLE_GPU:'1',ELECTRON_NO_ATTACH_CONSOLE:'1'})
async function start() {
  const srv=net.createServer()
  await new Promise((ok,no)=>srv.on('error',no).listen(0,'127.0.0.1',ok))
  const port=srv.address().port
  await new Promise(ok=>srv.close(ok))
  const child=spawn(require('electron'),['--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--disable-background-networking','--user-data-dir='+env.CAOGEN_USER_DATA_DIR,p.resolve('out/main/index.js')],{env,windowsHide:true,stdio:'ignore'})
  let app
  try{
    const browserURL='http://127.0.0.1:'+port
    for(let attempt=0;attempt<140;attempt++){
      if(child.exitCode!==null)throw Error('Failed to open isolated desktop '+child.exitCode)
      try {if((await fetch(browserURL+'/json/version')).ok){app=await pp.connect({browserURL,defaultViewport:null,protocolTimeout:35000});break}}catch{}
      await sleep(180)
    }
    if(!app)throw Error('Desktop did not open')
    let page
    for(let i=0;i<100&&!page;i++){
      page=(await app.pages()).find(t=>t.url().startsWith('file:')&&t.url().includes('/renderer/index.html'))
      if(!page)await sleep(150)
    }
    if(!page)throw Error('No project page')
    log.externalRequestsBlocked=0
    await page.setRequestInterception(true)
    page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url()))r.continue().catch(()=>{});else {log.externalRequestsBlocked++;r.abort().catch(()=>{})}})
    page.on('pageerror',e=>{console.log('errorType',e.name,e.message?.slice(0,82))})
    page.setDefaultTimeout(8000)
    log.runtime=await page.evaluate(()=>navigator.userAgent.match(/Electron\/[0-9.]+/)?.[0])
    async function size(w,h){await page.setViewport({width:w,height:h,deviceScaleFactor:1});await sleep(240)}
    const keys=async()=>{await page.keyboard.down('Control');await page.keyboard.down('Shift');await page.keyboard.press('KeyD');await page.keyboard.up('Shift');await page.keyboard.up('Control');await sleep(330)}
    const baseline=async()=>{await page.waitForSelector("#root .app",{timeout:16000});await sleep(750)}

    const pageFrame=async(label,width,height)=>{
      await size(width,height)
      const frame=await page.evaluate(()=>{
        const html=document.documentElement,existing=getComputedStyle(html)
        const selectors=['.app','.first-launch-onboarding','.first-launch-onboarding-cta','.first-launch-onboarding-skip','.welcome-composer-input','.welcome-send','.sidebar','.workbench','.sidebar-nav-item','.desktop-view-header','.desktop-settings','.settings-tab','.settings-page-actions .btn-primary']
        const boxes={}
        for(const selector of selectors){const n=document.querySelector(selector);if(!n||!n.getBoundingClientRect().width)continue
          const r=n.getBoundingClientRect(),s=getComputedStyle(n)
          boxes[selector]=[r.x,r.y,r.width,r.height,s.backgroundColor,s.color,s.fontSize,s.borderRadius,s.fontFamily]
        }
        return {theme:html.dataset.theme,oldAccent:existing.getPropertyValue('--accent').trim(),oldBg:existing.getPropertyValue('--bg').trim(),egAccent:existing.getPropertyValue('--eg-accent').trim(),hasHost:!!document.querySelector('#eg-showcase-host'),boxes}
      })
      frame.focus=await page.evaluate(()=>document.activeElement?.className)
      frame.sha256=require('node:crypto').createHash('sha256').update(await page.screenshot({path:p.join(base,label+'.png')})).digest('hex')
      if(label.startsWith('welcome')){
        const changed=await page.evaluate(()=>{const old=document.activeElement, before=old.className; if(old?.matches('textarea,input')) old.blur();return {before,after:document.activeElement.className}})
        await sleep(200)
        frame.afterBlur=changed
        frame.stable=require('node:crypto').createHash('sha256').update(await page.screenshot({path:p.join(base,label+'-blur.png')})).digest('hex')
        await page.focus('.welcome-composer-input');await sleep(160)
      }
      log.frames[label]=frame;report()
    }
    log.frames={}
    log.scope='Actual theme set using built-in updateSettings in isolated disposable profile. Compare disabled showcase, native onboarding and welcome shell. No provider, no approval.'
    await size(1320,860);await baseline()
    await page.waitForSelector('.first-launch-onboarding-skip',{visible:true})
    await page.mouse.move(1,1)
    console.log('initial')
    for(const scheme of ['light','dark']){
      const active=await page.evaluate(()=>document.documentElement.dataset.theme)
      if(active!==scheme){await size(1320,860);await page.evaluate(t=>window.agentDesk.updateSettings({theme:t}).then(()=>true),scheme);await page.reload({waitUntil:'load',timeout:16000});await baseline()}
      await page.waitForFunction(t=>document.documentElement.dataset.theme===t,{},scheme)
      await page.waitForSelector('.first-launch-onboarding-cta')
      await sleep(400)
      for(const [w,h] of [[1320,860],[600,520],[360,520]])await pageFrame('initial-'+scheme+'-'+w,w,h)
    }
    await size(1320,860)
    await page.click('.first-launch-onboarding-skip');await page.waitForSelector('.first-launch-onboarding',{hidden:true})
    await page.waitForSelector('.welcome-composer-input');await sleep(430);await page.mouse.move(1,1)
    console.log('welcome')
    for(const scheme of ['dark','light']){
      const active=await page.evaluate(()=>document.documentElement.dataset.theme)
      if(active!==scheme){await size(1320,860);await page.evaluate(t=>window.agentDesk.updateSettings({theme:t}).then(()=>true),scheme);await page.reload({waitUntil:'load',timeout:16000});await baseline()}
      await page.waitForFunction(t=>document.documentElement.dataset.theme===t,{},scheme)
      await page.waitForSelector('.welcome-composer-input')
      await sleep(400)
      for(const [w,h] of [[1320,860],[600,520],[360,520]])await pageFrame('welcome-'+scheme+'-'+w,w,h)
    }
    const observe=()=>page.evaluate(()=>({setter:!!Object.getOwnPropertyDescriptor(window,'egShowcase')?.set,host:!!document.querySelector('#eg-showcase-host'),theme:document.documentElement.dataset.theme}))
    log.demoProbe={initial:await observe()}
    await page.emulateFocusedPage(true);await keys();log.demoProbe.afterShortcut=await observe()
    await page.evaluate(()=>{window.egShowcase=true});await sleep(240);log.demoProbe.afterAssignment=await observe()
    log.finished=true;report()
  }finally{
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})
