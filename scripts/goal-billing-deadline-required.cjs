/* node --import tsx scripts/goal-billing-deadline-required.cjs [report.json]
 * The goal, WorkItem, Supervisor and reservation stores are real. Time, transport
 * and the attempt receipt writer are synthetic. No network or user profile. */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { create, report } = require('./lib/provider-routing-fixture.cjs')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store.ts')
const { openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service.ts')
const { SupervisorStateStore } = require('../src/main/task/supervisor-state.ts')
const { createTaskRun } = require('../src/main/task/task-run.ts')
const { buildTaskSnapshot, saveTaskSnapshot } = require('../src/main/task/task-snapshot.ts')
const { reserveSupervisorRunForSend, ensureSupervisorRunBinding } = require('../src/main/task/supervisor-taskrun-bridge.ts')
const { executeSupervisorSessionControl } = require('../src/main/task/supervisor-session-control.ts')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
const { readTaskBudget } = require('../src/main/budget/task-budget-projection.ts')
const { assertRequestBillingDeadline } = require('../src/main/budget/request-billing-deadline.ts')
const { reserveRequestBudget, settleRequestBudget, readBudgetDocument } = require('../src/main/budget/request-budget-store.ts')
const { nativeBudgetScope, nativeRequestBudgetInput } = require('../src/main/model/native-request-budget.ts')
const { executePersistedModelAttempt } = require('../src/main/task/model-attempt-runtime.ts')
const { createVoiceInputService } = require('../src/main/voice-input/service.ts')
const { reserveVoiceInputBudget } = require('../src/main/voice-input/budget.ts')
const { goalContinuationBudget } = require('../src/shared/goal-continuation-budget.ts')
const { goalContinuationDecision } = require('../src/main/routines/goal-continuation-policy.ts')
const { goalFormValues } = require('../src/renderer/src/components/studio/goal-form.ts')
const { localBillingDeadline, parseBillingDeadline } = require('../src/renderer/src/lib/goal-billing-deadline.ts')

const results = report('goal-billing-deadline')
const root = process.env.CAOGEN_USER_DATA
const providerId = create().id, model = 'gpt-4o'
const meta = { id: 'session', workspaceId: 'project', workItemId: 'item', goalId: 'goal', createdAt: Date.now(),
  title: 'First task', cwd: root, childTaskId: 'task', digitalWorkerBinding: { kind: 'unscoped' },
  providerId, model, engine: 'openai', permissionMode: 'default', status: 'idle', taskStrategy: 'execute', costUsd: 0,
  usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
const task = createTaskRun({ id: 'frozen', sessionId: meta.id, taskId: meta.childTaskId, digitalWorkerBinding: meta.digitalWorkerBinding })
const expired = { code: 'ROUTING_BUDGET_EXHAUSTED' }, invalid = { code: 'ROUTING_INVALID_BUDGET' }
const T = Date.now() + 600_000
let tick = T - 1
const scope = () => nativeBudgetScope(meta, { rootDir: root })
const view = (owner = meta) => readTaskBudget(owner, [], root, tick)
const request = () => nativeRequestBudgetInput({ rootDir: root, meta, providerId, model,
  body: { model, messages: [{ role: 'user', content: 'fixture' }], max_tokens: 16 } })
const held = id => readBudgetDocument(root).reservations.find(entry => entry.id === id)
const send = async (id, budgetScope, beforeDispatch, onDispatch) => executePersistedModelAttempt({
  id, sessionId: meta.id, runId: task.id, requestId: id + '-request', providerId, model,
  protocol: 'openai.chat-completions', adapterVersion: 'fixture', rootDir: root, routeReason: 'fixture', context: {}, budgetScope
}, onDispatch, { success: () => ({ costUsd: .15 }), dependencies: {
  now: () => tick, getRetryAuthorization: async () => undefined,
  start: async input => { await beforeDispatch(); return { ...input, revision: 1 } },
  complete: async (attemptId, input) => ({ ...input, id: attemptId, revision: 2 })
} })

async function checkGoalMoney(workspacePath) {
  const raw = fs.readFileSync(workspacePath, 'utf8')
  const peer = { ...meta, id: 'session-b', workItemId: 'other' }
  const peerScope = () => nativeBudgetScope(peer, { rootDir: root })
  const change = edit => {
    const state = JSON.parse(raw)
    edit(state.goals.find(item => item.id === meta.goalId))
    fs.writeFileSync(workspacePath, JSON.stringify(state))
  }
  const before = readBudgetDocument(root)
  try {
    for (const edit of [
      goal => { delete goal.budget.amount },
      goal => { goal.budget.amount = 11 },
      goal => { goal.budget.amount = 0 },
      goal => { delete goal.contract.budget.amount },
      goal => { goal.contract.budget.amount = 9 },
      goal => { goal.contract.budget.currency = 'CNY' },
      goal => { goal.budget.currency = 'CNY' },
      goal => { goal.budget.amount = goal.contract.budget.amount = 0; goal.contract.budget.currency = 'EUR' },
      goal => { goal.contract.budget.currency = '' },
      goal => { goal.budget.currency = null },
      goal => { goal.contract = null },
      goal => { goal.budget = goal.contract.budget = [] }
    ]) {
      change(edit)
      assert.throws(scope, invalid, edit.toString())
      assert.throws(peerScope, invalid, edit.toString())
      assert.equal(view().state, 'unavailable')
      assert.equal(view(peer).remainingState, 'unknown')
    }
    assert.deepEqual(readBudgetDocument(root), before)
    results.pass('inconsistent amounts, invalid currencies and malformed budget copies block both siblings without a new hold')

    change(goal => { delete goal.contract })
    assert.equal(view().limitUsd, 10)
    assert.equal(scope().billingDeadlineAt, T + 60_000)
    change(goal => { delete goal.budget.currency; goal.contract.budget.currency = ' usd ' })
    assert.equal(peerScope().aggregateBudgets[0].limitUsd, 10)
    assert.throws(() => reserveRequestBudget({ rootDir: root, id: 'over', scope: scope(),
      kind: 'model', providerId, model, estimatedUsd: 11 }), { code: 'ROUTING_BUDGET_UNAFFORDABLE' })
    change(goal => { goal.budget.amount = goal.contract.budget.amount = 0 })
    assert.equal(view().remainingState, 'unlimited')
    assert.equal(scope().billingDeadlineAt, T + 60_000)
    results.pass('legacy flat goals, implicit USD, normalized currency and zero amount preserve existing limits and deadlines')
  } finally { fs.writeFileSync(workspacePath, raw) }

  const recorded = view().recordedSpentUsd
  const pending = { ...request(), estimatedUsd: .15 }
  const sibling = { rootDir: root, id: 'peer-hold', scope: peerScope(), kind: 'media', providerId, estimatedUsd: 6 }
  reserveRequestBudget(sibling)
  assert.equal(view().reservedUsd, 6)
  let sends = 0
  try {
    await assert.rejects(send('money-edited', pending, () => {
      assert.equal(held('model:money-edited').status, 'reserved')
      change(goal => { goal.contract.budget.currency = 'CNY' })
      assert.throws(peerScope, invalid)
      settleRequestBudget({ rootDir: root, id: sibling.id, status: 'settled', actualUsd: 1 })
    }, async () => { sends++ }), invalid)
    assert.equal(sends, 0)
    assert.equal(held('model:money-edited').status, 'released')
    assert.equal(held(sibling.id).actualUsd, 1)
  } finally { fs.writeFileSync(workspacePath, raw) }
  assert.equal(view(peer).reservedCount, 0)
  assert.ok(Math.abs(view().recordedSpentUsd - recorded - 1) < 1e-9)
  results.pass('a queued request rechecks the contract, releases its own hold and preserves the sibling settlement')
}

async function main() {
  const workspace = await openProjectWorkspaceStore(root)
  const projectId = meta.workspaceId, goalId = meta.goalId
  await workspace.createWorkspace({ id: projectId, name: 'Offline test' })
  const dueAt = T - 100_000
  const commands = await openProjectWorkspaceCommandService(root)
  let goal = await commands.createGoal({ id: goalId, projectId, title: 'Read', objective: 'Read a document', dueAt })
  await commands.createWorkItem({ id: meta.workItemId, projectId, goalId, title: 'First task' })
  await commands.createWorkItem({ id: 'other', projectId, goalId, title: 'Other task' })
  const save = async budget => { goal = await commands.updateGoal(goalId, { budget }, { expectedRevision: goal.revision }) }
  const supervisor = new SupervisorStateStore(root, { now: () => tick })
  const bind = { rootDir: root, store: supervisor }
  const originalClock = Date.now
  Date.now = () => tick
  try {
    assert.equal(scope().billingDeadlineAt, undefined)
    assert.equal(view().billingDeadlineState, 'unset')
    assert.equal(goalContinuationBudget(view(), meta), 'available')
    assertRequestBillingDeadline(scope())
    results.pass('past delivery date alone and legacy goals do not impose a billing limit')

    for (const value of [null, '123', -1, 0, 2.5, Infinity, NaN, 8_640_000_000_000_001]) {
      await assert.rejects(save({ billingDeadlineAt: value }), { code: 'invalid_input' })
      assert.throws(() => assertRequestBillingDeadline({ billingDeadlineAt: value }), invalid)
    }
    assert.equal((await workspace.getGoal(goalId)).revision, goal.revision)
    results.pass('invalid or unrepresentable billing times are refused without modifying the goal')

    await save({ billingDeadlineAt: T })
    assert.equal(goal.contract.budget.billingDeadlineAt, T)
    assert.equal(goal.dueAt, dueAt)
    assert.equal((await workspace.getWorkItem(meta.workItemId)).inheritedGoalContract.budget.billingDeadlineAt, T)
    assert.equal(scope().billingDeadlineAt, T)
    assert.equal(scope().aggregateBudgets, undefined)
    const ready = view()
    assert.equal(ready.billingDeadlineState, 'active')
    assert.equal(ready.remainingState, 'unlimited')
    assert.equal(goalContinuationBudget(ready, meta, tick), 'available')
    results.pass('time-only limits propagate to the contract, work item, request scope and read projection')

    const reservation = { rootDir: root, id: 'held', kind: 'model', providerId, model, scope: scope(), estimatedUsd: .2 }
    reserveRequestBudget(reservation)
    for (tick of [T, T + 1]) {
      assert.throws(() => reserveRequestBudget(reservation), expired)
      assert.throws(() => reserveRequestBudget({ ...reservation, id: 'never' }), expired)
      assert.equal(view().billingDeadlineState, 'expired')
      assert.equal(goalContinuationBudget(ready, meta), 'expired')
      assert.equal(goalContinuationBudget(view(), meta, T - 5), 'expired')
    }
    assert.equal(held('never'), undefined)
    settleRequestBudget({ rootDir: root, id: 'held', status: 'settled', actualUsd: .11 })
    assert.equal(view().recordedSpentUsd, .11)
    results.pass('T-1 allows, T and T+1 block new and repeated reservations while settlement remains available')

    await assert.rejects(reserveSupervisorRunForSend(meta, task, bind), { code: 'budget_exhausted' })
    assert.equal((await supervisor.listRuns()).length, 0)
    await assert.rejects(supervisor.createRun({ id: 'forged-time', projectId, goalId, workItemId: meta.workItemId,
      createdAt: T - 25, budget: goal.budget }, { now: T - 25, forDispatch: true }), { code: 'budget_exhausted' })
    assert.equal((await supervisor.listRuns()).length, 0)
    results.pass('expired requests do not consume a new Supervisor run, including a backdated creation time')

    tick = T - 1
    const waiting = request()
    let sent = 0
    await assert.rejects(send('blocked', waiting, () => { tick = T }, async () => { sent++ }), expired)
    assert.equal(sent, 0)
    assert.equal(held('model:blocked').status, 'released')
    assert.equal(held('model:blocked').actualUsd, 0)
    results.pass('expiry between reservation and actual model dispatch never calls transport and releases the hold')

    tick = T - 1
    await save({ billingDeadlineAt: T + 60_000 })
    const tightened = request()
    await assert.rejects(send('edited', tightened, () => save({ billingDeadlineAt: tick }), async () => { sent++ }), expired)
    assert.equal(sent, 0)
    assert.equal(held('model:edited').status, 'released')
    await save({ billingDeadlineAt: T + 60_000 })
    assert.equal(tightened.refreshScope().billingDeadlineAt, T - 1)
    results.pass('tightening during a queued attempt is observed and a later extension cannot revive the old request')

    await save({ billingDeadlineAt: T })
    await send('inflight', request(), () => {}, async () => { sent++; tick = T + 1 })
    assert.equal(sent, 1)
    assert.equal(held('model:inflight').actualUsd, .15)
    assert.equal(held('model:inflight').status, 'settled')
    await assert.rejects(send('retry', request(), () => {}, async () => { sent++ }), expired)
    assert.equal(held('model:retry'), undefined)
    assert.equal(sent, 1)
    results.pass('a request already dispatched may settle after expiry, but a later retry cannot start')

    tick = T - 1
    let uploads = 0
    const voice = createVoiceInputService({
      target: () => ({ providerId, model, identity: 'voice', providerName: 'local', baseUrl: 'http://127.0.0.1:1' }),
      saveUsage: () => {}, reserve: (target, id) => reserveVoiceInputBudget(root, id, target, scope),
      execute: async (_target, _form, _signal, beforeSend) => { tick = T; beforeSend(); uploads++; return 'unexpected' }
    })
    const voiceId = randomUUID()
    const preparationId = voice.prepare(1, meta.id).preparationId
    await assert.rejects(voice.transcribe(1, { preparationId, requestId: voiceId,
      audio: new ArrayBuffer(64), durationMs: 500, mimeType: 'audio/wav' }), expired)
    assert.equal(uploads, 0)
    assert.equal(held('voice-input:' + voiceId).status, 'released')
    results.pass('voice transcription rechecks before upload, sends no audio after expiry and releases the hold')

    tick = T - 1
    await save({ billingDeadlineAt: T, amount: 4, currency: 'USD' })
    const frozen = await reserveSupervisorRunForSend(meta, task, bind)
    taskRuntimeRegistry.set(meta.id, task)
    await supervisor.authorizeTurn(task.id)
    await save({ billingDeadlineAt: T + 60_000, amount: 8 })
    assert.equal(view().billingDeadlineAt, T)
    assert.equal(view().limitUsd, 4)
    tick = T
    await assert.rejects(supervisor.authorizeTurn(task.id), { code: 'budget_exhausted' })
    await assert.rejects(reserveSupervisorRunForSend(meta, task, bind), { code: 'budget_exhausted' })
    assert.throws(() => assertRequestBillingDeadline(scope()), expired)
    assert.equal(view({ ...meta, workItemId: 'other' }).state, 'unavailable')
    const other = view({ ...meta, id: 'session-b', workItemId: 'other' })
    assert.equal(other.billingDeadlineAt, T + 60_000)
    assert.equal(other.limitUsd, 8)
    results.pass('a frozen run keeps tighter controls, mismatched bindings fail closed and sibling tasks are isolated')

    taskRuntimeRegistry.delete(meta.id)
    await save({})
    const restart = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '-e',
      "const {readTaskBudget} = require('./src/main/budget/task-budget-projection.ts'); " +
      'console.log(JSON.stringify(readTaskBudget(JSON.parse(process.argv[1]), [], process.argv[2], Number(process.argv[3]))))',
      JSON.stringify(meta), root, String(tick)], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }))
    assert.equal(restart.billingDeadlineAt, T)
    assert.equal(restart.billingDeadlineState, 'expired')
    assert.equal(restart.limitUsd, 4)
    assert.throws(() => assertRequestBillingDeadline(scope()), expired)
    results.pass('a second process before runtime rebinding preserves the earlier deadline and lower amount after goal limits are cleared')

    const current = { workspaceActive: true, meta, goal, workItem: await workspace.getWorkItem(meta.workItemId),
      supervisorRuns: [frozen], taskRuns: [], budget: { ...ready, billingDeadlineState: 'unset', billingDeadlineAt: undefined, goalBillingDeadlineAt: undefined } }
    const routine = { goalContinuation: { maxTurns: 10 } }
    assert.equal(goalContinuationDecision(routine, 'r', current, T).status, 'limited')
    current.supervisorRuns = [{ ...frozen, status: 'completed' }]
    assert.equal(goalContinuationDecision(routine, 'r', current, T).action, 'continue')
    assert.equal(goalContinuationBudget({ ...ready, billingDeadlineAt: NaN }, meta), 'unknown')
    assert.equal(goalContinuationBudget({ ...ready, workItemId: 'other' }, meta), 'unknown')
    results.pass('continuation checks the open run even with a stale projection, and ignores finished runs')

    await saveTaskSnapshot(buildTaskSnapshot({ meta, run: task, transcript: [], lastSeq: 0, eventCount: 0,
      reason: 'created', now: tick }), root)
    const recovered = await ensureSupervisorRunBinding(meta, task, bind)
    assert.equal(recovered.supervisorRun.budget.billingDeadlineAt, T)
    const claim = await supervisor.acquireLease(task.id, { ownerId: 'fixture' })
    const { ownerId, id: leaseId, fencingToken } = claim.lease
    let replayed = false
    await assert.rejects(executeSupervisorSessionControl(supervisor, root, { runId: task.id, action: 'resume',
      options: { ownerId, leaseId, fencingToken, expectedRevision: claim.revision } }, {
      resolve: async () => ({ session: { meta }, taskRun: task }), resume: async () => { replayed = true }
    }), { code: 'budget_exhausted' })
    assert.equal(replayed, false)
    assert.equal((await supervisor.getRun(task.id)).revision, claim.revision)
    await supervisor.observeRun(task.id, { sourceEventId: 'terminal', taskRunStatus: 'failed',
      usage: { input: 1, output: 1, cacheRead: 0, cacheCreation: 0 }, costUsd: .15, observedAt: tick })
    await assert.rejects(supervisor.authorizeRetry(task.id, { now: T - 1 }), { code: 'budget_exhausted' })
    assert.equal((await supervisor.getRun(task.id)).retryCount, 0)
    assert.equal(view().billingDeadlineState, 'unset')
    assert.equal(view().remainingState, 'unlimited')
    taskRuntimeRegistry.set(meta.id, { ...task, status: 'failed' })
    assert.equal(view().frozenRunLimitUsd, 4)
    assert.equal(view().limitUsd, undefined)
    assert.equal(view().billingDeadlineState, 'unset')
    taskRuntimeRegistry.delete(meta.id)
    results.pass('binding and accounting remain possible after expiry, but a backdated retry cannot reopen a frozen run')

    await save({ billingDeadlineAt: T + 60_000 })
    const workspacePath = path.join(root, 'project-workspace.json')
    const raw = fs.readFileSync(workspacePath, 'utf8')
    try {
      const malformed = JSON.parse(raw)
      delete malformed.goals[0].budget.billingDeadlineAt
      fs.writeFileSync(workspacePath, JSON.stringify(malformed))
      assert.throws(scope, invalid)
      assert.equal(view().state, 'unavailable')
      malformed.goals[0].contract.budget.billingDeadlineAt = malformed.goals[0].budget.billingDeadlineAt = 'later'
      fs.writeFileSync(workspacePath, JSON.stringify(malformed))
      assert.throws(scope, invalid)
      assert.equal(view().state, 'unavailable')
    } finally { fs.writeFileSync(workspacePath, raw) }
    results.pass('corrupt or inconsistent persisted deadlines cannot be mistaken for no limit')

    await save({ amount: 10, currency: 'USD', billingDeadlineAt: T + 60_000 })
    await checkGoalMoney(workspacePath)
    await save({ billingDeadlineAt: T + 60_000 })

    const data = new FormData()
    for (const key of ['title', 'objective']) data.set(key, goal[key])
    data.set('risk', goal.riskLevel)
    assert.equal(goalFormValues(data, goal).contract.budget.billingDeadlineAt, T + 60_000)
    data.set('budget-deadline', localBillingDeadline(T + 60_000))
    assert.equal(goalFormValues(data, goal).contract.budget.billingDeadlineAt, T + 60_000)
    data.set('budget-deadline', '')
    await save(goalFormValues(data, goal).contract.budget)
    assert.equal(view().billingDeadlineState, 'unset')
    assert.equal(goal.dueAt, dueAt)
    assert.equal((await workspace.getWorkItem(meta.workItemId)).inheritedGoalContract.budget?.billingDeadlineAt, undefined)
    results.pass('unchanged or omitted form input preserves exact time, clearing the final limit removes it independently of delivery')

    const priorTZ = process.env.TZ
    try {
      process.env.TZ = 'America/New_York'
      assert.throws(() => parseBillingDeadline('2026-03-08T02:30'), RangeError)
      assert.throws(() => parseBillingDeadline('2026-02-29T11:00'), RangeError)
      const repeatedHour = Date.parse('2026-11-01T01:15:27.500-05:00')
      assert.equal(parseBillingDeadline('2026-11-01T01:15', repeatedHour), repeatedHour)
      const local = parseBillingDeadline('2026-12-28T11:35')
      assert.equal(local, Date.parse('2026-12-28T16:35Z'))
      process.env.TZ = 'Asia/Shanghai'
      assert.equal(localBillingDeadline(local), '2026-12-29T00:35')
      assert.equal(parseBillingDeadline('2026-12-29T00:35', local), local)
    } finally { if (priorTZ === undefined) delete process.env.TZ; else process.env.TZ = priorTZ }
    results.pass('local time rejects nonexistent dates, preserves repeated DST hours and exact UTC instants across time zones')

    results.end()
  } finally {
    Date.now = originalClock
    taskRuntimeRegistry.delete(meta.id)
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
