'use strict'
// Run from a temporary project copy, with a fresh npm run build output.
// Results are local only. No external provider or real task is used.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net')
const {spawn}=require('node:child_process'),pp=require('puppeteer-core')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const mode=process.argv[3], theme=process.argv[4]||'light'
if(!['shell','session'].includes(mode)||!['light','dark'].includes(theme))throw Error('mode or theme')
const log={scope:'Electron, isolated profile. Rendered controls and computed properties. No external AI. No file, approval, or tool actions. session uses a local synthetic model.',mode,theme,frames:[],errors:[]}
let fake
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
  let app
  try{
    const browserURL='http://127.0.0.1:'+port
    for(let attempt=0;attempt<140;attempt++){
      if(child.exitCode!==null)throw Error('Failed to open isolated desktop '+child.exitCode)
      try {if((await fetch(browserURL+'/json/version')).ok){app=await pp.connect({browserURL,defaultViewport:null});break}}catch{}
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
    page.setDefaultTimeout(15000)
    log.runtime=await page.evaluate(()=>navigator.userAgent.match(/Electron\/[0-9.]+/)?.[0])
    async function size(w,h){await page.setViewport({width:w,height:h,deviceScaleFactor:1});await sleep(240)}
    const keys=async()=>{await page.keyboard.down('Control');await page.keyboard.down('Shift');await page.keyboard.press('KeyD');await page.keyboard.up('Shift');await page.keyboard.up('Control');await sleep(330)}
    const baseline=async()=>{await page.waitForSelector("#root .app",{timeout:16000});await sleep(750)}


    const contexts=new Map()
    const wait=async(sel)=>page.waitForSelector(sel,{visible:true,timeout:21000})
    const click=async(sel)=>{await wait(sel);await page.click(sel);await sleep(280)}
    const key=async(s,mod)=>{if(mod)await page.keyboard.down(mod);await page.keyboard.press(s);if(mod)await page.keyboard.up(mod);await sleep(330)}
    const dims={1320:860,1100:820,1024:720,800:600,600:520,360:520}
    await page.bringToFront();await size(1320,860);await baseline()
    await wait('.first-launch-onboarding-skip')
    if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme){
      await page.evaluate(v=>window.agentDesk.updateSettings({theme:v}).then(()=>true),theme)
      await page.reload({waitUntil:'load',timeout:23000});await baseline()
    }
    await page.waitForFunction(v=>document.documentElement.dataset.theme===v,{},theme)
    await wait('.first-launch-onboarding-skip');await sleep(450)
    if(mode!=='session')throw Error('session only')
    {
      const fill=async t=>{
        await t.$eval('.composer-input',el=>el.focus({preventScroll:true}))
        await t.keyboard.sendCharacter('再简短一点。')
        await sleep(500)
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

      log.scope='In-memory style diagnostic. One synthetic question and one UNSENT draft. No product edit. No other action than resizing and the built-in sidebar toggles.'
      await click('.welcome-send')
      await page.waitForFunction(()=>[...document.querySelectorAll('.msg-assistant .assistant-text')].some(el=>el.textContent?.includes('活动通知草稿')),{timeout:26000})
      await sleep(1350)
      const capture=async(label,screenshot=false)=>{
        await page.mouse.move(2,2);await sleep(320)
        const g=await page.evaluate(()=>{
          const read=selector=>{
            const t=document.querySelector(selector)
            if(!t)return null
            const c=getComputedStyle(t),r=t.getBoundingClientRect(),q=n=>Math.round(n*10)/10
            return {x:q(r.x),y:q(r.y),width:q(r.width),height:q(r.height),display:c.display,flex:c.flex,minH:c.minHeight,scrollHeight:t.scrollHeight,clientHeight:t.clientHeight,overflow:c.overflowY,scrollTop:q(t.scrollTop),hit:t.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),inFrame:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}
          }
          const selectors=['.caogen-desktop-shell','.main','.experience-pane','.experience-session','.workbench','.workbench-main-row','.workbench-primary','.workbench-side','.sidebar','.chat','.chat-scroll','.composer','.composer-input','.composer-send']
          const dims=Object.fromEntries(selectors.map(key=>[key,read(key)]))
          return {viewport:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,dims,draft:document.querySelector('.composer-input')?.value==='再简短一点。',disabled:document.querySelector('.composer-send')?.disabled}
        })
        log.frames.push({label,...g});report()
        const b=g.dims['.composer-send']
        console.log(label,g.viewport,g.dims['.chat']?.width,b.x,b.y,b.hit,b.inFrame,g.draft)
        if(screenshot)await shot(page,label)
      }
      await capture('original-empty',true)
      await fill(page)
      await capture('original-draft',true)
      const insert=async css=>page.addStyleTag({content:css})
      const outer='.caogen-desktop-shell .experience-pane'
      const inner='.caogen-desktop-shell .experience-session:not([hidden])'
      const test='{display:flex;min-width:0;min-height:0;flex:1 1 0%;flex-direction:column}'
      log.styles={outer:outer+test,inner:inner+test}
      const on=async v=>{await insert(v);await sleep(140)}
      await on(log.styles.outer)
      await capture('outer-only')
      await on(log.styles.inner)
      await capture('both-draft-1320',true)
      for(const w of [1024,800,600,360]){await size(w,dims[w]);await capture('both-draft-'+w,w===600)}
      await size(1320,860)
      await capture('both-return')
      if(!await page.$('.workbench-panel-close'))throw Error('Missing results panel')
      await page.$eval('.workbench-panel-close',b=>b.click());await sleep(520)
      await capture('no-panel-1320',true)
      await click('.sidebar-collapse-toggle')
      for(const w of [800,600,360]){await size(w,dims[w]);await capture('no-panel-collapsed-'+w,w<=600)}
      await size(1320,860)
      await click('.sidebar-collapse-toggle')
      await capture('restore-1320')
    }
    log.finished=true;report()
  }finally{
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    if(fake){fake.closeAllConnections();fake.close()}
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})
