'use strict'
// From project root: node path/to/extra-check.cjs [new output folder]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{setTimeout:delay}=require('node:timers/promises')
const local=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const esbuild=local('esbuild'),puppeteer=local('puppeteer-core')
const dst=path.resolve(process.argv[2]||path.join(__dirname,'test-'+Date.now()))
fs.mkdirSync(dst)
const temp=fs.mkdtempSync(path.join(__dirname,'local-'))
Object.assign(process.env,{TEMP:temp,TMP:temp,PUPPETEER_TMP_DIR:temp})
const report={scope:'Headless Chrome, real React renderer with synthetic tasks, simulated read-only agentDesk and local draft callback. No execution or grants.',checks:[],states:[],screens:[],errors:[],blocked:[],warnings:[],hashes:{}}
const save=()=>fs.writeFileSync(path.join(dst,'result.json'),JSON.stringify(report,null,2)+'\n')
function check(name,ok,extra){report.checks.push({name,ok:!!ok,extra});save()}
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const source=path.join(__dirname,'extra-fixture.tsx')
const main=async()=>{
 const bundle=await esbuild.build({stdin:{contents:fs.readFileSync(source,'utf8'),loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,metafile:true,outfile:path.join(temp,'plan.js'),platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},loader:{'.png':'empty','.svg':'empty','.woff2':'empty'}})
 for(const name of Object.keys(bundle.metafile.inputs).filter(n=>n.startsWith('src/renderer/src/')&&(/(TaskPlan|TaskRequirement|GoalContinuation|GoalBar|Recovery|Budget|AssistantStart|RoutingMessage|TaskExecution|GoalObjective|design-system\/|styles\.css|store\.ts|i18n\.ts)/.test(n)))){
    report.hashes[name]=hash(name)
 }
 report.hashes['extra-fixture.tsx']=hash(source)
 report.hashes['extra-check.cjs']=hash(__filename)
 const browser=await puppeteer.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,protocolTimeout:12000,userDataDir:path.join(temp,'profile'),args:['--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  report.browser=await browser.version()
  const page=await browser.newPage()
  page.setDefaultTimeout(2500)
  page.on('pageerror',e=>report.errors.push(e.message))
  page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type()))report.warnings.push(msg.text().slice(0,260))})
  await page.setOfflineMode(true)
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{});else{report.blocked.push(r.resourceType());r.abort().catch(()=>{})}})
  await page.setContent('<!doctype html><html lang="zh-CN"><meta charset=utf-8><body><div id=root style="height:100vh"></div></body></html>')
  await page.evaluate(()=>{const storage={getItem:()=>null,setItem(){},removeItem(){}};for(const id of ['localStorage','sessionStorage'])Object.defineProperty(window,id,{value:storage})})
  await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text})
  await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text})
  const mount=async(mode,width=360,language='zh',theme='light',height=640)=>{
    await page.setViewport({width,height})
    await page.evaluate(x=>window.mount(x),{mode,language,theme})
    await page.waitForSelector('main[data-case="'+mode+'"]')
    await delay(150)
  }
  const take=async(label,png=true)=>{
    const row=await page.evaluate(()=>{
      const app=document.querySelector('main'),work=app.querySelector('.task-plan-workbench')
      const on=el=>el.getClientRects().length&&el.checkVisibility()
      const controls=[...app.querySelectorAll('input,textarea,select,button')].filter(on)
      const buttons=controls.filter(el=>el.tagName==='BUTTON')
      return {width:innerWidth,rootOverflow:app.scrollWidth-app.clientWidth,planOverflow:work?work.scrollWidth-work.clientWidth:null,
        failures:[...app.querySelectorAll('.task-plan-body,.task-plan-step,.task-plan-actions,.task-plan-grid,.task-requirement-summary,.goal-continuation-panel,.task-goal-bar')].filter(on).filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth-el.clientWidth]),
        unconverted:controls.filter(el=>!/^eg-/.test(el.className)).map(el=>el.outerHTML.slice(0,80)),
        steps:app.querySelectorAll('.task-plan-step').length,buttons:buttons.map(b=>({name:b.innerText||b.getAttribute('aria-label'),disabled:b.disabled,clipped:b.scrollWidth>b.clientWidth+1||!![...b.querySelectorAll('.eg-btn__label')].find(e=>e.scrollWidth>e.clientWidth+1)})),alerts:[...app.querySelectorAll('[role=alert]')].map(el=>el.innerText)}
    })
    report.states.push({label,...row})
    if(png){const file=label+'.png';await page.screenshot({path:path.join(dst,file)});report.screens.push(file)}
    save()
    return row
  }
  const click=async sel=>{await page.click(sel);await delay(100)}
  const reveal=async sel=>{await page.$eval(sel,e=>e.scrollIntoView({block:'center'}));await delay(60)}
  const valid=r=>r.rootOverflow<=1&&(r.planOverflow??0)<=1&&!r.failures.length&&!r.unconverted.length&&!r.buttons.some(b=>b.clipped)
  await mount('revision',360)
  check('Requirement editor is focused with a disabled submit on an empty revision',await page.evaluate(()=>document.activeElement.hasAttribute('data-task-requirement-revision')&&document.querySelector('[data-task-requirement-revision-confirm]')?.disabled))
  await page.type('[data-task-requirement-revision-text]','页数改为八页。')
  let r=await take('requirement-360')
  check('A local change shows the old and new requirements while keeping the original approval flow',await page.evaluate(()=>document.querySelectorAll('[data-task-requirement-comparison]').length===2&&!document.querySelector('[data-task-requirement-revision-confirm]').disabled))
  check('Requirement editor fits a 360px window',valid(r))
  await click('.task-requirement-revision header button')
  check('The close callback fires once',await page.evaluate(()=>window.fixtureEvents.filter(e=>e.name==='closed').length===1))
  await mount('goal',360,'en','dark')
  await click('.goal-continuation-panel > summary')
  await click('[data-goal-mode-edit]')
  check('Unchanged objective cannot be submitted',await page.$eval('[data-goal-objective-save]',e=>e.disabled))
  await page.type('[data-goal-objective-text]',' revision')
  await reveal('[data-goal-objective-save]')
  r=await take('objective-360-en')
  check('Changed objective enables local save affordance only',await page.$eval('[data-goal-objective-save]',b=>!b.disabled&&b.classList.contains('eg-btn')))
  check('Goal controls wrap at 360px in English',valid(r))
  await mount('execution',360)
  r=await take('execution-360')
  check('Progress starts selected and raw records start inactive',await page.evaluate(()=>[...document.querySelectorAll('nav button')].map(b=>b.getAttribute('aria-pressed')).join(',')==='true,false')&&valid(r))
  await click('nav button:last-child')
  r=await take('records-360')
  check('Raw records can be selected from the task controls',await page.evaluate(()=>[...document.querySelectorAll('nav button')].map(b=>b.getAttribute('aria-pressed')).join(',')==='false,true'))
  await click('nav button:first-child')
  await mount('unresolved',600)
  r=await take('unresolved-600')
  check('Request recovery and deletion remain disabled while the model result is pending',await page.evaluate(()=>document.querySelectorAll('.task-recovery-actions button').length===2&&[...document.querySelectorAll('.task-recovery-actions button')].every(b=>b.disabled)))
  check('Retry and original receipt controls share the design system',await page.evaluate(()=>document.querySelectorAll('[data-personal-task-recovery] button.eg-btn').length===2))
  await click('[data-personal-task-recovery] > button')
  check('Manual status check only looks up the existing submission',await page.evaluate(()=>window.fixtureEvents.filter(e=>e.name==='query').length===2&&window.fixtureEvents.filter(e=>e.name==='query').every(e=>e.id==='mock-replay')))
  await click('.routing-recovery-action')
  check('Provider failure invokes only the original settings callback',await page.evaluate(()=>JSON.stringify(window.fixtureEvents.find(e=>e.name==='settings')?.args)===JSON.stringify([true,'providers','provider-recovery-exhausted'])))
  check('Recovery panel fits 600px',valid(r))
  report.unexpected=await page.evaluate(()=>window.unexpected)
  check('No unexpected bridge calls, execution or network',!report.unexpected.length&&!report.blocked.length)
  check('No renderer errors or warnings',!report.errors.length&&!report.warnings.length)
 }finally{save();await browser.close()}
}
main().catch(e=>report.errors.push(e.stack)).finally(()=>{
 report.failed=report.checks.filter(c=>!c.ok)
 report.passed=report.checks.filter(c=>c.ok).length
 save()
 console.log(JSON.stringify({tests:report.checks.length,passed:report.passed,failed:report.failed,errors:report.errors,warnings:report.warnings,unexpected:report.unexpected},null,2))
 if(report.errors.length||report.warnings.length||report.failed.length)process.exitCode=1
})
