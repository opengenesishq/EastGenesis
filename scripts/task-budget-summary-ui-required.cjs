/* Run with node scripts/task-budget-summary-ui-required.cjs [evidence-directory].
 * Uses only synthetic records, real local ledger and Supervisor stores, and a browser with no network. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
require('tsx/cjs')
const { readTaskBudget } = require('../src/main/budget/task-budget-projection.ts')
const { SupervisorStateStore } = require('../src/main/task/supervisor-state.ts')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
const { reserveRequestBudget, settleRequestBudget } = require('../src/main/budget/request-budget-store.ts')

const root = path.resolve(__dirname, '..')
const at = Date.UTC(2026, 11, 28, 6, 15)
const start = at - 90 * 60_000
const cutoff = at + 2 * 3600_000
const owner = { id: 'reading', workspaceId: 'school', goalId: 'club', workItemId: 'check', costUsd: 0 }
const activeRun = { id: 'reading-check', sessionId: owner.id, toolExecutions: [] }
const report = { scope: 'Synthetic local projection and isolated Chromium. React GoalContinuationPanel, real CSS, stubbed read-only IPC, fixed local clock. No external model calls.', checks: [], layouts: [], problems: [], screenshots: [], sources: {} }
function verify(name, ok) {
  assert.ok(ok, name)
  report.checks.push(name)
}

async function project(dir) {
  const goal = { id: owner.goalId, projectId: owner.workspaceId, title: '读书会报名核对', createdAt: start - 24 * 3600_000,
    budget: { currency: 'USD', amount: 8, billingDeadlineAt: cutoff + 6 * 3600_000 } }
  const workItems = ['check', 'collect'].map(id => ({ id, projectId: goal.projectId, goalId: goal.id }))
  const save = () => fs.writeFileSync(path.join(dir, 'project-workspace.json'), JSON.stringify({ schemaVersion: 1, revision: 1,
    workspaces: [{ id: goal.projectId, status: 'active' }], goals: [goal], workItems, events: [] }))
  save()
  const store = new SupervisorStateStore(dir, { now: () => at })
  const queue = (id, workItemId, origin = 'task_run') => store.createRun({
    id, origin, projectId: goal.projectId, goalId: goal.id, workItemId, createdAt: start - 600_000,
    budget: { amount: 6, currency: 'USD', billingDeadlineAt: cutoff }
  })
  const observe = (id, time, taskRunStatus = 'planning') => store.observeRun(id, { sourceEventId: id + '-' + time, taskRunStatus,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, costUsd: 0, observedAt: time })
  const read = (time = at) => readTaskBudget(owner, [], dir, time)
  await queue('manual', 'check', 'manual')
  await observe('manual', start - 400_000)
  await queue('sibling', 'collect')
  await observe('sibling', start - 200_000)
  await queue(activeRun.id, owner.workItemId)
  const queued = read()
  verify('Queued target ignores earlier goal, manual run and sibling task starts', queued.startState === 'pending' && queued.startedAt === undefined)
  await observe(activeRun.id, start)
  await queue('retry', 'check')
  await observe('retry', start + 100_000)
  taskRuntimeRegistry.set(owner.id, activeRun)
  const registered = read()
  verify('First real execution and lower frozen cap and deadline', registered.startedAt === start &&
    registered.billingDeadlineAt === cutoff && registered.billingDeadlineState === 'active' && registered.limitUsd === 6)
  const reserve = (id, estimatedUsd) => reserveRequestBudget({ rootDir: dir, now: at, id, kind: 'model',
    providerId: 'fixture', estimatedUsd, scope: { sessionId: owner.id, sessionTextCostUsd: 0, monthlyTextSpentUsd: 0,
      observedSessions: [owner], aggregateBudgetIds: ['goal:school:club', 'run:' + activeRun.id] } })
  reserve('paid', 1.5)
  settleRequestBudget({ rootDir: dir, id: 'paid', status: 'settled', actualUsd: 1.25 })
  reserve('in-flight', 0.5)
  const available = read()
  verify('Settled and in-flight costs use the same remaining balance', available.recordedSpentUsd === 1.25 &&
    available.reservedUsd === .5 && available.remainingUsd === 4.25)
  const expired = read(cutoff)
  verify('Deadline is inclusive, with the recorded balance retained', expired.billingDeadlineState === 'expired' && expired.remainingUsd === 4.25)
  const { before, reopen } = JSON.parse(execFileSync(process.execPath, [__filename, '--read', dir], { encoding: 'utf8' }))
  verify('Fresh process before runtime rebinding does not inflate the balance or deadline', before.limitUsd === 6 &&
    before.billingDeadlineAt === cutoff && before.remainingUsd === available.remainingUsd && before.startedAt === start)
  verify('Fresh process reading the same task and rebound run preserves start, deadline and costs',
    reopen.startedAt === start && reopen.billingDeadlineAt === cutoff && reopen.remainingUsd === available.remainingUsd)
  reserve('lost-receipt', .35)
  settleRequestBudget({ rootDir: dir, id: 'lost-receipt', status: 'unknown' })
  reserve('no-price', undefined)
  const disputed = read()
  verify('Unpriced and uncertain holds hide the balance and are counted once', disputed.unpricedReservedCount === 1 &&
    disputed.uncertainCount === 2 && disputed.uncertainHeldUsd === .35 && disputed.remainingUsd === undefined)
  taskRuntimeRegistry.delete(owner.id)
  goal.budget = { currency: 'USD', amount: 0 }
  save()
  verify('Open work keeps original cap and deadline after removing the goal limits',
    read().billingDeadlineAt === cutoff && read().limitUsd === 6)
  await observe(activeRun.id, at - 2, 'completed')
  await observe('retry', at - 1, 'completed')
  settleRequestBudget({ rootDir: dir, id: 'no-price', status: 'released' })
  settleRequestBudget({ rootDir: dir, id: 'lost-receipt', status: 'settled', actualUsd: .15 })
  taskRuntimeRegistry.set(owner.id, activeRun)
  const unset = read()
  verify('The terminal run retains its historic snapshot without applying it to a new request',
    unset.frozenRunLimitUsd === 6 && unset.limitUsd === undefined && unset.frozenRunBillingDeadlineAt === undefined)
  verify('No cap or deadline still retains costs and original task start', unset.billingDeadlineState === 'unset' &&
    unset.remainingState === 'unlimited' && unset.recordedSpentUsd === 1.4 && unset.startedAt === start)
  taskRuntimeRegistry.delete(owner.id)
  return { queued, available, expired, disputed, unset }
}

const fixture = `
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/design-system/design-tokens.css'
  import './src/renderer/src/styles.css'
  import './src/renderer/src/components/workbench/task-execution-panel.css'
  import GoalContinuationPanel from './src/renderer/src/components/workbench/GoalContinuationPanel'
  import { useStore } from './src/renderer/src/store'
  const host = document.getElementById('root')
  const root = createRoot(host)
  const events = new Set()
  let next, current, hold
  Date.now = () => window.at
  window.agentDesk = {
    async getProjectGoal(id) { return { id, projectId: current.workspaceId, status: 'planned', revision: 1,
      title: '读书会报名核对', objective: '核对报名人数和可用座位。', budget: {amount: 8, currency: 'USD', billingDeadlineAt: next.goalBillingDeadlineAt} } },
    async listRoutines() { return [] },
    onSessionEvent(callback) { events.add(callback); return () => events.delete(callback) },
    async getTaskBudget(id) {
      window.reads++
      if (hold) {
        hold = false
        return new Promise(resolve => { window.complete = resolve })
      }
      if (next === 'failed') throw new Error('simulated read failure')
      return next
    }
  }
  window.reads = 0
  window.mount = (owner, view, clock) => {
    window.at = clock
    next = view
    current = { ...owner, taskStrategy: 'execute', createdAt: 120, status: 'idle', cwd: 'sample' }
    root.render(<GoalContinuationPanel meta={current} />)
  }
  window.configure = (language, theme, density, width) => {
    host.style.width = width + 'px'
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.density = density
    useStore.setState(state => ({ settings: { ...state.settings, language } }))
  }
  window.refreshBudget = (view, wait = false, event) => {
    next = view
    hold = wait
    if (event) for (const cb of events) cb(current.id, {kind: event})
    else host.querySelector('.task-budget-summary > header button').click()
  }
`

async function exercise(out, temp, views) {
  const built = await require('esbuild').build({
    absWorkingDir: root, bundle: true, write: false, jsx: 'automatic', platform: 'browser', outfile: 'fixture.js',
    stdin: { resolveDir: root, loader: 'tsx', contents: fixture }, define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    loader: { '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'dataurl', '.jpg': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' }
  })
  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && fs.existsSync(file))
  assert.ok(executablePath, 'Set CHROME_PATH to a Chromium executable')
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath, userDataDir: path.join(temp, 'profile'),
    args: ['--disable-background-networking', '--disable-default-apps', '--disable-sync', '--no-first-run'] })
  try {
    report.browser = await browser.version()
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    await page.emulateTimezone('Asia/Shanghai')
    await page.setViewport({ width: 1440, height: 850 })
    await page.setRequestInterception(true)
    page.on('request', request => {
      if (/^(data|about|blob):/.test(request.url())) void request.continue()
      else { report.problems.push('unexpected network request'); void request.abort() }
    })
    page.on('pageerror', error => report.problems.push(String(error)))
    page.on('console', msg => { if (['error', 'warning'].includes(msg.type())) report.problems.push(msg.text()) })
    await page.setContent('<!doctype html><meta charset="utf-8"><style>body{display:block!important}#root{background:var(--eg-bg-raised);height:auto!important;min-height:0!important;max-height:100vh}</style><div id="root" class="task-execution-panel"></div>')
    for (const file of built.outputFiles) if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    await page.addScriptTag({ content: built.outputFiles.find(file => file.path.endsWith('.js')).text })
    const panel = '.task-budget-summary'
    const button = panel + ' > header button'
    const summary = panel + ' details > summary'
    const settled = async () => {
      await page.waitForSelector(button + ':enabled')
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))
    }
    const fields = () => page.$$eval('[data-budget-field]', nodes => Object.fromEntries(nodes.map(el => [el.dataset.budgetField, el.querySelector('dd').innerText])))
    const text = () => page.$eval(panel, el => el.innerText)
    const shot = async name => {
      await (await page.$('#root')).screenshot({ path: path.join(out, name + '.png') })
      report.screenshots.push(name + '.png')
    }
    const refresh = async (view, event) => {
      await page.evaluate((value, kind) => window.refreshBudget(value, false, kind), view, event)
      await settled()
    }
    await page.evaluate((meta, value, clock) => {
      window.configure('zh', 'light', 'comfortable', 340)
      window.mount(meta, value, clock)
    }, owner, views.available, at)
    await page.waitForSelector('[data-budget-field="spent"]')
    await settled()
    verify('Budget is visible outside the closed continuation panel', await page.$eval(panel, el =>
      el.offsetHeight > 0 && !el.closest('details') && !document.querySelector('.goal-continuation-panel').open))
    const base = await fields()
    verify('The effective lower amount is visible without expanding details', (await text()).includes('当前上限 $6.00'))
    verify('All six figures visible and localized', Object.keys(base).length === 6 && base.spent === '$1.25' &&
      base.reserved === '$0.50' && base.remaining === '$4.25' && base.pending === '无' && base.started.includes('12:45') && base.deadline.includes('16:15'))
    await shot('zh-light')
    await page.click('[data-goal-mode-summary]')
    verify('Form retains the goal deadline while the panel displays the earlier effective deadline',
      await page.$eval('[data-goal-mode-deadline]', input => input.value) === '2026-12-28T22:15' && (await fields()).deadline.includes('16:15'))
    await shot('zh-deadline-form')
    await page.click('[data-goal-mode-summary]')
    await page.focus(button)
    await page.keyboard.press('Tab')
    verify('Tab reaches the shared disclosure with visible focus', await page.$eval(summary, el =>
      document.activeElement === el && el.matches(':focus-visible') && parseFloat(getComputedStyle(el).outlineWidth) >= 2 && !!el.querySelector('.disclosure-chevron')))
    await page.keyboard.press('Space')
    verify('Space reveals lower original run limits and timestamp', (await text()).includes('较低') &&
      (await text()).includes('较早') && !!await page.$(panel + ' details[open] time'))
    await page.keyboard.press('Enter')
    verify('Enter collapses details only', !await page.$(panel + ' details[open]') && (await fields()).remaining === '$4.25')
    await refresh(views.queued)
    const queued = await fields()
    verify('Pending with real zero values', queued.spent === '$0.00' && queued.reserved === '$0.00' && queued.started === '暂无启动记录')
    await refresh(views.unset)
    verify('No billing deadline and no goal cap are explicit', (await fields()).deadline === '未设置' && (await fields()).remaining === '未设上限')
    await page.click(summary)
    verify('An ended run is not described as restricting the next request', !(await text()).includes('沿用') && !(await text()).includes('$6.00'))
    await page.click(summary)
    await refresh(views.expired)
    verify('Expired balance is not labelled available', (await text()).includes('账面剩余') &&
      !(await text()).includes('扣除预留后可用') && (await text()).includes('不能新增收费请求'))
    await shot('zh-expired')
    await refresh({ ...views.available, billingDeadlineAt: at + 175, frozenRunBillingDeadlineAt: at + 175 })
    await page.evaluate(time => { window.at = time }, at + 175)
    await page.waitForSelector(panel + ' [role=status]', { timeout: 1300 })
    verify('Automatic transition at the deadline before the next regular poll', (await text()).includes('账面剩余'))
    await page.evaluate(time => { window.at = time }, at)
    await refresh({ ...views.disputed, reservedUsd: 0, reservedCount: 1 })
    verify('Entirely unpriced holds never appear free', (await fields()).reserved === '1 笔未定价')
    await refresh({ ...views.available, recordedSpentUsd: .00000001, remainingState: 'exhausted', remainingUsd: 0 })
    verify('Tiny positive amounts do not render as zero and exhausted funds show zero', (await fields()).spent === '<$0.000001' && (await fields()).remaining === '$0.00')
    await refresh({ ...views.available, reservedUsd: undefined, recordedSpentUsd: -1, startedAt: undefined, billingDeadlineState: 'unknown' })
    const broken = await fields()
    verify('Invalid amounts and times are not fabricated', broken.spent === '未知' && broken.reserved === '未知' &&
      broken.started === '未知' && broken.deadline === '未知' && broken.remaining === '待核对')
    await refresh({ ...views.disputed, missingUsageRunCount: 1 })
    await page.click(summary)
    const disputed = await fields()
    verify('Partial in-flight amount, missing usage and estimates are not double-counted',
      disputed.pending.includes('3 项') && disputed.reserved.includes('1 笔未定价') && disputed.remaining === '待核对' &&
      (await text()).includes('$0.35') && disputed.spent === '$1.25' && !(await text()).includes('$4.25'))
    for (const language of ['zh', 'en']) for (const theme of ['light', 'dark']) for (const density of ['comfortable', 'compact']) {
      for (const width of [248, 300, 480, 760]) {
        await page.evaluate((...args) => window.configure(...args), language, theme, density, width)
        await settled()
        const layout = await page.$eval(panel, element => {
          const boxes = [...element.querySelectorAll('dd,dt,summary,button,p')]
          const rect = element.getBoundingClientRect()
          const bad = boxes.filter(box => {
            const { left, right } = box.getBoundingClientRect()
            return left < rect.left - 1 || right > rect.right + 1 || box.scrollWidth > box.clientWidth + 1
          })
          return { height: Math.round(rect.height), width: Math.round(rect.width), bad: bad.map(box => box.tagName),
            overflow: element.scrollWidth - element.clientWidth, fields: element.querySelectorAll('dd').length,
            columns: getComputedStyle(element.querySelector('dl')).gridTemplateColumns.split(' ').length }
        })
        report.layouts.push({ language, theme, density, hostWidth: width, ...layout })
        if (language === 'en' && theme === 'dark' && density === 'compact' && width === 300) await shot('en-dark-narrow')
        if (language === 'zh' && theme === 'light' && density === 'comfortable' && width === 480) await shot('zh-light-details')
      }
    }
    verify('32 embedded sidebar layouts in two languages and both themes and densities', report.layouts.length === 32 &&
      report.layouts.every(row => row.overflow <= 1 && row.fields === 6 && !row.bad.length) && new Set(report.layouts.map(row => row.columns)).size === 3)
    await refresh('failed')
    verify('Failed IPC drops previous amounts', !!await page.$(panel + ' [role=alert]') && !(await text()).includes('$'))
    await refresh(views.available)
    verify('Manual refresh restores the verified view', (await fields()).remaining === '$4.25')
    for (const patch of [{ sessionId: 'other' }, { workItemId: 'collect' }, { goal: { ...views.available.goal, id: 'different' } },
      { goal: { ...views.available.goal, projectId: 'other' } }, { schemaVersion: 9 }, { source: 'untrusted' }]) {
      await refresh({ ...views.available, ...patch })
      verify('Hide foreign or unsupported response ' + JSON.stringify(patch), !!await page.$(panel + ' [role=alert]') && !(await text()).includes('$'))
    }
    await refresh(views.available)
    await page.evaluate(value => {
      window.refreshBudget(value, true)
      window.refreshBudget(value, false, 'turn-result')
      window.complete({ ...value, remainingUsd: 1 })
    }, views.disputed)
    await settled()
    verify('An in-flight session event causes a fresh read', (await fields()).remaining === 'Unconfirmed')
    await page.evaluate((meta, value, clock) => {
      window.refreshBudget(value, true)
      window.mount({ ...meta, id: 'collect-session', workItemId: 'collect' }, { ...value, sessionId: 'collect-session', workItemId: 'collect' }, clock)
    }, owner, views.queued, at)
    await page.waitForSelector('[data-task-budget-session="collect-session"] [data-budget-field="started"]')
    await page.evaluate(value => window.complete(value), views.available)
    await settled()
    const switched = await fields()
    verify('Late response cannot overwrite a newly selected sibling task', switched.started === 'No start recorded' &&
      switched.spent === '$0.00' && switched.remaining === '$6.00')
    verify('No page errors, warnings or external requests', report.problems.length === 0)
  } finally {
    await browser.close()
  }
}

async function main() {
  if (process.argv[2] === '--read') {
    const before = readTaskBudget(owner, [], process.argv[3], at)
    taskRuntimeRegistry.set(owner.id, activeRun)
    process.stdout.write(JSON.stringify({ before, reopen: readTaskBudget(owner, [], process.argv[3], at) }))
    return
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-budget-ui-'))
  const out = path.resolve(process.argv[2] || temp)
  fs.mkdirSync(out, { recursive: true })
  try {
    for (const name of ['src/main/budget/canonical-request-budget.ts', 'src/main/budget/task-budget-projection.ts',
      'src/main/budget/request-budget-accounting.ts', 'src/main/task/supervisor-state.ts', 'src/shared/goal-billing-deadline.ts',
      'src/shared/task-budget-types.ts', ...['GoalContinuationPanel.tsx', 'TaskBudgetSummary.tsx', 'TaskBudgetSummary.css', 'use-task-budget.ts']
        .map(file => 'src/renderer/src/components/workbench/' + file)]) {
      report.sources[name] = createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')
    }
    await exercise(out, temp, await project(temp))
    console.log('Task budget summary UI:', report.checks.length, 'checks and', report.layouts.length, 'layouts passed')
  } catch (error) {
    report.problems.push(String(error))
    throw error
  } finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
