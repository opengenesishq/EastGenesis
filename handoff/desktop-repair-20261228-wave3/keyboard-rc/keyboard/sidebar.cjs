'use strict'
const fs=require('node:fs'),path=require('node:path'),url=require('node:url'),crypto=require('node:crypto')
const req=require('node:module').createRequire(path.resolve('package.json'))
const here=__dirname
const folder=process.argv[2]||'results'
if(!/^[a-zA-Z0-9_-]+$/.test(folder))throw new Error('Use a new local folder name')
const out=path.join(here,folder)
fs.mkdirSync(out)
const baseline=process.argv[3]==='--before'
const oldEditor=path.join(here,'RoutineEditor.before.fixture')
const report={baseline,scope:'当前项目根的 React App、工作台、侧栏和弹窗。离线 Chrome，合成会话，内存模拟 IPC。',sources:[],checks:[],observations:[],warnings:[],errors:[],requests:[]}
const digest=name=>crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')
async function main(){
 if(baseline&&digest(oldEditor)!=='def8076e427cd7ca1922b46ddad1503db3bfebca16a021415e942d981ed1e1f2')throw Error('Baseline has changed')
 const built=await req('esbuild').build({
  stdin:{loader:'tsx',contents:fs.readFileSync(path.join(here,'fixture.tsx'),'utf8'),resolveDir:process.cwd()},bundle:true,jsx:'automatic',platform:'browser',write:false,metafile:true,
  loader:{'.png':'dataurl','.jpg':'dataurl','.webp':'dataurl','.svg':'dataurl','.ttf':'dataurl','.woff2':'dataurl','.gif':'dataurl'},
  define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(out,'memory.js'),
  plugins:[{name:'unopened-worker',setup(ctx){if(baseline)ctx.onLoad({filter:/[/\\]components[/\\]RoutineEditor\.tsx$/},args=>({contents:fs.readFileSync(oldEditor,'utf8'),resolveDir:path.dirname(args.path),loader:'tsx'}));ctx.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));ctx.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class Unopened {constructor(){throw Error('unexpected worker')}}" }))}}]
 })
 const tracked=['App.tsx','components/AppListView.tsx','components/Sidebar.tsx','components/SidebarTaskList.tsx','components/SessionContextMenu.tsx','components/ChatView.tsx','components/RewindPanel.tsx','components/workbench/WorkbenchRoot.tsx','components/workbench/RoutinePanel.tsx','components/RoutineEditor.tsx','components/routines/routine-editor.css','hooks/use-focus-trap.ts','desktop-keyboard.ts','store.ts','design-system/components/Button.tsx','design-system/components/Fields.tsx']
 report.sources=tracked.map(x=>{
  const file='src/renderer/src/'+x
  if(!Object.hasOwn(built.metafile.inputs,file))throw Error('Missing component '+file)
  return {file,sha256:digest(baseline && file.endsWith('/RoutineEditor.tsx') ? oldEditor : file)}
 })
 const shell=path.join(out,'local.html')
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
  const key=async k=>{if(k==='Shift+Tab'){await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift')}else await page.keyboard.press(k);await settle()}
  const focus=async s=>{await page.focus(s);await settle()}
  const launch=async(width,liveA=false,lang="zh")=>{await page.setViewport({width,height:800});await page.evaluate((liveA,lang)=>window.launch(liveA,lang),liveA,lang);await settle();await settle()}
  const waitVisible=async s=>{await page.waitForSelector(s,{visible:true});await settle()}
  const activate=async (s,k='Enter')=>{await waitVisible(s);await focus(s);await key(k)}
  const shot=async file=>page.screenshot({path:path.join(out,file+'.png')})
  const record=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail});if(!pass)console.log('failed',name)}
  const state=()=>page.evaluate(()=>{
    const q=s=>document.querySelector(s), a=document.activeElement, editor=q('.routine-editor-modal')
    return {focus:window.describe(a),focusInEditor:!!editor?.contains(a),editor:!!editor,sidePanel:window.live.getState().workbench.activePanelId,sidePage:!!q('[data-workbench-side-page=true]'),rewind:!!q('.rewind-panel'),opens:window.log.rewind.length,previews:window.log.preview.length,refresh:window.log.refresh,drawer:!!q('#desktop-sidebar[role=dialog]:not([hidden])'),menu:!!q('.ctx-menu'),menuFocus:!!a.closest('.ctx-menu'),drawerFocus:!!a.closest('#desktop-sidebar'),mainInert:q('main')?.inert}
  })
  const log=()=>page.evaluate(()=>window.log)
  const open='.desktop-open-sidebar', add='.routine-panel-header-actions .btn-primary', edit='.routine-panel-row-buttons button:first-child', modal='.routine-editor-modal', cancel=modal+' .modal-actions .btn-ghost', first=modal+' select[id$="-mode"]',last=modal+' .modal-actions .btn-primary'
  const plans=async()=>{await page.evaluate(()=>window.plans());await waitVisible(add)}
  const observe=async name=>{const data=await state();report.observations.push({name,...data});return data}
  await waitVisible('.caogen-desktop-shell')

  const focused=s=>page.evaluate(s=>document.activeElement===document.querySelector(s),s)
  const clean=s=>!s.rewind&&!s.opens&&!s.previews
  const capture=async (name,fn)=>{
    try{await fn()}catch(e){
      record(name+' · 执行异常',false,{error:e.message,state:await state()})
      await shot('error-'+report.checks.length)
    }
  }
  const close='.sidebar-collapse-toggle',lastStop='.sidebar-personal-trigger'
  const drawerClosed=async s=>!s.drawer&&!s.mainInert&&await focused(open)&&clean(s)
  for(const width of [360,600])await capture(width+' drawer',async()=>{
    await launch(width)
    await activate(open)
    let s=await observe(width+' · drawer opens')
    record(width+' · Enter 打开侧栏、焦点进入关闭按钮、背景 inert',s.drawer&&s.drawerFocus&&s.mainInert&&await focused(close),s)
    await key('Shift+Tab')
    s=await state()
    record(width+' · Shift+Tab 由首项至尾项',s.drawerFocus&&await focused(lastStop),s)
    await key('Tab')
    s=await state()
    record(width+' · Tab 由尾项回绕至首项',s.drawerFocus&&await focused(close),s)
    await shot(width+'-drawer')
    await key('Escape')
    s=await observe(width+' · drawer Esc')
    record(width+' · Esc 收起侧栏并返回原按钮',await drawerClosed(s),s)
    await activate(open,'Space')
    await activate(close,'Enter')
    s=await state()
    record(width+' · Space 打开、Enter 关闭并返回原按钮',await drawerClosed(s),s)
    await activate(open)
    const hit=await page.evaluate(()=>document.elementFromPoint(innerWidth-2,innerHeight/2).className)
    if(!hit.includes('desktop-sidebar-backdrop'))throw Error('No backdrop at right: '+hit)
    await page.mouse.click(width-2,400);await settle()
    s=await state()
    record(width+' · 点击遮罩关闭并返回原按钮',await drawerClosed(s),{hit,s})
  })
  for(const width of [1320,360])for(const lang of ['zh','en'])for(const k of ['Enter','Space']){
    const name=[width,lang,k].join('-')
    const setup=async(live=false)=>{await launch(width,live,lang);if(width===360)await activate(open)}
    const selector=(id,part='open')=>'[data-session-id="'+id+'"] .session-card-'+part
    const single=(l,id,part)=>l.clicks.length===1&&l.clicks[0].trusted&&l.clicks[0].id===id&&l.clicks[0].part===part&&l.clicks[0].detail===0
    const nav=(l)=>({select:l.select,sync:l.sync,resume:l.resume,mark:l.mark,list:l.list,clicks:l.clicks})
    for(const mode of ['active','live','history'])await capture(name+' '+mode,async()=>{
      await setup(mode==='live')
      const id=mode==='active'?'C':'A'
      await activate(selector(id),k)
      await settle()
      const s=await state(), l=await log()
      const expected=mode==='active'?{select:['C'],mark:['item-C'],resume:[],sync:[],list:0}:mode==='live'?{select:['A'],mark:[],resume:[],sync:['A'],list:1}:{select:[],mark:[],resume:['A'],sync:[],list:1}
      const exact=Object.entries(expected).every(([prop,val])=>JSON.stringify(l[prop])===JSON.stringify(val))
      const idNow=await page.evaluate(()=>window.live.getState().activeId)
      record(name+' · 会话行 '+mode+' 调用一次且收起窄屏抽屉',exact&&single(l,id,'open')&&idNow===id&&!s.menu&&!s.drawer&&!s.mainInert&&clean(s),{s,actual:nav(l),expected,idNow})
    })
    for(const id of ['A','C'])await capture(name+' menu '+id,async()=>{
      await setup()
      const trigger=selector(id,'more')
      await activate(trigger,k)
      await waitVisible('.ctx-menu')
      let s=await state()
      const l=await log()
      const noNav=!l.select.length&&!l.mark.length&&!l.resume.length&&!l.sync.length&&!l.list
      record(name+' · 更多 '+id+' 仅开菜单并移入焦点',single(l,id,'more')&&noNav&&s.menu&&s.menuFocus&&s.drawer===(width===360),{s,actual:nav(l)})
      if(k==='Enter'&&id==='C'&&lang==='zh')await shot(width+'-more')
      await key('Escape')
      s=await state()
      record(name+' · 首个 Esc 只关菜单 '+id+' 并返回原按钮',!s.menu&&s.drawer===(width===360)&&clean(s)&&await focused(trigger),s)
      if(width===360){
        await key('Escape')
        s=await state()
        record(name+' · 第二个 Esc 收起抽屉 '+id+' 并还焦',await drawerClosed(s),s)
      }
    })
  }

  report.unexpected=await page.evaluate(()=>window.unexpected)
  report.bridge=await page.evaluate(()=>[...new Set(window.bridge)])
  record('页面无异常、无意外 IPC、无外部请求',!report.unexpected.length&&!report.requests.length&&!report.errors.length&&!report.warnings.length,{unexpected:report.unexpected,warnings:report.warnings,errors:report.errors,requests:report.requests})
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
