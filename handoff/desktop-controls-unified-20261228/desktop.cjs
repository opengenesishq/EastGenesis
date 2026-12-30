'use strict'
// Run from a temporary project copy, with a fresh npm run build output.
// Results are local only. No external provider or real task is used.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net')
const {spawn}=require('node:child_process'),req=require('node:module').createRequire(p.resolve('package.json')),pp=req('puppeteer-core')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const log={scope:'Isolated official production build. Fresh profile. Theme and density set on the live document. Button hit test, mouse hover and keyboard-visible focus. No account, no changes saved.', checks:[], errors:[]}
const base=p.resolve(process.argv[2])
fs.mkdirSync(base,{recursive:false})
const baseDir=base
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
  const child=spawn(req('electron'),['--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--disable-background-networking','--user-data-dir='+env.CAOGEN_USER_DATA_DIR,p.resolve('out/main/index.js')],{env,windowsHide:true,stdio:'ignore'})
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
    page.on('pageerror',e=>{log.errors.push(e.name)})
    page.setDefaultTimeout(8000)
    log.runtime=await page.evaluate(()=>navigator.userAgent.match(/Electron\/[0-9.]+/)?.[0])
    async function size(w,h){await page.setViewport({width:w,height:h,deviceScaleFactor:1});await sleep(240)}
    const baseline=async()=>{await page.waitForSelector("#root .app",{timeout:16000});await sleep(750)}

    log.frames=[]
    log.outMain=require('node:crypto').createHash('sha256').update(fs.readFileSync('out/main/index.js')).digest('hex')
    await size(1320,860);await baseline()
    await page.bringToFront();await page.emulateFocusedPage(true)
    await page.waitForSelector('.first-launch-onboarding-skip',{visible:true,timeout:24000})
    await page.mouse.move(2,2);await sleep(500)


    // No business actions. Only dismiss the welcome overlay, show settings and type into its search.
    const contexts=[
      ['light','comfortable'],['light','compact'],['dark','comfortable'],['dark','compact']
    ]
    log.styles=[]
    const visit=async(area,items)=>{
      for(const [theme,density] of contexts){
        const key=area+'-'+theme+'-'+density
        await page.evaluate((theme,density)=>{
          Object.assign(document.documentElement.dataset,{theme,density})
          document.querySelectorAll('.desktop-settings,[data-density]').forEach(el=>el.dataset.density=density)
          document.activeElement?.blur()
        },theme,density)
        await page.mouse.move(690,4);await sleep(230)
        const get=async sel=>page.$eval(sel,el=>{
          const svg=el.querySelector('svg'),c=getComputedStyle(el),r=el.getBoundingClientRect(),ir=svg?.getBoundingClientRect(),ic=svg&&getComputedStyle(svg)
          const x=r.x+r.width/2,y=r.y+r.height/2
          return {x:r.x,y:r.y,cx:x,cy:y,w:r.width,h:r.height,hit:el.contains(document.elementFromPoint(x,y)),disabled:el.disabled,
            iw:ir?.width,ih:ir?.height,requested:svg?.getAttribute('width'),requestedStroke:svg?.getAttribute('stroke-width'),stroke:ic?.strokeWidth,svg:svg?.getAttribute('class'),
            iconColor:ic?.color,text:el.textContent.trim().slice(0,36),title:el.getAttribute('aria-label')||'',cls:el.className,fs:c.fontSize,weight:c.fontWeight,
            bg:c.backgroundColor,color:c.color,edge:c.borderTop,radius:c.borderRadius,padding:c.padding,gap:c.gap,display:c.display,
            outline:c.outline,offset:c.outlineOffset,shadow:c.boxShadow,cursor:c.cursor,opacity:c.opacity,transform:c.transform,
            active:el.matches(':active'),focus:el.matches(':focus-visible'),hover:el.matches(':hover')}
        })
        const capture=async (arr)=>{for(const [name,sel,source] of arr){
          if(!await page.$(sel))throw Error('missing '+name)
          const base = await get(sel)
          if(!base.w||!base.h||!base.hit)throw Error('not in viewport '+name+' '+JSON.stringify(base))
          const row={key,name,sel,source,theme,density,area,base}
          await page.mouse.move(base.cx,base.cy);await sleep(200)
          const clip={x:Math.max(0,Math.floor(base.x)-7),y:Math.max(0,Math.floor(base.y)-7),width:Math.ceil(base.w)+14,height:Math.ceil(base.h)+14}
          const crop=async state=>{const f=key+'-'+items.findIndex(v=>v[0]===name)+'-'+state+'.png';await page.screenshot({path:p.join(baseDir,f),clip});return f}
          row.hover=await get(sel)
          row.hover.png=await crop('hover')
          await page.mouse.move(690,4);await page.keyboard.press('Shift');await page.focus(sel);await sleep(200)
          row.focus=await get(sel)
          row.focus.png=await crop('focus')
          await page.evaluate(()=>document.activeElement?.blur());await sleep(190)
          log.frames.push(row)
        }}
        const activeSheets=await page.evaluate(()=>Array.from(document.styleSheets).map(s=>s.href?.split('/').pop()||'inline'))
        log.styles.push({key,activeSheets})
        await shot(page,key)
        await capture(items)
        console.log(key,items.length)
        report()
      }
    }
    await visit('start',[
      ['示例任务','.first-launch-onboarding-example-chip','experience/FirstLaunchProviderOnboarding.tsx'],
      ['首启连接','.first-launch-onboarding-cta','experience/FirstLaunchProviderOnboarding.tsx'],
      ['首启跳过','.first-launch-onboarding-skip','experience/FirstLaunchProviderOnboarding.tsx']
    ])
    await page.keyboard.press('Escape')
    await page.waitForSelector('.welcome-composer-input',{visible:true})
    await visit('home',[
      ['新任务','.sidebar-new','SidebarPrimaryAction.tsx'],
      ['活动','[data-sidebar-action="activity"]','Sidebar.tsx'],
      ['设置','[data-sidebar-action="settings"]','SidebarFooter.tsx'],
      ['最近会话搜索','.sidebar-header-action','Sidebar.tsx'],
      ['语音输入','[data-voice-start]','VoiceDraftInput.tsx'],
      ['首页连接','.welcome-send','composer/ComposerAction.tsx']
    ])
    await page.click('[data-sidebar-action="settings"]')
    await page.waitForSelector('.settings-page-back',{visible:true}); await sleep(600)
    await visit('settings',[
      ['返回应用','.settings-page-back','SettingsModal.tsx'],
      ['设置目录首项','[data-settings-tab]','SettingsModal.tsx'],
      ['设置目录次项','.settings-tab-group .settings-tab:nth-of-type(2)','SettingsModal.tsx']
    ])
    await page.click('.settings-search-input')
    await page.keyboard.sendCharacter('任务');await page.waitForSelector('.settings-search-clear',{visible:true})
    await visit('search',[['清空搜索','.settings-search-clear','SettingsModal.tsx']])
    await page.click('.settings-search-clear')
    await sleep(250)
    log.checks.push({name:'clear restores input focus', pass:await page.evaluate(()=>document.activeElement.matches('.settings-search-input') && !document.activeElement.value)})
    await page.click('[data-settings-tab="terminal"]')
    await page.waitForSelector('.desktop-settings .eg-switch',{visible:true})
    await sleep(350)
    log.controls=[]
    for(const [theme,density] of contexts){
      await page.evaluate((theme,density)=>{
        Object.assign(document.documentElement.dataset,{theme,density})
        document.querySelectorAll('.desktop-settings,[data-density]').forEach(el=>el.dataset.density=density)
        document.activeElement?.blur()
        ;[...document.querySelectorAll('.desktop-settings .eg-switch')].at(-1).scrollIntoView({block:'center'})
      },theme,density)
      await page.mouse.move(500,20);await sleep(300)
      const metrics=await page.evaluate(()=>{
        const probe=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e)
          return {width:r.width,height:r.height,font:s.fontSize,radius:s.borderRadius}}
        const group=sel=>Array.from(document.querySelectorAll('.desktop-settings '+sel)).filter(e=>e.offsetWidth>0).map(probe)
        return {select:group('select.eg-select'),toggle:group('.eg-switch'),search:group('.eg-input.settings-search'),nav:group('.settings-tab'),spill:document.documentElement.scrollWidth-innerWidth}
      })
      log.controls.push({theme,density,metrics})
      const h=density==='compact'?28:32
      for(const kind of ['select','toggle','search','nav'])log.checks.push({name:[theme,density,kind].join('-'),pass:!!metrics[kind].length&&metrics[kind].every(m=>kind==='toggle'?m.width===32&&m.height===18:m.height===h)})
      await shot(page,['terminal',theme,density].join('-'))
    }
    log.checks.push({name:'focus + hover',pass:log.frames.every(r=>r.base.hit&&r.hover.hover&&r.focus.focus)},{name:'coverage',pass:log.frames.length===52})
    if(log.errors.length||log.checks.some(x=>!x.pass))process.exitCode=1
    log.finished=true;report()
  }finally{
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})
