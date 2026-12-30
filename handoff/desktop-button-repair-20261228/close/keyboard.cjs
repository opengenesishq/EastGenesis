'use strict'
const fs=require('node:fs'),path=require('node:path'),url=require('node:url'),crypto=require('node:crypto')
const req=require('node:module').createRequire(path.resolve('package.json'))
const here=__dirname
const project=path.resolve(process.argv[3]||process.cwd())
const resolved=file=>path.resolve(project,file)
const folder=process.argv[2]||'results'
if(!/^[a-zA-Z0-9_-]+$/.test(folder))throw new Error('Use a new local folder name')
const out=path.join(here,folder)
fs.mkdirSync(out)
const report={scope:'指定快照的 React App、工作台、侧栏和弹窗。离线 Chrome，合成会话，内存模拟 IPC。',menu:[],sources:[],checks:[],observations:[],warnings:[],errors:[],requests:[]}
const digest=name=>crypto.createHash('sha256').update(fs.readFileSync(resolved(name))).digest('hex')
async function main(){
 const built=await req('esbuild').build({
  absWorkingDir:project,nodePaths:[path.resolve('node_modules')],
  stdin:{loader:'tsx',contents:fs.readFileSync(path.join(here,'fixture.tsx'),'utf8'),resolveDir:project},bundle:true,jsx:'automatic',platform:'browser',write:false,metafile:true,
  loader:{'.png':'dataurl','.jpg':'dataurl','.webp':'dataurl','.svg':'dataurl','.ttf':'dataurl','.woff2':'dataurl','.gif':'dataurl'},
  define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(out,'memory.js'),
  plugins:[{name:'unopened-worker',setup(ctx){ctx.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));ctx.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class Unopened {constructor(){throw Error('unexpected worker')}}" }))}}]
 })
 const tracked=['components/SettingsModal.tsx','components/TaskRecoveryModal.tsx','components/conversation-find.tsx','components/DocumentAttachmentTray.tsx','components/ImageAttachmentTray.tsx','components/workbench/BrowserTabStrip.tsx','design-system/components/Agent.tsx','styles.css','design-system/components.css','components/workbench/TerminalPanel.tsx','components/workbench/modern-workbench.css','components/codex-desktop-shell.css','design-system/design-tokens.css','App.tsx','components/AppListView.tsx','components/Sidebar.tsx','components/SidebarTaskList.tsx','components/SessionContextMenu.tsx','components/ChatView.tsx','components/RewindPanel.tsx','components/workbench/WorkbenchRoot.tsx','components/workbench/RoutinePanel.tsx','components/RoutineEditor.tsx','components/routines/routine-editor.css','hooks/use-focus-trap.ts','desktop-keyboard.ts','store.ts','design-system/components/Button.tsx','design-system/components/Fields.tsx']
 report.sources=tracked.map(x=>{
  const file='src/renderer/src/'+x
  if(!Object.hasOwn(built.metafile.inputs,file))throw Error('Missing component '+file)
  return {file,sha256:digest(file)}
 })
 report.renders=Object.keys(built.metafile.inputs).filter(x=>x.startsWith('src/renderer/src/')&&fs.existsSync(resolved(x))).map(file=>({file,sha256:digest(file)}))
 const shell=path.join(out,'surface.html')
 fs.writeFileSync(shell,'<!doctype html><meta charset="utf-8"><div id="root"></div>')
 const browser=await req('puppeteer-core').launch({channel:'chrome',headless:true,args:['--disable-background-networking','--no-first-run','--disable-default-apps','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  report.browser=await browser.version()
  const page=await browser.newPage()
  page.setDefaultTimeout(2500)
  page.on('pageerror',e=>{console.log('error',e.message);report.errors.push(e.message)})
  page.on('console',m=>{if(['error','warning'].includes(m.type())){console.log(m.type(),m.text().slice(0,190));report.warnings.push(m.text().slice(0,190))}})
  page.on('request',r=>{if(/^https?:/i.test(r.url()))report.requests.push(r.resourceType())})
  await page.setOfflineMode(true)
  await page.setViewport({width:1320,height:820,hasTouch:true})
  await page.goto(url.pathToFileURL(shell).href,{waitUntil:'load'})
  await page.addStyleTag({content:built.outputFiles.find(o=>o.path.endsWith('.css')).text})
  await page.addScriptTag({content:built.outputFiles.find(o=>o.path.endsWith('.js')).text})
  const settle=async()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
  const waitVisible=async s=>{await page.waitForSelector(s,{visible:true});await settle()}
  const shot=async file=>page.screenshot({path:path.join(out,file+'.png')})
  const record=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail});if(!pass)console.log('failed',name)}

  await waitVisible('.caogen-desktop-shell')
  const pointer=await page.evaluate(()=>({touch:navigator.maxTouchPoints,coarse:matchMedia('(pointer:coarse)').matches}))
  record('触控模拟环境有效',pointer.touch>0&&pointer.coarse,pointer)
  await page.evaluate(()=>{
    const target=window.agentDesk
    window.agentDesk=new Proxy(target,{get:(agent,key)=>{
      if(key!=='listBrowserTabs')return agent[key]
      return async context=>{
        const sample=await agent.listBrowserTabs(context)
        sample.tabs=[1,2,3].map(i=>({...sample.tabs[0],tabId:'local-'+i,title:'示例标签 '+i+' – a title longer than the slot'}))
        return sample
      }
    }})
  })
  const key=async k=>{
    if(k==='back'){
      await page.keyboard.down('Shift')
      await page.keyboard.press('Tab')
      await page.keyboard.up('Shift')
    }else await page.keyboard.press('Tab')
    await settle()
  }
  const state=async sel=>page.$eval(sel,e=>{
    const c=getComputedStyle(e),i=e.querySelector('svg'),b=e.getBoundingClientRect()
    for(const a of e.getAnimations())if(a instanceof CSSTransition)a.finish()
    let available=Math.min(b.top,b.left,innerWidth-b.right,innerHeight-b.bottom)
    for(let p=e.parentElement;p;p=p.parentElement){
      const t=getComputedStyle(p),r=p.getBoundingClientRect()
      const x=r.left+p.clientLeft,y=r.top+p.clientTop
      if(t.overflowX!=='visible')available=Math.min(available,b.left-x,x+p.clientWidth-b.right)
      if(t.overflowY!=='visible')available=Math.min(available,b.top-y,y+p.clientHeight-b.bottom)
    }
    const contains=(x,y)=>e.contains(document.elementFromPoint(x,y))
    let w=0,h=0
    for(let x=b.left+.5;x<b.right;x+=1)if(contains(x,b.y+b.height/2))w++
    for(let y=b.top+.5;y<b.bottom;y+=1)if(contains(b.x+b.width/2,y))h++
    return {
      width:b.width,height:b.height,hitWidth:w,hitHeight:h,label:e.getAttribute('aria-label')||e.innerText,
      active:document.activeElement===e,focus:e.matches(':focus-visible'),
      current:document.activeElement?.className,currentTag:document.activeElement?.tagName,documentFocused:document.hasFocus(),buttonType:e.type,disabled:e.disabled,
      icon:i?.getAttribute('class'),iw:i?.getBoundingClientRect().width,
      outline:c.outline,offset:c.outlineOffset,shadow:c.boxShadow,
      outlinePx:c.outlineStyle==='none'?0:parseFloat(c.outlineWidth),
      available
    }
  })
  const focus=async(m,name,sel)=>{
    await waitVisible(sel)
    await page.$eval(sel,e=>e.scrollIntoView({block:'center',inline:'nearest'}))
    await page.keyboard.press('Shift')
    await page.focus(sel)
    await settle()
    await key('back')
    const prev=await state(sel)
    await key('forward')
    let fromPrev=await state(sel),boundary=null
    // The Back button is the first stop of a full-page view. Chrome can hand off
    // focus to browser chrome at the document edge. Record that boundary explicitly.
    if(name==='settingsBack'&&fromPrev.currentTag==='BODY'&&!fromPrev.active){
      boundary={tag:fromPrev.currentTag,documentFocused:fromPrev.documentFocused,previous:prev.current}
      await key('forward')
      fromPrev=await state(sel)
    }
    await key('forward')
    const next=await state(sel)
    await key('back')
    const fromNext=await state(sel)
    const row={m,name,sel,boundary,prev:prev.current,next:next.current,fromPrev,fromNext}
    report.observations.push(row)
    const limit=name==='recovery'&&m.includes('comfortable')?32:28
    record(m+' '+name+' · Tab 与 Shift+Tab 均返回原按钮',
      [fromPrev,fromNext].every(a=>a.focus&&a.active&&a.buttonType==='button'&&!a.disabled&&!!a.label),
      {prev:prev.current,next:next.current,forward:fromPrev.current,back:fromNext.current})
    record(m+' '+name+' · 触控环境命中和焦点边缘',
      [fromPrev,fromNext].every(a=>{
        const outside=a.shadow!=='none'?4:Math.max(0,parseFloat(a.offset)+a.outlinePx)
        return a.hitWidth>=limit&&a.hitHeight>=limit&&a.available>=outside-.5&&(a.shadow!=='none'||a.outlinePx>0)
      }),{hit:[fromNext.hitWidth,fromNext.hitHeight],edge:fromNext.available,shadow:fromNext.shadow,offset:fromNext.offset})
    if(name.startsWith('tab'))await shot(m+'-'+name)
  }
  for(const [lang,theme,density] of [['zh','light','comfortable'],['zh','dark','comfortable'],['en','light','compact'],['en','dark','compact']]){
    const m=[lang,theme,density].join('-')
    await page.evaluate((lang,theme,density)=>window.launch(false,lang,theme,density),lang,theme,density)
    await settle();await settle()
    await page.evaluate(()=>window.dispatchEvent(new Event('caogen:find-current-conversation',{cancelable:true})))
    await page.evaluate(()=>window.addFakeFiles());await settle()
    await focus(m,'conversation','.conversation-find-controls button:last-child')
    await focus(m,'document','.document-attachment-remove')
    await focus(m,'image','.image-attachment-remove')
    await page.evaluate(()=>window.live.setState({showTaskRecovery:true}))
    await focus(m,'recovery','.task-recovery-drawer-close')
    await page.evaluate(()=>window.live.setState({showTaskRecovery:false}));await settle()
    await page.evaluate(()=>window.showExtra('tabs'))
    await waitVisible('.browser-tab-close')
    const strip=await page.$eval('.browser-tab-close',e=>{
      const host=e.closest('.browser-tabs-container').parentElement
      if(host.style.position!=='fixed')throw Error('Missing isolated tab host')
      host.style.width='205px'
      const list=e.closest('.browser-tabs-list')
      return {tabs:list.querySelectorAll('.browser-tab').length,width:host.getBoundingClientRect().width,
        scrollWidth:list.scrollWidth,clientWidth:list.clientWidth}
    })
    record(m+' · 三个长标题挤入 205 px 标签条',strip.width===205&&strip.tabs===3&&strip.scrollWidth>strip.clientWidth,strip)
    await focus(m,'tab-first','.browser-tab:first-child .browser-tab-close')
    await focus(m,'tab-last','.browser-tab:last-child .browser-tab-close')
    await focus(m,'tab-new','.browser-tabs-strip:has(.browser-tab-close) > .browser-tab-add')
    await page.$eval('.browser-tab-close',e=>{e.closest('.browser-tabs-container').parentElement.style.width='450px'})
    await page.evaluate(()=>window.showExtra('modal'));await settle()
    await focus(m,'dialog','.eg-dialog__close')
    await page.evaluate(()=>window.showExtra(''));await settle()
    await page.evaluate(()=>window.plans());await settle()
    await focus(m,'routineDelete','.routine-panel-row-buttons button.eg-btn--danger')
    await page.evaluate(()=>window.live.setState(s=>({
      showSettings:true,settingsTab:'permissions',
      settings:{...s.settings,permissionRules:[{
        id:'local-disabled-sample',enabled:false,effect:'deny',toolPattern:'',pathPattern:'',commandPattern:'',
        networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',mcpToolPattern:'',mcpArgumentPointer:'',
        mcpArgumentPattern:'',capabilityScope:[],requirePostcondition:false,riskOperator:'exact'
      }]}
    })))
    await waitVisible('.settings-search-input')
    await page.type('.settings-search-input','permission');await settle()
    await page.type('.permission-rule-targets input','sample');await settle()
    await focus(m,'settingsClear','.settings-search-clear')
    await focus(m,'draftRule','.permission-rule-delete')
    await focus(m,'settingsBack','.settings-page-back')
    await focus(m,'settingsCancel','.settings-page-actions .btn-ghost')
  }
  report.userClicks=await page.evaluate(()=>window.userClicks)
  record('只移动焦点，无按钮激活',report.userClicks.length===0,report.userClicks)

  report.unexpected=await page.evaluate(()=>window.unexpected)
  report.bridge=await page.evaluate(()=>[...new Set(window.bridge)])
  record('页面无异常、无意外 IPC、无外部请求',!report.unexpected.length&&!report.requests.length&&!report.errors.length&&!report.warnings.length,{unexpected:report.unexpected,warnings:report.warnings,errors:report.errors,requests:report.requests})
  report.mockDock=await page.evaluate(()=>window.mockDock)
  record('没有终端操作',Object.values(report.mockDock).every(n=>n===0),report.mockDock)
  report.passed=report.checks.filter(c=>c.pass).length
  report.total=report.checks.length
  if(report.passed!==report.total)process.exitCode=1
  console.log('checks',report.checks.length,'passed',report.checks.filter(x=>x.pass).length,'unhandled',report.unexpected,'errors',report.errors,'network',report.requests)
 }finally{
  await browser.close()
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')
 }
}
main().catch(e=>{console.error(e);process.exitCode=2})
