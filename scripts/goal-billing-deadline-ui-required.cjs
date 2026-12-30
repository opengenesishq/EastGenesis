/* node scripts/goal-billing-deadline-ui-required.cjs [evidence-directory]
 * Exercise both real React inputs with synthetic goal data, clock and IPC. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const out = process.argv[2] && path.resolve(process.argv[2])
const checks = [], screenshots = [], issues = []
const fixture = `
import { createRoot } from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/workbench/task-execution-panel.css'
import './src/renderer/src/components/studio/project-goals.css'
import ProjectGoalForm from './src/renderer/src/components/studio/ProjectGoalForm'
import GoalContinuationPanel from './src/renderer/src/components/workbench/GoalContinuationPanel'
import { useStore } from './src/renderer/src/store'
const host = document.getElementById('root')
const app = createRoot(host)
const meta = {id:'session', workspaceId:'project', workItemId:'item', goalId:'goal', createdAt:1,
  cwd:'fixture', status:'idle', taskStrategy:'execute'}
const goal = {id:'goal', projectId:'project', title:'读书会报名核对', objective:'核对报名人数与可用座位。',
  riskLevel:'low', revision:1, constraints:[], acceptance:[], status:'planned', dueAt:Date.parse('2026-12-31T18:00:33+08:00'),
  budget:{amount:6, currency:'USD', maxConcurrentRuns:2, billingDeadlineAt:Date.parse('2026-12-30T16:30:43.500+08:00')}}
let routine
window.result = { saves:[], writes:[], creates:0, runs:0 }
Date.now = () => Date.parse('2026-12-29T12:00:00+08:00')
window.agentDesk = {
  getProjectGoal: async () => structuredClone(goal),
  listRoutines: async () => routine ? [routine] : [],
  listRoutineRuns: async () => [],
  onSessionEvent: () => () => {},
  getTaskBudget: async () => ({schemaVersion:1, sessionId:meta.id, source:'request_budget_ledger', observedAt:Date.now(),
    goal:{id:goal.id, projectId:goal.projectId, title:goal.title}, workItemId:meta.workItemId,
    state:'ready', startState:'pending', billingDeadlineAt:goal.budget.billingDeadlineAt,
    billingDeadlineState:goal.budget.billingDeadlineAt ? 'active' : 'unset',
    recordedSpentUsd:0, reservedCount:0, unpricedReservedCount:0, uncertainCount:0, missingUsageRunCount:0,
    reservedUsd:0, remainingState:goal.budget.amount ? 'available' : 'unlimited',
    remainingUsd:goal.budget.amount || undefined, limitUsd:goal.budget.amount || undefined}),
  updateProjectGoal:async(id,patch,options)=>{
    if (id !== goal.id || options.expectedRevision !== goal.revision) throw new Error('Stale revision')
    window.result.writes.push({patch,options})
    goal.budget = patch.budget
    goal.revision++
    return structuredClone(goal)
  },
  createRoutine:async input=>{
    window.result.creates++
    routine = {...input,id:'r', executionTarget:{...input.executionTarget,sessionCreatedAt:1,cwd:'fixture',goalId:'goal',workItemId:'item',workspaceId:'project'}}
    return routine
  },
  runRoutineNow:async()=>{window.result.runs++; return {routineId:'r',sessionId:meta.id, status:'queued', heartbeat:{target:{sessionId:meta.id}}}}
}
window.mount=(surface,width,language='zh',theme='light')=>{
  host.className = surface==='project' ? 'project-goals' : 'task-execution-panel'
  host.style.width=width+'px'
  document.documentElement.dataset.theme=theme
  useStore.setState(state=>({activeId:meta.id, sessions:{[meta.id]:{meta}},settings:{...state.settings,language}}))
  app.render(surface==='project'?<ProjectGoalForm goal={goal} zh={language==='zh'} busy={false} close={()=>{}}
    save={values=>window.result.saves.push(values)} />:<GoalContinuationPanel meta={meta} />)
}
window.externalEdit=()=>{
  goal.budget.amount=3
  goal.revision++
  window.dispatchEvent(new Event('focus'))
}
`
async function run() {
  const { outputFiles } = await require('esbuild').build({
    absWorkingDir:root, bundle:true, write:false, jsx:'automatic', platform:'browser', outfile:'fixture.js',
    stdin:{ resolveDir:root, loader:'tsx', contents:fixture }, define:{ 'process.env.NODE_ENV':'"production"','import.meta.env':'{}' },
    loader:{ '.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl' }
  })
  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && fs.existsSync(file))
  assert.ok(executablePath, 'Set CHROME_PATH to a Chromium executable')
  const browser = await require('puppeteer-core').launch({ headless:true, executablePath,
    args:['--disable-default-apps','--disable-sync','--disable-background-networking','--no-first-run'] })
  if (out) fs.mkdirSync(out,{ recursive:true })
  const pass = name => { checks.push(name); console.log('PASS', name) }
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    await page.emulateTimezone('Asia/Shanghai')
    await page.setViewport({width:1000, height:1450})
    await page.setRequestInterception(true)
    page.on('request', req=>{ if (/^(about|blob|data):/.test(req.url())) void req.continue()
      else { issues.push('Unexpected request'); void req.abort() } })
    page.on('pageerror', error => issues.push(String(error)))
    page.on('console', msg=>{ if(['warning','error'].includes(msg.type())) issues.push(msg.text()) })
    await page.setContent('<!doctype html><meta charset="utf-8"><style>body{display:block!important}#root{height:auto!important;max-height:none!important;background:var(--eg-bg-raised)}</style><div id="root"></div>')
    for (const file of outputFiles) if (file.path.endsWith('.css')) await page.addStyleTag({content:file.text})
    await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text})
    const settle = () => page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1)))))
    const mount = async (...args) => { await page.evaluate(values=>window.mount(...values), args); await settle() }
    const capture = async name => {
      if (!out) return
      await (await page.$('#root')).screenshot({ path:path.join(out,name+'.png') })
      screenshots.push(name+'.png')
    }
    const edit = (selector,value) => page.$eval(selector,(el,v)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v)
      el.dispatchEvent(new Event('input',{bubbles:true}))
      el.dispatchEvent(new Event('change',{bubbles:true}))
    },value)
    const value = sel => page.$eval(sel, el=>el.value)
    const result = () => page.evaluate(()=>window.result)
    const submit = 'form button[type=submit]'
    const date = '[data-goal-field=budget-deadline]'
    const local = '[data-goal-mode-deadline]'
    const enable = '[data-goal-mode-enable]'
    const amount = '.goal-continuation-fields input[type=number][min="0"]'
    await mount('project',420)
    await page.click('[data-goal-contract-options] summary')
    await page.waitForSelector(date,{visible:true})
    assert.equal(await value(date),'2026-12-30T16:30')
    assert.equal(await value('[name=due]'),'2026-12-31')
    assert.ok(await page.$eval(date,el=>el.labels?.length===1 && el.hasAttribute('aria-describedby')))
    assert.match(await page.$eval('#root',el=>el.innerText),/留空或填 0 表示不设目标金额上限/)
    await page.click(submit)
    await page.waitForFunction(()=>window.result.saves.length===1)
    const initial = (await result()).saves[0].contract
    assert.equal(initial.budget.billingDeadlineAt, Date.parse('2026-12-30T16:30:43.500+08:00'))
    assert.equal(initial.dueAt,Date.parse('2026-12-31T18:00:33+08:00'))
    pass('Project form shows the local cutoff separately and preserves unedited seconds and delivery date')
    await edit(date,'2026-12-30T17:15')
    await page.click(submit)
    await page.waitForFunction(()=>window.result.saves.length===2)
    assert.equal((await result()).saves[1].contract.budget.billingDeadlineAt,Date.parse('2026-12-30T17:15+08:00'))
    await capture('project')
    await edit(date,'')
    await page.click(submit)
    await page.waitForFunction(()=>window.result.saves.length===3)
    const cleared = (await result()).saves[2].contract
    assert.equal(cleared.budget.billingDeadlineAt,undefined)
    assert.equal(cleared.budget.maxConcurrentRuns,2)
    assert.equal(cleared.dueAt,initial.dueAt)
    pass('Changing and clearing the project deadline preserves concurrent limits and the original due date')
    await mount('panel',340)
    await page.click('[data-goal-mode-summary]')
    await page.waitForSelector(local+':enabled',{visible:true})
    assert.equal(await value(local),'2026-12-30T16:30')
    assert.match(await page.$eval('#root',el=>el.innerText),/留空或填 0 表示不设目标金额上限/)
    await capture('continuation')
    await edit(local,'2026-12-29T12:00')
    await page.click(enable)
    await page.waitForFunction(()=>document.querySelector('.goal-continuation-panel [role=alert]')?.innerText.includes('收费截止时间已过'))
    assert.equal((await result()).writes.length,0)
    assert.equal((await result()).creates,0)
    pass('At the exact deadline, continuation shows a specific refusal with no write or dispatch')
    await edit(local,'2026-12-29T14:00')
    await page.evaluate(()=>window.externalEdit())
    await page.waitForSelector('[data-goal-mode-stale]')
    assert.equal(await page.$eval(enable,el=>el.disabled),true)
    await page.click('[data-goal-mode-stale] button')
    await page.waitForFunction(()=>!document.querySelector('[data-goal-mode-stale]'))
    assert.equal(await value(amount),'3')
    assert.equal(await value(local),'2026-12-30T16:30')
    assert.equal((await result()).writes.length,0)
    pass('A concurrently changed goal cannot be overwritten with the old draft, and refresh loads the lower cap')
    for (const [width,lang,theme] of [[300,'zh','dark'],[360,'en','dark'],[600,'zh','light'],[800,'en','light']]) {
      await mount('panel',width,lang,theme)
      assert.ok(await page.$eval('.goal-continuation-panel', el=>el.scrollWidth<=el.clientWidth+1),'overflow at '+width)
      assert.ok(await page.$eval('[data-goal-mode-deadline]',el=>el.labels.length===1 && el.getAttribute('aria-describedby')))
      if (width===360) await capture('continuation-en')
    }
    pass('Narrow and wide panels keep labelled controls in bounds in both languages and themes')
    await mount('panel',360)
    await edit(amount,'0')
    await edit(local,'2026-12-30T17:00')
    await page.click(enable)
    await page.waitForFunction(()=>window.result.runs===1)
    const final = await result()
    assert.equal(final.writes.length,1)
    assert.equal(final.creates,1)
    assert.equal(final.writes[0].options.expectedRevision,2)
    const updated = final.writes[0].patch.budget
    assert.equal(updated.amount,0)
    assert.equal(updated.maxConcurrentRuns,2)
    assert.equal(updated.billingDeadlineAt,Date.parse('2026-12-30T17:00+08:00'))
    pass('Save and enable writes the requested absolute cutoff and zero cap once before a single local start receipt')
    assert.deepEqual(issues,[])
    if (out) fs.writeFileSync(path.join(out,'ui.json'),JSON.stringify({ checks, browser:await browser.version(),
      screenshots, issues, scope:'Real React and CSS in offline Chromium, synthetic IPC and clock, no model calls.' }, null, 2)+'\n')
  } finally { await browser.close() }
}
run().catch(error=>{ console.error(error); process.exitCode=1 })
