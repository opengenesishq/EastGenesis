// Headless Chromium AX timing on the shipped local exercise. A recording
// adapter supplies only the two test controls to the real picker. No Windows
// UIA, actual window discovery, pixels, keyboard, mouse, models or endpoints.
import assert from 'node:assert/strict'
import { channel } from 'node:diagnostics_channel'
import { createHash } from 'node:crypto'
import { mkdirSync,mkdtempSync,readFileSync,realpathSync,writeFileSync } from 'node:fs'
import { basename,join,relative } from 'node:path'
import { setPriority,constants } from 'node:os'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { closeRendererFixture } from './fixtures/desktop-renderer-lifecycle.mjs'
import { loadDesktopWindows } from './fixtures/r404-desktop-transport.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const archive=join(root,'handoff/eastgenesis-r4-20261230/desktop')
const hash=value=>createHash('sha256').update(value).digest('hex')
const fixture=readFileSync(join(archive,'上手','双开关练习.html'))
const historical=JSON.parse(readFileSync(join(archive,'r403/cold-review.json'),'utf8'))
assert.equal(hash(fixture),'886b7a44afd2b2011b3ca5bff2900b685a31bda16c75ce730650b856a7a3cbcd')
assert.equal(hash(readFileSync(join(archive,'check-first-read.py'))),historical.strictCheck)
assert.deepEqual([historical.firstReadWithoutRefresh,historical.reopenedWithoutRefresh,historical.trials,
  historical.strictExit],[0,3,3,1])

const executablePath=realpathSync(process.env.EG_CHROME||'')
assert.match(basename(executablePath),/^chrome-headless-shell(?:\.exe)?$/i)
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(root,'tmp/r404')
mkdirSync(base,{recursive:true})
const out=mkdtempSync(join(base,'desktop-discovery-'))
function environment(dir){
  const home=join(dir,'home'),tmp=join(dir,'tmp')
  mkdirSync(home)
  mkdirSync(tmp)
  return {HOME:home,USERPROFILE:home,LOCALAPPDATA:home,APPDATA:home,TMP:tmp,TEMP:tmp,TMPDIR:tmp,
    ELECTRON_OVERRIDE_DIST_PATH:tmp,GOMAXPROCS:'1'}
}
Object.assign(process.env,environment(out))
const {default:puppeteer}=await import('puppeteer-core')
const {createWindow,revoke,DesktopBridgeError}=loadDesktopWindows()
const diagnostics=channel('eastgenesis.desktop-assist.chrome-preview')
const report={scope:'Chromium AX and a recording bridge. Not Chrome UIA acceptance.',exercise:hash(fixture),
  historical:{first:0,reopened:3,trials:3,exit:1},runs:[],checks:[]}
const title='双开关练习 · EastGenesis',names=['Offline copy','Show grid']
const viewport={width:760,height:725,deviceScaleFactor:1}
const key=data=>hash(JSON.stringify(data)).toUpperCase()
const expected=view=>view?.controls?.length===2&&view.controls.every((item,index)=>
  item.label===names[index] && item.role==='CheckBox' && item.actions.join()==='toggle' &&
  item.state===['Off','On'][index] && !view.preview)
const fail=reason=>{throw new DesktopBridgeError(reason)}

async function trial(index){
  const folder=join(out,'trial-'+index)
  mkdirSync(folder)
  const file=join(folder,'exercise.html')
  writeFileSync(file,fixture,{flag:'wx'})
  const url=pathToFileURL(file).href
  const run={index,times:{},network:0,errors:0,samples:[],traces:[]}
  report.runs.push(run)
  const check=(name,ok)=>report.checks.push({index,name,ok:Boolean(ok)})
  const start=performance.now(),now=()=>Math.round(performance.now()-start)
  const browser=await puppeteer.launch({executablePath,headless:true,pipe:true,defaultViewport:viewport,
    env:{...process.env,...environment(folder)},userDataDir:join(folder,'profile'),
    args:['--disable-gpu','--disable-background-networking','--disable-breakpad','--disable-component-update',
      '--disable-sync','--no-first-run','--disable-default-apps','--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND','--disable-features=MediaRouter,OptimizationGuideModelDownloading,Translate,AutofillServerCommunication']})
  run.times.launch=now()
  const collect=trace=>run.traces.push(trace)
  diagnostics.subscribe(collect)
  let page
  try {
    const child=browser.process()
    assert(child&&child.pid>0&&child.spawnfile===executablePath)
    setPriority(child.pid,constants.priority.PRIORITY_BELOW_NORMAL)
    run.version=await browser.version()
    ;[page]=await browser.pages()
    assert(page&&page.url()==='about:blank')
    await page.setOfflineMode(true)
    await page.setRequestInterception(true)
    page.on('request',request=>{
      if(request.url()===url||request.url()==='about:blank')void request.continue()
      else {run.network++;void request.abort()}
    })
    page.on('pageerror',()=>run.errors++)
    const client=await page.createCDPSession()
    await page.goto(url,{waitUntil:'load',timeout:15000})
    run.times.load=now()
    await page.waitForSelector('#copy',{timeout:15000})
    check('exercise loaded and known title available',page.url()===url&&await page.title()===title)
    run.times.title=now()
    // Match the original exercise's post-title wait. No AX query, accessibility
    // force flag, browser focus operation or assisted window read before this.
    await delay(1000)
    const f=createWindow('chrome')
    Object.assign(f.native,{pid:child.pid,title,stamp:key([child.pid,title])})
    let last
    async function document(){
      const {frameTree}=await client.send('Page.getFrameTree')
      return frameTree.frame.loaderId
    }
    f.read=async(target,image)=>{
      if(target.pid!==child.pid||target.title!==title||target.stamp!==f.native.stamp||
          page.url()!==url||await page.title()!==title)fail('target')
      const loader=await document()
      const began=now()
      const {nodes}=await client.send('Accessibility.getFullAXTree')
      const finished=now()
      const roots=nodes.filter(n=>!n.ignored&&n.role?.value==='RootWebArea')
      const boxes=nodes.filter(n=>!n.ignored&&n.role?.value==='checkbox')
      run.samples.push({began,finished,rootCount:roots.length,checkedControls:boxes.length,imageRequested:image})
      if(roots.length===0)fail('browser-pending')
      if(roots.length!==1)fail('unsupported')
      const layout=await page.$$eval('#copy,#grid',els=>els.map(el=>{
        const {left,top,width,height}=el.getBoundingClientRect()
        return {x:Math.round(left),y:Math.round(top),width:Math.round(width),height:Math.round(height)}
      }))
      const controls=boxes.map((n,i)=>{
        const label=n.name?.value,element=n.backendDOMNodeId
        const value=String(n.properties?.find(p=>p.name==='checked')?.value?.value)
        if(label!==names[i]||!Number.isInteger(element)||!['true','false'].includes(value)||!layout[i])fail('unsupported')
        const scope=key([element,'CheckBox',label,'toggle'])
        const state=value==='true'?'On':'Off'
        return {...layout[i],label,role:'CheckBox',actions:['toggle'],state,scope,key:key([scope,layout[i],state])}
      })
      if(await document()!==loader||page.url()!==url||await page.title()!==title)fail('changed')
      // Use AX control IDs as a proxy, not the frame loader ID. Track the
      // loader independently to check whether a new document was observed.
      const version=key([target.stamp,viewport,controls.map(c=>c.key)])
      last={loader,version}
      return {x:0,y:0,width:viewport.width,height:viewport.height,version,controls,truncated:false}
    }
    const select=async()=>{
      const [target]=await f.ipc('list')
      assert.equal(target.title,title)
      return target
    }
    const first=await select()
    run.times.listed=now()
    check('discovery did not read the control tree',!run.samples.length&&f.reads.length===0)
    const opened=await f.ipc('observe',first.key)
    run.times.firstProjection=now()
    check('first projection contains the two reviewed controls',expected(opened))
    check('first AX query already had both controls',run.samples.length===1&&run.samples[0].checkedControls===2)
    const prior=last
    await f.ipc('release',first.key)
    const second=await select()
    const before=f.reads.length
    await assert.rejects(f.ipc('observe',first.key))
    check('fresh selection invalidates old key before the adapter',second.key!==first.key&&f.reads.length===before)
    const reopened=await f.ipc('observe',second.key)
    run.times.secondProjection=now()
    check('fresh selection returns new review identity',expected(reopened)&&reopened.revision!==opened.revision)
    check('untouched document keeps the same AX controls',prior.loader===last.loader&&prior.version===last.version)
    const old=last
    await page.reload({waitUntil:'load',timeout:15000})
    const stale={target:second.key,revision:reopened.revision,pollId:'after-reload'}
    const fresh=await f.ipc('poll',stale)
    check('same-title reload changed the frame loader',old.loader!==last.loader&&await page.title()===title)
    check('reload exposed different control identities',old.version!==last.version)
    check('new snapshot invalidates the old revision',expected(fresh)&&fresh.revision!==reopened.revision)
    const afterReload=f.reads.length
    const [oldAttempt]=await Promise.allSettled([f.ipc('poll',{...stale,pollId:'old-revision'})])
    check('stale revision refused before another read',oldAttempt.status==='rejected'&&/画面已过期/.test(oldAttempt.reason.message)&&
      f.reads.length===afterReload)
    await f.ipc('release',second.key)
    const third=await select()
    const beforeChange=run.samples.length
    await page.goto('about:blank',{waitUntil:'load',timeout:15000})
    await assert.rejects(f.ipc('observe',third.key),{code:'target'})
    check('changed title stops before AX lookup, without retry',run.samples.length===beforeChange&&
      run.traces.at(-1)?.outcome==='target'&&run.traces.at(-1)?.reads.length===1)
    check('no native input or model queue',!f.writes&&!f.sent&&!f.meta)
    check('no unexpected network or renderer errors',!run.network&&!run.errors)
    assert(!JSON.stringify(run.traces).includes(title))
    await client.detach()
  } finally {
    revoke()
    diagnostics.unsubscribe(collect)
    run.shutdown=await closeRendererFixture(browser,page,executablePath,20000)
    assert(run.shutdown.ok&&run.shutdown.owned&&!run.shutdown.forced&&run.shutdown.exitCode===0)
  }
}
console.log('Evidence',relative(root,out))
try {
  for(let i=1;i<=3;i++)await trial(i)
  const failed=report.checks.filter(r=>!r.ok)
  console.log(JSON.stringify({passed:report.checks.length-failed.length,total:report.checks.length,
    trials:report.runs.length,network:report.runs.reduce((sum,r)=>sum+r.network,0),
    rendererErrors:report.runs.reduce((sum,r)=>sum+r.errors,0),shutdown:'normal',failed}))
  if(failed.length)process.exitCode=1
} catch(error) {
  report.incomplete=true
  throw error
} finally {writeFileSync(join(out,'result.json'),JSON.stringify(report,null,2),{flag:'wx'})}
