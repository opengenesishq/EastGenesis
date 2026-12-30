'use strict'
// node --import tsx scripts/verify-r404-parallel.cjs
// No executor, Git action, storage, or model. Drive the production scheduler
// with controlled receipts. A matched task ID alone is never a delivery lease.
const assert = require('node:assert/strict')
const { setImmediate: tick } = require('node:timers/promises')
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Network forbidden') }
const { TaskDagScheduler } = require('../src/main/agent/dag-scheduler.ts')
const { AgentCapacityCoordinator } = require('../src/main/agent/agent-capacity-coordinator.ts')
const { isTaskDagRuntimeSnapshot, isTaskDagExecutionView } = require('../src/main/task/task-snapshot-validation.ts')
const passed = [], failed = []
const ok = { ok: true, resultText: 'original-result' }
const bad = { ok: false, error: 'original-error' }
const copy = x => JSON.parse(JSON.stringify(x))
const step = (id, dependencies = []) => ({ id, dependencies, title: id, role: 'general', description: id, prompt: id, workItemId: 'work-' + id })
const chain = [step('a'), step('b', ['a'])]
const meta = (id, task = 'a', parent = 'owner') => ({
  id, parentSessionId: parent, orchestrationId: 'graph-' + parent, childTaskId: task, workItemId: 'work-' + task
})
async function check(name, run) {
  try { await run(); passed.push(name) }
  catch (error) { failed.push(name); console.error(name, error.message, error.stack?.split('\n').find(s => s.includes('verify-r404-parallel.cjs:'))) }
}
const current = (scheduler, id) => scheduler.view().tasks.find(item => item.task.id === id)
const snapshot = s => copy({ runtime: s.runtimeSnapshot(), execution: s.view() })
const exercise = (name = 'owner', tasks = chain, overrides = {}, timeout = 0) => {
  const sent = [], created = [], settled = [], persisted = []
  const callbacks = {
    onUpdate() {},
    onComplete(view) { settled.push(view) },
    onTaskProvisioned(_, id) { persisted.push(id) },
    runTask(task, ctx) {
      const id = task.id + '-' + ctx.attempt
      created.push(id)
      return { sessionId: id, dispatchItem: { taskId: task.id, meta: meta(id, task.id, name), prompt: task.prompt },
        start: () => { sent.push(id) } }
    }, ...overrides
  }
  const dag = { id: 'graph-' + name, source: 'plan', title: 'fixture', complexity: 'multi', createdAt: 1, tasks }
  const scheduler = new TaskDagScheduler(name, { dag, maxRetries: 1, taskTimeoutMs: timeout }, callbacks)
  const restore = (record = snapshot(scheduler), active = []) =>
    TaskDagScheduler.fromRuntimeSnapshot(record.runtime, record.execution, callbacks, new Set(active))
  return { scheduler, restore, sent, created, settled, persisted, callbacks }
}
const wake = s => Promise.all(Array.from({ length: 8 }, () => s.wakeForCapacity()))
const resume = s => Promise.all(Array.from({ length: 5 }, () => s.resume()))

// Fire only this child watchdog. No elapsed-time assertions or external work.
async function watchdog(callbacks = {}) {
  const fired = []
  const original = global.setTimeout
  const f = exercise('owner', chain, callbacks, 12345)
  global.setTimeout = (run, delay, ...args) => {
    if (delay !== 12345) return original(run, delay, ...args)
    fired.push(run)
    return { unref() {} }
  }
  try { await f.scheduler.start() } finally { global.setTimeout = original }
  assert.equal(fired.length, 1)
  fired[0]()
  await tick()
  return f
}

async function main() {
  await check('legacy runtime resumes only when explicitly released', async () => {
    const f = exercise()
    const saved = snapshot(f.scheduler)
    assert(isTaskDagRuntimeSnapshot(saved.runtime))
    assert(isTaskDagExecutionView(saved.execution))
    assert(!Object.hasOwn(saved.runtime, 'parentStopped'))
    const g = f.restore(saved)
    await Promise.all([wake(g), g.start()])
    assert.deepEqual(f.created, [])
    await resume(g)
    assert.deepEqual(f.sent, ['a-1'])
  })
  for (const value of [null, 0, 'false', {}, []]) await check('reject invalid stop marker ' + JSON.stringify(value), async () => {
    const f = exercise()
    const saved = snapshot(f.scheduler)
    saved.runtime.parentStopped = value
    assert(!isTaskDagRuntimeSnapshot(saved.runtime))
    assert.throws(() => f.restore(saved))
    assert.deepEqual(f.created, [])
  })
  for (const receipt of [ok, bad]) {
    await check('restored active receipt waits for resume ' + receipt.ok, async () => {
      const f = exercise()
      await f.scheduler.start()
      const g = f.restore(undefined, ['a-1'])
      await Promise.all([g.completeSession('a-1', receipt), g.completeSession('a-1', receipt), wake(g)])
      assert.deepEqual(f.created, ['a-1'])
      assert(!g.canClaimCapacity())
      await resume(g)
      assert.deepEqual(f.sent, ['a-1', receipt.ok ? 'b-1' : 'a-2'])
      await g.completeSession('a-1', ok)
      assert.equal(current(g, receipt.ok ? 'b' : 'a').status, 'running')
    })
    await check('paused parent keeps late receipt ' + receipt.ok, async () => {
      let open = true
      const f = exercise('owner', chain, { canDispatch: () => open })
      const g = f.scheduler
      await g.start()
      open = false
      await g.completeSession('a-1', receipt)
      await Promise.all([wake(g), resume(g)])
      assert.deepEqual(f.sent, ['a-1'])
      assert.equal(current(g, 'a').attempts, 1)
      assert.equal(current(g, 'b').attempts, 0)
      open = true
      await resume(g)
      assert.deepEqual(f.sent, ['a-1', receipt.ok ? 'b-1' : 'a-2'])
    })
    await check('stopped parent keeps late receipt without replay ' + receipt.ok, async () => {
      const f = exercise()
      await f.scheduler.start()
      f.scheduler.stopForParent()
      const saved = snapshot(f.scheduler)
      assert(isTaskDagRuntimeSnapshot(saved.runtime))
      assert.equal(saved.runtime.parentStopped, true)
      assert.deepEqual(saved.runtime.runningTasks, [{ sessionId: 'a-1', taskId: 'a' }])
      const g = f.restore(saved, ['a-1'])
      await g.completeSession('a-1', receipt)
      await g.completeSession('a-1', receipt.ok ? bad : ok)
      await Promise.all([wake(g), resume(g), g.start()])
      assert.equal(current(g, 'a').status, receipt.ok ? 'success' : 'failed')
      assert.equal(current(g, 'a').resultText || current(g, 'a').error, receipt.ok ? ok.resultText : bad.error)
      assert.equal(current(g, 'b').attempts, 0)
      assert.deepEqual(f.sent, ['a-1'])
      assert.equal(g.view().status, 'failed')
      assert.equal(g.view().completedAt, undefined, 'do not reenter the automatic summary finalizer')
      const reopened = f.restore(snapshot(g))
      await resume(reopened)
      assert.equal(f.settled.length, 0)
      assert.equal(reopened.canClaimCapacity(), false)
    })
  }
  await check('active child cannot receive its prompt twice', async () => {
    const f = exercise()
    await f.scheduler.start()
    const g = f.restore(undefined, ['a-1'])
    await resume(g)
    assert.equal(await g.startProvisionedSession('a-1', () => f.sent.push('duplicate')), false)
    assert.deepEqual(f.sent, ['a-1'])
  })
  await check('adopted journal waits for capacity, persistence and one delivery', async () => {
    let permit = false
    const f = exercise('owner', chain, { reserveTaskCapacity: () => permit ? () => {} : undefined })
    const g = f.restore()
    const id = 'adopted'
    assert(await g.adoptProvisionedSession('a', meta(id)))
    const accepted = await Promise.all(Array.from({ length: 5 }, () => g.startProvisionedSession(id, () => {
      assert.deepEqual(f.persisted, [id])
      f.sent.push(id)
    })))
    assert.equal(accepted.filter(Boolean).length, 1)
    assert.deepEqual(f.sent, [])
    await resume(g)
    assert.deepEqual(f.persisted, [])
    assert.equal(current(g, 'a').attempts, 0)
    permit = true
    await wake(g)
    assert.deepEqual(f.sent, [id])
    assert.deepEqual(f.created, [])
    await g.completeSession(id, ok)
    assert.deepEqual(f.sent, [id, 'b-1'])
    assert.equal(await g.startProvisionedSession(id, () => f.sent.push('late')), false)
  })
  for (const field of ['orchestrationId', 'parentSessionId', 'childTaskId']) await check('adoption checks ' + field, async () => {
    const f = exercise()
    const g = f.restore()
    assert.equal(await g.adoptProvisionedSession('a', { ...meta('foreign'), [field]: 'wrong' }), null)
    assert(!g.hasSession('foreign'))
  })
  await check('recovery blocked between adoption and queued delivery', async () => {
    const f = exercise('owner', [step('a'), step('b')])
    const g = f.restore()
    assert(await g.adoptProvisionedSession('a', meta('journal')))
    await g.blockRecoveryTask('b', 'b-unknown', 'waiting for the previous receipt')
    assert.equal(await g.startProvisionedSession('journal', () => f.sent.push('unexpected')), false)
    await resume(g)
    assert.deepEqual(f.sent, [])
  })
  await check('a different work item cannot consume a creation journal', async () => {
    const f = exercise()
    const g = f.restore()
    assert.equal(await g.adoptProvisionedSession('a', { ...meta('foreign'), workItemId: 'different' }), null)
    await resume(g)
    assert.equal(g.view().status, 'failed')
    assert.deepEqual(f.persisted, [])
    assert.deepEqual(f.sent, [])
  })
  await check('two journals for one step freeze the graph', async () => {
    const f = exercise()
    const g = f.restore()
    assert(await g.adoptProvisionedSession('a', meta('one')))
    await g.startProvisionedSession('one', () => f.sent.push('one'))
    assert.equal(await g.adoptProvisionedSession('a', meta('two')), null)
    await resume(g)
    assert.equal(g.view().status, 'failed')
    assert.deepEqual(f.sent, [])
  })
  await check('failed persistence after adoption never sends', async () => {
    const f = exercise('owner', chain, { onTaskProvisioned() { throw Error('injected durable failure') } })
    const g = f.restore()
    assert(await g.adoptProvisionedSession('a', meta('journal')))
    await g.startProvisionedSession('journal', () => f.sent.push('unexpected'))
    await resume(g)
    assert.equal(g.view().status, 'failed')
    assert.deepEqual(f.created, [])
    assert.deepEqual(f.sent, [])
    assert.equal(current(g, 'a').attempts, 1)
  })
  for (const change of ['missing', 'duplicate', 'unmatched', 'stale', 'prompt', 'workItem', 'dependencies']) await check('no replay of inconsistent snapshot ' + change, async () => {
    const f = exercise()
    await f.scheduler.start()
    const saved = snapshot(f.scheduler)
    if (change === 'missing') saved.execution.tasks.shift()
    if (change === 'duplicate') saved.execution.tasks[0] = copy(saved.execution.tasks[1])
    if (change === 'unmatched') saved.execution.tasks[0].status = 'waiting'
    if (change === 'stale') saved.execution.tasks[0].sessionIds.push('later-attempt')
    if (change === 'prompt') saved.execution.tasks[1].task.prompt = 'unexpected'
    if (change === 'workItem') saved.execution.tasks[1].task.workItemId = 'foreign'
    if (change === 'dependencies') saved.execution.tasks[1].task.dependencies = []
    const g = f.restore(saved, ['a-1'])
    await resume(g)
    await g.completeSession('a-1', ok)
    assert.equal(g.view().status, 'failed')
    assert.deepEqual(f.sent, ['a-1'])
  })
  await check('no recovery for another parent or another graph', async () => {
    const f = exercise()
    const saved = snapshot(f.scheduler)
    saved.runtime.parentSessionId = 'wrong'
    assert.throws(() => f.restore(saved))
    saved.runtime.parentSessionId = 'owner'
    saved.execution.dag.id = 'other'
    assert.throws(() => f.restore(saved))
  })
  await check('paused provisioned batch is delivered exactly once after resume', async () => {
    let open = true
    const f = exercise('owner', [step('a'), step('b')], {
      canDispatch: () => open, onTaskProvisioned(_, id) { if (id === 'b-1') open = false }
    })
    await f.scheduler.start()
    assert.deepEqual(f.sent, [])
    open = true
    await resume(f.scheduler)
    assert.deepEqual(f.sent, ['a-1', 'b-1'])
    assert.deepEqual(f.created, f.sent)
  })
  await check('stopping in first delivery suppresses the next child and keeps original receipt', async () => {
    const f = exercise('owner', [step('a'), step('b')])
    const first = f.callbacks.runTask
    f.callbacks.runTask = (task, ctx) => {
      const result = first(task, ctx)
      const start = result.start
      result.start = () => { start(); if (task.id === 'a') f.scheduler.stopForParent() }
      return result
    }
    await f.scheduler.start()
    await f.scheduler.completeSession('a-1', ok)
    assert.deepEqual(f.sent, ['a-1'])
    assert.equal(current(f.scheduler, 'a').resultText, ok.resultText)
    assert.equal(current(f.scheduler, 'b').status, 'failed')
    assert.equal(f.settled.length, 0)
  })
  await check('failed project dependency blocks descendants, independent branch finishes once', async () => {
    const f = exercise('owner', [...chain, step('c')])
    const g = f.scheduler
    await g.start()
    await g.completeSession('a-1', bad)
    await g.completeSession('a-2', bad)
    await Promise.all([g.completeSession('c-1', ok), g.completeSession('c-1', bad), wake(g)])
    assert.equal(current(g, 'b').attempts, 0)
    assert.equal(current(g, 'b').status, 'failed')
    assert.equal(current(g, 'c').status, 'success')
    assert.deepEqual(f.sent, ['a-1', 'c-1', 'a-2'])
    assert.equal(f.settled.length, 1)
  })
  await check('synchronous finalizer wake cannot deliver twice', async () => {
    const f = exercise('owner', [step('a')])
    f.callbacks.onComplete = view => {
      f.settled.push(view)
      if (f.settled.length === 1) void f.scheduler.wakeForCapacity()
    }
    await f.scheduler.start()
    await f.scheduler.completeSession('a-1', ok)
    assert.equal(f.settled.length, 1)
  })
  await check('late handoff error cannot overwrite a prior receipt', async () => {
    const f = exercise('owner', [step('a')])
    const original = f.callbacks.runTask
    f.callbacks.runTask = (task, ctx) => {
      const item = original(task, ctx)
      item.start = async () => {
        void f.scheduler.completeSession(item.sessionId, ok)
        throw Error('late handoff error')
      }
      return item
    }
    await f.scheduler.start()
    assert.equal(current(f.scheduler, 'a').resultText, ok.resultText)
    assert.equal(f.scheduler.view().status, 'success')
    assert.equal(f.settled.length, 1)
  })
  await check('unconfirmed watchdog never retries and another graph progresses', async () => {
    const stop = Promise.withResolvers()
    const f = await watchdog({ onTaskTimeout: () => stop.promise })
    assert.deepEqual(f.sent, ['a-1'])
    assert.match(f.scheduler.view().error, /待确认/)
    const saved = snapshot(f.scheduler)
    assert(saved.runtime.recoveryBlockedError)
    const other = exercise('other')
    await other.scheduler.start()
    await other.scheduler.completeSession('a-1', ok)
    assert.deepEqual(other.sent, ['a-1', 'b-1'])
    const restored = f.restore(saved, ['a-1'])
    await restored.completeSession('a-1', bad)
    await resume(restored)
    assert.deepEqual(f.sent, ['a-1'])
  })
  for (const mode of ['confirmed', 'failed', 'missing', 'paused', 'stopped', 'late-success', 'late-failure']) {
    await check('watchdog ' + mode, async () => {
      const stop = Promise.withResolvers()
      let open = true
      const f = await watchdog({ canDispatch: () => open,
        ...(mode !== 'missing' ? { onTaskTimeout: () => stop.promise } : {}) })
      const g = f.scheduler
      assert.deepEqual(f.sent, ['a-1'])
      if (mode === 'paused') open = false
      if (mode === 'stopped') g.stopForParent()
      if (mode.startsWith('late-')) {
        await g.completeSession('a-1', mode === 'late-success' ? ok : bad)
        await g.completeSession('a-1', mode === 'late-success' ? bad : ok)
        assert.deepEqual(f.sent, ['a-1'])
      }
      if (mode === 'failed') stop.reject(Error('stop failed'))
      else stop.resolve()
      await tick()
      if (mode === 'paused') {
        assert.deepEqual(f.sent, ['a-1'])
        open = true
      }
      await resume(g)
      if (['failed', 'missing', 'stopped'].includes(mode)) {
        assert.deepEqual(f.sent, ['a-1'])
        assert.equal(g.view().status, 'failed')
        assert.deepEqual(g.runtimeSnapshot().runningTasks, [{ sessionId: 'a-1', taskId: 'a' }])
        await g.completeSession('a-1', ok)
        assert.equal(current(g, 'a').resultText, ok.resultText)
        assert.deepEqual(f.sent, ['a-1'])
      } else {
        assert.deepEqual(f.sent, ['a-1', mode === 'late-success' ? 'b-1' : 'a-2'])
        assert.equal(current(g, 'a').attempts, mode === 'late-success' ? 1 : 2)
      }
    })
  }
  await check('restored overload still obeys 3/6/2', async () => {
    const graphs = [], active = new Map(), seen = new Set()
    const capacity = new AgentCapacityCoordinator({ schedulers: () => graphs, sessions: () => [], orchestrations: () => [] })
    let peak = 0
    for (const name of ['p', 'q', 'r', 's']) {
      const f = exercise(name, [step('a'), step('b'), step('c')], {
        reserveTaskCapacity: () => capacity.tryReserve(name), runTask() { throw Error('unexpected replacement') }
      })
      const g = f.restore()
      graphs.push(g)
      for (const task of ['a', 'b', 'c']) {
        const id = name + task
        assert(await g.adoptProvisionedSession(task, meta(id, task, name)))
        await g.startProvisionedSession(id, () => {
          assert(!seen.has(id))
          seen.add(id)
          active.set(id, { g, name })
          const owners = [...active.values()].map(x => x.name)
          peak = Math.max(peak, active.size)
          assert(active.size <= 6 && new Set(owners).size <= 3 && owners.filter(x => x === name).length <= 2)
        })
      }
    }
    assert.equal(active.size, 0)
    await Promise.all(graphs.map(g => g.resume()))
    while (active.size) {
      const [id, { g }] = active.entries().next().value
      active.delete(id)
      await g.completeSession(id, ok)
      await capacity.scheduleDrain()
    }
    assert.equal(peak, 6)
    assert.equal(seen.size, 12)
    assert(graphs.every(g => g.view().status === 'success'))
  })
  console.log(JSON.stringify({ suite: 'r404-parallel', passed: passed.length, failed }))
  if (failed.length) process.exitCode = 1
}
main().catch(error => { console.error(error); process.exitCode = 1 })
