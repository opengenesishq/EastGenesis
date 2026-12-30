#!/usr/bin/env node
'use strict'
// Run after electron-vite build. A provider must never receive even a single
// request in this case. Use a real desktop, an empty test profile and no keys.
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { createHash } = require('node:crypto')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { listen, profileEnvironment, withDesktop } = require('./session-restart-loopback-required.cjs')

const temp = mkdtempSync(join(tmpdir(), 'eg-deadline-'))
const result = { passed: false, stage: 'start', httpRequests: 0, exits: [], checks: [], resume: {},
  main: createHash('sha256').update(readFileSync(join(__dirname, '../out/main/index.js'))).digest('hex') }
const local = createServer((_req, res) => {
  result.httpRequests++
  res.writeHead(403).end()
})

async function createTask(page, port, cwd, cutoff, dueAt, mode) {
  return page.evaluate(async ({ port, cwd, cutoff, dueAt, mode }) => {
    const api = window.agentDesk
    if ((await api.listSessions()).length || (await api.listProviders()).length) throw Error('Expected a clean profile')
    const model = 'eg-deadline-only'
    const provider = await api.createProvider({ name: 'Local cutoff', baseUrl: 'http://127.0.0.1:' + port + '/v1',
      authMode: 'none', engine: 'openai', openaiProtocol: 'chat', models: [model],
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: 2048 },
        modelProfiles: [{ model, contextWindow: 16384, pricing: { inputPerMillion: 1, outputPerMillion: 2, source: 'user' } }] } })
    if (!provider.ready || provider.hasToken) throw Error('Unexpected provider')
    const workspace = await api.createProjectWorkspace({ id: 'deadline-test', name: 'Local deadline' })
    const objective = '在本地总结任务，不调用工具。'
    let goal, workItem
    if (mode === 'combined') {
      const task = await api.createProjectGoalTask({ projectId: workspace.id, requestId: 'first', objective })
      goal = task.goal
      workItem = task.workItem
      if (goal.dueAt || workItem.dueAt) throw Error('Expected an undated task')
    } else {
      goal = await api.createProjectGoal({ projectId: workspace.id, title: '本地截止校验', objective, dueAt,
        status: 'running', acceptance: [{ id: 'result', criterion: objective, required: true }] })
      workItem = await api.createProjectWorkItem({ projectId: workspace.id, goalId: goal.id, title: goal.title,
        businessLineId: 'studio', type: 'custom', status: 'ready', description: objective, acceptanceSpec: goal.acceptance })
    }
    const patch = { budget: { billingDeadlineAt: cutoff }, ...(mode === 'combined' ? { dueAt } : {}) }
    await api.updateProjectGoal(goal.id, patch, { expectedRevision: goal.revision })
    const meta = await api.createSession({ cwd, model, providerId: provider.id, routingScope: 'fixed', engine: 'openai',
      taskStrategy: 'plan', title: '本地截止校验', workspaceId: workspace.id, goalId: goal.id,
      workItemId: workItem.id, businessLineId: 'studio' })
    return { id: meta.id, objective }
  }, { port, cwd, cutoff, dueAt, mode })
}

async function verifyRefusal(page, task, cutoff, dueAt) {
  const report = await page.evaluate(async ({ id, cutoff, dueAt }) => {
    const api = window.agentDesk
    const session = async () => (await api.listSessions()).find(s => s.id === id)
    const meta = await session()
    const goal = await api.getProjectGoal(meta.goalId)
    const item = await api.getProjectWorkItem(meta.workItemId)
    const plan = await api.getTaskPlan(id)
    const runs = async () => (await api.listSupervisorRuns({ projectId: meta.workspaceId })).filter(r =>
      r.origin === 'task_run' && r.goalId === goal.id && r.workItemId === meta.workItemId).length
    const before = await runs()
    const accepted = await api.sendMessage(id, '按已确认计划执行。')
    const messages = (await api.getTranscript(id)).map(item => item.event)
    const budget = await api.getTaskBudget(id)
    return {
      approved: plan.approvalStatus === 'approved' && plan.approvedVersion === 1 && meta.taskStrategy === 'execute',
      dueLater: goal.dueAt === dueAt && item.dueAt === dueAt && dueAt > Date.now(),
      deadlineMatches: budget.billingDeadlineAt === cutoff && goal.budget?.billingDeadlineAt === cutoff &&
        item.inheritedGoalContract.budget?.billingDeadlineAt === cutoff,
      accepted, state: budget.billingDeadlineState, start: budget.startState,
      cost: budget.recordedSpentUsd, reserved: budget.reservedCount, uncertain: budget.uncertainCount,
      before, after: await runs(),
      actions: messages.filter(e => /^(tool-|permission-|assistant-message)/.test(e.kind)).length,
      reason: (await session()).lastError || messages.findLast(e => e.kind === 'status' && e.error)?.error
    }
  }, { id: task.id, cutoff, dueAt })
  result.checks.push({ mode: result.mode, stage: result.stage, ...report })
  assert.equal(report.approved, true)
  assert.equal(report.dueLater, true)
  assert.equal(report.deadlineMatches, true)
  assert.equal(report.accepted, false)
  assert.match(report.reason, /收费截止/)
  assert.doesNotMatch(report.reason, /预算已用尽|budget_exhausted/)
  assert.equal(report.state, 'expired')
  assert.equal(report.start, 'pending')
  assert.deepEqual([report.before, report.after, report.cost, report.reserved, report.uncertain, report.actions, result.httpRequests],
    [0, 0, 0, 0, 0, 0, 0])
}

async function exercise(port, mode) {
  result.mode = mode
  const env = profileEnvironment(join(temp, mode), port)
  const cutoff = Date.now() - 60_000
  const dueAt = Date.now() + 3_600_000
  let task
  await withDesktop(env, result, async (_browser, page) => {
    result.stage = 'create task'
    task = await createTask(page, port, join(env.USERPROFILE, 'Documents'), cutoff, dueAt, mode)
    await page.waitForFunction(async id => (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle',
      { timeout: 15_000, polling: 100 }, task.id)
    result.stage = 'approve plan'
    await page.evaluate(async ({ id, objective }) => {
      const api = window.agentDesk
      const { currentVersion } = await api.generateTaskPlan(id, { objective })
      await api.approveTaskPlan(id, { version: currentVersion.version, digest: currentVersion.digest })
      await api.setTaskStrategy(id, 'execute')
    }, task)
    result.stage = 'first refusal'
    await verifyRefusal(page, task, cutoff, dueAt)
  })
  result.stage = 'restart and retry'
  await withDesktop(env, result, async (_browser, page) => {
    // A refusal can move a session to history. Reopen that exact conversation
    // and retain the approved plan, never create a substitute task.
    result.resume[mode] = await page.evaluate(async id => {
      const api = window.agentDesk
      const old = (await api.listHistory()).find(s => s.id === id)
      if (!old?.sdkSessionId || !old.goalId || !old.workItemId) throw Error('Missing original task in history')
      const active = (await api.listSessions()).find(s => s.id === id)
      const next = active || await api.createSession({
        cwd: old.cwd, model: old.model, providerId: old.providerId, routingScope: old.routingScope,
        engine: old.engine, taskStrategy: old.taskStrategy, title: old.title, resumeSdkSessionId: old.sdkSessionId,
        workspaceId: old.workspaceId, goalId: old.goalId, workItemId: old.workItemId, businessLineId: old.businessLineId
      })
      return { mode: active ? 'active' : 'history', sameTask: next.id === id && next.sdkSessionId === old.sdkSessionId &&
        next.goalId === old.goalId && next.workspaceId === old.workspaceId && next.workItemId === old.workItemId }
    }, task.id)
    assert.equal(result.resume[mode].sameTask, true)
    await page.waitForFunction(async id => ['idle', 'error'].includes((await window.agentDesk.listSessions()).find(s => s.id === id)?.status),
      { timeout: 15_000, polling: 100 }, task.id)
    await verifyRefusal(page, task, cutoff, dueAt)
  })
}

async function main() {
  try {
    const port = await listen(local)
    for (const mode of ['separate', 'combined']) await exercise(port, mode)
    delete result.mode
    assert.deepEqual(result.exits, [0, 0, 0, 0])
    assert.equal(result.httpRequests, 0)
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    result.error = String(error.message ?? error).replaceAll(temp, '<isolated profile>').split('\n')[0]
    process.exitCode = 1
  } finally {
    local.closeAllConnections()
    await new Promise(resolve => local.close(resolve))
    const json = JSON.stringify(result, null, 2) + '\n'
    if (process.argv[2]) writeFileSync(process.argv[2], json)
    process.stdout.write(json)
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
