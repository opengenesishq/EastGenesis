/**
 * Run with node scripts/welcome-task-strategy-required.mjs [fresh-output-directory].
 * EG_CHROME can point at a local Chromium executable.
 * No Electron profile, actual task, provider, command or workspace write is used.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'

const root = fileURLToPath(new URL('../', import.meta.url))
const work = mkdtempSync(path.join(tmpdir(), 'eg-task-strategy-'))
const out = process.argv[2] ? path.resolve(process.argv[2]) : path.join(work, 'results')
mkdirSync(out)
const chromePath = [process.env.EG_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && existsSync(file))
if (!chromePath) throw Error('Set EG_CHROME to the local browser executable')
const report = { scope: 'Real React surfaces with synthetic settings, intercepted IPC, main-process policy and tool decisions. No dispatch or tool execution.',
  cases: [], contracts: [], errors: [], requestsBlocked: [], sources: {}, screenshots: {} }
const fileHash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const save = () => writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))

// Bundle the actual resolver, validation and policy. Only settings and the ledger
// are substituted, so the test never touches a user's app data.
const backend = await build({
  absWorkingDir: root, platform: 'node', format: 'cjs', bundle: true, metafile: true, outfile: path.join(work, 'backend.cjs'),
  stdin: { loader: 'ts', resolveDir: root, contents: [
    "export * from './src/main/personal-task/personal-task-input'",
    "export * from './src/main/personal-task/personal-task-execution'",
    "export * from './src/main/task/task-strategy'",
    "export {createDefaultBusinessLines} from './src/shared/business-line-types'",
    "export {setSettings} from './src/main/settings'"
  ].join('\n') },
  plugins: [{ name: 'test-state', setup(b) {
    b.onResolve({ filter: /\/(?:settings|task-plan-ledger)$/ }, ({ path: id }) => ({ path: id.split('/').pop(), namespace: 'isolated' }))
    b.onLoad({ filter: /.*/, namespace: 'isolated' }, ({ path: id }) => ({ contents: id === 'settings'
      ? 'let settings;export const setSettings=value=>{settings=value};export const getSettings=()=>settings'
      : 'export const syncTaskPlanLedger=async()=>{}' }))
  } }]
})
const api = createRequire(import.meta.url)(path.join(work, 'backend.cjs'))
const line = api.createDefaultBusinessLines()[0]
const prompt = '请核对读书会报名表，并按场次统计人数。'
const config = (strategy, patch = {}) => ({ defaultTaskStrategy: strategy, language: 'zh', theme: 'light',
  businessLines: [{ ...line, ...patch }], selectedBusinessLineId: line.id })
const input = taskStrategy => ({ text: prompt, clientRequestId: 'case-1', businessLineId: line.id, taskStrategy })
function evaluate(data) {
  const normalized = api.normalizePersonalTaskInput(data)
  const execution = api.resolvePersonalTaskExecution(normalized)
  const final = api.personalTaskStrategy(execution)
  const derived = api.derivePermissionModeFromStrategy(final)
  const decisions = Object.fromEntries(['read_file', 'write_file', 'bash', 'task_dispatch_dag'].map(name =>
    [name, api.decideTaskStrategyTool(final, name, {}).allow]))
  return { final, derived, decisions }
}
function verifyPolicy(result, expected) {
  assert.equal(result.final, expected)
  assert.equal(result.derived, expected === 'execute' ? 'acceptEdits' : 'default')
  assert.equal(result.decisions.read_file, true)
  if (expected !== 'execute') {
    for (const tool of ['write_file', 'bash', 'task_dispatch_dag']) assert.equal(result.decisions[tool], false, tool)
  }
}

const strategies = ['view', 'plan', 'execute']
for (const strategy of strategies) {
  for (const scope of [undefined, ...strategies]) {
    for (const required of [false, true]) {
      api.setSettings(config(strategy, { toolScope: scope, acceptanceCriteria: required ? ['核对来源'] : [] }))
      const expected = strategies[Math.min(strategies.indexOf(strategy), scope ? strategies.indexOf(scope) : 2, required ? 1 : 2)]
      const result = evaluate(input(undefined))
      verifyPolicy(result, expected)
      report.contracts.push({ strategy, scope, required, expected, ...result })
    }
  }
}
api.setSettings(config('view'))
verifyPolicy(evaluate(input('execute')), 'view')
api.setSettings(config('plan'))
verifyPolicy(evaluate(input('execute')), 'plan')
api.setSettings(config('execute', { toolScope: 'view' }))
assert.throws(() => evaluate(input('execute')), /工具范围/)
api.setSettings(config('execute', { taskBudgetUsd: 4 }))
assert.throws(() => evaluate({ ...input('view'), budgetUsd: 5 }), /预算/)
assert.throws(() => evaluate(input('unknown')), /taskStrategy/)
report.staleWindowAndValidation = true

// Exercise the production pending-plan step with a memory-only storage adapter.
const binding = { sessionId: 'task1', goalId: 'goal1', workItemId: 'item1', workspaceId: 'project1' }
for (const strategy of strategies) {
  api.setSettings(config(strategy, { acceptanceCriteria: ['核对来源'] }))
  const data = input(strategy)
  const record = { input: data, binding, execution: api.resolvePersonalTaskExecution(data) }
  let plan, count = 0
  const runtime = {
    getTaskPlan: () => plan || { approvalStatus: 'not_created' },
    createTaskPlanVersion: (_id, draft) => {
      count++
      plan = { approvalStatus: 'pending', currentVersion: { ...draft, version: 1, binding } }
      return plan
    }
  }
  await api.ensurePersonalTaskPlan(record, runtime, work)
  await api.ensurePersonalTaskPlan(record, runtime, work)
  assert.equal(count, strategy === 'view' ? 0 : 1)
  if (count) {
    assert.equal(plan.approvalStatus, 'pending')
    plan.approvalStatus = 'approved'
    await assert.rejects(() => api.ensurePersonalTaskPlan(record, runtime, work), /审批状态/)
  }
}
report.pendingPlanAndReplay = true

const renderer = await build({
  absWorkingDir: root, bundle: true, write: false, metafile: true, platform: 'browser', jsx: 'automatic',
  entryPoints: ['scripts/lib/welcome-task-strategy-fixture.tsx'], outfile: path.join(work, 'ui.js'),
  plugins: [{ name: 'inert-worker', setup(b) {
    b.onResolve({ filter: /\?worker$/ }, args => ({ path: args.path, namespace: 'worker' }))
    b.onLoad({ filter: /.*/, namespace: 'worker' }, () => ({ contents: "export default class Worker { constructor(){throw Error('Unexpected worker')} }" }))
    // Vite imports this as a URL. Evaluating AudioWorklet code on the page
    // would require globals that only exist on the audio rendering thread.
    b.onLoad({ filter: /\.js$/ }, args => args.suffix === '?url&no-inline'
      ? { contents: readFileSync(args.path), loader: 'dataurl' } : undefined)
  } }],
  loader: Object.fromEntries(['.png', '.svg', '.webp', '.jpg', '.woff2', '.ttf', '.gif'].map(ext => [ext, 'dataurl'])),
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }
})
for (const buildResult of [backend, renderer]) {
  for (const file of Object.keys(buildResult.metafile.inputs)) {
    const source = file.replace(/\?url&no-inline$/, '')
    if (/^src\//.test(source)) report.sources[source] = fileHash(path.join(root, source))
  }
}
const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, userDataDir: path.join(work, 'profile'),
  args: ['--disable-background-networking', '--disable-default-apps', '--disable-sync', '--no-first-run', '--no-default-browser-check'] })
report.browser = await browser.version()

const grid = []
for (const task of [false, true]) for (const strategy of strategies) for (const method of ['click', 'enter']) {
  grid.push({ id: [task ? 'task' : 'main', strategy, method].join('-'), task, strategy, method, expected: strategy })
}
grid.push(
  { id: 'authorized-account', strategy: 'view', expected: 'view', credential: 'account' },
  { id: 'cooldown-draft', strategy: 'view', expected: 'view', credential: 'cooldown', width: 360 },
  { id: 'stricter-line', strategy: 'execute', patch: { toolScope: 'view' }, expected: 'view', width: 360 },
  { id: 'broader-line', task: true, strategy: 'view', patch: { toolScope: 'execute' }, expected: 'view', width: 600 },
  { id: 'required-plan', strategy: 'execute', patch: { acceptanceCriteria: ['核对来源'] }, expected: 'plan', width: 360, en: true },
  { id: 'view-with-criteria', task: true, strategy: 'view', patch: { acceptanceCriteria: ['核对来源'] }, expected: 'view', width: 600 },
  { id: 'stale-draft', strategy: 'view', inherited: 'execute', expected: 'view' },
  { id: 'narrower-draft', strategy: 'execute', inherited: 'plan', expected: 'plan' },
  { id: 'fork-narrower', fork: true, strategy: 'execute', inherited: 'view', expected: 'view' },
  { id: 'fork-older-setting', fork: true, strategy: 'plan', inherited: 'execute', expected: 'plan' },
  { id: 'live-preference', task: true, strategy: 'execute', update: 'plan', expected: 'plan' },
  { id: 'custom-shortcut', task: true, strategy: 'plan', method: 'shortcut', expected: 'plan' },
  { id: 'configured-line', strategy: 'view', patch: { toolScope: 'execute' }, method: 'line', expected: 'view' }
)
try {
  for (const info of grid) {
    const { id, task = false, method = 'click', strategy, expected, inherited, fork = false } = info
    const settings = config(strategy, info.patch)
    if (info.en) { settings.language = 'en'; settings.theme = 'dark' }
    if (method === 'shortcut') settings.desktopShortcuts = { sendMessage: 'CommandOrControl+Enter' }
    const entry = { ...info, ok: false }
    report.cases.push(entry)
    const context = await browser.createBrowserContext()
    try {
      const p = await context.newPage()
      p.setDefaultTimeout(5000)
      p.on('pageerror', err => report.errors.push([id, String(err)]))
      p.on('console', msg => { if (['error', 'warn', 'warning'].includes(msg.type())) report.errors.push([id, msg.text().slice(0, 250)]) })
      await p.setRequestInterception(true)
      p.on('request', r => {
        if (r.url() === 'http://localhost/test') return r.respond({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' })
        if (r.url() === 'http://localhost/favicon.ico') return r.respond({ status: 204, body: '' })
        if (/^(?:data|blob):/.test(r.url())) return r.continue()
        report.requestsBlocked.push(id)
        r.abort()
      })
      await p.exposeFunction('intercept', data => {
        api.setSettings({ ...settings, defaultTaskStrategy: info.update ?? strategy })
        entry.backend = evaluate(data)
        return { clientRequestId: data.clientRequestId, status: 'not_sent', revision: 1, error: { message: '离线测试已截获，无真实发送。' } }
      })
      await p.setViewport({ width: info.width || (task ? 840 : 1320), height: info.width ? 600 : 820, deviceScaleFactor: 1 })
      await p.goto('http://localhost/test')
      await p.addStyleTag({ content: renderer.outputFiles.find(f => f.path.endsWith('.css')).text })
      await p.addScriptTag({ content: renderer.outputFiles.find(f => f.path.endsWith('.js')).text })
      await p.evaluate(opts => window.mount(opts), { task, settings, inherited, fork, prompt, credential: info.credential })
      if (task) {
        await p.waitForSelector('.task-window-main .chat-scroll')
        await p.keyboard.down('Control'); await p.keyboard.press('n'); await p.keyboard.up('Control')
      }
      await p.waitForSelector('.welcome-composer-input', { visible: true })
      if (info.credential === 'cooldown') {
        const blocker = '[data-welcome-recovery-state="provider"]'
        await p.waitForSelector(blocker, { visible: true })
        assert.match(await p.$eval(blocker, node => node.innerText), /冷却.*12:13:14/)
        assert.equal(await p.$('[data-welcome-recovery-action="configure"]'), null)
        assert.equal(await p.$eval('[data-composer-action="connect"]', node => node.innerText.trim()), '连接设置')
        assert.equal(await p.$('[data-composer-action="send"]'), null)
        assert.equal(await p.$('.first-launch-onboarding'), null)
        const capture = 'cooldown-notice.png'
        await p.screenshot({ path: path.join(out, capture), captureBeyondViewport: false })
        report.screenshots[capture] = fileHash(path.join(out, capture))
        await p.waitForSelector(blocker, { hidden: true })
        const resumed = await p.evaluate(() => window.check())
        assert.equal(resumed.catalogRefreshes, 1)
        assert.equal(resumed.draft, prompt)
        assert.deepEqual(resumed.submissions, [])
        entry.cooldownExpiredWithoutSending = true
      }
      if (info.update) await p.evaluate(mode => window.updateStrategy(mode), info.update)
      await p.waitForFunction(mode => document.querySelector('[data-welcome-task-strategy]')?.dataset.welcomeTaskStrategy === mode, {}, expected)
      const submit = '[data-composer-action="send"]:enabled'
      await p.waitForSelector(submit, { visible: true })
      entry.visible = await p.evaluate(() => {
        const chip = document.querySelector('[data-welcome-task-strategy]'), bar = document.querySelector('.welcome-composer-bar')
        const box = chip.getBoundingClientRect()
        return { mode: chip.dataset.welcomeTaskStrategy, label: chip.innerText, width: box.width,
          overflow: bar.scrollWidth - bar.clientWidth, onScreen: box.x >= 0 && box.right <= innerWidth && box.bottom <= innerHeight }
      })
      assert.ok(entry.visible.onScreen && entry.visible.width > 0 && entry.visible.overflow <= 1, 'Strategy clipped: ' + JSON.stringify(entry.visible))
      const filename = id + '.png'
      await p.screenshot({ path: path.join(out, filename), captureBeyondViewport: false })
      report.screenshots[filename] = fileHash(path.join(out, filename))
      if (method === 'line') await p.evaluate(() => window.startLine())
      else if (method === 'click') await p.click(submit)
      else {
        await p.focus('.welcome-composer-input')
        await p.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })))
        assert.equal(await p.evaluate(() => window.log.submissions.length), 0)
        if (method === 'shortcut') {
          await p.keyboard.press('Enter')
          assert.equal(await p.evaluate(() => window.log.submissions.length), 0)
          await p.keyboard.down('Control')
        }
        await p.keyboard.press('Enter')
        if (method === 'shortcut') await p.keyboard.up('Control')
      }
      await p.waitForFunction(() => window.log.submissions.length + window.log.forkCalls.length > 0)
      await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const result = await p.evaluate(() => window.check())
      entry.ui = result
      assert.equal(result.configured, info.update || strategy)
      assert.deepEqual(result.rejected, [])
      assert.equal(result.activeId, task ? 'original' : null)
      if (task) assert.equal(result.original, 'view')
      if (fork) {
        assert.deepEqual(result.forkCalls, [{ taskStrategy: expected, forkFromSdkSessionId: 'original-sdk' }])
        assert.equal(result.submissions.length, 0)
      } else {
        assert.deepEqual(result.forkCalls, [])
        assert.deepEqual(result.submissions, [{ taskStrategy: expected, route: method === 'line' ? 'global' : 'provider', line: line.id }])
        verifyPolicy(entry.backend, expected)
      }
      entry.ok = true
      console.log('PASS', id, expected)
    } catch (error) {
      entry.error = String(error)
      console.error('FAIL', id, entry.error)
    } finally { await context.close(); save() }
  }
  report.local = []
  for (const scenario of ['edit', 'switch', 'edit-during-load', 'switch-mode', 'retry', 'failed-sync',
    'wrong-receipt', 'archive', 'too-long', 'en-320', 'zh-360']) {
    const item = { scenario, ok: false }
    report.local.push(item)
    const context = await browser.createBrowserContext()
    try {
      const p = await context.newPage()
      p.setDefaultTimeout(6500)
      p.on('pageerror', err => report.errors.push([scenario, String(err)]))
      await p.setRequestInterception(true)
      p.on('request', r => {
        if (r.url() === 'http://localhost/test') return r.respond({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' })
        if (r.url() === 'http://localhost/favicon.ico') return r.respond({ status: 204, body: '' })
        if (/^(?:data|blob):/.test(r.url())) return r.continue()
        report.requestsBlocked.push(scenario)
        r.abort()
      })
      const en = scenario === 'en-320'
      await p.setViewport({ width: en ? 320 : scenario === 'zh-360' ? 360 : 900, height: 700 })
      await p.goto('http://localhost/test')
      await p.addStyleTag({ content: renderer.outputFiles.find(f => f.path.endsWith('.css')).text })
      await p.addScriptTag({ content: renderer.outputFiles.find(f => f.path.endsWith('.js')).text })
      await p.evaluate(({ settings, scenario, prompt }) => {
        window.mount({ settings, prompt })
        window.setupReceipt(scenario, scenario === 'too-long' ? '字'.repeat(20001) : prompt)
      }, { settings: { ...config('execute'), language: en ? 'en' : 'zh' }, scenario, prompt })
      const action = '[data-welcome-local-plan]'
      await p.waitForSelector(action, { visible: true })
      const metrics = await p.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('[data-welcome-local-plan],[data-welcome-connect],[data-welcome-leave-plan]'))
        return { fits: document.documentElement.scrollWidth <= innerWidth, visible: buttons.map(button => {
          const r = button.getBoundingClientRect()
          return r.left >= 0 && r.right <= innerWidth && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) &&
            button.scrollWidth <= button.clientWidth + 1
        }) }
      })
      item.metrics = metrics
      if (scenario === 'too-long') {
        await p.focus('.welcome-composer-input')
        await p.keyboard.press('Enter')
        assert.ok(await p.$('[data-welcome-local-blocked]'))
        assert.ok(await p.$('[data-welcome-local-plan]:disabled'))
        const state = await p.evaluate(() => window.receiptState())
        assert.equal(state.draft.length, 20001)
        assert.equal(state.submissions.length + state.pending, 0)
        item.ok = true
        continue
      }
      assert.deepEqual(metrics, { fits: true, visible: [true, true, true] })
      await p.click(action)
      const interrupted = ['edit', 'switch', 'edit-during-load', 'switch-mode'].includes(scenario)
      if (interrupted) {
        await p.waitForFunction(() => !!window.advance)
        await p.evaluate(() => { window.changeTarget(); window.advance() })
      }
      if (interrupted || ['wrong-receipt', 'retry', 'failed-sync'].includes(scenario)) {
        const button = '[data-personal-task-request] button:enabled'
        await p.waitForSelector(button, { visible: true })
        const stale = await p.evaluate(() => window.receiptState())
        assert.equal(stale.pending, 1)
        assert.deepEqual(stale.selected, [])
        assert.equal(stale.draft, scenario.startsWith('edit') ? '下一条草稿' : prompt)
        if (interrupted) assert.equal(stale.syncs, scenario === 'edit-during-load' ? 1 : 0)
        if (scenario === 'wrong-receipt') {
          assert.equal(stale.syncs, 0)
          item.ok = true
          continue
        }
        await p.click(button)
      }
      await p.waitForFunction(() => window.selected.length > 0)
      const result = await p.evaluate(() => window.receiptState())
      item.result = result
      assert.deepEqual(result.selected, ['receipt'])
      assert.deepEqual(result.rejected, [])
      assert.equal(result.pending, 0)
      assert.equal(result.submissions.length, scenario === 'retry' ? 2 : 1)
      assert.equal(result.draft, scenario.startsWith('edit') ? '下一条草稿' : scenario === 'switch-mode' ? prompt : '')
      assert.equal(result.local, scenario.startsWith('edit'))
      if (scenario === 'archive') assert.deepEqual(result.reopened, { sdk: 'archived', activate: false })
      item.ok = true
    } catch (error) {
      item.error = String(error)
      console.error('FAIL', scenario, item.error)
    } finally { await context.close(); save() }
  }
} finally { await browser.close(); save() }
assert.deepEqual(report.errors, [])
assert.deepEqual(report.requestsBlocked, [])
assert.ok(report.cases.every(item => item.ok))
assert.ok(report.local.every(item => item.ok))
console.log('PASS', report.local.length, 'offline receipt and draft scenarios')
console.log('PASS', report.cases.length, 'UI cases,', report.contracts.length, 'default/scope combinations. Results:', out)
