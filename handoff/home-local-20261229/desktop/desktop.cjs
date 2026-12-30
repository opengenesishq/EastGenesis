'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {profileEnvironment,withDesktop,element}=require('./scripts/session-restart-loopback-required.cjs')
const root=__dirname
const objective='核对读书会文稿并整理校对计划，保留原文，不要执行。'
const wait={timeout:9500,polling:100}
function guardedMain(){
  const {app,shell,session}=require('electron')
  const env=process.env
  const profile=path.dirname(env.CAOGEN_USER_DATA_DIR)
  assert.equal(path.dirname(profile),root)
  assert(path.basename(profile).startsWith('profile-')&&env.EG_DESKTOP_SCRIPT===__filename&&process.send)
  for(const name of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA','TEMP','CAOGEN_MEMORY_DIR','CAOGEN_USER_DATA_DIR']){
    assert.equal(path.dirname(env[name]),profile)
  }
  for(const name of ['home','appData','temp','documents','desktop','downloads','music','pictures','videos','logs','crashDumps','sessionData']){
    const value=({home:env.USERPROFILE,appData:env.APPDATA,temp:env.TEMP,sessionData:env.CAOGEN_USER_DATA_DIR})[name]||path.join(env.USERPROFILE,name)
    fs.mkdirSync(value,{recursive:true})
    app.setPath(name,value)
  }
  app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  const blocked=kind=>fs.appendFileSync(path.join(profile,'guards.txt'),kind+'\n')
  blocked('armed')
  global.fetch=async(input,options={})=>{
    const target=typeof input==='string'?input:input.url||String(input)
    const method=options.method||input.method||'GET'
    const local=['http://127.0.0.1:11434/api/tags','http://127.0.0.1:1234/v1/models','http://127.0.0.1:8000/v1/models']
    blocked(method==='GET'&&local.includes(target)?'discovery':'otherFetch')
    throw new Error('Offline desktop fixture')
  }
  const socket=require('node:net').Socket.prototype,connect=socket.connect
  socket.connect=function(...args){
    const op=Array.isArray(args[0])?args[0][0]:args[0]
    if(typeof op==='string'&&op.startsWith('\\\\.\\pipe\\')||typeof op?.path==='string'&&op.path.startsWith('\\\\.\\pipe\\'))return connect.apply(this,args)
    blocked('socket')
    throw new Error('No TCP connections')
  }
  shell.openExternal=async()=>{blocked('external');throw new Error('No apps')}
  const protect=ses=>ses.webRequest.onBeforeRequest((request,done)=>{
    const cancel=!/^(file|data|blob|devtools|about):/.test(request.url)
    if(cancel)blocked('chromium')
    done({cancel})
  })
  app.on('session-created',protect)
  app.on('ready',()=>{protect(session.defaultSession);blocked('chromiumGuard')})
  app.on('browser-window-created',(_,window)=>{
    window.setSkipTaskbar(true)
    window.setOpacity(0)
    window.setIgnoreMouseEvents(true)
    window.setFocusable(false)
    window.showInactive()
    const wc=window.webContents
    wc.setBackgroundThrottling(false)
    let seen=0
    const request=path.join(profile,'capture.txt')
    const resize=path.join(profile,'width.txt')
    let appliedWidth
    const pump=setInterval(async()=>{
      if(!wc.isDestroyed()&&fs.existsSync(resize)){
        const w=Number(fs.readFileSync(resize,'utf8'))
        if([320,360,1298].includes(w)&&w!==appliedWidth){
          // Test the renderer below the native 360 minimum in this disposable process only.
          window.setMinimumSize(300,520)
          window.setContentSize(w,724)
          appliedWidth=w
        }
      }
      if(!fs.existsSync(request)||wc.isDestroyed())return
      const stamp=fs.statSync(request).mtimeMs
      if(stamp<=seen)return
      const file=fs.readFileSync(request,'utf8')
      if(!/^[a-z0-9-]+\.png$/.test(file))return
      seen=stamp
      const out=path.join(profile,file)
      if(fs.existsSync(out))return
      try{
        await wc.capturePage()
        await pause(90)
        await wc.capturePage()
        await pause(90)
        const image=await wc.capturePage()
        if(!image.isEmpty())fs.writeFileSync(out,image.toPNG(),{flag:'wx'})
      }catch{}
    },60)
    window.on('closed',()=>clearInterval(pump))
  })
  process.on('disconnect',()=>app.quit())
  process.on('message',m=>{if(m==='exit-test')app.quit()})
  require('./out/main/index.js')
}

const {setTimeout:pause}=require('node:timers/promises')
const mode=process.argv[2]
const constrained=/^guard-/.test(mode)
const profile=path.join(root,process.argv[3]||'')
const result={mode,startedAt:new Date().toISOString(),passed:false,stage:'start',exits:[],checks:{},
  events:[],screenshots:[],ledger:[],observed:[]}
const home='.welcome-composer-input'
const newPlan='[data-welcome-local-plan]'
const connect='.welcome [data-composer-action="connect"]:not(:disabled)'
const note='只在本机生成待审核计划，不发送给模型，也不执行任务。'
const records=['id','sdkSessionId','workspaceId','goalId','workItemId','businessLineId','createdAt','title','cwd','personalWorkspaceId','unassigned',
  'projectId','taskStrategy','permissionMode','taskExecutionAuthorityRequired','budgetUsd','providerId','engine','model','routingScope']
const row=(id,closed=true)=>'.session-card'+(closed?'.history-card':':not(.history-card)')+'[data-session-id="'+id+'"] .session-card-open'
let initial,approval,projectId
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function stage(name){result.stage=name;result.events.push({at:new Date().toISOString(),name})}
function check(name,flags){
  assert(!result.checks[name],name)
  result.checks[name]=flags
  for(const [key,ok] of Object.entries(flags))assert.equal(ok,true,name+' '+key)
}
async function action(page,css){
  await element(page,css)
  const point=await page.$eval(css,node=>{
    node.scrollIntoView({block:'center',behavior:'instant'})
    const rect=node.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2
    return {x,y,hit:node.contains(document.elementFromPoint(x,y))}
  })
  result.events.push({at:new Date().toISOString(),action:'click',target:/data-session-id|data-command-id/.test(css)?'history':css,...point})
  assert(point.hit,'target occluded')
  await page.mouse.click(point.x,point.y)
  return point
}
async function screen(page,label) {
  // A profile directory may be visible on settings, history and command palette surfaces.
  // Never persist a capture from those screens or a page showing a local directory.
  const safe=await page.evaluate(()=>!document.querySelector('.settings-page,.command-palette')
    && !/([a-z]:[\\/]|\\users\\|administrator|appdata\\)/i.test(document.body.innerText))
  if(!safe)return
  const file=mode+'-'+label+'.png'
  await pause(120)
  const out=path.join(profile,file)
  fs.writeFileSync(path.join(profile,'capture.txt'),file)
  const deadline=Date.now()+4500
  while(!fs.existsSync(out)&&Date.now()<deadline)await pause(50)
  assert(fs.existsSync(out)&&fs.statSync(out).size>4096,'no bitmap returned')
  result.screenshots.push(file)
}
async function zero(page,key,providers=0){
  const values=await page.evaluate(async()=>{
    const api=window.agentDesk
    return {sessions:(await api.listSessions()).length,history:(await api.listHistory()).length,providers:(await api.listProviders()).length,
      snapshots:(await api.listTaskSnapshots()).length,unresolved:(await api.listModelAttemptReconciliations()).length,
      visiblePlan:!!document.querySelector('[data-task-plan-session]')}
  })
  result.observed.push({stage:key,...values})
  check(key,{empty:values.sessions===0,noHistory:values.history===0,providers:values.providers===providers,
    noSnapshot:values.snapshots===0,noReconciliation:values.unresolved===0,noPlan:!values.visiblePlan})
}
async function draft(page,text,label){
  await page.waitForFunction((css,t)=>document.querySelector(css)?.value===t,wait,home,text)
  check(label,{exactDraft:await page.$eval(home,(el,t)=>el.value===t,text),noSettings:!await page.$('.settings-page')})
}
async function openSettings(page,by){
  stage('execution-'+by)
  if(by==='enter'){await action(page,home);await page.keyboard.press('Enter')}else await action(page,connect)
  await element(page,'[data-settings-tab=providers].active')
  check('execute-'+by,{providerSettings:await page.$eval('#settings-page-title',e=>e.innerText.trim()==='厂商与模型')})
  await zero(page,'no-submit-'+by)
}
async function start(page){
  stage('skip-setup')
  await action(page,'.first-launch-onboarding-skip')
  await element(page,connect)
  await zero(page,'fresh')
  check('executeDefault',{exec:!!await page.$('[data-welcome-task-strategy=execute]'),noDirectSubmit:!await page.$(newPlan)})
  if(mode==='double'){
    stage('empty-draft')
    await action(page,'[data-welcome-choose-plan]')
    await element(page,newPlan+':disabled')
    await action(page,home)
    await page.keyboard.press('Enter')
    await zero(page,'blankIgnored')
    await action(page,'[data-welcome-leave-plan]')
    await element(page,connect)
  }
  const text=mode==='enter'||mode==='baseline'?objective.slice(0,-3):objective
  await action(page,home)
  await page.keyboard.sendCharacter(text)
  await draft(page,text,'typed')
  if(mode==='button'||mode==='baseline'||mode==='layout'){
    if(mode==='layout')await narrow(page,false)
    await screen(page,'01-execute')
    await openSettings(page,'enter')
    await action(page,'.settings-page-back')
    await draft(page,text,'cancelSettings')
    await openSettings(page,'click')
    stage('plan-via-general-settings')
    await action(page,'[data-settings-tab=general]')
    const strategy='select[aria-label="默认任务权限"]'
    await element(page,strategy)
    if(mode==='button'){
      stage('strict-view')
      await page.select(strategy,'view')
      await action(page,'.settings-page-actions button.btn-primary')
      await element(page,'[data-welcome-task-strategy=view]')
      check('viewMode',{noChoose:!await page.$('[data-welcome-choose-plan]'),noGenerate:!await page.$(newPlan)})
      await draft(page,objective,'viewDraft')
      await action(page,connect)
      await action(page,'[data-settings-tab=general]')
      await element(page,strategy)
    }
    await page.select(strategy,'plan')
    await action(page,'.settings-page-actions button.btn-primary')
  }else if(mode!=='project'){
    stage('choose-plan-on-home')
    await action(page,'[data-welcome-choose-plan]')
    if(mode==='double'||mode==='disconnected'){
      await action(page,'[data-welcome-leave-plan]')
      await element(page,connect)
      await draft(page,objective,'cancelLocalDraft')
      await zero(page,'cancelLocalNoSession')
      if(mode==='disconnected'){
        await switchProvider(page,true)
        await switchProvider(page,false)
      }
      await action(page,'[data-welcome-choose-plan]')
    }
  }
  if(mode!=='project')await element(page,'[data-welcome-task-strategy=plan]')
  await draft(page,text,'keptDraft')
  await zero(page,'selected',mode==='disconnected'?1:0)
}
async function narrow(page,defaultPlan){
  async function resize(w){
    fs.writeFileSync(path.join(profile,'width.txt'),String(w))
    await page.waitForFunction(width=>innerWidth===width,wait,w)
    await pause(280)
  }
  async function inspect(label,w){
    stage(label)
    const reading=await page.evaluate(()=>{
      const sel='.welcome-composer-bar button,.welcome-composer-bar [data-welcome-task-strategy],.welcome [data-welcome-local-note],.welcome [data-open-goals]'
      const elements=[...document.querySelectorAll(sel)].filter(e=>e.getClientRects().length)
      const bounds=elements.map(el=>{
        const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2
        return {label:el.innerText.trim()||el.getAttribute('aria-label')?.split('·')[0],
          left:r.left,right:r.right,top:r.top,bottom:r.bottom,
          hit:!el.matches('button')||el.contains(document.elementFromPoint(x,y)),
          clipped:[el,...el.querySelectorAll('.eg-btn__label')].some(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+1)}
      })
      return {width:innerWidth,height:innerHeight,bounds,overflow:document.querySelector('.welcome').scrollWidth>document.querySelector('.welcome').clientWidth+1,
        intersects:bounds.some((a,i)=>bounds.some((b,j)=>i<j&&Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1))}
    })
    result.observed.push({stage:label,...reading})
    await screen(page,label)
    result.checks[label]={actualWidth:reading.width===w,noScroll:!reading.overflow,noOverlap:!reading.intersects,
      hit:reading.bounds.every(e=>e.hit),unclipped:reading.bounds.every(e=>!e.clipped),
      inside:reading.bounds.every(e=>e.left>=0&&e.top>=0&&e.right<=w+1&&e.bottom<=reading.height+1)}
  }
  for(const w of [320,360]){
    await resize(w)
    if(!defaultPlan){
      await inspect('execute-'+w,w)
      await action(page,'[data-welcome-choose-plan]')
    }
    await preview(page,(defaultPlan?'default-preview-':'chosen-preview-')+w)
    await inspect((defaultPlan?'default-':'local-')+w,w)
    if(!defaultPlan){
      await action(page,'[data-welcome-leave-plan]')
      await element(page,connect)
      await draft(page,objective,'cancel-'+w)
    }
  }
  await resize(1298)
}
async function preview(page,key){
  stage(key)
  await element(page,newPlan+':not(:disabled)')
  await element(page,'[data-welcome-local-note]')
  const data=await page.evaluate(({note,objective})=>{
    const welcome=document.querySelector('.welcome')
    const primary=welcome.querySelector('[data-welcome-local-plan]')
    const secondary=[...welcome.querySelectorAll('button')].find(n=>n.innerText.trim()==='连接模型')
    const warning=welcome.querySelector('[data-welcome-local-note]')
    const visible=node=>{
      if(!node||!node.getClientRects().length||getComputedStyle(node).visibility==='hidden')return false
      const b=node.getBoundingClientRect()
      return b.top>=0&&b.left>=0&&b.bottom<=innerHeight+1&&b.right<=innerWidth+1&&b.width>0&&b.height>0
    }
    return {notice:warning?.innerText,label:primary?.innerText,width:innerWidth,height:innerHeight,
      checks:{planning:!!welcome.querySelector('[data-welcome-task-strategy=plan]'),correctAction:primary.innerText.trim()==='生成本地计划',
        unambiguous:welcome.querySelectorAll('[data-welcome-local-plan]').length===1,
        visiblePrimary:visible(primary),visibleSecondary:visible(secondary)&&!secondary.disabled,
        visibleWarning:visible(warning),exactWarning:warning?.innerText.trim()===note,
        intact:welcome.querySelector('textarea').value===objective}}
  },{note,objective})
  result.observed.push({stage:key,...data})
  check(key,data.checks)
}
async function ime(page){
  stage('composition-confirm')
  await action(page,home)
  await page.keyboard.press('End')
  const suffix=objective.slice(-3)
  const cdp=await page.createCDPSession()
  await page.evaluate(suffix=>{
    window.observedIme=[]
    for(const kind of ['compositionstart','compositionend','keydown']){
      document.addEventListener(kind,e=>{
        if(!e.target.matches?.('.welcome-composer-input'))return
        window.observedIme.push({kind,trusted:e.isTrusted,composing:e.isComposing,keyCode:e.keyCode,exactCandidate:e.data===suffix})
      },true)
    }
  },suffix)
  await cdp.send('Input.imeSetComposition',{text:suffix,selectionStart:suffix.length,selectionEnd:suffix.length})
  // Raw Enter during composition, followed by committing the candidate. No renderer event mocks.
  for(const type of ['rawKeyDown','keyUp']){
    await cdp.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})
  }
  await cdp.send('Input.insertText',{text:suffix})
  await cdp.detach()
  await pause(250)
  const events=await page.evaluate(()=>window.observedIme)
  result.observed.push({stage:'ime',events,method:'Chromium Input.imeSetComposition and Input.dispatchKeyEvent, not a native Windows IME'})
  check('ime',{composing:events.some(e=>e.kind==='compositionstart'&&e.trusted),
    enter:events.some(e=>e.kind==='keydown'&&e.composing&&e.keyCode===13&&e.trusted),
    committed:events.some(e=>e.kind==='compositionend'&&e.exactCandidate)})
  await draft(page,objective,'imeConfirmedDraft')
  await zero(page,'imeDidNotSubmit')
}
async function switchProvider(page,available){
  stage(available?'register-no-auth-fixture':'mark-unavailable')
  const observed=await page.evaluate(async available=>{
    const api=window.agentDesk
    const item=available?await api.createProvider({name:'离线示例',engine:'openai',openaiProtocol:'chat',
      authMode:'none',baseUrl:'http://127.0.0.1:1/v1',models:['sample-offline']}):
      await api.updateProvider((await api.listProviders())[0].id,{authMode:'api-key'})
    return {ready:item.ready,selectable:item.credentialSelectable,noToken:!item.hasToken,count:item.models.length}
  },available)
  result.observed.push({stage:result.stage,...observed})
  check(result.stage,{ready:observed.ready===available,selectable:observed.selectable===available,noToken:observed.noToken,model:observed.count===1})
  await page.reload({waitUntil:'domcontentloaded'})
  await element(page,home)
  await draft(page,objective,result.stage+'Draft')
  if(available&&mode!=='recovered'&&!constrained){
    await element(page,'.welcome [data-composer-action=send]:not(:disabled)')
    check('onlineControl',{noLocalAction:!await page.$(newPlan)})
  }
  await zero(page,result.stage+'NoSend',1)
}
async function restrictiveChanges(page,env){
  const view=/^guard-(view|both)/.test(mode),folder=/^guard-(folder|both)/.test(mode)
  const online=mode.endsWith('-online')
  const draftKey='caogen.welcome-draft.v1'
  const cwd=path.join(env.USERPROFILE,'Documents')
  result.scope={viewViaSettings:view,syntheticDirectoryInLocalDraft:folder,restoreNoAuthProvider:online}
  await preview(page,'before-restriction')
  const read=async()=>page.evaluate(({key,text,cwd})=>{
    const draft=JSON.parse(localStorage.getItem(key))?.draft
    return {flag:draft?.localPlanOnly===true,text:draft?.text===text,folder:draft?.cwd===cwd}
  },{key:draftKey,text:objective,cwd})
  const original=await read()
  check('initialIntent',{local:original.flag,notPlaced:!original.folder,text:original.text})
  if(view){
    stage('tighten-to-view')
    await action(page,'[data-welcome-connect]')
    await action(page,'[data-settings-tab=general]')
    const select='select[aria-label="默认任务权限"]'
    await element(page,select)
    await page.select(select,'view')
    await action(page,'.settings-page-actions button.btn-primary')
    await draft(page,objective,'after-stricter-setting')
    const config=await page.evaluate(async()=> (await window.agentDesk.getSettings()).defaultTaskStrategy)
    check('savedView',{view:config==='view'})
  }
  if(folder){
    stage('add-isolated-directory')
    assert(fs.existsSync(cwd)&&path.dirname(path.dirname(cwd))===profile)
    await page.evaluate(({key,cwd})=>{
      const value=JSON.parse(localStorage.getItem(key))
      if(!value?.draft?.localPlanOnly)throw new Error('Local draft intent lost')
      value.draft.cwd=cwd
      value.draft.projectChoice='__unassigned__'
      value.draft.draftVersion++
      localStorage.setItem(key,JSON.stringify(value))
    },{key:draftKey,cwd})
  }
  if(online)await switchProvider(page,true)
  else await page.reload({waitUntil:'domcontentloaded'})
  stage('blocked-draft')
  await draft(page,objective,'after-change')
  await pause(320)
  await screen(page,'01-blocked')
  const active=await read()
  const ui=await page.evaluate(()=>{
    const button=document.querySelector('[data-welcome-local-plan]')
    const note=document.querySelector('[data-welcome-local-note]')
    const back=document.querySelector('[data-welcome-leave-plan]')
    return {hasLocalButton:button?.innerText.trim()==='生成本地计划',disabled:button?.disabled===true,
      warning:note?.dataset.welcomeLocalBlocked==='true'&&!!note?.getClientRects().length,
      reason:note?.innerText?.trim(),canLeave:!!back?.getClientRects().length&&!back?.disabled,
      noSend:!document.querySelector('.welcome [data-composer-action="send"]')}
  })
  const {reason,...flags}=ui
  const reasonMatches=view?/查看|只读/.test(reason):/个人文本|文件夹|目录|工作区/.test(reason)
  result.observed.push({stage:'blocked',active,...flags,
    explainsConstraint:!!reason&&reason!==note&&reasonMatches&&/草稿/.test(reason)&&/未发送|不发送/.test(reason)})
  check('locked',{intentRetained:active.flag,folderRetained:active.folder===folder,exactDraft:active.text,...flags,
    explainsConstraint:result.observed.at(-1).explainsConstraint})
  await zero(page,'noAutoSend',Number(online))
  stage('click-disabled-action')
  const point=await page.$eval(newPlan,button=>{
    const r=button.getBoundingClientRect()
    return {x:r.x+r.width/2,y:r.y+r.height/2}
  })
  result.events.push({at:new Date().toISOString(),action:'click-disabled',...point})
  await page.mouse.click(point.x,point.y)
  await pause(150)
  await draft(page,objective,'blocked-click-keeps-draft')
  await zero(page,'blocked-click',Number(online))
  stage('keyboard-disabled-action')
  await action(page,home)
  await page.keyboard.press('Enter')
  await pause(180)
  await draft(page,objective,'blocked-enter-keeps-draft')
  await zero(page,'blocked-enter',Number(online))
  check('noFallback',{intent:(await read()).flag,disabled:!!await page.$(newPlan+':disabled'),noDialog:!await page.$('[role=dialog]')})
  stage('explicit-return')
  await action(page,'[data-welcome-leave-plan]')
  await page.waitForFunction(css=>!document.querySelector(css),wait,newPlan)
  await pause(180)
  await screen(page,'02-returned')
  for(const step of ['return','reload']){
    if(step==='reload'){
      await page.reload({waitUntil:'domcontentloaded'})
      await element(page,home)
      await pause(350)
    }
    await draft(page,objective,step+'-draft')
    const persisted=await read()
    check(step+'-intent',{cleared:!persisted.flag,noLocalPrimary:!await page.$(newPlan),
      noChoose:!await page.$('[data-welcome-choose-plan]'),folderPreserved:persisted.folder===folder,
      draftPreserved:persisted.text,expectedMode:!!await page.$('[data-welcome-task-strategy='+(view?'view':'execute')+']'),
      expectedAction:!!await page.$('.welcome [data-composer-action='+(online?'send':'connect')+']')})
    await zero(page,step+'-no-automatic-submit',Number(online))
  }
}
async function emptyLedger(env){
  const SQL=await require('sql.js')()
  const db=new SQL.Database(fs.readFileSync(path.join(env.CAOGEN_USER_DATA_DIR,'task-snapshots.db')))
  try{
    const rows={}
    for(const table of ['task_runs','conversation_ledger_streams','model_attempts']){
      const present=db.exec("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='"+table+"'")[0].values[0][0]===1
      rows[table]=present?db.exec('SELECT COUNT(*) FROM '+table)[0].values[0][0]:null
    }
    result.ledger.push(rows)
    check('emptyLedger',{noRuns:rows.task_runs===0,noStreams:rows.conversation_ledger_streams===0,
      noModelAttempt:rows.model_attempts===0||rows.model_attempts===null})
  }finally{db.close()}
}
async function submit(page){
  if(mode==='enter')await ime(page)
  if(mode==='recovered'){
    await preview(page,'offline-before-reconnect')
    await switchProvider(page,true)
    await zero(page,'recovered-without-auto-send',1)
  }
  await preview(page,'home-preview')
  if(mode==='button'){
    await screen(page,'02-preview')
    stage('secondary-connect')
    await action(page,'[data-welcome-connect]')
    await element(page,'[data-settings-tab=providers].active')
    await zero(page,'secondaryNoSubmit')
    await action(page,'.settings-page-back')
    await preview(page,'secondary-cancel')
  }else await screen(page,'01-preview')
  stage('submit-'+mode)
  if(mode==='enter'){
    await action(page,home)
    await page.keyboard.press('Enter')
  }else{
    if(mode==='double'){
      await page.evaluate(()=>{
        window.testMouseLog=[]
        for(const type of ['pointerdown','pointerup','mousedown','mouseup','click','dblclick'])document.addEventListener(type,e=>{
          const button=e.target.closest?.('[data-welcome-local-plan]')
          window.testMouseLog.push({type,primary:!!button,disabled:button?.disabled,trusted:e.isTrusted,count:e.detail,
            x:e.clientX,y:e.clientY,time:Math.round(e.timeStamp)})
        },true)
      })
    }
    const point=await action(page,newPlan+':not(:disabled)')
    if(mode==='double'){
      await page.mouse.click(point.x,point.y,{clickCount:2})
      const clicks=await page.evaluate(()=>window.testMouseLog)
      result.observed.push({stage:result.stage,clicks})
      const down=clicks.filter(e=>e.type==='pointerdown'&&e.trusted)
      const up=clicks.filter(e=>e.type==='pointerup'&&e.trusted)
      check('doubleClick',{first:clicks.some(c=>c.trusted&&c.primary&&c.type==='click'&&c.count===1),
        samePoint:down.length===2&&up.length===2&&down[0].x===down[1].x&&down[0].y===down[1].y,
        rapid:down.length===2&&down[1].time-down[0].time<350})
    }
  }
}

async function project(page){
  stage('project-empty')
  const open='[data-open-goals]',dialog='[data-project-goals][aria-busy=false]'
  const details='[data-goal-task-starter] > summary'
  const submit='[data-goal-task-submit]:not(:disabled)'
  await action(page,open)
  await element(page,dialog)
  check('emptyProject',{noProject:!await page.$('[data-goal-project]'),
    hint:await page.$eval(dialog,el=>el.innerText.includes('先建一个项目')),noSubmit:!await page.$(submit)})
  stage('cancel-project-create')
  await action(page,'[data-studio-action="create-project"]')
  await action(page,'[data-studio-form=project] .project-goal-actions button:not([type=submit])')
  await element(page,dialog+' [data-studio-action="create-project"]')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>!document.querySelector('[data-project-goals]'),wait)
  await draft(page,objective,'cancelProjectDraft')
  await zero(page,'cancelNoSession')
  stage('create-office-project')
  await action(page,open)
  await action(page,dialog+' [data-studio-action="create-project"]')
  await action(page,'input[name="projectName"]')
  await page.keyboard.sendCharacter('离线复核样例项目')
  await page.select('select[name="projectKind"]','office')
  await action(page,'[data-studio-form="project"] button[type="submit"]')
  await action(page,details)
  await element(page,submit)
  projectId=await page.$eval('[data-goal-project]',s=>s.value)
  check('projectCreated',{registered:!!projectId,transferred:await page.$eval('[data-goal-task-objective]',(el,t)=>el.value===t,objective)})
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>!document.querySelector('[data-project-goals]'),wait)
  await draft(page,objective,'cancelGoalDraft')
  await zero(page,'cancelGoalNoSession')
  stage('use-existing-project')
  await action(page,open)
  await action(page,details)
  await element(page,submit)
  await screen(page,'01-existing-project')
  check('existingProject',{sameProject:projectId===await page.$eval('[data-goal-project]',s=>s.value),
    action:await page.$eval(submit,b=>b.innerText.trim()==='生成计划'),
    transferred:await page.$eval('[data-goal-task-objective]',(el,t)=>el.value===t,objective),
    [mode==='baseline'?'previousWarningIncomplete':'proactiveWarning']:await page.evaluate(({note,baseline})=>{
      const el=document.querySelector('[data-goal-local-note]')
      if(baseline)return !el&&document.querySelector('[data-goal-task-starter] small')?.innerText.trim()==='只生成待审核计划，不执行任务。'
      return !!el&&el.innerText.trim()===note&&el.getClientRects().length>0&&el.getBoundingClientRect().bottom<=innerHeight
    },{note,baseline:mode==='baseline'})})
  stage('submit-existing-project')
  await action(page,submit)
}
async function proofreadContract(page,version,name,notice){
  const ids=['proofread-scope','proofread-checks','prepare-deliverable']
  const titles=['界定校对范围，保留原文','列出逐段校对项目','整理校对计划与空白记录表']
  const expected=['校对范围和待提供资料清单','按顺序列出的文字和引用检查项','校对计划和空白记录表']
  const criteria=['区分已指定和待确认的范围，原文保持不变。','列明检查项目和核对依据，不填写校对结果。','记录表保留空白，不编造原句、问题或修订结果。']
  const steps=version.steps
  const view=await page.$eval('[data-task-plan-review]',node=>({
    steps:[...node.querySelectorAll('ol > li > details')].map(el=>({
      title:el.querySelector('summary')?.textContent.trim(),text:el.textContent,
      egress:el.querySelector('[data-task-plan-step-egress]')?.textContent
    })),
    outputs:node.querySelector('[data-task-plan-outputs]')?.textContent,
    acceptance:[...node.querySelectorAll('[data-task-plan-acceptance] li')].map(el=>el.textContent)
  }))
  check(name+'-proofreading',{
    orderedPlan:same(steps.map(s=>s.id),ids),specificTitles:same(steps.map(s=>s.title),titles),
    dependencies:same(steps.map(s=>s.dependsOn),[[],[ids[0]],[ids[1]]]),
    originalKept:!!steps[0]?.description.includes('保留原文，不覆盖原稿'),
    checksOnly:!!steps[1]?.description.includes('只列检查顺序，不执行校对'),
    blankRecordOnly:!!steps[2]?.description.includes('只提供计划和空白记录表')&&steps[2].description.includes('不执行校对，不改写原文'),
    artifacts:same(version.expectedArtifacts,expected)&&steps.every((s,i)=>same(s.expectedArtifacts,[expected[i]])),
    stepAcceptance:steps.every((s,i)=>s.acceptanceSpec?.some(a=>a.required&&a.criterion===criteria[i])),
    acceptance:[objective,...criteria].every(c=>version.acceptanceCriteria.includes(c)),
    noGenericOrExternalTask:steps.every(s=>!['complete-request','requested-action'].includes(s.id)),
    persistedEgress:steps.every(s=>same(s.dataEgress,['已选 Provider：目标、必要资料与上游步骤结果'])),
    uiTitles:same(view.steps.map(s=>s.title),titles),
    uiDependents:view.steps.every((s,i)=>!i||s.text.includes(i+'. '+titles[i-1])),
    uiDescriptions:view.steps.every((s,i)=>!!steps[i]&&s.text.includes(steps[i].description)),
    uiEgress:!!notice&&view.steps.every(s=>s.egress?.includes(notice)&&!s.egress.includes('已选 Provider')),
    uiArtifacts:expected.every((item,i)=>view.outputs?.includes(item)&&view.steps[i]?.text.includes(item)),
    uiAcceptance:same(view.acceptance,version.acceptanceCriteria)
  })
  if(name!=='generated')return
  result.observed.push({stage:'proofreading',titles:view.steps.map(s=>s.title),dependencies:steps.map(s=>s.dependsOn),
    expectedArtifacts:version.expectedArtifacts,requiredCriteria:criteria,retainedOriginalRequest:true})
  if(mode!=='button')return
  const list='[data-task-plan-review] ol'
  const acceptance='[data-task-plan-acceptance]'
  await action(page,list+' > li:first-child > details[open] > summary')
  await page.$eval(list,el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  await screen(page,'03-steps')
  for(let n=2;n<=3;n++){
    const item=list+' > li:nth-child('+n+') > details'
    await action(page,item+' > summary')
    await element(page,item+'[open] [data-task-plan-step-egress]')
    const text=await page.$eval(item,el=>el.innerText)
    check('expandedStep'+n,{disclosure:text.includes(notice),content:text.includes(steps[n-1].description),
      dependency:text.includes((n-1)+'. '+titles[n-2]),artifact:text.includes(expected[n-1])})
    await page.$eval(item,el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    await screen(page,'03-step-'+n)
    await action(page,item+' > summary')
  }
  await action(page,acceptance+' > summary')
  await element(page,acceptance+'[open] li')
  const visible=await page.$eval(acceptance,el=>el.innerText)
  check('expandedAcceptance',{criteria:criteria.every(c=>visible.includes(c)),objective:visible.includes(objective)})
  await page.$eval(acceptance,el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  await screen(page,'03-acceptance')
  await action(page,acceptance+' > summary')
}
async function state(page,id,name,status){
  stage(name)
  await idle(page,id)
  await element(page,'[data-task-plan-session="'+id+'"][data-task-plan-status="'+status+'"]')
  await page.waitForFunction(text=>document.querySelector('.chat-scroll')?.innerText.includes(text),wait,objective)
  const summary='.task-plan-toggle[aria-expanded="false"]'
  if(await page.$(summary))await action(page,summary)
  await element(page,'[data-task-plan-egress]')
  if(mode!=='baseline'){
    await element(page,'[data-task-plan-connect]:not(:disabled)')
    check(name+'-executionGate',await page.evaluate(status=>({
      connect:document.querySelector('[data-task-plan-connect]')?.innerText.trim()==='连接模型',
      noExecution:!document.querySelector('[data-task-plan-approve-execute]'),
      separateApproval:!!document.querySelector(status==='pending'?'[data-task-plan-approve]':'[data-task-plan-revoke]')
    }),status))
  }
  const disclosure='[data-task-plan-review] ol li:first-child details:not([open]) > summary'
  if(await page.$(disclosure))await action(page,disclosure)
  await element(page,'[data-task-plan-step-egress]')
  const data=await page.evaluate(async({id,objective,keys,projectId,providerCount})=>{
    const api=window.agentDesk
    const sessions=await api.listSessions(),history=await api.listHistory()
    const meta=sessions[0],record=history[0]
    const plan=await api.getTaskPlan(id)
    const events=(await api.getTranscript(id)).map(e=>e.event)
    const users=events.filter(e=>e.kind==='user-message')
    const route=meta.modelRoutingDecision
    const version=plan.currentVersion
    const raw='已选 Provider：目标、必要资料与上游步骤结果'
    const overview=document.querySelector('[data-task-plan-egress]').innerText
    const details=document.querySelector('[data-task-plan-step-egress]').innerText
    const notice='模型接收方尚未确定，本地规划未外发数据。执行时需提供目标、必要资料与上游步骤结果。'
    const accurate=text=>!text.includes('已选 Provider')&&text.includes(notice)
    return {
      costs:{budgetUsd:meta.budgetUsd??null,costUsd:meta.costUsd},identity:keys.map(k=>meta[k]??null),plan,
      notice:accurate(overview)&&accurate(details)?notice:undefined,
      messageId:users[0]?.messageId,
      checks:{
        accurateOverview:accurate(overview),
        accurateExpandedStep:accurate(details),
        visibleDisclosure:!!document.querySelector('[data-task-plan-review] ol li:first-child details[open] [data-task-plan-step-egress]'),
        noSelectedProviderClaim:!document.querySelector('[data-task-plan-review]').innerText.includes('已选 Provider'),
        initialEgressUnchanged:version.dataEgress.includes(raw)&&version.steps[0].dataEgress.includes(raw),
        oneLiveSession:sessions.length===1&&meta.id===id&&meta.status==='idle',
        oneMatchingHistory:history.length===1&&keys.every(k=>meta[k]===record[k]),
        completeOwnership:[meta.sdkSessionId,meta.workspaceId,meta.goalId,meta.workItemId,meta.createdAt].every(Boolean),
        canonicalPlanBinding:['workspaceId','goalId','workItemId'].every(k=>version.binding[k]===meta[k])&&version.binding.sessionId===id&&plan.sessionId===id,
        unbound:(await api.listProviders()).length===providerCount&&meta.providerId===''&&meta.model==='auto'&&meta.engine==='openai'&&meta.routingScope==='global'&&!route,
        planPermission:meta.taskStrategy==='plan'&&meta.permissionMode==='default',
        zeroCost:meta.costUsd===0,expectedProject:!projectId||meta.workspaceId===projectId,
        onePlan:plan.versions.length===1&&version.version===1&&version.objective===objective&&!!version.digest,
        singleUnsentObjective:users.length===1&&users[0].text===objective&&!!users[0].messageId&&
          users[0].payloadDigest===undefined&&users[0].attachments===undefined,
        noTurns:events.every(e=>['init','meta','user-message'].includes(e.kind)||(e.kind==='status'&&['starting','idle','closed'].includes(e.status))),
        noReconciliation:!(await api.listModelAttemptReconciliations()).length,
        currentSidebar:!!document.querySelector('.session-card.active[data-session-id="'+id+'"] .session-card-open[aria-current="page"]'),
        visiblePlan:document.querySelector('.task-plan-version')?.title===version.digest,
        visibleObjective:document.querySelector('.chat-scroll')?.innerText.includes(objective)===true,
        noReadOnlyFallback:!document.querySelector('[data-offline-history]')
      }
    }
  },{id,objective,keys:records,projectId,providerCount:['disconnected','recovered'].includes(mode)?1:0})
  result.observed.push({stage:name,...data.costs,version:data.plan.currentVersion.version,status:data.plan.approvalStatus,
    versions:data.plan.versions.length,approvalEvents:data.plan.approvalEvents?.length||0})
  if(!initial){initial=data;result.sharedNoticeInBothViews=data.notice}
  if(status==='approved'&&!approval)approval=data
  const reference=status==='pending'?initial:approval
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  check(name,{...data.checks,
    sameBudget:same(data.costs,initial.costs),
    matchingIdentity:same(data.identity,initial.identity),
    initialMessage:data.messageId===initial.messageId,
    identicalVersion:same(data.plan.currentVersion,initial.plan.currentVersion),
    consistentApproval:data.plan.approvalStatus===status&&(status==='pending'
      ?!data.plan.approvedVersion&&!data.plan.approvedDigest
      :data.plan.approvedVersion===1&&data.plan.approvedDigest===initial.plan.currentVersion.digest),
    persistedApprovalEvents:same(data.plan.approvalEvents,reference.plan.approvalEvents)
  })
  if(mode!=='baseline')await proofreadContract(page,data.plan.currentVersion,name,data.notice)
}
async function idle(page,id){
  await page.waitForFunction(async sid=>(await window.agentDesk.listSessions()).some(s=>s.id===sid&&s.status==='idle'&&s.sdkSessionId),wait,id)
}
async function close(page,id){
  await action(page,'.header-more [aria-haspopup="menu"]')
  await action(page,'[data-header-action="close-session"]')
  await page.waitForFunction(async()=>!(await window.agentDesk.listSessions()).length,wait)
  await element(page,row(id,true))
}
async function reopen(page,id){
  await action(page,row(id,true))
  await idle(page,id)
  await element(page,row(id,false))
  await element(page,'.chat-header')
}
async function ledger(env,id){
  const SQL=await require('sql.js')()
  const dir=env.CAOGEN_USER_DATA_DIR
  const db=new SQL.Database(fs.readFileSync(path.join(dir,'task-snapshots.db')))
  try{
    const count=query=>db.exec(query)[0].values[0][0]
    const modelTable=count("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='model_attempts'")===1
    const streams=db.exec('SELECT sdk_session_id,provider_binding,provider_id FROM conversation_ledger_streams')[0]?.values||[]
    const registry=JSON.parse(fs.readFileSync(path.join(dir,'active-sessions.json'))).sessions
    const item={afterExit:result.exits.length,activeRegistryRows:registry.length,modelAttemptsTableExists:modelTable,
      modelAttempts:modelTable?count('SELECT COUNT(*) FROM model_attempts'):null,taskRuns:count('SELECT COUNT(*) FROM task_runs'),
      originalUnboundStream:streams.length===1&&streams[0][0]===initial.identity[1]&&streams[0][1]==='unrouted-local-plan'&&streams[0][2]===''}
    result.ledger.push(item)
    check('ledger'+result.exits.length,{noModelAttempts:!modelTable||item.modelAttempts===0,noTaskRuns:item.taskRuns===0,
      oneUnboundStream:item.originalUnboundStream,expectedRegistry:registry.length===1&&registry.every(s=>s.id===id)})
  }finally{db.close()}
}

async function palette(page,id){
  stage('reopen-command-palette')
  await page.keyboard.down('Control')
  await page.keyboard.press('k')
  await page.keyboard.up('Control')
  await action(page,'.command-palette-input')
  const selector='[data-command-id="history:'+id+'"]'
  await element(page,selector)
  await page.keyboard.sendCharacter(objective.slice(0,5))
  await pause(180)
  const matches=!!await page.$(selector+'.active')
  result.checks['palette-search-'+(result.exits.length+1)]={byObjective:matches}
  if(matches)await page.keyboard.press('Enter')
  else{
    await page.keyboard.down('Control')
    await page.keyboard.press('a')
    await page.keyboard.up('Control')
    await page.keyboard.press('Backspace')
    await action(page,selector)
  }
  await idle(page,id)
  await element(page,'.chat-header')
  check('palette-'+(result.exits.length+1),{closed:!await page.$('.command-palette')})
}
async function run(){
  assert(/^eg-local-plan-ui-[a-z0-9_-]+$/i.test(path.basename(root)))
  assert(path.dirname(profile)===root&&/^profile-[a-z0-9_-]+$/i.test(path.basename(profile))&&!fs.readdirSync(profile).length)
  const build=JSON.parse(fs.readFileSync(path.join(root,'ready-run.json'))).find(row=>row.id==='npm_build')
  assert.equal(build.code,0)
  const env=profileEnvironment(profile,1)
  delete env.EG_LOOPBACK_PORT
  for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key]
  env.PATH=path.join(env.SystemRoot||env.SYSTEMROOT||'C:\\Windows','System32')
  env.CAOGEN_LOCAL_COMPUTE_TEST_MODE='1'
  env.GIT_CONFIG_GLOBAL='NUL'
  env.GIT_CONFIG_NOSYSTEM='1'
  env.GIT_TERMINAL_PROMPT='0'
  const launch=fn=>withDesktop(env,result,async(_,page)=>{
    try{ await fn(page) }
    catch(error){
      result.lastUI=await page.evaluate(async()=>({
        sessions:(await window.agentDesk.listSessions()).length,history:(await window.agentDesk.listHistory()).length,
        providers:(await window.agentDesk.listProviders()).length,
        welcome:!!document.querySelector('.welcome'),mode:document.querySelector('[data-welcome-task-strategy]')?.dataset.welcomeTaskStrategy,
        settings:!!document.querySelector('.settings-page'),plan:document.querySelector('[data-task-plan-status]')?.dataset.taskPlanStatus,
        modal:!!document.querySelector('[role=dialog]'),warning:!!document.querySelector('[role=alert]'),
        selectedCommand:document.querySelector('.command-palette-item.active')?.dataset.commandId.split(':')[0]
      })).catch(()=>({}))
      await screen(page,'failure').catch(()=>{})
      throw error
    }
  },__filename)
  let id
  try{
    await launch(async page=>{
      await start(page)
      if(constrained)return restrictiveChanges(page,env)
      if(mode==='layout'){
        result.scope='Real Electron content widths. Lowered the native minimum only in this isolated harness for 320px.'
        await narrow(page,true)
        await zero(page,'layoutNoSession')
        return
      }else if(mode==='baseline'){
        result.scope='Historical regression control. Home still opens connection settings, plan is created only using Project Goals.'
        await ime(page)
        await screen(page,'02-old-home')
        check('legacyHome',{noNotice:!await page.$('[data-welcome-local-note]'),noLaunch:!await page.$(newPlan)})
        for(const source of ['click','enter']){
          stage('legacy-plan-'+source)
          if(source==='click')await action(page,connect)
          else{await action(page,home);await page.keyboard.press('Enter')}
          await element(page,'[data-settings-tab=providers].active')
          await zero(page,'legacy-'+source)
          await action(page,'.settings-page-back')
          await draft(page,objective,'legacy-draft-'+source)
        }
        await project(page)
      }else if(mode==='project')await project(page)
      else await submit(page)
      stage('wait-pending')
      await element(page,'[data-task-plan-status=pending]')
      await pause(250)
      id=await page.$eval('[data-task-plan-session]',s=>s.dataset.taskPlanSession)
      await screen(page,mode==='button'?'03-pending':'02-pending')
      await state(page,id,'generated','pending')
      if(['button','project','baseline'].includes(mode)){
        stage('close-via-header')
        await close(page,id)
        if(mode==='button')await draft(page,'','submittedDraftCleared')
        stage('sidebar-history')
        await reopen(page,id)
        await state(page,id,'sidebar','pending')
      }
      if(mode==='button'||mode==='baseline'){
        stage('close-again')
        await close(page,id)
        await palette(page,id)
        await state(page,id,'palettePending','pending')
        stage('approve-only')
        await action(page,'[data-task-plan-approve="true"]:not(:disabled)')
        await state(page,id,'onlyApproved','approved')
        await screen(page,'04-approved')
        if(mode==='button'){
          stage('approved-connect')
          await action(page,'[data-task-plan-connect]:not(:disabled)')
          await element(page,'[data-settings-tab=providers].active')
          await action(page,'.settings-page-back')
          await state(page,id,'cancelConnectionAfterApproval','approved')
        }
      }
    })
    stage('ledger-after-exit')
    if(constrained||mode==='layout')await emptyLedger(env)
    else await ledger(env,id)
    if(['button','enter','baseline'].includes(mode)){
      stage('restart')
      await launch(async page=>{
        await element(page,row(id))
        const status=await page.evaluate(async id=>{
          const api=window.agentDesk,snaps=await api.listTaskSnapshots(),records=await api.listHistory()
          return {noActive:!(await api.listSessions()).length,oneHistory:records.length===1&&records[0].id===id,
            shutdown:snaps.length===1&&snaps[0].reason==='shutdown'&&snaps[0].sessionId===id,
            noReplay:snaps.every(s=>!s.run&&!s.replayCandidate)}
        },id)
        check('afterRestart',status)
        if(mode!=='enter')await palette(page,id)
        else await reopen(page,id)
        await state(page,id,'restart-restored',mode!=='enter'?'approved':'pending')
        await screen(page,mode!=='enter'?'05-restarted-approved':'03-restarted-pending')
      })
      stage('ledger-after-restart')
      await ledger(env,id)
    }
    stage('done')
    result.passed=true
  }catch(error){
    result.failure={type:error.name==='AssertionError'?'assertion':error.name==='TimeoutError'?'timeout':'runtime',
      line:error.stack?.match(/desktop\.cjs:(\d+):/)?.[1],badChecks:Object.entries(result.checks).flatMap(([stage,flags])=>Object.entries(flags).filter(([,pass])=>pass!==true).map(([key])=>stage+'.'+key))}
  }finally{
    delete result.windows
    const entries=fs.existsSync(path.join(profile,'guards.txt'))?fs.readFileSync(path.join(profile,'guards.txt'),'utf8').trim().split('\n'):[]
    const count=kind=>entries.filter(v=>v===kind).length
    result.blocked={armed:count('armed'),chromiumGuard:count('chromiumGuard'),localDiscoveryGET:count('discovery'),otherFetch:count('otherFetch'),
      nodeSocket:count('socket'),chromiumRequest:count('chromium'),externalOpen:count('external')}
    const launches=['button','enter','baseline'].includes(mode)?2:1
    result.checks.network={everyLaunch:count('armed')===launches,chromiumGuard:count('chromiumGuard')===launches,
      onlyLocalDiscovery:entries.every(k=>['armed','discovery','chromiumGuard'].includes(k)),allCleanExits:result.exits.length===launches&&result.exits.every(c=>c===0)}
    result.completedAt=new Date().toISOString()
    const checks=Object.values(result.checks).flatMap(Object.values)
    result.assertions={total:checks.length,passed:checks.filter(v=>v===true).length}
    if(!checks.every(ok=>ok===true))result.passed=false
    fs.writeFileSync(path.join(profile,'summary.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
    if(!result.passed)process.exitCode=1
  }
}
if(process.versions.electron)guardedMain()
else run().catch(()=>{console.error('Fixture initialization failed');process.exitCode=1})
