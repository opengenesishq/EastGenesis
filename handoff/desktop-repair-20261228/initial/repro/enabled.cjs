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
    const record=async(name,scope='body',width=1320,png=false,t=page)=>{
      await t.setViewport({width,height:dims[width],deviceScaleFactor:1});await t.mouse.move(1,1);await sleep(295)
      const query='button,input:not([type=hidden]),select,textarea,summary,a[href],[role="switch"],[role="button"],[role="menuitem"],[role="tab"]'
      const selector=query.split(',').map(el=>scope+' '+el).join(',')
      if(!contexts.has(t))contexts.set(t,await t.createCDPSession())
      const cdp=contexts.get(t)
      const [doc,tree]=await Promise.all([cdp.send('DOM.getDocument',{depth:-1,pierce:false}),cdp.send('Accessibility.getFullAXTree')])
      const ids={}
      const rec=n=>{ids[n.nodeId]=n.backendNodeId;for(const c of n.children||[])rec(c)};rec(doc.root)
      const domNodes=await cdp.send('DOM.querySelectorAll',{nodeId:doc.root.nodeId,selector})
      const ax=new Map(tree.nodes.filter(n=>!n.ignored).map(n=>[n.backendDOMNodeId,{role:n.role?.value,hasName:!!n.name?.value?.trim(),source:n.name?.sources?.find(s=>!s.superseded&&s.value?.value)?.type||null}]))
      const row=await t.evaluate(({selector,scope})=>{
        const round=n=>Math.round(n*10)/10, area=document.querySelector(scope),st=getComputedStyle
        const info=(b,i)=>{
          const r=b.getBoundingClientRect(),s=st(b)
          if(!r.height||!r.width||s.visibility==='hidden'||!b.checkVisibility({opacityProperty:true,visibilityProperty:true}))return null
          const cx=r.x+r.width/2,cy=r.y+r.height/2
          let left=Math.max(0,r.left),top=Math.max(0,r.top),right=Math.min(innerWidth,r.right),bottom=Math.min(innerHeight,r.bottom)
          for(let a=b.parentElement;a;a=a.parentElement){
            const c=st(a),q=a.getBoundingClientRect()
            if(c.overflowX!=='visible'){left=Math.max(left,q.left);right=Math.min(right,q.right)}
            if(c.overflowY!=='visible'){top=Math.max(top,q.top);bottom=Math.min(bottom,q.bottom)}
          }
          const hit=document.elementFromPoint(cx,cy)
          const labels=(b.labels&&[...b.labels].map(l=>l.innerText?.trim()).filter(Boolean).length)||0
          return {i,el:b.localName,cls:b.className||'',kind:b.type||b.getAttribute('role')||'',field:b.getAttribute('data-settings-field')||b.getAttribute('data-provider-quick-field')||'',aria:!!b.getAttribute('aria-label'),labels,disabled:!!b.disabled,pressed:b.getAttribute('aria-pressed'),box:[r.x,r.y,r.width,r.height].map(round),visible:[Math.max(0,right-left),Math.max(0,bottom-top)].map(round),hit:!!hit&&b.contains(hit),font:s.fontSize,weight:s.fontWeight,radius:s.borderRadius,border:s.borderTopWidth,bg:s.backgroundColor,color:s.color,focus:s.outlineStyle,focusWidth:s.outlineWidth,shadow:s.boxShadow==='none'?null:s.boxShadow}
        }
        const panels={}
        for(const sel of ['.settings-page','.settings-tabs','.settings-pane','.settings-pane-content','.settings-page-actions','.desktop-preference-card','.settings-search','.sidebar','.sidebar-search-wrap','.chat','.chat-scroll','.chat-header','.composer','.composer-input','.composer-send','.welcome-composer-input','.welcome-send','.welcome-composer','.activity-center','.workbench-side','.workbench-panel','.task-window-main']){
          const e=document.querySelector(sel);if(!e)continue
          const r=e.getBoundingClientRect();if(!r.width||!r.height)continue
          panels[sel]=[r.x,r.y,r.width,r.height,e.scrollWidth,e.scrollHeight,e.clientWidth,e.clientHeight].map(round)
        }
        const body={theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density||null,scope,found:!!area,eg:area?.querySelectorAll('[class^="eg-"],[class*=" eg-"]').length||0,active:document.activeElement.className,panels,total:document.querySelectorAll(selector).length,controls:[...document.querySelectorAll(selector)].map(info).filter(Boolean)}
        return body
      },{selector,scope})
      row.axAligned=domNodes.nodeIds.length===row.total
      for(const b of row.controls)if(row.axAligned)b.ax=ax.get(ids[domNodes.nodeIds[b.i]])||null
      const filename=name+'-'+width
      if(png)await shot(t,filename)
      log.frames.push({name,width,height:dims[width],shot:png?filename+'.png':null,...row})
      console.log(name,width,row.theme,row.controls.length,row.controls.filter(c=>c.hit).length,'ax-empty',row.controls.filter(c=>c.ax?.hasName===false).length)
      report()
    }
    const series=async(name,scope,widths=[1320,600,360],shots=[1320,360],t=page)=>{
      for(const width of widths)await record(name,scope,width,shots.includes(width),t)
      if(widths.at(-1)!==1320&&t===page)await size(1320,860)
    }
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
      Object.assign(dims,{1440:1560})
      const more=async(t,where,sel)=>{
        await sleep(350)
        const info=await t.evaluate(sel=>{
          const el=document.querySelector(sel),s=getComputedStyle(el),r=el.getBoundingClientRect(),center=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
          const color=v=>v.match(/[0-9.]+/g)?.map(Number)
          const lum=v=>color(v).slice(0,3).map(c=>c/255).reduce((l,x,i)=>l+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4),0)
          const fg=s.color,bg=s.backgroundColor,a=lum(fg),b=lum(bg)
          const child=el.querySelector('svg')
          const outer=el.closest('.composer-row,.welcome-composer'),o=outer.getBoundingClientRect()
          const input=outer.querySelector('textarea')
          const contained=r.left>=o.left && r.right<=o.right && r.top>=o.top && r.bottom<=o.bottom && r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth
          const present=sel=>!!document.querySelector(sel)?.getClientRects().length
          return {contained,over:Math.max(0,outer.scrollWidth-outer.clientWidth),draft:input.value.length,preserved:input.value==='再简短一点。',scroll:input.scrollHeight>input.clientHeight && getComputedStyle(input).overflowY==='auto',side:present('.workbench-side'),sidebar:present('.sidebar'),incorrectFailure:document.body.innerText.includes('未通过'),extraInstructions:document.body.innerText.includes('工作流程：'),title:document.querySelector('.chat-title')?.innerText,width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.theme,box:[r.left,r.top,r.width,r.height],opacity:s.opacity,fg,bg,radius:s.borderRadius,bgImage:s.backgroundImage,ratio:+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2),hit:!!center&&el.contains(center),cls:el.className,disabled:el.disabled,svg:child?{color:getComputedStyle(child).color,stroke:getComputedStyle(child).stroke,fill:getComputedStyle(child).fill}:null,accent:s.getPropertyValue('--accent'),text:s.getPropertyValue('--accent-text'),focus:document.activeElement.className}
        },sel)
        ;(log.enabled??={})[where]=info;report();console.log(where,info.disabled,info.bg,info.fg,info.ratio,info.hit)
        await shot(t,where)
      }
      const fill=async t=>{
        await t.$eval('.composer-input',el=>el.focus({preventScroll:true}))
        await t.keyboard.sendCharacter('再简短一点。')
        await sleep(500)
      }
      const testTabs=async (scope)=>{
        const sel=scope+' [role=tab][aria-selected=true]'
        const state=()=>page.evaluate(scope=>{
          const all=[...document.querySelectorAll(scope+' [role=tab]')]
          return {n:all.length,focus:all.indexOf(document.activeElement),selected:all.findIndex(x=>x.getAttribute('aria-selected')==='true'),order:all.map(x=>x.tabIndex)}
        },scope)
        if(!(await page.$(sel)))return {missing:true}
        await page.focus(sel);const before=await state()
        await key('ArrowRight');await sleep(380);const after=await state()
        if(after.selected!==before.selected){await key('ArrowLeft');await sleep(350)}
        return {before,after,restored:await state()}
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
      await more(page,'home-enabled','.welcome-send')
      await click('.welcome-model-menu > summary')
      const scope = async () => page.evaluate(()=>document.querySelector('[data-welcome-scope][aria-pressed=true]')?.dataset.welcomeScope)
      const originalScope=await scope()
      log.routing=[]
      for(const name of ['global','fixed','provider',originalScope]) {
        if(!name)throw Error('missing initial scope')
        await click('[data-welcome-scope="'+name+'"]')
        log.routing.push({requested:name,active:await scope(),hint:await page.$eval('.welcome-scope-hint',e=>e.textContent)})
      }
      await key('Escape')
      await click('.welcome-send')
      await page.waitForFunction(()=>[...document.querySelectorAll('.msg-assistant .assistant-text')].some(el=>el.textContent?.includes('活动通知草稿')),{timeout:26000})
      await sleep(1200)
      await page.mouse.move(1,1)
      await more(page,'answer-before','.composer-send')
      await fill(page)
      await more(page,'answer-enabled','.composer-send')
      const result=async()=>{
        await click('.chat-header button[aria-haspopup="menu"]')
        await click('[data-header-action="result"]')
        await wait('#workbench-tab-result')
        await wait('.studio-result-tabs')
        await sleep(450)
      }
      await result()
      await more(page,'panel-1320','.composer-send')
      await size(600,520)
      await more(page,'panel-auto-600','.composer-send')
      await click('[data-workbench-side-toggle]')
      await wait('.workbench-panel-close')
      await shot(page,'panel-detail-600')
      await click('.workbench-panel-close')
      await more(page,'panel-back-600','.composer-send')
      await size(1320,860);await result()
      await more(page,'panel-restored','.composer-send')
      log.tabs={nested:await testTabs('.studio-result-tabs'),outer:await testTabs('.workbench-panel-tabs')}
      report()
      await size(1320,860)
      if(await page.$('.workbench-panel-close')){
        await page.$eval('.workbench-panel-close',el=>el.click());await sleep(650)
      }
      await more(page,'chat-enabled','.composer-send')
      for(const [w,h] of [[1440,900],[1024,720],[800,600],[600,520],[360,520]]) {
        await size(w,h)
        await more(page,'chat-'+w,'.composer-send')
      }
      await click('.desktop-open-sidebar')
      await wait('.sidebar')
      await shot(page,'drawer-360')
      await key('Escape')
      log.drawer=await page.evaluate(()=>({closed:!document.querySelector('.sidebar').getClientRects().length,focus:document.activeElement.className}))
      await click('.composer-permission-menu > summary')
      await shot(page,'permissions-360')
      await key('Escape')
      await click('.composer-input')
      await page.keyboard.sendCharacter('一行较长的中文测试文本。'.repeat(100))
      await sleep(400)
      await more(page,'long-360','.composer-send')
      await page.focus('.composer-input')
      await page.keyboard.down('Control');await page.keyboard.press('a');await page.keyboard.up('Control')
      await page.keyboard.sendCharacter('再简短一点。')
      await size(1320,860)
      await more(page,'back-1320','.composer-send')
      const density=async()=>{
        await click('.chat-header button[aria-haspopup="menu"]')
        await click('[data-header-action="density"]')
        await sleep(450)
      }
      await density()
      await more(page,'compact-1320','.composer-send')
      await density()
      await sleep(500)
      const ok=await page.evaluate(async()=>{const list=await window.agentDesk.listSessions();if(list.length!==1)return false;await window.agentDesk.openTaskWindow(list[0].id);return true})
      if(ok){
        let twin
        for(let i=0;i<100&&!twin;i++){
          for(const tab of await app.pages())if(tab!==page&&tab.url().startsWith('file:')&&await tab.$('.task-window-app'))twin=tab
          if(!twin)await sleep(140)
        }
        if(twin){
          await twin.bringToFront()
          await twin.waitForSelector('.task-window-toolbar',{visible:true,timeout:15000});await sleep(1200)
          await twin.setViewport({width:1100,height:820,deviceScaleFactor:1});await sleep(500)
          if (!await twin.$eval('.composer-input',e=>e.value)) await fill(twin)
          await more(twin,'detached-enabled','.composer-send')
          await twin.setViewport({width:600,height:520,deviceScaleFactor:1});await sleep(450)
          await more(twin,'detached-narrow','.composer-send')
        }else log.errors.push('no task window')
      }else log.errors.push('no unique synthetic session')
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
