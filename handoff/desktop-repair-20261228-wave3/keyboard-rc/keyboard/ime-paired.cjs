'use strict'
const fs=require('node:fs'),path=require('node:path'),url=require('node:url'),crypto=require('node:crypto')
const req=require('node:module').createRequire(path.resolve('package.json'))
const here=__dirname
const folder=process.argv[2]||'results'
if(!/^[a-zA-Z0-9_-]+$/.test(folder))throw new Error('Use a new local folder name')
const out=path.join(here,folder)
fs.mkdirSync(out)
const baseline=process.argv[3]==='--before'
const oldKeyboard=path.join(here,'desktop-keyboard.before.fixture'),oldShared=path.join(here,'desktop-shortcuts.before.fixture')
const report={baseline,scope:'当前项目根的 React App、工作台、侧栏和弹窗。离线 Chrome，合成会话，内存模拟 IPC。',sources:[],checks:[],observations:[],warnings:[],errors:[],requests:[]}
const digest=name=>crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')
async function main(){
 if(baseline&&(digest(oldKeyboard)!=='4fe2a1ef97a3c891713682952301f2f18566c032101b5533ecbd2e296e31f3c6'||digest(oldShared)!=='b61a64b03a7c675a0162de3c9a23cd0991a3e14b562889d0162e5d918d97b7cf'))throw Error('Baseline has changed')
 const built=await req('esbuild').build({
  stdin:{loader:'tsx',contents:fs.readFileSync(path.join(here,'fixture.tsx'),'utf8')+"\nimport {createRewindShortcutMatcher,desktopMenuCommand} from './src/renderer/src/desktop-keyboard'\nimport {matchesShortcut,shortcutFromEvent} from './src/shared/desktop-shortcuts'\nwindow.fixtureKeys={createRewindShortcutMatcher,desktopMenuCommand,matchesShortcut,shortcutFromEvent}\n",resolveDir:process.cwd()},bundle:true,jsx:'automatic',platform:'browser',write:false,metafile:true,
  loader:{'.png':'dataurl','.jpg':'dataurl','.webp':'dataurl','.svg':'dataurl','.ttf':'dataurl','.woff2':'dataurl','.gif':'dataurl'},
  define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(out,'memory.js'),
  plugins:[{name:'unopened-worker',setup(ctx){if(baseline)ctx.onLoad({filter:/[/\\]desktop-(keyboard|shortcuts)\.ts$/},args=>({contents:fs.readFileSync(args.path.endsWith('desktop-keyboard.ts')?oldKeyboard:oldShared,'utf8'),resolveDir:path.dirname(args.path),loader:'tsx'}));ctx.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));ctx.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class Unopened {constructor(){throw Error('unexpected worker')}}" }))}}]
 })
 const tracked=['App.tsx','components/AppListView.tsx','components/Sidebar.tsx','components/SidebarTaskList.tsx','components/SessionContextMenu.tsx','components/ChatView.tsx','components/RewindPanel.tsx','components/workbench/WorkbenchRoot.tsx','components/workbench/RoutinePanel.tsx','components/RoutineEditor.tsx','components/routines/routine-editor.css','hooks/use-focus-trap.ts','desktop-keyboard.ts','store.ts','design-system/components/Button.tsx','design-system/components/Fields.tsx']
 report.sources=tracked.map(x=>{
  const file='src/renderer/src/'+x
  if(!Object.hasOwn(built.metafile.inputs,file))throw Error('Missing component '+file)
  return {file,sha256:digest(baseline&&file.endsWith('desktop-keyboard.ts')?oldKeyboard:file)}
 })
 const shared='src/shared/desktop-shortcuts.ts'
 if(!Object.hasOwn(built.metafile.inputs,shared))throw Error('Missing shared shortcut module')
 report.sources.push({file:shared,sha256:digest(baseline?oldShared:shared)})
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
  const enterEditor=async (w,lang,target)=>{
    await launch(w,false,lang)
    await plans()
    await activate(target,target===edit?'Space':'Enter')
    await waitVisible(modal)
  }
  const capture=async (name,fn)=>{
    try{await fn()}catch(e){
      record(name+' · 执行异常',false,{error:e.message,state:await state()})
      await shot('error-'+report.checks.length)
    }
  }
  const imeEsc=async(type)=>{
    const data=await page.evaluate(type=>{
      const t=document.activeElement
      const ev=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true,isComposing:type==='isComposing',keyCode:type==='legacy'?229:27,repeat:type==='repeat'})
      t.dispatchEvent(ev)
      return {isComposing:ev.isComposing,keyCode:ev.keyCode,repeat:ev.repeat,defaultPrevented:ev.defaultPrevented}
    },type)
    await settle()
    return data
  }

  for(const width of [1320,360])for(const type of ['legacy','isComposing'])await capture(width+'-'+type,async()=>{
    await enterEditor(width,'zh',add)
    await focus(modal+' [id$="-name"]')
    const firstIme=await imeEsc(type),secondIme=await imeEsc(type)
    const result=await observe(width+'-'+type)
    const valid=type==='legacy'?firstIme.keyCode===229:firstIme.isComposing
    record(width+'-'+type+' · 两次合成输入法 Escape 不应触发回退预览',valid&&result.editor&&clean(result)&&result.focusInEditor,{firstIme,secondIme,result})
    if(!clean(result))await shot(width+'-'+type+'-unexpected')
  })

  const parity=await page.evaluate(()=>{
    const {createRewindShortcutMatcher,desktopMenuCommand,matchesShortcut,shortcutFromEvent}=window.fixtureKeys
    const result=[]
    for(const [type,opts] of [['isComposing',{isComposing:true}],['legacy',{keyCode:229}],['regular',{}]]){
      const escape=()=>new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true,...opts})
      const ctrl=new KeyboardEvent('keydown',{key:'k',code:'KeyK',ctrlKey:true,bubbles:true,cancelable:true,...opts})
      const enter=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true,...opts})
      const match=createRewindShortcutMatcher()
      result.push({type,esc:[match(escape()),match(escape())],mapped:match(ctrl,{rewind:'CommandOrControl+K'}),cmd:desktopMenuCommand(ctrl)?.type??null,submit:matchesShortcut(enter,'sendMessage',undefined,'other'),binding:shortcutFromEvent(ctrl,'other')??null})
    }
    return result
  })
  for(const x of parity){
    const active=x.type==='regular'
    record('纯快捷键函数 '+x.type+' · 默认双 Esc 与自定义回退',!x.esc[0]&&x.esc[1]===active&&x.mapped===active,x)
    record('纯快捷键函数 '+x.type+' · 命令面板',x.cmd===(active?'command-palette':null),x)
    record('纯快捷键函数 '+x.type+' · Enter 判定',x.submit===active,x)
    record('纯快捷键函数 '+x.type+' · 录入快捷键',x.binding===(active?'CommandOrControl+K':null),x)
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
