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


    await size(360,520);await baseline();await page.emulateFocusedPage(true)
    log.scope='Additional narrow-screen check in an isolated, non-DEV build. Default onboarding then welcome. No account, no model, no submission or credentials. Only UI wheel, skip and sidebar toggle.'
    log.steps={}
    const measure=async (id,kind='welcome')=>{
      await sleep(600);await page.mouse.move(3,4);await sleep(200)
      const data=await page.evaluate(kind=>{
        const q=s=>document.querySelector(s),obj=e=>{
          if(!e)return null
          const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,wide=Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left)),high=Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top))
          return {label:e.getAttribute('aria-label'),x:r.left,y:r.top,w:r.width,h:r.height,visibleW:wide,visibleH:high,centerHit:e.contains(document.elementFromPoint(x,y)),fullyInside:r.bottom<=innerHeight&&r.top>=0&&r.right<=innerWidth&&r.left>=0}
        }
        const targets=kind==='intro'?{intro:'.first-launch-onboarding',cta:'.first-launch-onboarding-cta',skip:'.first-launch-onboarding-skip'}:{sidebar:'.sidebar',toggle:'.sidebar-collapse-toggle',input:'.welcome-composer-input',action:'.welcome-send',column:'.workbench'}
        return {w:innerWidth,h:innerHeight,theme:document.documentElement.dataset.theme,collapsed:!!q('.sidebar-collapsed'),host:!!q('#eg-showcase-host'),draftPreserved:q('.welcome-composer-input')?.value==='布局复核',...Object.fromEntries(Object.entries(targets).map(([k,v])=>[k,obj(q(v))]))}
      },kind)
      log.steps[id]=data;report()
      console.log(id,data.sidebar?.w,data.input?.w,data.action?.y,data.action?.visibleH,data.action?.centerHit,data.skip?.centerHit)
      await shot(page,id)
      return data
    }
    await page.waitForSelector('.first-launch-onboarding')
    await measure('intro-360','intro')
    await page.mouse.move(192,310);await page.mouse.wheel({deltaY:1600});await sleep(430)
    const a=await measure('intro-after-wheel','intro')
    if(!a.skip?.centerHit){await size(1320,860);await sleep(640)}
    await page.click('.first-launch-onboarding-skip')
    await page.waitForSelector('.first-launch-onboarding',{hidden:true});await page.waitForSelector('.welcome-composer-input')
    await size(360,520);await sleep(430);await measure('start-360')
    const toggle=async()=>{
      const sel=await page.evaluate(()=>document.querySelector('.sidebar')?.getClientRects().length?'.sidebar-collapse-toggle':'.desktop-open-sidebar')
      await page.click(sel);await sleep(350)
    }
    await toggle();await measure('drawer-360');await toggle();await measure('collapsed-360')
    await page.click('.welcome-composer-input');await page.keyboard.sendCharacter('布局复核');await sleep(340)
    await measure('draft-360')
    await toggle();await measure('expanded-360');await page.keyboard.press('Escape');await sleep(350)
    for(const [w,h]of [[600,520],[800,600],[1024,720],[1320,860]]){
       await size(w,h);await measure('default-'+w)
       await toggle();await measure('toggle-'+w)
       await toggle()
    }
    log.finished=true;report()
  }finally{
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})
