'use strict'
// node --import tsx scripts/verify-r404-parallel-manager.cjs
// Real SessionManager, parent controls and temporary SQLite snapshots. Child
// creation, approval decisions, executor handoff and UI are in-memory fixtures.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { mkdtempSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const { setImmediate: tick } = require('node:timers/promises')
const root = mkdtempSync(join(require('node:os').tmpdir(), 'eg-parallel-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CAOGEN_USER_DATA', 'CAOGEN_HOME', 'ELECTRON_OVERRIDE_DIST_PATH']) {
  process.env[key] = root
}
let prohibited = 0
global.fetch = require('node:net').Socket.prototype.connect = () => { prohibited++; throw Error('Network disabled') }
const original = Module._load
Module._load = function(name, ...args) {
  if (name === 'electron') return {
    app: { getPath: () => root, isPackaged: false, getAppPath: () => process.cwd() }, BrowserWindow: { getAllWindows: () => [] }
  }
  return original.call(this, name, ...args)
}
const { sessionManager } = require('../src/main/sessionManager.ts')
const { createTaskRun, transitionTaskRun } = require('../src/main/task/task-run.ts')
const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot, flushTaskSnapshotMutations, recordStoppedDagReceipt,
  deleteTaskSnapshot, taskSnapshotsDbFile } = require('../src/main/task/task-snapshot.ts')
const { isTaskSnapshotRecord } = require('../src/main/task/task-snapshot-validation.ts')
const { TaskDagScheduler } = require('../src/main/agent/dag-scheduler.ts')
Module._load = original
const noop = () => {}
const passed = [], failed = []
const ok = { ok: true, resultText: 'verified child receipt' }
const bad = { ok: false, error: 'simulated child failure' }
const step = (id, dependencies = []) => ({ id, dependencies, prompt: id, title: id, role: 'general', description: id, workItemId: 'item-' + id })
let serial = 0
async function check(name, run) {
  try { await run(); passed.push(name) }
  catch (error) { failed.push(name); console.error(name, error.message, error.stack?.split('\n').find(s => s.includes('verify-r404-parallel-manager.cjs:'))) }
}

function fixture(hooks = {}) {
  const m = new sessionManager.constructor()
  const parent = 'owner-' + ++serial
  const meta = { id: parent, title: parent, status: 'idle', cwd: root, taskStrategy: 'execute', model: 'auto', engine: 'openai',
    providerId: 'simulated', permissionMode: 'default', createdAt: Date.now(), costUsd: 0, contextTokens: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, digitalWorkerBinding: { kind: 'unscoped' } }
  const dag = { id: 'graph-' + parent, title: parent, source: 'approved-plan', complexity: 'multi', createdAt: 1,
    tasks: hooks.tasks || [step('a'), step('b', ['a'])] }
  const input = { dag, taskTimeoutMs: hooks.timeout || 0, maxRetries: 1 }
  const sent = [], created = [], interrupted = [], published = [], finished = [], rejected = [], saved = []
  const graph = () => m.dagSchedulers.get(dag.id)
  const run = transitionTaskRun(createTaskRun({ sessionId: parent, taskId: parent, digitalWorkerBinding: meta.digitalWorkerBinding }), 'executing')
  m.taskRuns.set(parent, run)
  m.sessions.set(parent, { meta, interrupt: async () => {}, dispose: async () => { meta.status = 'closed' },
    emitSyntheticEvent: e => published.push(e) })
  m.taskPlans = { assertExecution: hooks.authorize || noop }
  m.dispatch = (_id, event) => { published.push(event) }
  m.council = { stopForParent: noop, snapshots: () => [] }
  m.workflow = { flush: noop }
  m.dagFinalizationCoordinator = { hasIncomplete: () => false }
  m.modelAttemptRecoveryGate = { shouldPreserveAfterRefresh: () => false, clearSession: noop }
  m.whenInitialized = async () => {}
  m.persistActiveSessions = noop
  m.persistBindAndDeleteActiveTaskSnapshot = noop
  m.persistDagProvisioning = noop
  m.acknowledgeSessionCreation = noop
  m.finishTaskDag = async (_id, view) => { finished.push(view) }
  const prepare = () => buildTaskSnapshot({ meta, transcript: [], lastSeq: 0, eventCount: 0, reason: 'shutdown',
    run: m.taskRuns.get(parent), subtasks: m.snapshotSubtasksFor(parent),
    dagExecutions: m.snapshotDagExecutionsFor(parent), dagRuntimes: m.snapshotDagRuntimesFor(parent) })
  m.writeTaskSnapshot = async id => {
    if (id !== parent) return
    const record = prepare()
    assert(isTaskSnapshotRecord(record))
    saved.push(record)
    await saveTaskSnapshot(record, root)
  }
  const register = details => {
    const child = { ...details, status: 'idle' }
    m.sessions.set(child.id, { meta: child, interrupt: async () => {
      interrupted.push(child.id)
      if (hooks.interrupt) await hooks.interrupt()
      child.status = 'idle'
    } })
    return child
  }
  m.createManaged = async options => {
    if (hooks.creating) await hooks.creating()
    const id = parent + '-' + options.childTaskId + '-' + created.length
    created.push(id)
    return register({ ...options, id })
  }
  m.send = async (id, prompt, options = {}) => {
    if (hooks.sending) await hooks.sending()
    if (options.dagDeliveryCurrent && !options.dagDeliveryCurrent()) { rejected.push(id); return false }
    m.sessions.get(id).meta.status = 'running'
    sent.push(id)
    return true
  }
  // Drive the same in-memory gates used by a committed Supervisor command.
  // The state store and lease decision are external to this scheduler test.
  const pause = () => m.supervisor.sessionSendGates.add(parent)
  m.supervisor.control = async (_store, request) => {
    assert.equal(request.runId, run.id)
    if (request.action === 'resume') m.supervisor.sessionSendGates.delete(parent)
    return { sessionId: parent, taskRunId: run.id, effect: hooks.effect || 'replay_dispatched' }
  }
  const resume = () => m.controlSupervisorRun({}, { action: 'resume', runId: run.id, options: {} })
  const launch = () => m.dispatchTaskDag(parent, input)
  const settle = async (receipt, id = created[0]) => {
    m.sessions.get(id).meta.status = 'idle'
    await graph().completeSession(id, receipt)
  }
  const childEvent = async (id, receipt) => {
    m.dispatchChildResult(id, m.sessions.get(id), { kind: 'turn-result', isError: !receipt.ok, resultText: receipt.resultText || receipt.error })
    await tick()
    await flushTaskSnapshotMutations(root)
  }
  return { m, parent, dag, input, created, sent, interrupted, published, rejected, saved, finished,
    graph, launch, settle, childEvent, pause, resume, prepare, register, run, meta }
}
// Exercise the same approval and recipient checks as the real parent.
// Only the engine write and the provider catalogue are in-memory doubles.
function approvals(f) {
  const { TaskPlanSessionCoordinator } = require('../src/main/task/task-plan-session-coordinator.ts')
  const { TaskPlanContractStore } = require('../src/main/task/task-plan-contract-store.ts')
  const store = new TaskPlanContractStore(() => root)
  Object.assign(f.meta, { model: 'mini', routingScope: 'fixed' })
  const provider = { id: f.meta.providerId, name: 'Synthetic', engine: 'openai', models: ['mini'],
    openaiProtocol: 'chat', ready: true, baseUrl: 'https://example.invalid/v1' }
  let revision = 1
  const catalogue = {
    list: () => [provider],
    identities: ids => new Map(ids.map(id => {
      assert.equal(id, provider.id)
      return [id, { generationId: 'temporary-review-profile', revision }]
    }))
  }
  const plans = f.m.taskPlans = new TaskPlanSessionCoordinator(id => f.m.sessions.get(id), () => root, catalogue)
  f.m.sessions.get(f.parent).setTaskStrategy = async value => { f.meta.taskStrategy = value }
  const token = () => ({ expectedApprovalEventId: plans.get(f.parent).approvalEvents.at(-1)?.id ?? null })
  return {
    draft(label) {
      const { currentVersion } = store.createVersion({ sessionId: f.parent }, {
        objective: 'review ' + label, source: 'manual', riskLevel: 'low', estimatedCostUsd: null,
        changeReason: label, dataEgress: [], expectedArtifacts: ['result'], acceptanceCriteria: ['verified'],
        steps: [{ id: 'a', title: 'step', description: 'review', dependsOn: [], expectedArtifacts: ['result'],
          estimatedCostUsd: null, dataEgress: [], executionRole: 'general', riskLevel: 'low' }]
      }, 'local-user')
      return { version: currentVersion.version, digest: currentVersion.digest }
    },
    async approve(input) {
      const state = await plans.approve(f.parent, { ...input, ...token() })
      const event = state.approvalEvents.at(-1)
      assert(event.id && event.recipientDigest)
      return { ...input, ...token(), expectedRecipientDigest: event.recipientDigest }
    },
    revoke: input => plans.revoke(f.parent, input),
    dispatch: input => f.m.dispatchApprovedTaskPlan(f.parent, input),
    rotate: () => { revision++ }
  }
}
async function stopped() {
  const f = fixture()
  await f.launch()
  await f.m.close(f.parent)
  const original = await getTaskSnapshot(f.parent, root)
  assert(original)
  const job = original.dagExecutions[0]
  const current = job.tasks[0]
  const receipt = { ...ok, parentSessionId: f.parent, parentCreatedAt: f.meta.createdAt, parentRunId: f.run.id,
    executionId: f.dag.id, executionStartedAt: job.startedAt, sessionId: f.created[0], taskId: current.task.id,
    attempts: current.attempts, startedAt: current.startedAt, completedAt: Date.now() }
  return { f, original, receipt }
}
async function main() {
  for (const outcome of [ok, bad]) {
    await check('supervisor pause blocks dependent or retry ' + outcome.ok, async () => {
      const f = fixture()
      await f.launch()
      f.pause()
      assert(f.m.supervisor.blocksSend(f.parent, f.run))
      await f.settle(outcome)
      await f.m.agentCapacity.scheduleDrain()
      assert.equal(f.sent.length, 1)
      assert.equal(f.created.length, 1)
      await f.resume()
      assert.equal(f.sent.length, 2)
      assert.equal(f.m.sessions.get(f.sent[1]).meta.childTaskId, outcome.ok ? 'b' : 'a')
      await f.m.agentCapacity.scheduleDrain()
      assert.equal(f.sent.length, 2)
    })
    await check('cancel preserves original result without another send ' + outcome.ok, async () => {
      const f = fixture()
      await f.launch()
      await f.m.interrupt(f.parent)
      assert.equal(f.m.taskRuns.get(f.parent).status, 'cancelled')
      await f.childEvent(f.created[0], outcome)
      await f.childEvent(f.created[0], outcome.ok ? bad : ok)
      assert.deepEqual(f.sent, [f.created[0]])
      assert.deepEqual(f.interrupted, [f.created[0]])
      assert.equal(f.finished.length, 0)
      const saved = await getTaskSnapshot(f.parent, root)
      assert.equal(saved.dagRuntimes[0].parentStopped, true)
      assert.equal(saved.dagExecutions[0].tasks[0].status, outcome.ok ? 'success' : 'failed')
      assert.equal(saved.dagExecutions[0].tasks[1].attempts, 0)
      assert.equal(saved.dagRuntimes[0].runningTasks.length, 0)
    })
  }
  await check('duplicate submissions cannot replace a live graph', async () => {
    const f = fixture()
    const [a,b] = await Promise.all([f.launch(), f.launch()])
    assert.equal(a.children.length + b.children.length, 1)
    assert.equal(f.sent.length, 1)
    const modified = structuredClone(f.input)
    modified.dag.tasks[0].prompt = 'not approved'
    await assert.rejects(f.m.dispatchTaskDag(f.parent, modified))
    assert.equal(f.sent.length, 1)
  })
  for (const field of ['parentSessionId', 'orchestrationId', 'childTaskId', 'workItemId']) {
    await check('do not interrupt or consume a different ' + field, async () => {
      const f = fixture()
      await f.launch()
      const child = f.m.sessions.get(f.created[0])
      child.meta[field] = 'foreign'
      await f.m.interrupt(f.parent)
      assert.deepEqual(f.interrupted, [])
      await f.childEvent(f.created[0], ok)
      assert.equal(f.graph().view().tasks[0].status, 'running')
      assert.equal(f.graph().view().tasks[1].attempts, 0)
    })
  }
  await check('pause during validation consumes no attempt', async () => {
    let n = 0
    const f = fixture({ authorize: () => { if (++n === 2) f.pause() } })
    await f.launch()
    assert.equal(f.created.length, 0)
    assert.equal(f.graph().view().tasks[0].attempts, 0)
    await f.resume()
    assert.equal(f.created.length, 1)
    assert.equal(f.sent.length, 1)
    assert.equal(f.graph().view().tasks[0].attempts, 1)
  })
  await check('a pause at the final send gate resumes the same unsent child once', async () => {
    let once = true
    const f = fixture({ sending: () => { if (once) { once = false; f.pause() } } })
    await f.launch()
    assert.deepEqual(f.sent, [])
    assert.deepEqual(f.rejected, f.created)
    assert.equal(f.created.length, 1)
    assert.equal(f.finished.length, 0)
    await f.resume()
    await f.resume()
    assert.deepEqual(f.sent, f.created)
    assert.equal(f.sent.length, 1)
    assert.equal(f.graph().view().tasks[0].attempts, 1)
  })
  for (const mode of ['ordinary', 'interrupted', 'closed', 'ledger-error', 'unknown-effect', 'unconfirmed-success']) {
    await check('child completion ' + mode, async () => {
      const f = fixture({ tasks: [step('a'), step('b', ['a']), step('independent')] })
      await f.launch()
      const [id, other] = f.created
      const child = f.m.sessions.get(id)
      child.meta.status = 'idle'
      if (mode === 'unknown-effect' || mode === 'unconfirmed-success') f.m.taskRuns.set(id, {
        ...createTaskRun({ sessionId: id, taskId: 'a' }), effects: [{ status: 'waiting_reconciliation' }]
      })
      f.m.dispatchChildResult(id, child, { kind: 'turn-result', subtype: mode,
        isError: mode !== 'unconfirmed-success', resultText: 'original evidence' })
      await tick()
      await f.settle(ok, other)
      const view = f.graph().view()
      assert.equal(view.tasks[2].status, 'success')
      assert.equal(view.tasks[1].attempts, 0)
      assert.equal(view.tasks[0].attempts, mode === 'ordinary' ? 2 : 1)
      if (mode !== 'ordinary') {
        assert.equal(view.tasks[0].status, 'failed')
        assert.equal(view.tasks[1].status, 'failed')
        assert.match(view.tasks[0].resultText, /original evidence/)
        const hint = mode === 'interrupted' || mode === 'closed' ? 'stopped' : 'reconcile'
        assert.equal(view.tasks[0].recoveryHint, hint)
        const note = f.published.find(event => event.kind === 'subagent-result').resultText
        assert.match(note, /自动重试|automatic retry/i)
        assert.match(note, /重新审批|approve a new version/)
        assert.doesNotMatch(note, /original evidence/)
        assert.equal(f.sent.length, 2)
      } else {
        assert.equal(view.tasks[0].recoveryHint, undefined)
        assert.equal(f.sent.length, 3)
      }
    })
  }
  await check('manual recovery requires new approval and never replays a stopped version', async () => {
    const f = fixture()
    const gate = approvals(f)
    const one = gate.draft('initial')
    const reviewed = await gate.approve(one)
    const first = await gate.dispatch(reviewed)
    await f.m.interrupt(f.parent)
    await f.childEvent(f.created[0], bad)
    const reused = await gate.dispatch(reviewed)
    assert.equal(reused.executionId, first.executionId)
    assert.equal(reused.reused, true)
    assert.equal(reused.status, 'failed')
    const two = gate.draft('review after a manual stop')
    assert.equal(two.version, 2)
    await assert.rejects(gate.dispatch(two), /尚未批准|未通过批准/)
    assert.equal(f.sent.length, 1)
    const replacement = await gate.approve(two)
    const [second, repeated] = await Promise.all([gate.dispatch(replacement), gate.dispatch(replacement)])
    assert.notEqual(second.executionId, first.executionId)
    assert.equal(second.executionId, repeated.executionId)
    assert.equal(f.sent.length, 2)
    assert.equal(new Set(f.sent).size, 2)
  })
  for (const change of ['connection', 'approval', 'version', 'parent']) {
    await check('block ' + change + ' drift during strategy write before spawning any child', async () => {
      const f = fixture()
      const gate = approvals(f)
      const original = gate.draft('initial')
      const reviewed = await gate.approve(original)
      f.meta.taskStrategy = 'plan'
      let changed = false
      f.m.sessions.get(f.parent).setTaskStrategy = async value => {
        assert.equal(value, 'execute')
        f.meta.taskStrategy = value
        if (change === 'connection') gate.rotate()
        if (change === 'approval') {
          await gate.revoke(reviewed)
          await gate.approve(original)
        }
        if (change === 'version') gate.draft('another objective')
        if (change === 'parent') await f.m.interrupt(f.parent)
        changed = true
      }
      await assert.rejects(gate.dispatch(reviewed), /接收方|批准已变化|父任务已停止|计划或批准/)
      assert(changed)
      assert.equal(f.created.length, 0)
      assert.equal(f.sent.length, 0)
      assert.equal(f.m.approvedPlanDispatches.size, 0)
    })
  }
  for (const phase of ['authorize', 'creating', 'sending']) {
    await check('cancel while awaiting ' + phase, async () => {
      const ready = Promise.withResolvers(), release = Promise.withResolvers()
      let once = true
      const f = fixture({ [phase]: async () => { if (once) { once = false; ready.resolve(); await release.promise } } })
      const operation = f.launch().catch(error => error)
      await ready.promise
      await f.m.interrupt(f.parent)
      release.resolve()
      const result = await operation
      assert.equal(result instanceof Error, phase === 'authorize')
      assert.equal(f.sent.length, 0)
      assert.equal(f.finished.length, 0)
      if (phase === 'sending') assert.equal(f.rejected.length, 1)
      await f.m.agentCapacity.scheduleDrain()
      assert.equal(f.sent.length, 0)
    })
  }
  await check('resume a recovered child through the existing journal', async () => {
    const f = fixture()
    const raw = new TaskDagScheduler(f.parent, f.input, { onUpdate: noop, runTask: () => assert.fail('unexpected') })
    const child = f.register({ id: 'recovery', parentSessionId: f.parent, childTaskId: 'a',
      orchestrationId: f.dag.id, workItemId: 'item-a' })
    f.m.recoveredPendingSessions.set(child.id, { baseMeta: child })
    f.pause()
    const count = await f.m.restoreDagRuntimesFromSnapshot(f.parent, {
      dagExecutions: [raw.view()], dagRuntimes: [raw.runtimeSnapshot()]
    })
    assert.equal(count, 1)
    assert.equal(f.sent.length, 0)
    await f.resume()
    await f.m.agentCapacity.scheduleDrain()
    assert.deepEqual(f.sent, [child.id])
    assert.deepEqual(f.created, [])
  })
  await check('restoring a child with a reused ID checks live ownership', async () => {
    const f = fixture()
    await f.launch()
    const record = f.prepare()
    f.m.sessions.get(f.created[0]).meta.parentSessionId = 'foreign'
    await f.m.restoreDagRuntimesFromSnapshot(f.parent, record)
    await f.m.resumeRecoveredDagRuntimes(f.parent)
    assert.equal(f.graph().view().status, 'failed')
    assert.equal(f.sent.length, 1)
  })
  for (const mode of ['paused', 'cancelled', 'receipt', 'unknown-charge', 'foreign', 'unknown-effect']) {
    await check('watchdog at parent boundary ' + mode, async () => {
      const stop = Promise.withResolvers()
      const f = fixture({ timeout: 12345, interrupt: () => stop.promise })
      const original = global.setTimeout
      let fire
      global.setTimeout = (callback, delay, ...args) => {
        if (delay !== 12345) return original(callback, delay, ...args)
        fire = callback
        return { unref() {} }
      }
      try { await f.launch() } finally { global.setTimeout = original }
      const id = f.created[0]
      if (mode === 'foreign') f.m.sessions.get(id).meta.parentSessionId = 'other'
      if (mode === 'unknown-charge') f.m.modelAttemptRecoveryGate.shouldPreserveAfterRefresh = () => true
      if (mode === 'unknown-effect') f.m.taskRuns.set(id, {
        ...createTaskRun({ sessionId: id, taskId: 'a' }), effects: [{ status: 'waiting_reconciliation' }]
      })
      fire()
      await tick()
      assert.deepEqual(f.interrupted, mode === 'foreign' ? [] : [id])
      assert.deepEqual(f.sent, [id])
      if (mode === 'paused') f.pause()
      if (mode === 'cancelled') await f.m.interrupt(f.parent)
      if (mode === 'receipt') await f.childEvent(id, ok)
      stop.resolve()
      await tick()
      assert.deepEqual(f.interrupted, mode === 'foreign' ? [] : [id])
      if (mode !== 'receipt') assert.deepEqual(f.sent, [id])
      if (mode === 'paused') await f.resume()
      if (mode === 'paused' || mode === 'receipt') {
        assert.equal(f.sent.length, 2)
        assert.equal(f.m.sessions.get(f.sent[1]).meta.childTaskId, mode === 'receipt' ? 'b' : 'a')
      } else {
        assert.equal(f.graph().view().status, 'failed')
        assert.equal(f.sent.length, 1)
      }
    })
  }
  await check('closed parent receives late evidence without a new summary or reactivation', async () => {
    const { f, original, receipt } = await stopped()
    assert(!f.m.sessions.has(f.parent))
    assert.equal(original.dagExecutions[0].tasks[0].status, 'running')
    await f.childEvent(receipt.sessionId, ok)
    await f.childEvent(receipt.sessionId, bad)
    const saved = await getTaskSnapshot(f.parent, root)
    assert.equal(saved.dagExecutions[0].tasks[0].resultText, ok.resultText)
    assert.equal(saved.dagExecutions[0].tasks[0].status, 'success')
    assert.equal(saved.dagRuntimes[0].runningTasks.length, 0)
    assert.equal(saved.dagExecutions[0].completedAt, undefined)
    assert.deepEqual(saved.run, original.run)
    assert.deepEqual(saved.transcript, original.transcript)
    assert.equal(f.finished.length, 0)
    assert.equal(f.sent.length, 1)
    assert(!f.m.sessions.has(f.parent))
  })
  await check('reject stale owner, run, attempt and session, settle valid receipt only once', async () => {
    const { f, original, receipt } = await stopped()
    for (const field of ['parentCreatedAt', 'parentRunId', 'executionStartedAt', 'taskId', 'sessionId', 'attempts', 'startedAt']) {
      const value = receipt[field]
      assert.equal(await recordStoppedDagReceipt({ ...receipt, [field]: typeof value === 'number' ? value + 1 : 'other' }, root), false)
    }
    assert.deepEqual(await getTaskSnapshot(f.parent, root), original)
    const settled = await Promise.all([recordStoppedDagReceipt(receipt, root), recordStoppedDagReceipt({ ...receipt, ok: false }, root)])
    assert.deepEqual(settled, [true, false])
    assert.equal((await getTaskSnapshot(f.parent, root)).dagExecutions[0].tasks[0].resultText, ok.resultText)
  })
  await check('deletion wins over a queued late receipt', async () => {
    const { f, receipt } = await stopped()
    const removing = deleteTaskSnapshot(f.parent, root)
    const queued = recordStoppedDagReceipt(receipt, root)
    assert.deepEqual(await Promise.all([removing, queued]), [true, false])
    await f.childEvent(f.created[0], ok)
    assert.equal(await getTaskSnapshot(f.parent, root), null)
    assert.equal(f.sent.length, 1)
    const fresh = mkdtempSync(join(root, 'empty-'))
    assert.equal(await recordStoppedDagReceipt(receipt, fresh), false)
    assert(!existsSync(taskSnapshotsDbFile(fresh)))
  })
  await check('deletion after the receipt leaves the parent cleared', async () => {
    const { f, receipt } = await stopped()
    const queued = recordStoppedDagReceipt(receipt, root)
    const removing = deleteTaskSnapshot(f.parent, root)
    assert.deepEqual(await Promise.all([queued, removing]), [true, true])
    assert.equal(await getTaskSnapshot(f.parent, root), null)
  })
  assert.equal(prohibited, 0)
  console.log(JSON.stringify({ suite: 'r404-parallel-manager', passed: passed.length, failed, prohibited }))
  if (failed.length) process.exitCode = 1
}
main().catch(error => { console.error(error); process.exitCode = 1 })
