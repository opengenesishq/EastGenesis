'use strict'
// Run from a temporary project copy, with a fresh npm run build output.
// Results are local only. No external provider or real task is used.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net')
const {spawn}=require('node:child_process'),pp=require('puppeteer-core')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const log={scope:'Windows Electron, fresh user data, own build. First launch and command palette in a temporary profile. Only trusted keyboard inputs. No injected theme or focus. No live approval or provider.'}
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

    log.frames=[]
    log.outMain=require('node:crypto').createHash('sha256').update(fs.readFileSync('out/main/index.js')).digest('hex')
    await size(1320,860);await baseline()
    await page.bringToFront()
    await page.waitForSelector('.first-launch-onboarding-skip',{visible:true,timeout:24000})
    await page.mouse.move(2,2);await sleep(500)
    await page.evaluate(()=>{
      const name=n=>n&&({tag:n.tagName,cls:n.className,id:n.getAttribute('data-command-id'),label:n.getAttribute('aria-label')||n.querySelector('.command-palette-item-title')?.textContent||n.innerText?.slice(0,35)||null})
      window.captureState=()=>({focus:document.hasFocus(),active:name(document.activeElement),
        intro:!!document.querySelector('.first-launch-onboarding'),introState:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),
        cmd:!!document.querySelector('.command-palette'),selected:document.querySelector('.command-palette-item.active')?.dataset.commandId||null})
      window.sampleEvents=[]
      window.addEventListener('focusin',e=>window.sampleEvents.push({event:e.type,where:name(e.target)}),true)
      window.addEventListener('keydown',e=>{
        const record={event:e.key,trusted:e.isTrusted,shift:e.shiftKey,control:e.ctrlKey};window.sampleEvents.push(record)
        setTimeout(()=>{record.prevented=e.defaultPrevented},0)
      },true)
    })
    const sample=async(label,pic=false)=>{
      await sleep(180)
      const read=await page.evaluate(()=>({...window.captureState(),events:window.sampleEvents.splice(0)}))
      log.frames.push({label,...read})
      console.log(label,read.focus,read.active.cls,read.active.label||'',read.selected||'')
      if(pic)await shot(page,label)
      report()
    }
    const press=async(label,key='Tab',modifier,pic=false)=>{
      if(modifier)await page.keyboard.down(modifier)
      await page.keyboard.press(key)
      if(modifier)await page.keyboard.up(modifier)
      await sample(label,pic)
    }
    await sample('intro',true)
    for(let i=1;i<=4;i++)await press('intro-tab-'+i,'Tab',null,i===1)
    for(let i=1;i<=3;i++)await press('intro-back-'+i,'Tab','Shift',i===1)
    await press('intro-exit','Escape')
    await page.waitForSelector('.first-launch-onboarding',{hidden:true})
    await page.waitForSelector('.welcome-composer-input',{visible:true})
    await page.focus('.welcome-composer-input')
    await press('cmd-enter','k','Control');await page.waitForSelector('.command-palette-input',{visible:true})
    await sample('cmd',true)
    await press('cmd-down','ArrowDown');await press('cmd-up','ArrowUp')
    await press('cmd-tab-1','Tab',null,true);await press('cmd-tab-2')
    await press('cmd-back','Tab','Shift')
    await press('cmd-exit','Escape')
    log.finished=true;report()
  }finally{
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})
