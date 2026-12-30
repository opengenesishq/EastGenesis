'use strict'
// Run from project root: node sidebar-races.cjs. No Electron, backend, real history, or source extraction.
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
async function scenario({name,id}) {
  const tick=()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))
  const live=['A','B'].map(id=>({id,status:'idle',sdkSessionId:'sdk-'+id}))
  const latch=Promise.withResolvers()
  const logs=window.log={calls:0,selected:[],sync:[],resumes:[],alerts:[],visible:false}
  const lookup=name.startsWith('list-')
  window.activity.getState().setVisible(false)
  window.store.setState({activeId:null,showNewSession:false})
  window.mountSidebar(id)
  await tick()
  const notice=()=>document.querySelector('.sidebar-scroll [role="status"]')?.textContent||''
  const observer=new MutationObserver(()=>{const text=notice();if(text&&!logs.alerts.includes(text))logs.alerts.push(text)})
  observer.observe(document.body,{childList:true,subtree:true,characterData:true})
  window.agentDesk.listSessions=async()=>{
    logs.calls++
    if(lookup&&logs.calls===1)return latch.promise
    if(name==='list-same'||name==='retry'||name==='resume-same'||(name==='resume-fail'&&logs.calls===1))return []
    if(name==='sdk-swap'&&logs.calls===1)return [{...live[0],id:'X'}]
    if(name==='sdk-ambiguous')return [{...live[0],id:'X'},{...live[0],id:'Y'}]
    if(name==='closed')return [{...live[0],status:'closed'}]
    return live
  }
  window.sync=async id=>{
    logs.sync.push(id)
    if((name.startsWith('sync-')||name==='sdk-swap')&&logs.sync.length===1)return latch.promise
    return true
  }
  window.resume=async entry=>{
    logs.resumes.push(entry.id)
    if(name==='retry'&&logs.resumes.length===1)throw Error('try again')
    if(name==='resume-same'||name==='resume-fail')return latch.promise
  }
  const click=id=>{
    const selector=id.startsWith('.')?id:'[data-session-id="'+id+'"] .session-card-open'
    const el=document.querySelector(selector)
    if(!el)throw Error('missing button: '+selector)
    el.click()
  }
  click('A')
  if(name.endsWith('-same'))click('A')
  await tick()
  if(name==='retry'){click('A');await tick()}
  if(name==='list-active')click('C')
  if(name==='list-new')click('.sidebar-new')
  if(name==='list-activity')click('.sidebar-nav-item[data-sidebar-action="activity"]')
  if(name==='list-unmount')window.mountSidebar(id+100)
  if(['list-switch','list-late-fail','list-aba','sync-swap','sync-false','sdk-swap','resume-fail'].includes(name))click('B')
  if(name==='list-aba')click('A')
  await tick()
  if(name==='list-late-fail'||name==='resume-fail')latch.reject(Error('stale error'))
  else latch.resolve(lookup?name==='list-same'?[]:live:name!=='sync-false')
  await tick()
  observer.disconnect()
  logs.visible=window.activity.getState().visible
  logs.newSession=window.store.getState().showNewSession
  logs.status=notice()
  return logs
}
async function runSidebar(record) {
  const built=await harness()
  const puppeteer=local('puppeteer-core')
  const executablePath=process.env.CHROME_PATH||path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe')
  const browser=await puppeteer.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try{
    const page=await browser.newPage()
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    page.on('console',m=>{if(['error','warning'].includes(m.type()))errors.push(m.text())})
    await page.setViewport({width:1024,height:620})
    await page.setContent('<!doctype html><html data-theme="light"><body><div id="root"></div></body></html>')
    const asset=suffix=>built.outputFiles.find(f=>f.path.endsWith(suffix)).text
    await page.addStyleTag({content:asset('.css')})
    await page.addScriptTag({content:asset('.js')})
    await page.waitForSelector('[data-session-id="A"] .session-card-open')
    let i=0
    const test=async (name,label,expected,project)=>{
      const result=await page.evaluate(scenario,{name,id:++i})
      record(label,expected,project(result),result)
    }
    await test('list-same','same-history-double-open',1,r=>r.resumes.length)
    await test('list-switch','A-then-B-owner','B',r=>r.selected.at(-1))
    await test('list-late-fail','late-error-after-switch',0,r=>r.alerts.length)
    await test('sync-swap','superseded-live-sync',['B'],r=>r.selected)
    await test('sync-false','superseded-missing-sync-no-resume',[['B'],[]],r=>[r.selected,r.resumes])
    await test('sdk-swap','superseded-sdk-sync',['B'],r=>r.selected)
    await test('sync-same','same-history-during-sync',[1,['A']],r=>[r.calls,r.selected])
    await test('resume-same','same-history-during-resume',[1,['A']],r=>[r.calls,r.resumes])
    await test('resume-fail','superseded-resume-error',[['B'],0],r=>[r.selected,r.alerts.length])
    await test('list-active','active-session-wins',['C'],r=>r.selected)
    await test('list-new','new-task-wins',[true,[]],r=>[r.newSession,r.selected])
    await test('list-activity','activity-wins',[true,[]],r=>[r.visible,r.selected])
    await test('list-unmount','unmounted-owner-does-not-commit',[[],[]],r=>[r.selected,r.resumes])
    await test('list-aba','A-B-A-new-A-wins',['A'],r=>r.selected)
    await test('retry','current-failure-shown-retry-clears',[1,2,''],r=>[r.alerts.length,r.resumes.length,r.status])
    await test('closed','closed-live-falls-back',[[],['A']],r=>[r.selected,r.resumes])
    await test('sdk-ambiguous','ambiguous-sdk-safe',[1,[],[]],r=>[r.alerts.length,r.selected,r.resumes])
    record('renderer-errors',[],errors)
  }finally{await browser.close()}
}
module.exports={runSidebar}
if(require.main===module){
 const checks=[]
 runSidebar((id,expected,actual,detail)=>checks.push({id,expected,actual,matched:JSON.stringify(expected)===JSON.stringify(actual),detail}))
 .then(()=>{const mismatches=checks.filter(c=>!c.matched).length;console.log(JSON.stringify({scope:'React Sidebar with mocked store and timed IPC in headless Chrome',total:checks.length,mismatches,checks},null,2));if(mismatches)process.exitCode=1})
 .catch(error=>{console.error(error);process.exitCode=2})
}
