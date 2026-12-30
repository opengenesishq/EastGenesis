'use strict'
const fs=require('node:fs'),path=require('node:path'),url=require('node:url'),crypto=require('node:crypto')
const req=require('node:module').createRequire(path.resolve('package.json'))
const here=__dirname
const folder=process.argv[2]||'results'
if(!/^[a-zA-Z0-9_-]+$/.test(folder))throw new Error('Use a new local folder name')
const out=path.join(here,folder)
fs.mkdirSync(out)
const report={scope:'当前项目根的 React App、工作台、侧栏和弹窗。离线 Chrome，合成会话，内存模拟 IPC。',sources:[],checks:[],observations:[],warnings:[],errors:[],requests:[]}
const digest=name=>crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')
async function main(){
 const built=await req('esbuild').build({
  stdin:{loader:'tsx',contents:fs.readFileSync(path.join(here,'fixture.tsx'),'utf8'),resolveDir:process.cwd()},bundle:true,jsx:'automatic',platform:'browser',write:false,metafile:true,
  loader:{'.png':'dataurl','.jpg':'dataurl','.webp':'dataurl','.svg':'dataurl','.ttf':'dataurl','.woff2':'dataurl','.gif':'dataurl'},
  define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:path.join(out,'memory.js'),
  plugins:[{name:'unopened-worker',setup(ctx){ctx.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));ctx.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class Unopened {constructor(){throw Error('unexpected worker')}}" }))}}]
 })
 const tracked=['components/workbench/TerminalPanel.tsx','components/workbench/modern-workbench.css','components/codex-desktop-shell.css','design-system/design-tokens.css','App.tsx','components/AppListView.tsx','components/Sidebar.tsx','components/SidebarTaskList.tsx','components/SessionContextMenu.tsx','components/ChatView.tsx','components/RewindPanel.tsx','components/workbench/WorkbenchRoot.tsx','components/workbench/RoutinePanel.tsx','components/RoutineEditor.tsx','components/routines/routine-editor.css','hooks/use-focus-trap.ts','desktop-keyboard.ts','store.ts','design-system/components/Button.tsx','design-system/components/Fields.tsx']
 report.sources=tracked.map(x=>{
  const file='src/renderer/src/'+x
  if(!Object.hasOwn(built.metafile.inputs,file))throw Error('Missing component '+file)
  return {file,sha256:digest(file)}
 })
 report.renders=Object.keys(built.metafile.inputs).filter(x=>x.startsWith('src/renderer/src/')&&fs.existsSync(x)).map(file=>({file,sha256:digest(file)}))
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
  const record=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail})}

  await waitVisible('.caogen-desktop-shell')
  const left='.sidebar-collapse-toggle',drawer='.desktop-open-sidebar',side='[data-workbench-side-toggle]',dock='[data-workbench-dock-toggle]',rightClose='.workbench-side .workbench-panel-close',dockClose='.terminal-panel .workspace-diff-actions button:last-child',dockReturn='.terminal-panel .workbench-panel-close'
  const launchView=async(width,height,lang,theme,density)=>{
    await page.setViewport({width,height})
    await page.evaluate((lang,theme,density)=>window.launch(false,lang,theme,density),lang,theme,density)
    await settle();await settle()
  }
  const probe=async(sel)=>page.evaluate(sel=>{
    const btn=document.querySelector(sel),svg=btn?.querySelector('svg')
    if(!svg)throw Error('missing '+sel)
    for(const node of [btn,svg]){
      void getComputedStyle(node).color
      for(const effect of node.getAnimations())if(effect instanceof CSSTransition)effect.finish()
    }
    const cs=getComputedStyle(btn),is=getComputedStyle(svg)
    const b=btn.getBoundingClientRect(),i=svg.getBoundingClientRect()
    const cx=b.left+b.width/2,cy=b.top+b.height/2
    return {selector:sel,cls:btn.className,lang:window.live.getState().settings.language,theme:document.documentElement.dataset.theme,density:document.documentElement.dataset.density,
      edge:btn.dataset.panelEdge,controls:btn.getAttribute('aria-controls'),target:!!document.getElementById(btn.getAttribute('aria-controls')),pressed:btn.getAttribute('aria-pressed'),expanded:btn.getAttribute('aria-expanded'),label:btn.getAttribute('aria-label'),text:btn.innerText.trim(),
      width:b.width,height:b.height,x:b.x,y:b.y,cx,cy,iw:i.width,ih:i.height,
      icon:svg.getAttribute('class'),stroke:parseFloat(is.strokeWidth),color:is.color,bg:cs.backgroundColor,radius:cs.borderTopLeftRadius,
      shadow:cs.boxShadow,outline:cs.outline,offset:cs.outlineOffset,opacity:cs.opacity,
      hover:btn.matches(':hover'),focus:btn.matches(':focus-visible'),focused:btn===document.activeElement,
      inWindow:b.right<=innerWidth+0.1&&b.left>=-0.1&&b.bottom<=innerHeight+.1&&b.top>=-.1&&b.width>0&&b.height>0,
      hit:btn.contains(document.elementFromPoint(cx,cy)),overflow:btn.scrollWidth-btn.clientWidth,docOverflow:document.documentElement.scrollWidth-innerWidth,
      dx:i.left+i.width/2-cx,dy:i.top+i.height/2-cy}
  },sel)
  const focused=async s=>page.evaluate(s=>document.activeElement===document.querySelector(s),s)
  const clear=async()=>{await page.mouse.move(88,415);await page.evaluate(()=>document.activeElement?.blur?.())}
  report.still=[]
  const idleShot=async(file,controls)=>{
    await clear()
    await settle()
    for(const s of controls)await probe(s)
    await new Promise(r=>setTimeout(r,235))
    const items=await Promise.all(controls.map(probe))
    const focused=await page.evaluate(()=>document.activeElement?.tagName??null)
    if(focused!=='BODY'||items.some(x=>x.hover||x.focus||x.focused||!x.inWindow||!x.hit))throw Error('Idle state was not reached for '+file)
    report.still.push({file,focused,items})
    await shot(file)
  }
  const press=async(s,k='Enter')=>{if(pointer){await page.click(s);await settle()}else{await page.focus(s);await key(k)}}
  let pointer=false
  const configs=[['zh','light','comfortable'],['en','dark','compact'],['zh','dark','comfortable'],['en','light','compact']]
  for(const [lang,theme,density] of configs){
    pointer=lang==='zh'
    const m=theme+'-'+density+'-'+lang
    const h=density==='compact'?28:32
    const records=[]
    const measure=async(label,sel,icon,pressed=null,back=false,interactive=true)=>{
      await clear()
      const base=await probe(sel)
      const row={m,label,base,icon,pressed,back}
      if(interactive){
        await page.mouse.move(base.cx,base.cy);row.hover=await probe(sel)
        await clear()
        await page.keyboard.press('Shift')
        await page.focus(sel);row.focus=await probe(sel)
      }
      records.push(row);report.observations.push(row)
      const id=m+' '+label
      record(id+' · 语言、主题、密度、名称',base.lang===lang&&base.theme===theme&&base.density===density&&!!base.label,{label:base.label})
      record(id+' · 可见可点无溢出',base.inWindow&&base.hit&&base.overflow<=1&&base.docOverflow===0)
      if(!back){
        const edge=icon.split('-')[1], target={left:'desktop-sidebar',right:'workbench-side',bottom:'workbench-terminal'}[edge]
        record(id+' · 共用控件、方向和关联面板',base.cls.split(' ').includes('panel-toggle')&&base.edge===edge&&base.controls===target&&base.target&&base.expanded===String(icon.endsWith('close')),[base.edge,base.controls,base.expanded])
      }
      record(id+(back?' · 返回图标 16px、方向':' · 图标 16px、描边 1.8、方向'),base.iw===16&&base.ih===16&&(back||base.stroke===1.8)&&base.icon.split(' ').includes('lucide-'+icon),[base.iw,base.ih,base.stroke,base.icon])
      if(!back)record(id+' · 尺寸、8px 圆角和图标居中',base.width===h&&base.height===h&&base.radius==='8px'&&Math.abs(base.dx)<=.5&&Math.abs(base.dy)<=.5,[base.width,base.height,base.radius,base.dx,base.dy])
      if(back)record(id+' · 返回保留文字',base.text===(lang==='zh'?'返回':'Back')&&base.width>h,{text:base.text})
      if(pressed!==null)record(id+' · 切换状态',base.pressed===String(pressed),base.pressed)
      if(interactive){
        record(id+' · 真实悬停',row.hover.hover&&(row.hover.bg!==base.bg||row.hover.color!==base.color))
        record(id+' · 键盘焦点',row.focus.focus&&row.focus.focused&&(row.focus.shadow!==base.shadow||row.focus.outline!==base.outline))
      }
      return row
    }
    const align=(label,arr)=>{
      const y=arr.map(x=>x.base.cy)
      record(m+' '+label+' · 顶部中心对齐',Math.max(...y)-Math.min(...y)<=.5,y)
    }
    await launchView(1320,820,lang,theme,density)
    const l=await measure('left-open',left,'panel-left-close')
    const s=await measure('side-off',side,'panel-right-open',false)
    const d=await measure('dock-off',dock,'panel-bottom-open',false)
    align('wide',[l,s,d])
    await clear();await shot(m+'-wide')
    await press(left)
    const c=await measure('left-collapsed',left,'panel-left-open')
    align('collapsed',[c,s,d])
    await shot(m+'-collapsed')
    await press(left,'Space')
    await press(side)
    await waitVisible(rightClose)
    await press(dock)
    await waitVisible(dockClose)
    const so=await measure('side-on',side,'panel-right-close',true)
    const dor=await measure('dock-on',dock,'panel-bottom-close',true)
    align('both-open',[l,so,dor])
    await measure('side-close',rightClose,'panel-right-close')
    await measure('dock-close',dockClose,'panel-bottom-close')
    await shot(m+'-wide-both-focus')
    await idleShot(m+'-wide-both-plain',[left,side,dock,rightClose,dockClose])
    await page.mouse.move(so.base.cx,so.base.cy);await settle();await shot(m+'-wide-hover')
    await press(dockClose,'Space')
    record(m+' dock-collapse · 收起后还焦',(await probe(dock)).pressed==='false'&&await focused(dock))
    await press(rightClose)
    record(m+' side-collapse · 收起后还焦',(await probe(side)).pressed==='false'&&await focused(side))
    await launchView(360,560,lang,theme,density)
    const n=await measure('drawer-open',drawer,'panel-left-open')
    const ns=await measure('narrow-side-off',side,'panel-right-open',false,false,false)
    const nd=await measure('narrow-dock-off',dock,'panel-bottom-open',false,false,false)
    align('narrow',[n,ns,nd])
    await idleShot(m+'-narrow',[drawer,side,dock])
    await press(drawer)
    await waitVisible(left)
    await measure('drawer-close',left,'panel-left-close')
    await shot(m+'-drawer')
    await press(left)
    record(m+' drawer · 收起后还焦',await focused(drawer))
    await press(side)
    await waitVisible(rightClose)
    await measure('side-back',rightClose,'arrow-left',null,true)
    await shot(m+'-side-back')
    await press(rightClose,'Space')
    record(m+' side-back · 返回后还焦',await focused(side))
    await press(dock)
    await waitVisible(dockReturn)
    await measure('dock-back',dockReturn,'arrow-left',null,true)
    await shot(m+'-dock-back')
    await press(dockReturn)
    record(m+' dock-back · 返回后还焦',await focused(dock))
    const normal=records.filter(x=>!x.back&&x.hover)
    for(const [state,props] of [['base',['color','bg']],['hover',['color','bg']],['focus',['color','bg','outline','offset','shadow']]]){
      const groups=[...new Set(normal.map(x=>props.map(f=>x[state][f]).join('|')))]
      record(m+' '+state+' · 六处同态色彩和焦点样式',groups.length===1,groups)
    }
    for(const state of ['base','hover','focus']){
      const a=so[state],b=dor[state]
      record(m+' '+state+' · 已展开的两个顶部开关相同',a.color===b.color&&a.bg===b.bg&&a.outline===b.outline&&a.shadow===b.shadow)
    }
    console.log('finished',m)
  }
  report.userClicks=await page.evaluate(()=>window.userClicks)
  const measured=report.userClicks
  for(const origin of ['key','pointer']){
    const clicks=measured.filter(x=>x.origin===origin&&x.trusted)
    record('原生 '+origin+' 点击次数确认',clicks.length===24,{actual:clicks.length,expected:24})
  }
  report.mockDock=await page.evaluate(()=>window.mockDock)
  record('只模拟终端，无命令与关闭调用',report.mockDock.open===8&&report.mockDock.close===8&&!report.mockDock.commands&&!report.mockDock.stop,report.mockDock)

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
