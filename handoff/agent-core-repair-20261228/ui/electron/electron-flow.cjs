'use strict'
// Offline Electron test entry. The executable, preload and renderer come from the supplied copy.
// A separate, inert main process responds with empty data. No product services are started.
const {app,BrowserWindow,session,ipcMain}=require('electron')
const fs=require('node:fs'), p=require('node:path')
const {fileURLToPath}=require('node:url'), {setTimeout:sleep}=require('node:timers/promises')
const {createHash}=require('node:crypto')
const args=JSON.parse(fs.readFileSync(process.argv.at(-1),'utf8'))
const {dir,role,matrix,defaults,profile}=args
const renderer=p.join(args.build,'out/renderer'),preload=p.join(args.build,'out/preload/index.js')
const index=p.join(renderer,'index.html')
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const layout=fs.readFileSync(index,'utf8')
const files=[index,preload,...Array.from(layout.matchAll(/(?:href|src)="\.\/([^"]+)"/g),m=>p.join(renderer,m[1]))]
const report={
  role, outcome:'incomplete', electron:process.versions.electron, chrome:process.versions.chrome,
  scope:'Hidden Electron BrowserWindows. Production preload and renderer from isolated build. Local in-process DevTools keyboard and mouse input. No provider configured. Empty read-only IPC responses. Startup checks for local compute return unavailable. All network requests and real operations disabled.',
  limitations:'Synthetic main-process data. No product main process, OS input, app installer, real account, model, project, saved settings, task execution, actual voice, or native window management.',
  hashes:Object.fromEntries(files.map(f=>[p.relative(p.join(args.build,'out'),f).replaceAll('\\','/'),sha(f)])),
  loaded:{}, rows:[], errors:[], network:[], violations:[]
}
const save=()=>fs.writeFileSync(p.join(dir,'electron-flow.json'),JSON.stringify(report,null,2)+'\n')
const clean=e=>String(e?.stack||e).replaceAll(__dirname,'<harness>').replaceAll(args.build,'<build>').replaceAll(profile,'<profile>').slice(0,800)
let closed=false
function finish(e){
  if(closed)return
  closed=true
  if(e)report.errors.push(clean(e))
  const ok=!report.errors.length&&!report.violations.length&&!report.network.length&&report.rows.length===matrix.length
    &&report.rows.every(r=>r.finished&&!r.error&&!r.warnings.length&&r.checks.every(a=>a.pass))
  report.outcome=ok ? (role==='baseline'?'baseline-recorded':'passed') : 'failed'
  save()
  app.exit(ok?0:1)
}
save()
const violation=name=>{report.violations.push(String(name).slice(0,128));save()}
process.on('uncaughtException',finish)
process.on('unhandledRejection',finish)
setTimeout(()=>finish(Error('Deadline exceeded')),154000)
app.disableHardwareAcceleration()
for(const [key,sub] of Object.entries({userData:'CAOGEN_USER_DATA_DIR',sessionData:'session',temp:'TEMP',crashDumps:'crashes',home:'USERPROFILE',appData:'APPDATA'})){
  const folder=p.join(profile,sub);fs.mkdirSync(folder,{recursive:true});app.setPath(key,folder)
}
app.setAppLogsPath(p.join(profile,'logs'))
app.on('window-all-closed',()=>{})
const locked=new Set()
function lock(s) {
  if(locked.has(s))return
  locked.add(s)
  s.enableNetworkEmulation({offline:true})
  s.setPermissionRequestHandler((wc,kind,cb)=>{violation('permission '+kind);cb(false)})
  s.setPermissionCheckHandler(()=>false)
  s.on('will-download',event=>{event.preventDefault();violation('download')})
  s.webRequest.onBeforeRequest((details,cb)=>{
    if(details.url.startsWith('data:')||details.url.startsWith('blob:'))return cb({})
    if(details.url.startsWith('file:')){
      const file=fileURLToPath(details.url)
      const rel=p.relative(renderer,file)
      if(rel&&!rel.startsWith('..')&&!p.isAbsolute(rel)&&fs.existsSync(file)){
        const asset=rel.replaceAll('\\','/')
        report.loaded[asset]??=sha(file)
        return cb({})
      }
    }
    cb({cancel:true})
    report.network.push({type:details.resourceType,scheme:details.url.split(':')[0]})
    save()
  })
}
app.on('session-created',lock)
const windows=new Map()
const disallowed=(name)=>{violation('unexpected IPC '+name);throw new Error('Offline flow refused '+name)}
const receive=(channel,fn)=>ipcMain.handle(channel,(e,...args)=>{
  const entry=windows.get(e.sender.id)
  if(!entry||e.senderFrame!==e.sender.mainFrame)return disallowed('scope '+channel)
  const row=entry.row
  row.ipc[channel]=(row.ipc[channel]||0)+1
  return fn(entry,...args)
})
for(const key of ['history:list','providers:list','providers:health','projects:list','permissions:grants:list','taskSnapshots:list','modelAttempts:listReconciliations','notificationConnectors:list','engines:list','workspace-behavior:editors'])receive(key,()=>[])
receive('settings-domain:get',w=>w.settings)
receive('appFeatures:invoke',({row},feature,action,request)=>{
  if(feature==='session-query'&&action==='discover'&&request?.kind==='list_active')return []
  if(feature==='provider-profile'&&['backups','native-backups'].includes(action))return []
  if(feature==='provider-profile-sync'&&['status','s3-config','webdav-config'].includes(action))return {configured:false,relation:'not_configured',autoSyncEnabled:false,autoPullEnabled:false,autoSyncIntervalMinutes:60,forcePathStyle:false}
  return disallowed('appFeatures:invoke '+feature+' '+action)
})
receive('activity:list',()=>({items:[],unreadCount:0,snapshotId:'offline',generatedAt:1735251600000}))
receive('browser-tabs:visible',()=>undefined)
receive('projectWorkspace:invoke',(_,action)=>['list','workItems:list'].includes(action)?[]:disallowed('projectWorkspace:invoke'))
receive('supervisor:invoke',(_,msg)=>msg.action==='list'?[]:disallowed('supervisor:invoke'))
receive('providers:activateLocalCompute',({row},input)=>{
  row.localCompute.push({step:row.step,startInstalled:input?.startInstalled===true})
  return {status:'unavailable',checkedAt:Date.now(),reason:'runtime-missing'}
})
for(const op of ['settings-domain:update','personalTasks:command','providers:save','providers:upsert','providers:test','providers:fetchModels','providers:probeGeneration','sessions:start','sessions:send','sessions:permission','dialog:pickDirectory','activity:mark']){
  receive(op,()=>disallowed(op))
}
ipcMain.on('desktop-notification:ready',()=>{})
async function run(item) {
  const row={...item,step:'boot',checks:[],warnings:[],ipc:{},localCompute:[],states:{},screens:[],actions:[]}
  report.rows.push(row);save()
  const {width,height,lang,theme,density}=item
  const settings={...defaults,theme,language:lang,layout:{...defaults.layout,chatDensity:density}}
  const win=new BrowserWindow({
    width,height,useContentSize:true,show:false,focusable:false,frame:false,paintWhenInitiallyHidden:true,skipTaskbar:true,
    webPreferences:{preload,partition:'empty-'+row.id,contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}
  })
  const wc=win.webContents;row.progress='window';save()
  windows.set(wc.id,{row,settings})
  const id=wc.id
  win.on('show',()=>violation('window shown'))
  win.on('focus',()=>violation('window focused'))
  wc.setWindowOpenHandler(()=>{violation('new window');return {action:'deny'}})
  wc.on('will-navigate',event=>{event.preventDefault();violation('navigation')})
  wc.on('preload-error',(_,filename,error)=>row.warnings.push(clean(error)))
  wc.on('render-process-gone',(_,details)=>row.warnings.push('render-process-gone '+details.reason))
  wc.on('console-message',(event,level,msg)=>{
    const detail=event?.message||msg
    if((level>=2||['warning','error'].includes(event?.level))&&!String(detail).includes('Electron Security Warning')){
      row.warnings.push(clean(detail).slice(0,240))
    }
  })
  lock(wc.session)
  await win.loadFile(index)
  wc.debugger.attach('1.3')
  const cmd=(name,params={})=>wc.debugger.sendCommand(name,params)
  wc.debugger.on('message',(_e,name,params)=>{
    if(name==='Runtime.exceptionThrown') row.warnings.push('uncaught '+clean(params.exceptionDetails.exception?.description||params.exceptionDetails.text))
    if(name==='Page.javascriptDialogOpening')violation('unexpected confirmation')
  })
  row.progress='attach';save();await cmd('Runtime.enable')
  row.progress='runtime';save();await cmd('Page.enable')
  row.progress='page';save();await cmd('Emulation.setFocusEmulationEnabled',{enabled:true})
  const script=async(fn,...args)=>wc.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')')
  const check=(id,value,observed)=>{row.checks.push({id,pass:!!value,...(observed==null?{}:{observed})});return !!value}
  const requireCheck=(id,value,observed)=>{if(!check(id,value,observed))throw Error('Check failed: '+id)}
  const point=selector=>script((sel)=>{
    const el=document.querySelector(sel)
    if(!el)return null
    const rect=el.getBoundingClientRect(),style=getComputedStyle(el)
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2
    return {x,y,w:rect.width,h:rect.height,visible:rect.width>0&&rect.height>0&&style.visibility!=='hidden'&&style.display!=='none',
      hit:el.contains(document.elementFromPoint(x,y)),disabled:!!el.disabled,label:el.getAttribute('aria-label')||el.textContent.trim().slice(0,42)}
  },selector)
  const wait=async(sel,n=200,ready=true)=>{
    for(let i=0;i<n;i++){
      const pt=await point(sel)
      if(pt?.visible&&(!ready||(pt.hit&&!pt.disabled)))return pt
      await sleep(28)
    }
    return null
  }
  const click=async(sel)=>{
    const pt=await wait(sel,90)
    requireCheck(row.step+' hit '+sel,pt,pt||await point(sel))
    row.actions.push({step:row.step,mouse:sel,label:pt.label})
    const xy={x:pt.x,y:pt.y}
    await cmd('Input.dispatchMouseEvent',{type:'mouseMoved',...xy})
    await cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...xy})
    await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...xy})
    await sleep(105)
  }
  const key=async(key,shift=false)=>{
    const code={Enter:13,Escape:27,Tab:9}[key]
    const params={key,code:key,nativeVirtualKeyCode:code,windowsVirtualKeyCode:code,modifiers:shift?8:0}
    row.actions.push({step:row.step,key:(shift?'Shift+':'')+key})
    await cmd('Input.dispatchKeyEvent',{type:key==='Enter'?'keyDown':'rawKeyDown',...params,...(key==='Enter'?{text:'\r',unmodifiedText:'\r'}:{})})
    await cmd('Input.dispatchKeyEvent',{type:'keyUp',...params})
    await sleep(130)
  }
  const insert=async text=>{await cmd('Input.insertText',{text});await sleep(70)}
  const shot=async(name,force=false)=>{
    if(!force&&width!==1320&&!(width===360&&lang==='en'))return
    await cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:width-4,y:4})
    await sleep(140)
    const file=row.id+'-'+name+'.png'
    const target=row.states[name]?.connect
    const expectRed=['home','draft','from-activity','reload'].includes(name)||name==='enter'&&role==='baseline'
    let png,ratio
    // Hidden Chromium surfaces can return the compositor's previous frame on first capture.
    // Request a fresh paint, discard that first frame, then sample the corresponding controls.
    wc.invalidate()
    await wc.capturePage(undefined,{stayHidden:true,stayAwake:false})
    await sleep(140)
    for(let i=0;i<4;i++){
      wc.invalidate()
      await sleep(75)
      const image=await wc.capturePage(undefined,{stayHidden:true,stayAwake:false})
      png=image.toPNG()
      if(!png.length)throw Error('Empty screenshot')
      if(png.readUInt32BE(16)!==width||png.readUInt32BE(20)!==height)throw Error('Unexpected frame dimensions')
      if(!expectRed||!target)break
      const crop=image.crop({x:Math.floor(target.x),y:Math.floor(target.y),width:Math.floor(target.w),height:Math.floor(target.h)})
      const bytes=crop.toBitmap()
      let red=0
      for(let j=0;j<bytes.length;j+=4)if(bytes[j+2]>145&&bytes[j+1]<95&&bytes[j]<95)red++
      ratio=red/(bytes.length/4)
      if(ratio>0.35)break
      await sleep(160)
    }
    if(expectRed)check(name+' red button in captured frame',ratio>0.35,ratio)
    fs.writeFileSync(p.join(dir,file),png)
    row.screens.push(file)
  }
  const current=()=>script(()=>{
    const one=sel=>document.querySelector(sel)
    const rect=el=>{
      if(!el||!el.checkVisibility({contentVisibilityAuto:true,opacityProperty:true,visibilityProperty:true})||(!el.matches('summary')&&el.closest('details:not([open])')))return null
      const {x,y,width:w,height:h}=el.getBoundingClientRect()
      if(!w||!h||getComputedStyle(el).visibility==='hidden')return null
      const style=getComputedStyle(el)
      return {x,y,w,h,font:style.fontSize,radius:style.borderRadius,
        hit:el.contains(document.elementFromPoint(x+w/2,y+h/2)),name:el.getAttribute('aria-label')||el.getAttribute('title')||el.textContent.trim().slice(0,32)}
    }
    const controls=(root)=>[...(one(root)?.querySelectorAll('button,summary')||[])].map(rect).filter(Boolean)
    const text=one('.welcome-composer-input')
    const editor=one('[data-provider-quick-setup]')
    const go=one('.welcome-send')
    const heading=one('[data-welcome-heading]')
    const sidebar=one('#desktop-sidebar .sidebar-navigation')
    const saved=JSON.parse(localStorage.getItem('caogen.welcome-draft.v1')||'null')?.draft
    const box=one('.welcome-composer')
    return {
      size:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density,lang:document.documentElement.lang,
      overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth,document.body.scrollWidth-innerWidth),
      crop:[...document.querySelectorAll('.app,.welcome,.welcome-compose-dock,.welcome-composer,.welcome-composer-bar,.settings-body,.settings-pane,.desktop-settings,.provider-editor,.activity-center,.activity-header,.sidebar')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth-e.clientWidth]),
      first:!!one('.first-launch-onboarding'),heading:rect(heading),editor:!!editor,editorName:one('.provider-editor-title')?.textContent.trim(),
      settings:!!one('.desktop-settings'),tab:one('[data-settings-tab][aria-current=page]')?.dataset.settingsTab,section:one('#settings-page-title')?.textContent.trim(),
      title:one('#activity-title')?.textContent.trim(),activity:!!one('[data-activity-center]'),
      notice:one('[data-assistant-start-state]')?.dataset.assistantStartState,noticeText:one('[data-assistant-start-state] span')?.textContent,
      input:rect(text),draft:text?.value,saved:saved?.text,version:saved?.draftVersion,focus:text===document.activeElement,focused:document.activeElement?.className,
      box:rect(box),action:go?.dataset.composerAction,connect:rect(go),bar:controls('.welcome-composer'),toolbar:rect(one('.welcome-composer-bar')),
      sidebar:rect(sidebar),drawer:!!one('.desktop-sidebar-drawer'),nav:controls('#desktop-sidebar'),current:one('#desktop-sidebar [aria-current=page]')?.textContent.trim(),
      visibleButtons:controls('.app').length,headingVisible:!!rect(heading),inputReady:!!rect(text)&&!text.disabled
    }
  })
  const measure=async(name,screen=false,force=false)=>{
    await sleep(125)
    const state=await current()
    row.states[name]=state
    check(name+' viewport',state.size[0]===width&&state.size[1]===height,state.size)
    check(name+' layout',state.overflow===0&&state.crop.length===0,{horizontalOverflow:state.overflow,crop:state.crop})
    if(screen)await shot(name,force)
    save()
    return state
  }
  const ta='.welcome-composer-input', connect='.welcome-send[data-composer-action="connect"]', editorBack='.provider-editor-back'
  const openSidebar='.desktop-open-sidebar', search='.sidebar-header-action', drawer='#desktop-sidebar'
  const setting='[data-sidebar-action="settings"]', activity='[data-sidebar-action="activity"]'
  const sample=lang==='zh'?['对比这两段代码','重点看输入与输出','检查边界情况','只列出主要差异']:['Compare these two functions','Look at inputs and outputs','Check the boundary cases','List the main differences only']
  const draft=sample.join('\n')
  const home=async()=>{requireCheck(row.step+' composer available',!!await wait(ta));requireCheck(row.step+' connect ready',!!await wait(connect));await sleep(100)}
  const openNav=async()=>{
    if((await point(openSidebar))?.visible)await click(openSidebar)
    requireCheck(row.step+' sidebar available',!!await wait(setting))
  }
  const back=async()=>{
    if((await point(editorBack))?.visible)await click(editorBack)
    if((await point('.settings-directory-back'))?.visible)await click('.settings-directory-back')
    await click('.settings-page-back')
    await home()
  }
  const preserved=(name,state)=>{
    check(name+' draft survived',state.draft===draft&&state.saved===draft)
    check(name+' focus restored',state.focus,state.focused)
  }
  try{
    row.progress='afterload';save()
    await script(()=>document.fonts.ready.then(()=>true))
    row.progress='fonts';save();await wait(ta,250,false)
    await sleep(480)
    const start=await measure('start',true)
    check('hidden and isolated',!win.isVisible()&&!win.isFocusable()&&!win.isFocused()&&!wc.session.isPersistent())
    check('effective theme and locale',start.theme===theme&&start.density===density&&start.lang.startsWith(lang))
    if(start.first){await key('Escape');await sleep(150)}
    await home()
    const empty=await measure('home',true,true)
    check('empty composer',empty.inputReady&&!empty.draft&&!empty.saved&&empty.headingVisible)
    check('single click target',empty.action==='connect'&&empty.connect?.hit)
    check('toolbar targets',empty.bar.length>0&&empty.bar.every(el=>el.hit&&el.x>=0&&el.x+el.w<=width+0.5&&el.y>=0&&el.y+el.h<=height+0.5&&el.name),empty.bar.map(b=>b.name))
    check('sidebar breakpoint',width<900?empty.drawer&&!empty.sidebar:!empty.drawer&&!!empty.sidebar)
    row.step='input'
    await click(ta)
    await key('Enter')
    const blank=await current()
    check('empty Enter ignored',blank.inputReady&&!blank.settings&&!blank.draft)
    for(let i=0;i<sample.length;i++){if(i)await key('Enter',true);await insert(sample[i])}
    const input=await measure('draft',true,true)
    requireCheck('Shift Enter and draft snapshot',input.draft===draft&&input.saved===draft&&input.focus,{draft:input.draft,saved:input.saved,focused:input.focused})
    check('textarea expands',input.input.h>empty.input.h,[empty.input.h,input.input.h])
    row.step='click-connect'
    await click(connect)
    requireCheck('click opens editor',!!await wait(editorBack))
    const clickPage=await measure('click',true)
    check('click opens providers with draft',clickPage.editor&&clickPage.settings&&clickPage.tab==='providers'&&clickPage.saved===draft)
    row.step='filters'
    const filters='.provider-preset-filters'
    const readFilters=()=>script(sel=>{
      const group=document.querySelector(sel)
      if(!group) return null
      return {
        name:group.getAttribute('aria-label'), overflow:group.scrollWidth-group.clientWidth,
        count:document.querySelector('.provider-preset-catalog-count[role="status"]')?.textContent,
        buttons:[...group.querySelectorAll('button')].map(button=>{
          const {left,right,top,bottom}=button.getBoundingClientRect()
          const clipped=[button,...button.children].some(e=>e.scrollWidth>e.clientWidth+1)
          return {left,right,top,bottom,hit:button.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2)),clipped,
            label:button.textContent.trim(),selected:button.getAttribute('aria-pressed')==='true',focus:button===document.activeElement}
        })
      }
    },filters)
    row.filterInitial=await readFilters()
    await shot('filters',true)
    const f=row.filterInitial
    const labels=lang==='en'?['All','Official','Aggregators','Gateways','Local']:['全部','官方','聚合平台','网关','本地']
    requireCheck('five filters',f?.buttons.length===5&&f.buttons.every((b,i)=>b.label===labels[i])&&f.name&&f.count,f)
    check('all filters immediately visible and uncut',f.overflow===0&&f.buttons.every(b=>!b.clipped&&b.hit&&b.left>=0&&b.right<=width&&b.top>=0&&b.bottom<=height),f)
    for(const input of ['pointer','keyboard']){
      if(input==='keyboard')await click('.provider-preset-search')
      for(let i=0;i<5;i++){
        if(input==='pointer')await click(filters+' > button:nth-child('+(i+1)+')')
        else {
          await key('Tab')
          check(input+' reaches '+labels[i],(await readFilters()).buttons[i].focus)
          await key('Enter')
        }
        const after=await readFilters()
        check(input+' selects '+labels[i],after.overflow===0&&after.buttons.every((b,n)=>b.selected===(i===n))&&after.buttons[i].hit,{count:after.count})
      }
    }
    check('choosing filters keeps draft',(await current()).saved===draft)
    row.step='return-click'
    await back()
    preserved('return-click',await measure('from-click'))
    row.step='keyboard-connect'
    if(!(await current()).focus)await click(ta)
    await key('Enter')
    for(let i=0;i<70;i++){if((await point(editorBack))?.visible||(await point('[data-assistant-start-state]'))?.visible)break;await sleep(35)}
    const enterPage=await measure('enter',true,true)
    row.outcomes={
      clickOpenedProviders:clickPage.settings&&clickPage.editor&&clickPage.tab==='providers',
      enterOpenedProviders:enterPage.settings&&enterPage.editor&&enterPage.tab==='providers',
      enterState:enterPage.editor?'provider-editor':enterPage.notice||'other',
      enterTriggeredRuntime:row.localCompute.some(c=>c.step==='keyboard-connect'&&c.startInstalled),
      draftPersisted:enterPage.saved===draft
    }
    check('Enter retains draft on disk snapshot',enterPage.saved===draft)
    if(role==='candidate'){
      check('Enter and click match',row.outcomes.enterOpenedProviders&&enterPage.section===clickPage.section&&enterPage.editorName===clickPage.editorName)
      check('no runtime launch requested',row.localCompute.every(c=>!c.startInstalled))
    }
    row.step='return-keyboard'
    if(enterPage.editor)await back()
    else await home()
    preserved('return-keyboard',await measure('from-enter'))
    row.step='sidebar-search'
    await openNav()
    await click(search)
    requireCheck('search input available',!!await wait('.sidebar-search'))
    for(let frame=0;frame<30&&!(await script(()=>document.activeElement?.matches('.sidebar-search')));frame++)await sleep(30)
    const searchState=async()=>({focus:await script(()=>document.activeElement?.className),drawer:await point(drawer),search:await point('.sidebar-search'),activity:await point(activity)})
    row.searchBefore=await searchState()
    await key('Escape')
    row.searchAfter=await searchState()
    check('search dismiss leaves sidebar',!row.searchAfter.search?.visible&&row.searchAfter.activity?.hit,row.searchAfter)
    if(width<900){
      await key('Escape')
      check('second Escape closes drawer',!(await point(drawer))?.visible)
      await openNav()
    }
    row.step='sidebar-activity'
    const beforeActivity=await measure('navigation',true)
    check('sidebar controls',beforeActivity.nav.length>0&&beforeActivity.nav.every(el=>el.hit&&el.name),beforeActivity.nav.map(a=>a.name))
    await click(activity)
    requireCheck('activity center',!!await wait('[data-activity-center]',180,false))
    const active=await measure('activity',true)
    check('activity keeps draft',active.activity&&!active.inputReady&&active.saved===draft)
    check('activity closes narrow drawer',width>=900||!active.sidebar)
    row.step='sidebar-return'
    await openNav()
    await click('.sidebar-new')
    await home()
    const resume=await measure('from-activity',true)
    preserved('return-activity',resume)
    check('new task returns to home',!resume.activity&&resume.inputReady&&(width>=900||!resume.sidebar))
    row.step='sidebar-settings'
    await openNav()
    await click(setting)
    requireCheck('settings back visible',!!await wait('.settings-page-back'))
    const general=await measure('general')
    check('normal settings and draft',general.tab==='general'&&general.saved===draft&&!general.editor)
    row.step='return-settings'
    await back()
    preserved('return-settings',await measure('from-settings'))
    row.step='reload'
    await win.loadFile(index)
    await home()
    const reload=await measure('reload',true)
    preserved('reload',reload)
    check('reload skips completed welcome',!reload.first)
    row.finished=true
  }catch(e){
    row.error=clean(e);save()
    row.states.error=await current().catch(()=>null)
    await shot('failure',true).catch(()=>{})
  }finally{
    save()
    windows.delete(id)
    if(!win.isDestroyed())win.destroy()
  }
}
app.whenReady().then(async()=>{
  for(const item of matrix)await run(item)
  await sleep(100)
  finish()
}).catch(finish)

