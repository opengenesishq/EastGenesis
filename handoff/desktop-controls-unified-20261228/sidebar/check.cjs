'use strict'
// Run from project root: node check.cjs before|after. No Electron, backend, real history, or source extraction.
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const root = process.cwd()
const local = createRequire(path.join(root,'package.json'))
const source = path.join(root,'src/renderer/src')
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8')
const harness = async () => local('esbuild').build({
  stdin:{contents:read('fixture.tsx'),loader:'tsx',resolveDir:source},
  bundle:true,write:false,outfile:path.join(__dirname,'memory.js'),format:'iife',platform:'browser',jsx:'automatic',
  loader:{'.png':'dataurl'},define:{'process.env.NODE_ENV':'"development"'},
  plugins:[{name:'mock-ipc',setup(b){
    b.onResolve({filter:/^(\.\.|\.)\/store$/},()=>({path:'mock-store',namespace:'mock'}))
    b.onResolve({filter:/^\.\/(ModelAttemptRecoveryPanel|TaskRecoveryItem)$/},a=>({path:a.path,namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},args=>({resolveDir:source,loader:'ts',
      contents:args.path==='mock-store'?read('store.ts'):'export function modelAttemptMatchesSnapshot(){return false};export function isTaskSnapshotRecoverable(){return false}'}))
  }}]
})

const out=process.argv[2]||'after'
const results=[],errors=[]
const dest=name=>path.join(__dirname,out+'-'+name+'.png')
async function render(){
 const built=await harness()
 const browser=await local('puppeteer-core').launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--no-first-run']})
 try{
 for(const [locale,theme,density,side,touch] of [['zh','light','comfortable',260,false],['en','dark','compact',228,false],['zh','dark','comfortable',228,false],['en','light','compact',260,false],['zh','light','comfortable',228,true],['en','dark','compact',228,true]]){
  const page=await browser.newPage()
  page.on('pageerror',e=>errors.push(String(e)))
  await page.setViewport({width:1320,height:820,hasTouch:touch,deviceScaleFactor:1})
  await page.setContent('<!doctype html><html lang="'+locale+'" data-theme="'+theme+'" data-density="'+density+'"><body><div id="root"></div></body></html>')
  const asset=suffix=>built.outputFiles.find(f=>f.path.endsWith(suffix)).text
  await page.addStyleTag({content:asset('.css')})
  await page.addScriptTag({content:asset('.js')})
  await page.waitForSelector('.sidebar-navigation')
  await page.evaluate(({locale,side})=>{
    const zh=locale==='zh'
    const dataset=window.store.getState()
    const entry=(id,cn,en,extra={})=>({id,title:zh?cn:en,cwd:'/sample',status:'idle',sdkSessionId:'sdk-'+id,updatedAt:new Date(2026,11,22,10,0).getTime(),costUsd:0,...extra})
    const a=entry('live','核对工作台的布局','Check workbench layout',{workItemId:'layout'})
    const b=entry('running','整理使用手册','Prepare release notes',{status:'running'})
    const c=entry('pending','等待确认的长标题 · 检查控制台内的列表、设置与快捷操作','A longer review of controls and navigation in the app')
    const active=(meta,pending=0)=>({meta,items:[],pendingPermissions:Array(pending).fill({})})
    const history=[entry('pin','桌面端更新','Desktop updates',{pinned:true}),entry('previous','首轮布局','First layout',{workItemId:'layout'}),entry('history','同步产品文档','Sync documentation'),entry('archive','归档任务','Archived task',{archived:true})]
    window.store.setState({settings:{...dataset.settings,language:locale,layout:{sidebarWidth:side,sidebarCollapsed:false},desktopPersonalization:{profile:{displayName:'Workspace-'+('LongName'.repeat(6))}}},history,order:['live','running','pending'],activeId:'live',sessions:{live:active(a),running:active(b),pending:active(c,2)}})
    window.mountSidebar(1)
  },{locale,side})
  const wait=async(ms=260)=>new Promise(ok=>setTimeout(ok,ms))
  await page.waitForSelector('[data-session-id="live"]')
  await wait()
  const name=locale+'-'+theme+(touch?'-touch':'')
  const item={name,density,side,checks:[]}
  const check=(name,expected,actual)=>item.checks.push({name,expected,actual,pass:expected===actual})
  const snap=async suffix=>{
    const clip=await page.$eval('.sidebar-navigation',el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:Math.min(820,r.height)}})
    await page.screenshot({path:dest(name+suffix),clip})
  }
  await snap('')
  const geometry=await page.evaluate(()=>{
    const q=s=>document.querySelector(s), rect=s=>q(s).getBoundingClientRect()
    const sels=['.sidebar-new','[data-sidebar-action="activity"]','[data-session-id="live"] .session-card-open','[data-session-id="history"] .session-card-open','.sidebar-task-executions > summary','.sidebar-section-toggle','[data-sidebar-action="settings"]']
    return {heights:sels.map(k=>rect(k).height),labels:['.sidebar-new > span','[data-sidebar-action="activity"] > span','[data-session-id="live"] .session-card-title','[data-session-id="history"] .session-card-title','[data-sidebar-action="settings"] > span'].map(k=>rect(k).x),title:q('summary').textContent,spill:q('.sidebar-scroll').scrollWidth-q('.sidebar-scroll').clientWidth,sizes:['.sidebar-new svg','.history-icon'].map(k=>rect(k).width),coarse:matchMedia('(pointer: coarse)').matches}
  })
  item.geometry=geometry
  const h=touch?44:density==='compact'?28:32
  check('touch',touch,geometry.coarse)
  check('aligned rows',true,geometry.heights.every(v=>v===h))
  check('aligned text',true,geometry.labels.every(v=>v===geometry.labels[0]))
  check('icons',true,geometry.sizes.every(v=>v===16))
  check('language',true,geometry.title.includes(locale==='zh'?'执行与历史':'Runs and history'))
  check('scroll overflow',0,geometry.spill)
  const group='.sidebar-task-executions > summary'
  await page.keyboard.press('Shift')
  await page.focus(group)
  check('keyboard focus',true,await page.$eval(group,e=>e.matches(':focus-visible')&&getComputedStyle(e).outlineWidth==='2px'))
  await page.keyboard.press('Enter')
  await wait(60)
  check('enter expands',true,await page.$eval('[data-session-id="previous"]',e=>e.closest('details').open&&e.checkVisibility()))
  await page.keyboard.press('Space')
  await wait(60)
  check('space collapses',true,await page.$eval('[data-session-id="previous"]',e=>!e.closest("details").open&&!e.checkVisibility()))
  const pending='[data-session-id="pending"]'
  if(!touch)await page.hover(pending)
  await wait()
  item.pending=await page.$eval(pending,el=>{
    const rect=s=>el.querySelector(s).getBoundingClientRect()
    return {titleWidth:rect('.session-card-title').width,space:rect('.session-card-more').left-rect('.session-card-badge').right,more:rect('.session-card-more').width}
  })
  check('pending readable',true,item.pending.titleWidth>=20&&item.pending.space>=0)
  await page.click('[data-sidebar-action="personal-menu"]')
  await page.waitForSelector('.sidebar-personal-menu')
  await wait()
  await snap('-personal')
  check('menu width',true,await page.$eval('.sidebar-personal-menu',e=>e.scrollWidth<=e.clientWidth))
  await page.keyboard.press('Escape')
  check('esc restores focus',true,await page.evaluate(()=>!document.querySelector('.sidebar-personal-menu')&&document.activeElement.matches('[data-sidebar-action="personal-menu"]')))
  await page.click('.sidebar-header-action')
  await wait()
  check('search height',density==='compact'?28:32,await page.$eval('.sidebar-search-wrap .eg-input',e=>e.offsetHeight))
  check('search focus',true,await page.$eval('#sidebar-search',e=>e===document.activeElement))
  results.push(item)
  await page.close()
 }
 }finally{await browser.close()}
 const checks=results.flatMap(i=>i.checks),failed=checks.filter(c=>!c.pass)
 fs.writeFileSync(path.join(__dirname,out+'.json'),JSON.stringify({errors,total:checks.length,failed:failed.length,results},null,2))
 console.log(out,checks.length,failed.length,errors.length,results.map(i=>i.name+' '+i.checks.filter(c=>!c.pass).map(c=>c.name)).join(' / '))
 if((out!=='before'&&failed.length)||errors.length)process.exitCode=1
}
render().catch(e=>{console.error(e);process.exitCode=1})
