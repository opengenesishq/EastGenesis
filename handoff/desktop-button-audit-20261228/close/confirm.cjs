'use strict'
const fs=require('node:fs'),path=require('node:path'),url=require('node:url'),crypto=require('node:crypto')
const req=require('node:module').createRequire(path.resolve('package.json'))
const here=__dirname
const folder=process.argv[2]||'verification'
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
 const tracked=['components/SettingsModal.tsx','components/TaskRecoveryModal.tsx','components/conversation-find.tsx','components/DocumentAttachmentTray.tsx','components/ImageAttachmentTray.tsx','components/workbench/BrowserTabStrip.tsx','design-system/components/Agent.tsx','styles.css','design-system/components.css','components/workbench/TerminalPanel.tsx','components/workbench/modern-workbench.css','components/codex-desktop-shell.css','design-system/design-tokens.css','App.tsx','components/AppListView.tsx','components/Sidebar.tsx','components/SidebarTaskList.tsx','components/SessionContextMenu.tsx','components/ChatView.tsx','components/RewindPanel.tsx','components/workbench/WorkbenchRoot.tsx','components/workbench/RoutinePanel.tsx','components/RoutineEditor.tsx','components/routines/routine-editor.css','hooks/use-focus-trap.ts','desktop-keyboard.ts','store.ts','design-system/components/Button.tsx','design-system/components/Fields.tsx']
 report.sources=tracked.map(x=>{
  const file='src/renderer/src/'+x
  if(!Object.hasOwn(built.metafile.inputs,file))throw Error('Missing component '+file)
  return {file,sha256:digest(file)}
 })
 report.renders=Object.keys(built.metafile.inputs).filter(x=>x.startsWith('src/renderer/src/')&&fs.existsSync(x)).map(file=>({file,sha256:digest(file)}))
 const shell=path.join(here,'..','surface.html')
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

  await waitVisible('.caogen-desktop-shell')
  const lum=rgb=>rgb.map(c=>c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4)).reduce((v,c,i)=>v+c*[.2126,.7152,.0722][i],0)
  const decode=css=>{
    if(css.startsWith('rgb('))return css.slice(4,-1).split(',').map(n=>Number(n)/255)
    if(css.startsWith('color(srgb '))return css.slice(11,-1).split(/\s+/).map(Number)
    throw Error('unrecognized '+css)
  }
  const contrast=(f,b)=>{const [v1,v2]=[f,b].map(x=>lum(decode(x))).sort((a,b)=>b-a);return (v1+.05)/(v2+.05)}
  for(const theme of ['light','dark']){
    await page.evaluate(theme=>window.launch(false,'zh',theme,'comfortable'),theme)
    await settle();await settle()
    await page.evaluate(()=>window.plans())
    const sel='.routine-panel .routine-panel-secondary-danger'
    await waitVisible(sel)
    await page.mouse.move(20,759);await page.evaluate(()=>document.activeElement?.blur?.())
    await settle();await shot(theme+'-full-rest')
    await page.hover(sel)
    await new Promise(r=>setTimeout(r,480))
    const s=await page.$eval(sel,e=>{
      const label=e.querySelector('.eg-btn__label')
      const inspect=node=>{
        const c=getComputedStyle(node)
        return {className:node.className,text:node.innerText,fg:c.color,bg:c.backgroundColor,opacity:c.opacity,font:c.fontSize,wt:c.fontWeight,filter:c.filter}
      }
      return {count:document.querySelectorAll('.routine-panel .routine-panel-secondary-danger').length,matches:e.matches('.routine-panel-row-buttons button:nth-child(2)'),hover:e.matches(':hover'),button:inspect(e),label:inspect(label),scene:e.closest('article')?.className,vars:{red:getComputedStyle(e).getPropertyValue('--red'),danger:getComputedStyle(e).getPropertyValue('--eg-danger-bg')}}
    })
    await shot(theme+'-full-hover')
    const ratio=contrast(s.label.fg,s.button.bg)
    record(theme+' · 唯一计划删除按钮，悬停状态字色与父按钮同色且底色不透明',s.count===1&&s.matches&&s.hover&&s.label.text==='删除'&&s.label.fg===s.button.fg&&s.label.bg==='rgba(0, 0, 0, 0)'&&s.label.opacity==='1'&&s.button.opacity==='1'&&Number.isFinite(ratio),s)
    await page.evaluate(()=>window.showExtra('tabs'))
    await waitVisible('.browser-tab-close')
    await page.hover('.browser-tab-close');await new Promise(r=>setTimeout(r,230))
    const tab=await page.$eval('.browser-tab-close',e=>({bg:getComputedStyle(e).backgroundColor,bgHover:getComputedStyle(e).getPropertyValue('--bg-hover'),hover:e.matches(':hover')}))
    await page.evaluate(()=>window.showExtra(''))
    report.observations.push({theme,ratio,tab,...s})
    console.log('independent hover',theme,ratio,s.label.fg,s.button.bg,tab)
  }
  report.clicks=await page.evaluate(()=>window.userClicks)
  record('全程未点击按钮',!report.clicks.length,report.clicks)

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
