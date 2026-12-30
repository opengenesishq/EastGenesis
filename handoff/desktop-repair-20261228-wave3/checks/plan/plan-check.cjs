'use strict'
// From project root: node path/to/plan-check.cjs [new output folder]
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
const source=path.join(__dirname,'plan-fixture.tsx')
const main=async()=>{
 const bundle=await esbuild.build({stdin:{contents:fs.readFileSync(source,'utf8'),loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,metafile:true,outfile:path.join(temp,'plan.js'),platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},loader:{'.png':'empty','.svg':'empty','.woff2':'empty'}})
 for(const name of Object.keys(bundle.metafile.inputs).filter(n=>n.startsWith('src/renderer/src/')&&(/(TaskPlan|TaskRequirement|GoalContinuation|GoalBar|Recovery|Budget|AssistantStart|design-system\/|styles\.css|store\.ts|i18n\.ts)/.test(n)))){
    report.hashes[name]=hash(name)
 }
 report.hashes['plan-fixture.tsx']=hash(source)
 report.hashes['plan-check.cjs']=hash(__filename)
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
  await mount('empty')
  let r=await take('new-plan')
  check('New plan offers a save action without pretend approval',!!(await page.$('[data-task-plan-save]'))&&!await page.$('[data-task-plan-approve-execute]')&&r.steps===1)
  check('The single step cannot be removed',await page.$eval('.task-plan-remove-step',b=>b.disabled))
  await click('.task-plan-add-step')
  check('Adding a step produces two independent rows',(await page.$$('.task-plan-step')).length===2)
  await page.type('[data-task-plan-step-title="1"]','Mock review')
  await click('.task-plan-step:nth-of-type(3) summary')
  await page.type('[data-task-plan-step-role="1"]','  owner  ')
  await page.keyboard.press('Tab')
  check('Optional role preserves trim and the authorization disclaimer',await page.$eval('[data-task-plan-step-role="1"]',el=>el.value==='owner'&&el.closest('details').textContent.includes('不会授予工具')))
  await reveal('[data-task-plan-step-role="1"]')
  await take('optional-role')
  await mount('editor')
  await reveal('[data-task-plan-step-id="0"]')
  r=await take('editor-360')
  check('Step risk, egress and cost stay visible; other details collapsed',await page.evaluate(()=>[...document.querySelectorAll('.task-plan-step')].every(e=>!e.querySelector('details').open&&e.querySelector('select').checkVisibility()&&e.querySelector('input[type=number]').checkVisibility()&&e.querySelector('textarea').checkVisibility())))
  check('The editor uses only EG controls without horizontal overflow at 360',valid(r))
  check('Multiple dependencies are visually separated in the input',await page.$eval('.task-plan-step:nth-of-type(4) [data-dependencies-valid]',e=>e.value==='step-1, step-2'&&e.getAttribute('data-dependencies-valid')==='true'))
  await page.select('.task-plan-step select','critical')
  await page.type('[data-task-plan-change-reason]','offline')
  await reveal('[data-task-plan-approve-execute]')
  await take('saved-actions-360')
  await click('[data-task-plan-save]')
  const events=await page.evaluate(()=>window.fixtureEvents)
  const draft=events[0]?.draft
  check('Local draft callback retained version fields, dependencies, risk and amounts',events.length===1&&events[0].session==='S'&&draft.steps[0].riskLevel==='critical'&&draft.steps[0].executionRole==='reader'&&draft.steps[0].acceptanceSpec[0].criterion==='内容齐全'&&draft.steps[1].estimatedCostUsd===0&&draft.steps[2].dependsOn.length===2&&draft.changeReason==='offline')
  for(const [width,language,theme] of [[360,'en','dark'],[600,'zh','dark'],[1024,'en','light'],[1320,'zh','dark']]){
    await mount('editor',width,language,theme,width<700?600:830)
    await reveal('[data-task-plan-step-title="0"]')
    r=await take('plan-'+width+'-'+language)
    check('Editor fits '+width+' '+language,valid(r))
  }
  await mount('compact')
  r=await take('review-360')
  check('Compact review retains risk, cost, acceptance and egress',await page.$eval('[data-task-plan-review]',el=>['风险','成本','禁止对外发送','验收'].every(x=>el.innerText.includes(x)))&&valid(r))
  await click('[data-task-plan-edit]')
  check('Adjust opens the correct version and title',await page.$eval('[data-task-plan-step-title="0"]',e=>e.value==='核对输入'))
  await click('.task-plan-summary .task-plan-toggle')
  check('Collapse removes the editor and exposes aria state',!await page.$('[data-task-plan-objective]')&&await page.$eval('.task-plan-summary .task-plan-toggle',e=>e.getAttribute('aria-expanded')==='false'))
  await mount('approved')
  check('Approved review offers revoke and retains the execute control',!!await page.$('[data-task-plan-revoke]')&&!!await page.$('[data-task-plan-approve-execute]'))
  for(const mode of ['running','busy','readonly']){
    await mount(mode)
    if(mode==='readonly')await click('.task-plan-summary .task-plan-toggle')
    check(mode+' blocks edit, save and approval',await page.evaluate(()=>['[data-task-plan-objective]','[data-task-plan-save]','[data-task-plan-approve]','[data-task-plan-approve-execute]','.task-plan-add-step'].every(sel=>document.querySelector(sel)?.disabled)))
  }
  await mount('goal',360,'zh','dark')
  await click('.goal-continuation-panel > summary')
  r=await take('goal-360')
  check('Goal summary keeps its direct children and two typed numeric fields',await page.evaluate(()=>document.querySelector('.task-goal-summary > strong')&&document.querySelector('.task-goal-summary > span')&&document.querySelectorAll('.goal-continuation-fields input.eg-input-native[type=number]').length===2))
  check('Goal controls fit at 360',valid(r))
  await click('[data-goal-mode-clear]')
  check('Clearing first presents an explicit confirmation',!!await page.$('[data-goal-mode-clear-confirm]'))
  await click('.goal-mode-clear-confirm button:last-child')
  check('Cancel leaves the goal settings intact',!await page.$('[data-goal-mode-clear-confirm]')&&!!await page.$('[data-goal-mode-clear]'))
  await mount('recovery',600)
  r=await take('recovery-600')
  check('Model retry is disabled without a snapshot and disabled reconciliation remains inert',await page.evaluate(()=>document.querySelector('.model-attempt-recovery-panel button')?.disabled&&document.querySelector('[data-task-effect-recovery] textarea')?.disabled&&[...document.querySelectorAll('.task-recovery-effect-actions button')].every(b=>b.disabled)))
  await click('[data-assistant-start-action="choose-workspace"]')
  check('Only the explicit local workspace callback fires once',await page.evaluate(()=>window.fixtureEvents.filter(e=>e.name==='choose').length===1))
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
