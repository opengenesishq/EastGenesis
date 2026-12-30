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
  const editorClosed=(s,width)=>!s.editor&&clean(s)&&s.sidePanel==='routine'&&s.sidePage===(width===360)&&s.refresh===1
  for(const width of [1320,360])for(const lang of ['zh','en'])for(const target of [add,edit]){
    const name=[width,lang,target===add?'add':'edit'].join('-')
    await capture(name,async()=>{
      await enterEditor(width,lang,target)
      let s=await observe(name+' · initial')
      record(name+' · 初始焦点进入首项且页面结构不变',s.focusInEditor&&await focused(first)&&s.sidePage===(width===360)&&s.sidePanel==='routine',s)
      const actual=await page.evaluate(()=>({language:window.live.getState().settings.language,title:document.querySelector('.routine-editor-modal .modal-title').textContent,name:document.querySelector('.routine-editor-modal [id$="-name"]').value,overflow:document.documentElement.scrollWidth-window.innerWidth}))
      record(name+' · 语言、编辑对象、横向尺寸',actual.language===lang&&actual.name===(target===edit?'示例计划':'')&&actual.overflow<=0&&(/[\u4e00-\u9fff]/.test(actual.title)===(lang==='zh')),actual)
      if(lang==='zh'&&target===add||lang==='en'&&target===edit)await shot(name+'-first')
      await focus(first); await key('Shift+Tab')
      s=await observe(name+' · reverse')
      record(name+' · Shift+Tab 首项回绕到保存',s.focusInEditor&&await focused(last),s)
      await focus(last); await key('Tab')
      s=await observe(name+' · forward')
      record(name+' · Tab 尾项回绕到执行方式',s.focusInEditor&&await focused(first),s)
      const input=modal+' [id$="-name"]'
      await focus(first); await key('Tab')
      s=await state()
      record(name+' · Tab 自然进入名称字段',s.focusInEditor&&await focused(input),s)
      const comp1=await imeEsc('isComposing'),comp2=await imeEsc('isComposing')
      s=await state()
      record(name+' · 合成输入法事件连续两次 Esc 保留弹窗和输入焦点',comp1.isComposing&&comp2.isComposing&&!comp1.defaultPrevented&&!comp2.defaultPrevented&&s.editor&&s.focusInEditor&&await focused(input)&&clean(s)&&!s.refresh,{comp1,comp2,s})
      const hold=await imeEsc('repeat')
      s=await state()
      record(name+' · 长按 Escape 的 repeat 不连关',hold.repeat&&s.editor&&clean(s)&&!s.refresh&&s.focusInEditor,{hold,s})
      await focus(cancel)
      const start=Date.now()
      await key('Escape')
      const esc1=await observe(name+' · Esc 1'),restored=await focused(target)
      const elapsed=Date.now()-start
      await key('Escape')
      const esc2=await observe(name+' · Esc 2')
      record(name+' · 首次 Esc 只关弹窗、刷新一次',editorClosed(esc1,width),esc1)
      record(name+' · Esc 还焦原触发器',restored,esc1.focus)
      record(name+' · 700ms 内再按 Esc 不触发底层回退',elapsed<700&&clean(esc2)&&!esc2.editor&&esc2.refresh===1,{elapsed,esc2})
      if(lang==='zh'&&target===add)await shot(name+'-double-esc')
    })
    await capture(name+' · cancel',async()=>{
      await enterEditor(width,lang,target)
      await page.click(modal+' .modal-title');await settle()
      let s=await state()
      record(name+' · 点击弹窗标题不触发遮罩关闭',s.editor&&!s.refresh&&clean(s),s)
      await activate(cancel,target===add?'Enter':'Space')
      s=await observe(name+' · cancel')
      record(name+' · 取消关闭单层、只刷新一次并还焦',editorClosed(s,width)&&await focused(target),s)
      if(lang==='en'&&target===edit)await shot(name+'-cancel')
    })
    if(lang==='zh'&&target===add)await capture(name+' · backdrop',async()=>{
      await enterEditor(width,lang,target)
      const hit=await page.evaluate(()=>document.elementFromPoint(4,4).className)
      if(!hit.includes('routine-editor-backdrop'))throw Error('No backdrop at 4,4: '+hit)
      await page.mouse.click(4,4);await settle()
      const s=await observe(name+' · backdrop')
      record(name+' · 点击遮罩关闭单层、只刷新一次并还焦',editorClosed(s,width)&&await focused(target),{hit,s})
    })
    if(lang==='en'&&target===add)await capture(name+' · untouched',async()=>{
      await enterEditor(width,lang,target)
      await key('Escape')
      const s=await observe(name+' · Esc immediately')
      record(name+' · 打开后不移动焦点直接按 Esc，主面板保持原状',editorClosed(s,width)&&await focused(target),s)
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
