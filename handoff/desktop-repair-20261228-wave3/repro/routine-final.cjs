'use strict'
// Run from a temporary project copy, with a fresh npm run build output.
// Results are local only. No external provider or real task is used.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net')
const {spawn}=require('node:child_process'),pp=require('puppeteer-core')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const log={scope:'Windows Electron, fresh user data, own build. Routine Editor via synthetic caogen:routine-for-session on an isolated session (local loopback model). Assistant menu should omit /routine. Real keyboard input, explicit focus on composer. Editor closed via Escape or Cancel, no saves. No live approval or provider.'}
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
let fake
async function createProviderInQuickSetup(page, baseUrl, key, displayName) {
  await page.click('[data-provider-preset="custom"]')
  await page.waitForSelector('[data-provider-quick-field="base-url"]', { visible: true, timeout: 10_000 })
  await page.type('[data-provider-quick-field="base-url"]', baseUrl)
  await page.type('[data-provider-quick-field="api-key"]', key)
  await page.evaluate(() => {
    const details = document.querySelector('[data-provider-quick-connection-details]')
    if (details instanceof HTMLDetailsElement) details.open = true
  })
  await page.waitForSelector('[data-provider-quick-field="name"]', { visible: true, timeout: 10_000 })
  await page.$eval('[data-provider-quick-field="name"]', (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, displayName)
  await page.waitForFunction(()=>document.querySelector('[data-provider-quick-action="save"]')?.disabled===false,{timeout:8000})
  await pause(900)
  await page.$eval('[data-provider-quick-action="save"]',el=>{ if(el.disabled) throw Error('save disabled'); el.click() })
  await page.waitForSelector('[data-provider-setup-receipt]', { visible: true, timeout: 25_000 })
  const providerId = await page.$eval('[data-provider-setup-receipt]', element => element.getAttribute('data-provider-setup-receipt'))
  await page.click('[data-provider-setup-action="done"]')
  return providerId
}

const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))

async function start() {
  const srv=net.createServer()
  await new Promise((ok,no)=>srv.on('error',no).listen(0,'127.0.0.1',ok))
  const port=srv.address().port
  await new Promise(ok=>srv.close(ok))
  const child=spawn(require('electron'),['--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--disable-background-networking','--user-data-dir='+env.CAOGEN_USER_DATA_DIR,p.resolve('out/main/index.js')],{env,windowsHide:true,stdio:'ignore'})
  let app,pageRef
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
    pageRef=page;log.externalRequestsBlocked=0
    await page.setRequestInterception(true)
    page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url()))r.continue().catch(()=>{});else {log.externalRequestsBlocked++;r.abort().catch(()=>{})}})
    log.errors=[];page.on('pageerror',e=>{log.errors.push(e.name)})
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
    const assert=require('node:assert/strict')
    const btn='.composer-input'
    const modal='.routine-editor-modal'
    const key=async(k,mod)=>{if(mod)await page.keyboard.down(mod);await page.keyboard.press(k);if(mod)await page.keyboard.up(mod);await sleep(170)}
    const wait=async sel=>page.waitForSelector(sel,{visible:true,timeout:24000})
    const click=async sel=>{await wait(sel);await page.click(sel);await sleep(230)}
    async function verify(label,selector,screenshot=false) {
      await sleep(180)
      const state=await page.evaluate(s=>({
        selectorMatched:!!document.activeElement?.matches(s),
        focus:document.hasFocus(), cls:document.activeElement?.className,
        modal:!!document.querySelector('.routine-editor-modal'),
        rewind:!!document.querySelector('.rewind-panel,.rewind-backdrop'),
        tag:document.activeElement?.tagName,
        trusted:window.sampleEvents.splice(0).filter(k=>k.event!=='focusin').every(k=>k.trusted)
      }),selector)
      log.frames.push({label,...state})
      if(screenshot)await shot(page,label)
      report()
      assert(state.selectorMatched&&state.focus&&state.trusted&&!state.rewind,label+' '+JSON.stringify(state))
      assert.equal(state.modal,selector.startsWith(modal))
    }
      await click('.first-launch-onboarding-cta')
      await wait('[data-provider-quick-setup]')

      log.loopback={models:0,reply:0,other:0}
      fake=require('node:http').createServer((request,response)=>{
        request.resume()
        if(request.method==='GET'&&request.url==='/v1/models'){
          ++log.loopback.models;response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({object:'list',data:[{id:'local-ui-example',object:'model',owned_by:'demo'}]}));return
        }
        if(request.method==='POST'&&request.url==='/v1/chat/completions'){
          ++log.loopback.reply;response.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'})
          const chunk=(delta,stop)=>'data: '+JSON.stringify({id:'chatcmpl-internal-demo',object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason:stop?'stop':null}],...(stop?{usage:{prompt_tokens:18,completion_tokens:10,total_tokens:28}}:{})})+'\n\n'
          response.end(chunk({role:'assistant',content:'活动通知草稿（本地示例）\n\n欢迎参加周五的读书会。请带一本最近读过的书，准备分享一个喜欢的片段。'},false)+chunk({},true)+'data: [DONE]\n\n');return
        }
        ++log.loopback.other;response.writeHead(404);response.end()
      })
      await new Promise((ok,no)=>fake.on('error',no).listen(0,'127.0.0.1',ok))
      await createProviderInQuickSetup(page,'http://127.0.0.1:'+fake.address().port,require('crypto').randomUUID(),'本机演示')
      await page.waitForSelector('.first-launch-onboarding',{hidden:true})
      await wait('.welcome-composer-input')

      await page.type('.welcome-composer-input','写一段读书会通知，仅返回文字。')
      await wait('.welcome-send:not(:disabled)')
      await click('.welcome-send')
      await page.waitForFunction(()=>[...document.querySelectorAll('.msg-assistant .assistant-text')].some(el=>el.textContent?.includes('活动通知草稿')),{timeout:26000})
      await sleep(1200)
      await page.mouse.move(1,1)
    await key('k','Control')
    await wait('.command-palette-input')
    await page.keyboard.type('routine')
    await page.waitForFunction(()=>document.querySelector('.command-palette-input')?.value==='routine')
    await sleep(250)
    log.noAssistantRoutine=await page.evaluate(()=>!document.querySelector('[data-command-id="slash:routine"]'))
    assert(log.noAssistantRoutine)
    await key('Escape')
    for(const [width,h] of [[1320,860],[360,520]]) {
      await size(width,h)
      for(const method of ['escape','cancel']){
        const id=width+'-'+method+'-'
        await page.waitForSelector(btn+':not(:disabled)',{visible:true})
        await page.focus(btn)
        assert(await page.evaluate(()=>{
          const id=document.querySelector('[data-session-id]')?.dataset.sessionId
          if(!id)return false
          window.dispatchEvent(new CustomEvent('caogen:routine-for-session',{detail:id}))
          return true
        }))
        await page.waitForSelector(modal,{visible:true})
        const first=modal+' select[id$="-mode"]'
        await verify(id+'open',first,method==='escape')
        await key('Tab','Shift');await verify(id+'last',modal+' .modal-actions .btn-primary')
        await key('Tab');await verify(id+'first',first)
        if(method==='escape')await key('Escape')
        else{await key('Tab','Shift');await key('Tab','Shift');await verify(id+'cancel',modal+' .modal-actions .btn-ghost');await key('Enter')}
        await page.waitForSelector(modal,{hidden:true})
        await page.waitForSelector(btn+':not(:disabled)',{visible:true})
        await verify(id+'return',btn,method==='escape')
      }
    }
    assert.deepEqual(log.errors,[]);assert.equal(log.externalRequestsBlocked,0)
    log.finished=true;report()
  }catch(e){log.failure=e.message.slice(0,150);report();if(pageRef)await shot(pageRef,'problem').catch(()=>{});throw e}finally{
    if(fake){fake.closeAllConnections();fake.close()}
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})
