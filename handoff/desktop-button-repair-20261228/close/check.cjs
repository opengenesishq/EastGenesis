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
  await page.setViewport({width:1320,height:820})
  await page.goto(url.pathToFileURL(shell).href,{waitUntil:'load'})
  await page.addStyleTag({content:built.outputFiles.find(o=>o.path.endsWith('.css')).text})
  await page.addScriptTag({content:built.outputFiles.find(o=>o.path.endsWith('.js')).text})
  const settle=async()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
  const waitVisible=async s=>{await page.waitForSelector(s,{visible:true});await settle()}
  const shot=async file=>page.screenshot({path:path.join(out,file+'.png')})
  const record=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail});if(!pass)console.log('failed',name)}

  await waitVisible('.caogen-desktop-shell')
  const measure=async(m,name,sel)=>{
    await waitVisible(sel)
    await page.$eval(sel,e=>e.scrollIntoView({block:'nearest',inline:'nearest'}));await settle()
    const row={m,name,sel}
    const read=()=>page.evaluate(sel=>{
      const e=document.querySelector(sel),svg=e.querySelector('svg')
      for(const n of [e,svg].filter(Boolean)){void getComputedStyle(n).color;for(const a of n.getAnimations())if(a instanceof CSSTransition)a.finish()}
      const b=e.getBoundingClientRect(),i=svg?.getBoundingClientRect(),c=getComputedStyle(e),g=svg?getComputedStyle(svg):null
      const contains=(x,y)=>e.contains(document.elementFromPoint(x,y))
      let hitWidth=0,hitHeight=0
      for(let x=b.left+.5;x<b.right;x+=1)if(contains(x,b.y+b.height/2))hitWidth++
      for(let y=b.top+.5;y<b.bottom;y+=1)if(contains(b.x+b.width/2,y))hitHeight++
      const clipMargins=[{parent:'viewport',top:b.top,left:b.left,right:innerWidth-b.right,bottom:innerHeight-b.bottom}]
      const backgrounds=[]
      for(let p=e;p;p=p.parentElement){
        const v=getComputedStyle(p),r=p.getBoundingClientRect()
        if(v.backgroundColor!=='rgba(0, 0, 0, 0)'||v.backgroundImage!=='none'||v.opacity!=='1')
          backgrounds.push({cls:p.className,bg:v.backgroundColor,opacity:v.opacity,image:v.backgroundImage})
        if(p===e||(v.overflowX==='visible'&&v.overflowY==='visible'))continue
        const left=r.left+p.clientLeft,top=r.top+p.clientTop
        const margin={parent:p.className}
        if(v.overflowX!=='visible'){margin.left=b.left-left;margin.right=left+p.clientWidth-b.right}
        if(v.overflowY!=='visible'){margin.top=b.top-top;margin.bottom=top+p.clientHeight-b.bottom}
        clipMargins.push(margin)
      }
      const edge=Math.min(...clipMargins.flatMap(o=>[o.left,o.right,o.top,o.bottom].filter(x=>typeof x==='number')))
      const ring=c.outlineStyle==='none'?0:Math.max(0,parseFloat(c.outlineWidth)+parseFloat(c.outlineOffset))
      const related=[]
      const collect=rules=>{for(const r of rules){
        if(r.selectorText){
          try{if(e.matches(r.selectorText)&&/btn|button|remove|clear|close|cancel|delete|settings-page-back/.test(r.selectorText)){
            const styles=['width','height','min-width','min-height','border-radius','color','outline','box-shadow','background','border-color','padding'].map(p=>[p,r.style.getPropertyValue(p)]).filter(z=>z[1])
            if(styles.length)related.push({sel:r.selectorText,styles:Object.fromEntries(styles)})
          }}catch{}
        }else if(r.cssRules&&(!r.media||matchMedia(r.conditionText).matches))collect(r.cssRules)
      }}
      for(const sheet of document.styleSheets)collect(sheet.cssRules)
      return {theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density,lang:window.live.getState().settings.language,
       cls:e.className,label:e.getAttribute('aria-label'),title:e.title,text:e.innerText.trim(),disabled:e.disabled,buttonType:e.type,
       width:b.width,height:b.height,x:b.x,y:b.y,cx:b.x+b.width/2,cy:b.y+b.height/2,
       hit:contains(b.x+b.width/2,b.y+b.height/2),hitWidth,hitHeight,visible:b.top>=0&&b.left>=0&&b.bottom<=innerHeight&&b.right<=innerWidth,
       icon:svg?.getAttribute('class')||null,iw:i?.width||null,ih:i?.height||null,stroke:g?.strokeWidth||null,
       radius:c.borderTopLeftRadius,fontSize:c.fontSize,fg:g?.color||c.color,bg:c.backgroundColor,outline:c.outline,offset:c.outlineOffset,border:c.border,shadow:c.boxShadow,overflow:e.scrollWidth-e.clientWidth,
       hover:e.matches(':hover'),focus:e.matches(':focus-visible'),active:e===document.activeElement,
       edge,ring,clipMargins,backgrounds,related}
    },sel)
    await clear()
    await settle()
    row.base=await read()
    const b=row.base
    const picture=async(state)=>{
      const clip={x:Math.max(0,Math.floor(b.cx-Math.max(46,b.width/2+10))),y:Math.max(0,Math.floor(b.cy-34))}
      clip.width=Math.min(Math.ceil(Math.max(92,b.width+20)),1320-clip.x)
      clip.height=Math.min(68,820-clip.y)
      const file=m+'-'+name+'-'+state
      await page.screenshot({path:path.join(out,file+'.png'),clip})
      row[state].screenshot={file:file+'.png',clip}
    }
    if(m==='zh-light-comfortable')await shot('context-'+name)
    await picture('base')
    await page.mouse.move(b.cx,b.cy)
    row.hover=await read()
    await picture('hover')
    await clear();await page.keyboard.press('Shift');await page.focus(sel)
    row.focus=await read()
    await picture('focus')
    report.observations.push(row)
    record(m+' '+name+' · 采集完成',b.visible&&b.hit&&!b.hover&&!b.focus&&row.hover.hover&&row.focus.focus&&row.focus.active,{hit:b.hit,visible:b.visible,hover:row.hover.hover,focus:row.focus.focus})
  }

  const clear=async()=>{await page.mouse.move(7,799);await page.evaluate(()=>document.activeElement?.blur?.())}
  const run=async (lang,theme,density)=>{
    const m=lang+'-'+theme+'-'+density
    await page.evaluate((lang,theme,density)=>window.launch(false,lang,theme,density),lang,theme,density)
    await settle();await settle()
    await page.evaluate(()=>window.dispatchEvent(new Event('caogen:find-current-conversation',{cancelable:true})))
    await page.evaluate(()=>window.addFakeFiles())
    await settle()
    await measure(m,'conversation','.conversation-find-controls button:last-child')
    await measure(m,'document','.document-attachment-remove')
    await measure(m,'image','.image-attachment-remove')
    await page.evaluate(()=>window.live.setState({showTaskRecovery:true}));await settle()
    await measure(m,'recovery','.task-recovery-drawer-close')
    await page.evaluate(()=>window.live.setState({showTaskRecovery:false}));await settle()
    await page.evaluate(()=>window.showExtra('tabs'));await settle()
    await measure(m,'browser','.browser-tab-close')
    await measure(m,'browserAdd','.browser-tabs-strip:has(.browser-tab-close) > .browser-tab-add')
    await page.evaluate(()=>window.showExtra('modal'));await settle()
    await measure(m,'dialog','.eg-dialog__close')
    await page.evaluate(()=>window.showExtra(''));await settle()
    await page.evaluate(()=>window.plans());await settle()
    await measure(m,'routineDelete','.routine-panel-row-buttons button:nth-child(2)')
    await page.evaluate(()=>window.live.setState({showSettings:true,settingsTab:'permissions'}))
    await waitVisible('.settings-search-input')
    const icons=await page.$$eval('[data-settings-tab]',nodes=>nodes.map(e=>{
      const svg=e.querySelector('svg'),b=svg.getBoundingClientRect()
      return {id:e.dataset.settingsTab,name:e.innerText,width:b.width,height:b.height,stroke:getComputedStyle(svg).strokeWidth,attrWidth:svg.getAttribute('width'),attrStroke:svg.getAttribute('stroke-width')}
    }))
    report.menu.push({m,icons})
    record(m+' · 设置目录的 21 个图标',icons.length===21&&new Set(icons.map(s=>s.id)).size===21,icons.length)
    if(m==='zh-light-comfortable')await shot('context-settings-menu')
    await page.type('.settings-search-input','permission')
    await settle()
    await measure(m,'settingsClear','.settings-search-clear')
    await measure(m,'settingsBack','.settings-page-back')
    await page.click('.permission-rule-section .settings-section-head button')
    await settle()
    await measure(m,'draftRule','.permission-rule-delete')
    await measure(m,'settingsCancel','.settings-page-actions .btn-ghost')
    console.log('done',m)
  }

  for(const [lang,theme,density] of [['zh','light','comfortable'],['en','dark','compact'],['zh','dark','comfortable'],['en','light','compact']]){
    await run(lang,theme,density)
  }
  report.userClicks=await page.evaluate(()=>window.userClicks)
  record('无真实或模拟删除、审批、保存提交',report.userClicks.length===4&&report.userClicks.every(x=>x.draftButton&&x.trusted&&!x.label&&!/delete|remove|submit|primary/.test(x.cls)),report.userClicks)
  record('48 样本',report.observations.length===48)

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
