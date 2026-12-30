/* node scripts/plan-budget-press-required.cjs [evidence-dir]
 * Chromium + real renderer components. Only IPC and action side effects use synthetic data.
 * Deliberately finish asynchronous work between trusted pointerdown and pointerup.
 */
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-plan-press-'))
const out = path.resolve(process.argv[2] || temp)
fs.mkdirSync(out, { recursive: true })
const report = { scope: 'Local Chromium, synthetic IPC, real TaskExecutionPanel and TaskPlanWorkbench. No model or billing.', presses: [], keyboard: [], problems: [] }

const fixture = `
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/design-system/design-tokens.css'
  import './src/renderer/src/styles.css'
  import './src/renderer/src/components/workbench/modern-workbench.css'
  import './src/renderer/src/components/conversation-layout.css'
  import TaskPlanWorkbench from './src/renderer/src/components/experience/TaskPlanWorkbench'
  import TaskExecutionPanel from './src/renderer/src/components/workbench/TaskExecutionPanel'
  import { useStore } from './src/renderer/src/store'
  const id = 'club'
  const link = { sessionId: id, workspaceId: 'reading', goalId: 'draft', workItemId: 'proof' }
  const goal = { id: link.goalId, projectId: link.workspaceId, objective: '列出核对清单，保留原文。', revision: 1, status: 'planned',
    contract: { successCriteria: ['保留原文'], constraints: ['禁止外发'], acceptance: [] } }
  const run = { id: 'trial', ...link, projectId: link.workspaceId, taskId: 'proof', status: 'completed', revision: 2, attempt: 1, taskRunDigest: 'example' }
  const item = { id: link.workItemId, goalId: link.goalId, projectId: link.workspaceId, currentRunId: run.id,
    runIds: [run.id], status: 'complete', title: '读书会' }
  const original = { binding: link, version: 1, digest: 'one', objective: goal.objective, riskLevel: 'low', estimatedCostUsd: null,
    dataEgress: ['仅在本机规划'], expectedArtifacts: ['清单'], acceptanceCriteria: ['保留原文'],
    steps: Array.from({length: 20}, (_, i) => ({ id: String(i), title: '核对段落 ' + (i + 1), riskLevel: 'low', dataEgress: [],
      expectedArtifacts: ['清单'], dependsOn: [] })) }
  const ready = { schemaVersion: 1, source: 'request_budget_ledger', state: 'ready', sessionId: id, workItemId: link.workItemId,
    goal: {id: goal.id, projectId: goal.projectId}, limitUsd: 8, recordedSpentUsd: 0, reservedUsd: 0, reservedCount: 0,
    missingUsageRunCount: 0, unpricedReservedCount: 0, uncertainCount: 0, remainingState: 'available', remainingUsd: 8,
    startState: 'pending', billingDeadlineState: 'unset', observedAt: 1798531200000 }
  const disputed = { ...ready, reservedCount: 2, unpricedReservedCount: 1, uncertainCount: 1, reservedUsd: 0.33,
    remainingState: 'unknown', remainingUsd: undefined, billingDeadlineAt: 1798527600000, billingDeadlineState: 'expired' }
  let pending, budget, latestGoal
  window.agentDesk = {
    getProjectGoal: async () => latestGoal, getProjectWorkItem: async () => item, listSessionInputs: async () => [], listRoutines: async () => [],
    clearSessionGoalMode: async () => {
      window.actions.push(['clear', null])
      return { sessionId: id, executionPaused: true, pendingInputIds: [] }
    },
    getTaskEffectRecovery: async (sessionId, runId, taskId) => ({ sessionId, runId, taskId, snapshots: [] }),
    listWorkflowLedger: async () => ({ goals: {items:[goal]}, workItems: {items:[item]}, runs:{items:[run]},
      events:{items:[]}, evidenceLinks:{items:[]}, artifacts:{items:[]}, acceptances:{items:[]} }),
    onSessionEvent: () => () => {},
    getTaskBudget: async () => {
      if (budget === 'hold') return new Promise((resolve, reject) => { pending = { resolve, reject } })
      if (budget === 'fail') throw Error('synthetic read failure')
      return budget === 'disputed' ? disputed : ready
    }
  }
  window.change = value => {
    if (value === 'goal') {
      latestGoal = { ...goal, revision: 2, objective: '修订后的核对清单。' }
      window.dispatchEvent(new Event('focus'))
    } else if (value === 'connection') {
      useStore.setState({ providers: [{ id:'fixture', name:'Fixture', baseUrl:'https://second.invalid' }] })
    } else if (value === 'version' || value === 'approval' || value === 'receipt') {
      const current = useStore.getState().taskPlans[id]
      const next = value === 'receipt' ? { ...current, approvalEvents: [{ id: 'replacement' }] } :
        value === 'version' ? { ...current, currentVersion: { ...original, version: 2, digest: 'two' } } :
        { ...current, approvalStatus: 'approved', approvedDigest: original.digest, approvedVersion: original.version }
      useStore.setState({ taskPlans: { [id]: next } })
    } else if (value === 'model' || value === 'route') {
      const meta = useStore.getState().sessions[id].meta
      const replacement = value === 'model' ? { model: 'replacement' } :
        { modelRoutingDecision: { providerId: 'alternative', model: 'replacement' } }
      useStore.setState(s => ({ sessions: { [id]: { ...s.sessions[id], meta: { ...meta, ...replacement } } } }))
    } else {
      budget = value
      if (value === 'fail') pending.reject(Error('synthetic read failure'))
      else pending.resolve(value === 'disputed' ? disputed : ready)
    }
  }
  const shell = document.getElementById('root')
  const root = createRoot(shell)
  let iteration = 0
  window.start = ({width, language, density, theme, approved, initial}) => {
    document.documentElement.lang = language
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.density = density
    shell.style.gridTemplateColumns = width + 'px ' + width + 'px'
    window.actions = []
    latestGoal = goal
    const record = (kind, input) => window.actions.push([kind, input?.version ?? null])
    const meta = { ...link, id, createdAt: 1, status: 'idle', taskStrategy: 'plan', providerId: 'fixture', model: 'local' }
    const state = { sessionId: id, currentVersion: original, approvalEvents: [], approvalStatus: approved ? 'approved' : 'pending',
      ...approved && { approvedVersion: original.version, approvedDigest: original.digest } }
    useStore.setState(s => ({ settings: { ...s.settings, language }, sessions: { [id]: { meta, items: [] } }, activeId: id,
      providers: [{ id:'fixture', name:'Fixture', baseUrl:'https://first.invalid' }],
      taskPlans: { [id]: state }, taskPlanBusy: {}, taskPlanErrors: {}, refreshTaskPlan: async () => {}, syncSession: async () => {},
      openPanel: () => record('goal'),
      approveTaskPlan: async (_, input) => { record('approve', input) },
      revokeTaskPlanApproval: async (_, input) => { record('revoke', input) },
      dispatchApprovedTaskPlan: async (_, input) => { record('execute', input) }
    }))
    pending = null
    budget = initial
    root.render(<div key={++iteration} style={{display: 'contents'}}>
      <section className="chat"><TaskPlanWorkbench compact sessionId={id} strategy="plan" running={false} /></section>
      <TaskExecutionPanel sessionId={id} />
    </div>)
  }
  window.hold = () => {
    budget = 'hold'
    document.querySelector('.task-budget-summary > header button').click()
  }
  window.addEventListener('caogen:task-plan-navigation', () => window.actions.push(['plan', null]))
  window.watch = selector => {
    const btn = document.querySelector(selector)
    btn.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    const box = () => {
      const { x, y, width, height } = btn.getBoundingClientRect()
      return { x, y, width, height, budget: document.querySelector('.task-budget-summary').offsetHeight }
    }
    const before = box()
    const x = before.x + before.width / 2, y = before.y + before.height / 2
    const hit = () => btn.contains(document.elementFromPoint(x, y))
    const events = []
    const abort = new AbortController()
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'keyup', 'click']) document.addEventListener(type, event => {
      events.push({ type, trusted: event.isTrusted, original: event.composedPath().includes(btn),
        target: event.target.closest('button,summary')?.textContent?.trim().slice(0, 40) })
    }, { capture: true, signal: abort.signal })
    window.sample = () => ({ box: box(), hit: hit(), attached: btn.isConnected })
    window.finish = () => {
      abort.abort()
      return { events, actions: window.actions, expanded: document.querySelector('.goal-continuation-panel').open,
        editing: !!document.querySelector('[data-goal-objective-text]'), confirming: !!document.querySelector('[data-goal-mode-clear-confirm]'),
        focus: document.activeElement.className }
    }
    return { before, x, y, hit: hit() }
  }
`

async function exercise() {
  const built = await require('esbuild').build({
    absWorkingDir: root, bundle: true, write: false, jsx: 'automatic', platform: 'browser', outfile: 'fixture.js',
    stdin: { resolveDir: root, loader: 'tsx', contents: fixture }, define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    loader: { '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'dataurl', '.jpg': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' }
  })
  report.bundle = built.outputFiles.map(file => ({ file: path.basename(file.path), sha256: createHash('sha256').update(file.contents).digest('hex') }))
  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && fs.existsSync(file))
  assert.ok(executablePath, 'Set CHROME_PATH to a Chromium executable')
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath, userDataDir: path.join(temp, 'profile'),
    args: ['--disable-background-networking', '--disable-default-apps', '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] })
  try {
    report.browser = await browser.version()
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const local = path.join(temp, 'fixture.html')
    fs.writeFileSync(local, '<!doctype html><meta charset="utf-8"><div id="root" class="modern-workbench"></div>')
    const url = require('node:url').pathToFileURL(local).href
    await page.setRequestInterception(true)
    page.on('request', request => {
      if (request.url() === url || /^(data|about|blob):/.test(request.url())) void request.continue()
      else { report.problems.push('unexpected network request'); void request.abort() }
    })
    page.on('pageerror', error => { console.error(error); report.problems.push(String(error)) })
    page.on('console', msg => { if (['error', 'warning'].includes(msg.type())) report.problems.push(msg.text()) })
    await page.setViewport({ width: 1600, height: 900 })
    await page.goto(url)
    for (const file of built.outputFiles) if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    await page.addStyleTag({content: '#root{display:grid;height:100vh;justify-content:start;overflow:hidden}'})
    await page.addScriptTag({ content: built.outputFiles.find(file => file.path.endsWith('.js')).text })
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))
    const approve = '[data-task-plan-approve]', revoke = '[data-task-plan-revoke]', execute = '[data-task-plan-approve-execute]'
    const view = '[data-run-open-plan]', mode = '[data-goal-mode-summary]', edit = '[data-goal-mode-edit]', goal = '[data-task-goal-edit]'
    const confirm = '[data-goal-mode-clear-confirm]'
    async function start(config) {
      await page.evaluate(config => window.start(config), config)
      await frame()
      await page.waitForSelector(view)
      await page.waitForSelector(goal + ':enabled')
      if (config.initial !== 'hold') {
        await page.waitForSelector('.task-budget-summary > header button:enabled')
        await page.evaluate(() => window.hold())
      }
      await page.waitForSelector('.task-budget-summary > header button:disabled')
      await frame()
    }
    async function press(selector, expected, change, options = {}) {
      const { width = 360, initial = 'hold', language = 'zh', density = 'comfortable', theme = 'light', key, shot, edge } = options
      const config = { width, initial, language, density, theme, approved: selector === revoke }
      if (options.again) {
        await page.evaluate(() => { window.actions = []; window.hold() })
        await page.waitForSelector('.task-budget-summary > header button:disabled')
        await frame()
      } else await start(config)
      if (selector === edit || selector === confirm) await page.click(mode)
      if (selector === confirm) await page.click('[data-goal-mode-clear]')
      if (key) await page.focus(selector)
      const point = await page.evaluate(selector => window.watch(selector), selector)
      assert.ok(point.hit, selector + ' initial hit')
      if (edge) point.y = Math.ceil(point.before.y) + 0.25
      if (key) await page.keyboard.down(key)
      else { await page.mouse.move(point.x, point.y); await page.mouse.down() }
      if (shot) await page.screenshot({path:path.join(out, shot + '-down.png'), clip:{x:0,y:0,width:width*2,height:900}})
      await page.evaluate(change => window.change(change), change)
      if (['ready', 'fail', 'disputed'].includes(change)) await page.waitForSelector('.task-budget-summary > header button:enabled')
      await frame()
      const held = await page.evaluate(() => window.sample())
      if (shot) await page.screenshot({path:path.join(out, shot + '-held.png'), clip:{x:0,y:0,width:width*2,height:900}})
      if (key) await page.keyboard.up(key)
      else await page.mouse.up()
      await frame()
      const result = await page.evaluate(() => window.finish())
      const stable = held.hit && held.box.x === point.before.x && held.box.y === point.before.y
      const clicks = result.events.filter(e => e.type === 'click' && e.original)
      const trusted = result.events.filter(event => event.trusted).map(event => event.type)
      const gesture = key ? ['keydown', 'keyup'] : ['pointerdown', 'pointerup']
      const hit = result.events.filter(event => event.trusted && event.original).map(event => event.type)
      const correct = gesture.every(type => trusted.includes(type)) && (expected ?
        gesture.every(type => hit.includes(type)) && stable && clicks.length === 1 && clicks[0].trusted &&
        (selector === mode ? result.expanded : selector === edit ? result.editing :
        result.actions.length === 1 && result.actions[0][0] === expected) :
        result.actions.length === 0 && clicks.length === 0 && !result.editing && !result.confirming &&
        (result.focus.includes('task-plan-workbench') || result.focus.includes('disclosure-summary')))
      const row = { ...config, selector, key, change, expected, edge, again:options.again, x:point.x, y:point.y, before: point.before, held, ...result, correct }
      report.presses.push(row)
      if (change === 'version' && !result.actions.length) {
        await page.waitForSelector(approve + ':enabled')
        if (key) { await page.focus(approve); await page.keyboard.press(key) } else await page.click(approve)
        row.retry = await page.evaluate(() => window.actions)
        row.correct &&= JSON.stringify(row.retry) === JSON.stringify([['approve', 2]])
      }
      console.log(selector, change, key || 'mouse', correct ? 'pass' : 'FAIL', JSON.stringify([point.before.y,held.box.y,result.actions]))
    }
    await press(view, 'plan', 'ready', {shot:'review'})
    await press(mode, 'expand', 'ready')
    await press(edit, 'edit', 'ready')
    await press(approve, 'approve', 'ready')
    await press(revoke, 'revoke', 'ready')
    await press(goal, 'goal', 'ready')
    await press(view, 'plan', 'fail', {initial:'ready'})
    await press(view, 'plan', 'disputed', {initial:'ready',language:'en'})
    await press(approve, null, 'version')
    await press(approve, null, 'version', {key:'Space'})
    await press(approve, null, 'model')
    await press(approve, null, 'route')
    await press(approve, null, 'connection')
    await press(approve, null, 'goal')
    await press(revoke, null, 'receipt')
    await press(execute, null, 'approval')
    await press(execute, null, 'approval', {key:'Space'})
    await press(approve, 'approve', 'ready', {edge:true})
    await press(approve, 'approve', 'disputed', {key:'Space'})
    await press(mode, 'expand', 'disputed', {key:'Space',initial:'ready',language:'en'})
    await press(view, 'plan', 'disputed', {key:'Space', initial:'ready', language:'en'})
    await press(view, 'plan', 'ready', {initial:'disputed',width:320,language:'en',theme:'dark',density:'compact'})
    await press(mode, 'expand', 'disputed', {width:600,language:'en',theme:'dark',density:'compact'})
    await press(view, 'plan', 'disputed', {width:344,language:'en',initial:'ready'})
    await press(view, 'plan', 'ready', {width:344,language:'en',initial:'disputed',again:true})
    await press(view, 'plan', 'ready', {width:760,theme:'dark',initial:'disputed'})
    await press(goal, null, 'goal')
    await press(edit, null, 'goal')
    await press(confirm, null, 'goal', {width:600,key:'Space'})
    await press(confirm, 'clear', 'disputed', {width:600, initial:'ready'})
    await press(confirm, null, 'goal', {width:600})
    await start({width:360, language:'zh', theme:'light', density:'comfortable', initial:'hold'})
    await page.focus(approve)
    await page.keyboard.down('Enter')
    await frame()
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    await frame()
    report.heldEnter = await page.evaluate(() => window.actions)
    for (const width of [320,344,360,600,760,900,1320]) for (const language of ['zh','en']) {
      const height = width <= 360 ? 481 : 760
      const config = { width, height, language, density:language === 'en' ? 'compact' : 'comfortable',
        theme:language === 'en' ? 'dark' : 'light', initial:'hold' }
      await page.setViewport({width,height})
      await start(config)
      await page.focus(goal)
      await page.keyboard.press('Tab')
      const selector = '.task-plan-details'
      const before = await page.$eval(selector, el => ({ focused: document.activeElement === el && el.matches(':focus-visible'),
        outline: getComputedStyle(el).outlineWidth, footer: el.nextElementSibling.getBoundingClientRect().top }))
      if (before.focused) {
        await page.keyboard.press('End')
        await page.waitForFunction(() => {
          const el = document.querySelector('.task-plan-details')
          return el.scrollHeight - el.scrollTop - el.clientHeight <= 1
        }, {timeout:1200}).catch(() => {})
      }
      const bottom = await page.$eval(selector, el => {
        const tail = el.querySelector('.task-requirement-summary header button:last-child').getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const footer = el.nextElementSibling.getBoundingClientRect()
        return { height: box.height, scrolled: el.scrollTop, atEnd: el.scrollHeight - el.clientHeight - el.scrollTop <= 1,
          gap: footer.top - tail.bottom, tailVisible: tail.top >= box.top && tail.bottom <= footer.top + .5,
          footer: footer.top, visible: footer.bottom <= el.parentElement.getBoundingClientRect().bottom + .5,
          overflow: el.parentElement.scrollWidth - el.parentElement.clientWidth }
      })
      if (width === 320 || width === 600) await page.screenshot({ path: path.join(out, 'end-' + width + '-' + language + '.png'),
        clip:{ x:0,y:0,width,height:Math.ceil((await page.$eval(selector,el => el.parentElement.getBoundingClientRect().bottom)) + 8) } })
      if (before.focused) {
        await page.keyboard.press('Home')
        await page.waitForFunction(() => document.querySelector('.task-plan-details').scrollTop === 0, {timeout:1200}).catch(() => {})
      }
      const home = await page.$eval(selector,el=>el.scrollTop === 0)
      const correct = before.focused && parseFloat(before.outline) >= 2 && bottom.atEnd && bottom.tailVisible &&
        bottom.visible && bottom.overflow <= 1 && before.footer === bottom.footer && home
      report.keyboard.push({ ...config, before, bottom, home, correct })
      if (!correct) console.error('Keyboard',width,language,before,bottom)
    }
    assert.deepEqual(report.problems, [])
    assert.deepEqual(report.heldEnter, [['approve', 1]], 'holding Enter does not repeat approval')
    assert.ok(report.presses.every(row => row.correct) && report.keyboard.every(row => row.correct), 'press or keyboard check failed')
  } finally { await browser.close() }
}
exercise().catch(error => { report.failure = String(error); console.error(error); process.exitCode = 1 }).finally(() => {
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
})
