#!/usr/bin/env node
'use strict'
// Run after electron-vite build. The only model is a credential-free loopback with synthetic usage.
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { createHash } = require('node:crypto')
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const { listen, profileEnvironment, withDesktop, element, click } = require('./session-restart-loopback-required.cjs')

const temp = mkdtempSync(join(tmpdir(), 'eg-budget-panel-'))
const out = process.argv[2] ? resolve(process.argv[2]) : temp
mkdirSync(out, { recursive: true })
const model = 'eg-budget-only'
const panel = '.task-budget-summary'
const result = { scope: 'Real Electron with a disposable local profile. Controlled loopback usage and model response. No tools or paid calls.',
  main: createHash('sha256').update(readFileSync(join(__dirname, '../out/main/index.js'))).digest('hex'),
  exits: [], checks: [], visibility: [], stage: 'start', calls: 0, unexpected: 0, errors: [], snapshots: {}, passed: false }
const check = (name, value) => { assert.ok(value, name); result.checks.push(name) }
let finish
const local = createServer(async (req, res) => {
  const credential = req.headers.authorization || req.headers['x-api-key']
  if (!credential && req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: model, object: 'model' }] }))
    return
  }
  if (credential || req.method !== 'POST' || req.url !== '/v1/chat/completions' || result.calls) {
    result.unexpected++
    res.writeHead(400).end()
    return
  }
  for await (const _ of req) { /* discard synthetic prompt */ }
  result.calls++
  finish = () => {
    const send = (delta, finish_reason, usage) => res.write('data: ' + JSON.stringify({
      id: 'eg-1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }], usage
    }) + '\n\n')
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
    send({ role: 'assistant', content: '本地核对完成。' }, null)
    send({}, 'stop', { prompt_tokens: 500, completion_tokens: 250, total_tokens: 750 })
    res.end('data: [DONE]\n\n')
  }
})

async function openPanel(page) {
  page.on('pageerror', reason => result.errors.push(reason.message.slice(0, 150)))
  result.visibility.push(await page.evaluate(() => document.visibilityState))
  for (const selector of ['.header-more > button', '[data-header-action="execution"]']) {
    await element(page, selector)
    await click(page, selector)
  }
  await element(page, panel + ' [data-budget-field="remaining"]')
}

async function read(page, id, label) {
  console.log('Reading budget', label)
  const receipt = await page.evaluate(async id => {
    const api = window.agentDesk
    const { startedAt, startState, billingDeadlineAt, billingDeadlineState, limitUsd, recordedSpentUsd,
      reservedCount, reservedUsd, uncertainCount, remainingState, remainingUsd, workItemId, goal } = await api.getTaskBudget(id)
    const runs = (await api.listSupervisorRuns({ projectId: goal.projectId })).filter(r => r.origin === 'task_run' &&
      r.goalId === goal.id && r.workItemId === workItemId && r.projectId === goal.projectId)
    const starts = (await api.listSupervisorEvents()).filter(e => runs.some(r => r.id === e.runId) &&
      e.toStatus === 'running' && ['run.started', 'run.observed'].includes(e.kind)).map(e => e.occurredAt)
    return { startedAt, startState, firstEvent: starts.length ? Math.min(...starts) : undefined, billingDeadlineAt,
      billingDeadlineState, limitUsd, recordedSpentUsd, reservedCount, reservedUsd, uncertainCount, remainingState, remainingUsd }
  }, id)
  result.snapshots[label] = receipt
  await page.waitForFunction((panel, receipt) => {
    const root = document.querySelector(panel)
    const field = name => root?.querySelector('[data-budget-field="' + name + '"] dd')
    const time = name => field(name)?.querySelector('time')?.dateTime
    const money = n => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 }).format(n)
    return root && !root.closest('details') && root.scrollWidth <= root.clientWidth + 1 &&
      field('spent')?.innerText === money(receipt.recordedSpentUsd) &&
      field('reserved')?.innerText === money(receipt.reservedUsd) &&
      field('remaining')?.innerText === money(receipt.remainingUsd) &&
      time('deadline') === new Date(receipt.billingDeadlineAt).toISOString() &&
      time('started') === (receipt.startedAt && new Date(receipt.startedAt).toISOString())
  }, { timeout: 11_000, polling: 120 }, panel, receipt)
  // Native windows stay hidden throughout this test. Capture measured, rendered values only.
  receipt.rendered = await page.$eval(panel, el => ({
    width: el.clientWidth, height: el.clientHeight, overflow: el.scrollWidth - el.clientWidth,
    fields: Object.fromEntries([...el.querySelectorAll('dd')].map(item => [item.parentElement.dataset.budgetField, item.innerText]))
  }))
  check(label + ' panel matches the projected ledger and supervisor events', receipt.startedAt === receipt.firstEvent &&
    receipt.limitUsd === 2.25 && receipt.billingDeadlineState === 'active' && receipt.uncertainCount === 0)
  return receipt
}

async function main() {
  const port = await listen(local)
  const env = profileEnvironment(temp, port)
  const cwd = join(env.USERPROFILE, 'Documents')
  const cutoff = Date.now() + 20 * 60_000
  let id
  try {
    await withDesktop(env, result, async (browser, page) => {
      result.stage = 'create isolated goal'
      id = await page.evaluate(async ({ port, cwd, model, cutoff }) => {
        const api = window.agentDesk
        if ((await api.listSessions()).length || (await api.listProviders()).length) throw Error('Expected an empty profile')
        const provider = await api.createProvider({ name: 'Local budget', baseUrl: 'http://127.0.0.1:' + port + '/v1',
          authMode: 'none', engine: 'openai', openaiProtocol: 'chat', models: [model],
          advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: 2048 }, modelProfiles: [{ model, contextWindow: 16384,
            pricing: { inputPerMillion: 12, outputPerMillion: 24, source: 'user' } }] } })
        if (!provider.ready || provider.hasToken) throw Error('Unexpected provider')
        const workspace = await api.createProjectWorkspace({ id: 'panel-test', name: 'Local task' })
        const objective = '只回复本地核对完成，不调用工具。'
        const { goal, workItem } = await api.createProjectGoalTask({ projectId: workspace.id, requestId: 'first', objective })
        const saved = await api.updateProjectGoal(goal.id, { budget: { currency: 'USD', amount: 2.25, billingDeadlineAt: cutoff } },
          { expectedRevision: goal.revision })
        if (saved?.budget?.billingDeadlineAt !== cutoff) throw Error('Deadline not retained')
        return (await api.createSession({ cwd, model, providerId: provider.id, routingScope: 'fixed', engine: 'openai',
          taskStrategy: 'plan', title: '核对本地名额', workspaceId: workspace.id, goalId: goal.id,
          workItemId: workItem.id, businessLineId: 'studio' })).id
      }, { port, cwd, model, cutoff })
      await page.waitForFunction(async id => (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle',
        { polling: 100, timeout: 15_000 }, id)
      result.stage = 'approve local plan'
      await page.evaluate(async id => {
        const api = window.agentDesk
        const { currentVersion } = await api.generateTaskPlan(id, { objective: '只回复本地核对完成，不调用工具。' })
        await api.approveTaskPlan(id, { version: currentVersion.version, digest: currentVersion.digest })
        await api.setTaskStrategy(id, 'execute')
        await api.openTaskWindow(id)
      }, id)
      const target = await browser.waitForTarget(t => t.type() === 'page' && t !== page.target() && t.url().startsWith('file:'), { timeout: 12000 })
      const task = await target.page()
      result.stage = 'task window'
      await element(task, '[data-task-window-session] .composer-input')
      await openPanel(task)
      const initial = await read(task, id, 'before')
      check('No invented charge or start before dispatch', initial.recordedSpentUsd === 0 && initial.reservedCount === 0 &&
        initial.billingDeadlineAt === cutoff && !initial.startedAt && !result.calls)
      result.stage = 'in-flight hold'
      await page.evaluate(id => { window.agentDesk.sendMessage(id, '按确认计划开始。').catch(() => {}) }, id)
      for (let n = 0; !finish && n < 140; n++) await new Promise(resolve => setTimeout(resolve, 100))
      assert.ok(finish, 'Expected one local request')
      // The loopback can receive the request before the supervisor persists
      // its start event. Keep the response pending and compare a complete hold.
      await task.waitForFunction(async id => {
        const budget = await window.agentDesk.getTaskBudget(id)
        return budget.reservedCount === 1 && budget.startState === 'started' && !!budget.startedAt
      }, { polling: 100, timeout: 11_000 }, id)
      const hold = await read(task, id, 'reserved')
      check('In-flight amount is reserved once', hold.startedAt && hold.reservedCount === 1 &&
        hold.reservedUsd > 0 && hold.remainingUsd === hold.limitUsd - hold.reservedUsd && hold.recordedSpentUsd === 0)
      finish()
      result.stage = 'automatic settlement'
      await page.waitForFunction(async id => (await window.agentDesk.getTaskBudget(id)).reservedCount === 0,
        { polling: 100, timeout: 15_000 }, id)
      const final = await read(task, id, 'settled')
      check('Single model receipt replaces the reserve', final.startedAt === hold.startedAt && final.reservedUsd === 0 &&
        Math.abs(final.recordedSpentUsd - .012) < 1e-9 && Math.abs(final.remainingUsd - 2.238) < 1e-9)
    })
    result.stage = 'restart into main window'
    await withDesktop(env, result, async (_browser, page) => {
      const card = '[data-session-id="' + id + '"] .session-card-open'
      await element(page, card)
      await click(page, card)
      await element(page, '.composer-input')
      await openPanel(page)
      const reopened = await read(page, id, 'restored')
      check('Clean restart preserves start, deadline and balance', reopened.startedAt === result.snapshots.settled.startedAt &&
        reopened.billingDeadlineAt === cutoff && reopened.remainingUsd === result.snapshots.settled.remainingUsd)
      await element(page, panel + ' > header button:enabled')
      await click(page, panel + ' > header button:enabled')
      await element(page, panel + ' details > summary')
      await click(page, panel + ' details > summary')
      await element(page, panel + ' details[open] p')
      check('Details expand independently', !await page.$eval('.goal-continuation-panel', el => el.open))
    })
    check('Single credential-free loopback, normal exits, no page errors', result.calls === 1 && !result.unexpected &&
      !result.errors.length && result.exits.length === 2 && !result.exits.some(code => code !== 0))
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    result.error = String(error.message).replaceAll(temp, '<isolated profile>').split('\n')[0]
    process.exitCode = 1
  } finally {
    local.closeAllConnections()
    await new Promise(resolve => local.close(resolve))
    writeFileSync(join(out, 'report.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result, null, 2))
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
