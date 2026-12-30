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
const report={scope:'指定快照的 React App、工作台、侧栏和弹窗。离线 Chrome，合成会话，内存模拟 IPC。',dialogs:[],sources:[],checks:[],observations:[],warnings:[],errors:[],requests:[]}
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
  const lum=rgb=>rgb.map(c=>c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4)).reduce((v,c,i)=>v+c*[.2126,.7152,.0722][i],0)
  const decode=css=>{
    if(css.startsWith('rgb('))return css.slice(4,-1).split(',').map(n=>Number(n)/255)
    if(css.startsWith('color(srgb '))return css.slice(11,-1).split(/\s+/).map(Number)
    throw Error('unrecognized '+css)
  }
  const contrast=(f,b)=>{const [v1,v2]=[f,b].map(x=>lum(decode(x))).sort((a,b)=>b-a);return (v1+.05)/(v2+.05)}
  const pending=[]
  page.on('dialog',dialog=>{
    const event={type:dialog.type(),message:dialog.message(),dismissed:false}
    report.dialogs.push(event)
    pending.push(dialog.dismiss().then(()=>{event.dismissed=true}))
  })
  await page.evaluate(()=>{
    window.deleteAttempts=[]
    window.deleteSpy=async id=>{window.deleteAttempts.push(id)}
    window.live.setState({deleteRoutine:window.deleteSpy})
  })
  for(const [lang,theme,density] of [['zh','light','comfortable'],['zh','dark','comfortable'],['en','light','compact'],['en','dark','compact']]){
    const name=[lang,theme,density].join('-')
    await page.mouse.move(50,770)
    await page.evaluate((lang,theme,density)=>window.launch(false,lang,theme,density),lang,theme,density)
    await settle();await settle()
    await page.evaluate(()=>window.plans())
    const sel='.routine-panel .routine-panel-row-buttons button.eg-btn--danger'
    await waitVisible(sel)
    const safe=await page.$eval(sel,e=>{
      const s=window.live.getState()
      return {simulated:s.deleteRoutine===window.deleteSpy,rows:s.workbench.routines.map(r=>[r.id,r.name]),
        unique:document.querySelectorAll('.routine-panel .routine-panel-row-buttons button.eg-btn--danger').length,
        title:e.innerText,lang:document.documentElement.lang,theme:document.documentElement.dataset.theme,
        density:document.documentElement.dataset.density,blocked:e.disabled}
    })
    if(!safe.simulated||safe.rows.length!==1||safe.rows[0][0]!=='demo'||safe.rows[0][1]!=='示例计划'||safe.unique!==1||safe.blocked||!safe.lang.startsWith(lang)||safe.theme!==theme||safe.density!==density||safe.title!==(lang==='zh'?'删除':'Delete'))throw Error('Expected a single simulated row')
    const start=report.dialogs.length
    await page.hover(sel)
    await new Promise(r=>setTimeout(r,220))
    await page.mouse.down({button:'left'})
    await new Promise(r=>setTimeout(r,320))
    const sample=await page.$eval(sel,e=>{
      const b=e.getBoundingClientRect(),label=e.querySelector('.eg-btn__label')
      const inspect=node=>{
        const s=getComputedStyle(node)
        return {cls:node.className,text:node.innerText,fg:s.color,bg:s.backgroundColor,image:s.backgroundImage,font:s.fontSize,opacity:s.opacity,filter:s.filter,transform:s.transform}
      }
      return {active:e.matches(':active'),hover:e.matches(':hover'),button:inspect(e),label:inspect(label),center:[b.x+b.width/2,b.y+b.height/2],w:b.width,h:b.height,
        visible:e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)),deleteCalls:window.deleteAttempts.length}
    })
    const ratio=contrast(sample.label.fg,sample.button.bg)
    record(name+' · 实际按下且等待样式稳定',sample.active&&sample.hover&&sample.visible&&sample.deleteCalls===0&&report.dialogs.length===start,sample)
    record(name+' · 文字和不透明底色的对比度至少 4.5',
      sample.label.fg===sample.button.fg&&sample.label.bg==='rgba(0, 0, 0, 0)'&&[sample.button,sample.label].every(o=>o.opacity==='1'&&o.filter==='none'&&o.image==='none')&&Number.isFinite(ratio)&&ratio>=4.5,ratio)
    await shot(name+'-pressed')
    if(!await page.evaluate(()=>window.live.getState().deleteRoutine===window.deleteSpy))throw Error('Missing mock callback')
    await page.mouse.up({button:'left'})
    await settle();await Promise.all(pending);await new Promise(r=>setTimeout(r,130))
    const dialogs=report.dialogs.slice(start)
    const after=await page.$eval(sel,e=>({
      retained:e.isConnected&&!e.disabled&&!e.matches(':active'),
      clicked:window.userClicks.at(-1),
      attempts:window.deleteAttempts.slice(),
      ids:window.live.getState().workbench.routines.map(r=>r.id)
    }))
    record(name+' · 拦截原生确认一次并只选择取消',
      dialogs.length===1&&dialogs[0].type==='confirm'&&dialogs[0].message.includes('示例计划')&&dialogs[0].dismissed&&after.clicked.trusted&&after.clicked.text===safe.title,dialogs)
    const expected=lang==='zh'?'删除计划任务「示例计划」？':'Delete scheduled task “示例计划”?'
    record(name+' · 本地化确认文本和当前计划名称均正确',dialogs.length===1&&dialogs[0].message===expected,{expected,actual:dialogs[0]?.message})
    record(name+' · 取消后删除函数调用零次且合成计划仍在',
      after.retained&&after.attempts.length===0&&after.ids.join(',')==='demo',after)
    report.observations.push({name,lang,theme,density,safe,sample,ratio,dialogs,after})
    console.log(name,ratio,dialogs,after.attempts.length)
  }
  report.clicks=await page.evaluate(()=>window.userClicks)
  report.deleteAttempts=await page.evaluate(()=>window.deleteAttempts)
  record('四次均取消，删除函数零调用',report.clicks.length===4&&report.dialogs.length===4&&report.deleteAttempts.length===0&&
    report.dialogs.every(d=>d.type==='confirm'&&d.dismissed)&&report.clicks.every(c=>c.origin==='pointer'&&c.trusted&&c.cls.includes('routine-panel-secondary')),report.clicks)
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
