'use strict'
// Real goal, plan, submission and input stores. Only the Session boundary and the
// receipt publisher's platform / selected filesystem operations are controlled.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { Module, createRequire } = require('node:module')
const { transformSync } = require('esbuild')
const { randomUUID } = require('node:crypto')
const home = path.resolve(__dirname, '..', 'tmp/r404')
fs.mkdirSync(home, { recursive: true })
const base = fs.mkdtempSync(path.join(home, 'goal-publication-'))
for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CAOGEN_USER_DATA_DIR',
  'CAOGEN_USER_DATA', 'ELECTRON_OVERRIDE_DIST_PATH', 'TEMP', 'TMP', 'TMPDIR']) process.env[name] = base
let network = 0
global.fetch = require('node:net').Socket.prototype.connect = () => { network++; throw Error('No network') }
require('tsx/cjs')
const project = path.resolve(__dirname, '../src/main/project-workspace')
const compiled = new Map()
function load(file, mocks, platform = process.platform) {
  const filename = path.join(project, file + '.ts')
  const scope = new Module(filename), local = createRequire(filename)
  scope.require = id => mocks[id] ?? local(id)
  const key = filename + platform
  if (!compiled.has(key)) compiled.set(key, transformSync(fs.readFileSync(filename, 'utf8'), {
    loader: 'ts', format: 'cjs', target: 'node24', define: { 'process.platform': JSON.stringify(platform) }
  }).code)
  scope._compile(compiled.get(key), filename)
  return scope.exports
}
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
const { goalTaskIds } = require('../src/main/project-workspace/goal-task-service')
const { SessionInputService } = require('../src/main/task/session-input-service')
const { TaskPlanContractStore } = require('../src/main/task/task-plan-contract-store')
const results = []
const fail = (code = 'EPERM', syscall = 'rename') => Object.assign(Error('injected ' + code), { code, syscall })
async function check(name, action) {
  try { await action(); results.push({ name, passed: true }) }
  catch (error) {
    results.push({ name, passed: false })
    console.error('FAIL', name, String(error?.stack ?? error).split('\n').slice(0, 5).join('\n'))
  }
}
async function fixture(kind, phase, platform = 'win32') {
  const dir = fs.mkdtempSync(path.join(base, 'case-'))
  const direct = kind === 'direct'
  const input = { projectId: 'project', requestId: 'submission', businessLineId: 'studio',
    objective: direct ? '翻译成英文：早上好。' : '制作六页客户汇报', template: 'auto', mode: 'auto' }
  const ids = goalTaskIds(input.projectId, input.requestId)
  const workspace = await openProjectWorkspaceStore(dir)
  await workspace.createWorkspace({ id: input.projectId, name: 'Goal test', kind: 'software' })
  const target = path.join(dir, 'private/project-goal-submissions', ids.goalId + '.json')
  const active = new Map(), accepted = new Set(), plans = new TaskPlanContractStore(() => dir)
  const trace = { attempts: 0, published: 0, created: [], plans: 0, sends: 0, locked: false, temps: new Set(),
    pending: [], active, target, plansStore: plans, first: fail(), input, ids, workspace }
  function intercept(temp, file) {
    assert.equal(file, target)
    assert.equal(path.dirname(temp), path.dirname(target))
    const next = JSON.parse(fs.readFileSync(temp, 'utf8'))
    if (next.phase !== phase) return
    assert.equal(trace.locked, true)
    trace.temps.add(temp)
    trace.attempts++
    trace.before?.(temp, next)
  }
  function published(file) {
    if (JSON.parse(fs.readFileSync(file, 'utf8')).phase === phase) {
      trace.published++
      trace.after?.()
    }
  }
  const durable = load('../durable-file', {
    'node:fs': { ...fs,
      // Windows cannot fsync an open directory during the simulated POSIX
      // reservation. File fsync is real on both paths.
      fsyncSync(fd) {
        if (platform !== 'win32' && process.platform === 'win32' && fs.fstatSync(fd).isDirectory()) return
        fs.fsyncSync(fd)
      },
      renameSync(temp, file) {
        intercept(temp, file)
        fs.renameSync(temp, file)
        published(file)
      } },
    'node:fs/promises': { ...fs.promises,
      async mkdir(...args) {
        const result = await fs.promises.mkdir(...args)
        trace.afterMkdir?.()
        return result
      },
      async rename(temp, file) {
        intercept(temp, file)
        if (trace.temps.has(temp)) await trace.during?.()
        await fs.promises.rename(temp, file)
        published(file)
      } }
  }, platform)
  const stores = load('goal-submission-store', { '../durable-file': durable })
  const modules = { './goal-submission-store': stores }
  const { ProjectGoalSubmissionService } = load('goal-submission-service', modules)
  const { ProjectGoalStartService } = load('goal-start-service', modules)
  const runtime = {
    whenInitialized: async () => {},
    get(id) { return active.has(id) ? { meta: active.get(id) } : undefined },
    async identities() { return [...active.values(), ...trace.pending] },
    async withTaskWriteAccess(fn) {
      assert.equal(trace.locked, false)
      trace.locked = true
      try { return await fn() } finally { trace.locked = false }
    },
    async createManaged(options, lifecycle) {
      assert.equal(trace.locked, true)
      const id = lifecycle.reservedSessionId
      trace.created.push(id)
      assert(!active.has(id), 'duplicate creation')
      const meta = { ...options, id, status: 'idle', permissionMode: 'default', createdAt: Date.now() }
      active.set(id, meta)
      return meta
    },
    getTaskPlan: id => plans.get(id),
    async generateTaskPlan(id, options) {
      trace.plans++
      const meta = active.get(id)
      return plans.createVersion({ sessionId: id, workspaceId: meta.workspaceId, goalId: meta.goalId, workItemId: meta.workItemId },
        { ...options, steps: [{ id: 'draft', title: '制作汇报', expectedArtifacts: ['汇报'] }],
          expectedArtifacts: ['汇报'], acceptanceCriteria: ['六页'], source: 'genesis' }, 'agent')
    },
    inputs: new SessionInputService(dir, {
      meta: id => active.get(id),
      send: async (id, payload) => {
        assert.equal(trace.locked, false)
        trace.sends++
        accepted.add(payload.messageId)
        return true
      },
      accepted: async receipt => accepted.has(receipt.messageId)
    })
  }
  trace.journal = new stores.ProjectGoalSubmissionStore(dir)
  trace.read = () => trace.journal.read(input)
  trace.run = () => direct
    ? new ProjectGoalStartService(dir, runtime).start(input)
    : new ProjectGoalSubmissionService(dir, runtime).prepare(input)
  trace.unchanged = () => assert.equal(fs.readdirSync(path.dirname(target)).filter(file => file.endsWith('.tmp')).length, 0)
  return trace
}
function assertOnce(f, kind, result) {
  const current = f.read()
  assert.equal(result.sessionId, current.sessionId)
  assert.deepEqual(f.created, [current.sessionId])
  assert.equal(current.phase, kind === 'plan' ? 'ready' : 'session_ready')
  assert.equal(current.revision, kind === 'plan' ? 5 : 4)
  assert.equal(f.plans, kind === 'plan' ? 1 : 0)
  assert.equal(f.sends, kind === 'plan' ? 0 : 1)
  assert.equal(f.locked, false)
  if (kind === 'direct') assert.equal(result.input.phase, 'applied')
  else assert.equal(result.plan.currentVersion.version, 1)
  f.unchanged()
}
async function main() {
  for (const kind of ['plan', 'direct']) {
    for (const phase of ['creating_session', 'session_ready']) await check(kind + ' archived at ' + phase, async () => {
      const f = await fixture(kind, phase)
      f.during = async () => {
        if (f.attempts !== 1) return
        await f.workspace.archiveWorkspace(f.input.projectId)
        throw f.first
      }
      await assert.rejects(f.run())
      assert.equal((await f.workspace.getWorkspace(f.input.projectId)).status, 'archived')
      assert.equal(f.created.length, phase === 'session_ready' ? 1 : 0)
      assert.equal(f.plans + f.sends, 0)
      assert.equal(f.locked, false)
      f.unchanged()
    })
    const phases = ['task_created', 'creating_session', 'session_ready']
    if (kind === 'plan') phases.push('ready')
    for (const phase of phases) await check(kind + ' ' + phase + ' same bytes, queued duplicate', async () => {
      const f = await fixture(kind, phase)
      let first, timerFired = false
      f.before = (temp) => {
        const bytes = fs.readFileSync(temp, 'utf8')
        if (f.attempts === 1) {
          first = bytes
          setTimeout(() => { timerFired = true }, 0)
          throw f.first
        }
        assert.equal(bytes, first)
        assert.equal(timerFired, true, 'event loop blocked')
        if (f.attempts === 2) throw fail('EBUSY')
      }
      const [a, b] = await Promise.all([f.run(), f.run()])
      assert.equal(a.sessionId, b.sessionId)
      assert.equal(f.temps.size, 1)
      assert.equal(f.attempts, 3)
      assert.equal(f.published, 1)
      assertOnce(f, kind, b)
    })
    await check(kind + ' persistent refusal leaves prior receipt and explicit retry reuses identity', async () => {
      const f = await fixture(kind, 'session_ready')
      f.before = () => { throw f.attempts === 1 ? f.first : fail('EBUSY') }
      await assert.rejects(f.run(), e => e === f.first)
      assert.equal(f.attempts, 6)
      assert.equal(f.temps.size, 1)
      assert.equal(f.published, 0)
      assert.equal(f.read().phase, 'creating_session')
      assert.equal(f.read().sessionId, f.created[0])
      assert.equal(f.locked, false)
      assert.equal(f.plans + f.sends, 0)
      f.unchanged()
      f.before = undefined
      assertOnce(f, kind, await f.run())
    })
    for (const change of ['transfer', 'close', 'gone']) await check(kind + ' recheck ' + change + ' while waiting', async () => {
      const f = await fixture(kind, 'session_ready')
      f.before = (_, next) => {
        if (f.attempts !== 1) return
        const meta = f.active.get(next.sessionId)
        if (change === 'gone') f.active.delete(next.sessionId)
        else f.active.set(next.sessionId, change === 'transfer' ? { ...meta, workspaceId: 'elsewhere' } : { ...meta, status: 'closed' })
        throw f.first
      }
      await assert.rejects(f.run())
      assert.equal(f.read().phase, 'creating_session')
      assert.equal(f.attempts, 1)
      assert.equal(f.plans + f.sends, 0)
      f.unchanged()
    })
    await check(kind + ' closed after publication cannot dispatch', async () => {
      const f = await fixture(kind, 'session_ready')
      f.after = () => f.active.clear()
      await assert.rejects(f.run())
      assert.equal(f.published, 1)
      assert.equal(f.read().phase, 'session_ready')
      assert.equal(f.plans + f.sends, 0)
      f.unchanged()
    })
    for (const change of ['same-active', 'foreign-history', 'journal']) await check(kind + ' ' + change + ' arrived before creation', async () => {
      const f = await fixture(kind, 'creating_session')
      f.before = (_, next) => {
        if (f.attempts !== 1) return
        const id = change === 'foreign-history' ? randomUUID() : next.sessionId
        const meta = { id, workspaceId: f.input.projectId, ...f.ids }
        if (change === 'same-active') f.active.set(id, meta)
        else f.pending.push(meta)
        throw f.first
      }
      await assert.rejects(f.run())
      assert.equal(f.created.length, 0)
      assert.equal(f.plans + f.sends, 0)
      f.unchanged()
    })
  }
  for (const permission of ['taskStrategy', 'permissionMode']) await check('direct ' + permission + ' changed', async () => {
    const f = await fixture('direct', 'session_ready')
    f.before = (_, next) => {
      if (f.attempts !== 1) return
      const meta = f.active.get(next.sessionId)
      f.active.set(meta.id, { ...meta, [permission]: permission === 'taskStrategy' ? 'plan' : 'acceptEdits' })
      throw f.first
    }
    await assert.rejects(f.run())
    assert.equal(f.attempts, 1)
    assert.equal(f.read().phase, 'creating_session')
    assert.equal(f.sends, 0)
    f.unchanged()
  })
  await check('lost final receipt, retry reuses the existing plan and version', async () => {
    const f = await fixture('plan', 'ready')
    const error = fail('EACCES')
    f.before = () => { throw error }
    await assert.rejects(f.run(), e => e === error)
    assert.equal(f.read().phase, 'session_ready')
    const planId = f.plansStore.get(f.created[0]).currentVersion.id
    f.before = undefined
    const recovered = await f.run()
    assert.equal(recovered.plan.currentVersion.id, planId)
    assertOnce(f, 'plan', recovered)
  })
  await check('long Windows lock yields to unrelated timers while preserving the task lock', async () => {
    const f = await fixture('plan', 'ready')
    let ticks = 0
    const pulse = setInterval(() => ticks++, 10)
    try {
      f.before = () => { if (f.attempts <= 5) throw f.first }
      assertOnce(f, 'plan', await f.run())
      assert(ticks > 10)
      assert.equal(f.attempts, 6)
      assert.equal(f.temps.size, 1)
    } finally { clearInterval(pulse) }
  })
  await check('ready is tied to the exact live plan', async () => {
    const f = await fixture('plan', 'ready')
    f.before = (_, next) => {
      if (f.attempts !== 1) return
      const { objective, binding, steps, expectedArtifacts, acceptanceCriteria } = f.plansStore.get(next.sessionId).currentVersion
      f.plansStore.createVersion(binding, { objective: objective + ' (revised)', changeReason: '任务修订',
        steps, expectedArtifacts, acceptanceCriteria, source: 'genesis' }, 'agent')
      throw f.first
    }
    await assert.rejects(f.run())
    assert.equal(f.attempts, 1)
    assert.equal(f.read().phase, 'session_ready')
    assert.equal(f.plansStore.get(f.created[0]).currentVersion.version, 2)
    assert.equal(f.plans, 1)
  })
  for (const [code, syscall, platform] of [['EACCES', 'rename', 'win32'], ['EPERM', 'open', 'win32'], ['EPERM', 'rename', 'linux']]) {
    await check(platform + ' no retry ' + code + ' ' + syscall, async () => {
      const f = await fixture('plan', 'task_created', platform)
      const error = fail(code, syscall)
      f.before = () => { throw error }
      await assert.rejects(f.run(), e => e === error)
      assert.equal(f.attempts, 1)
      assert.equal(f.created.length, 0)
      assert.equal(f.read().phase, 'reserved')
      f.unchanged()
    })
  }
  for (const what of ['target', 'delete', 'source', 'preparation']) await check('changed ' + what + ' never overwritten', async () => {
    const f = await fixture('plan', 'task_created')
    let changed
    function change(file) {
      if (changed) return
      const payload = JSON.stringify({ ...f.read(), sessionId: randomUUID() })
      fs.writeFileSync(file, payload)
      changed = { file, payload }
    }
    if (what === 'preparation') f.afterMkdir = () => change(f.target)
    else f.before = temp => {
      if (what === 'delete') fs.renameSync(f.target, f.target + '.saved')
      else change(what === 'source' ? temp : f.target)
      throw f.first
    }
    await assert.rejects(f.run())
    assert.equal(f.attempts, what === 'preparation' ? 0 : 1)
    if (what === 'delete') assert(!fs.existsSync(f.target))
    else assert.equal(fs.readFileSync(changed.file, 'utf8'), changed.payload)
    assert.equal(f.created.length + f.plans + f.sends, 0)
    if (what !== 'source') f.unchanged()
  })
  await check('same revision, replaced identity is rejected before staging', async () => {
    const f = await fixture('plan', 'task_created')
    const record = f.journal.reserve(f.input)
    const replacement = { ...record, sessionId: randomUUID() }
    fs.writeFileSync(f.target, JSON.stringify(replacement))
    const advance = f.journal.advanceGuarded ?? f.journal.advance
    f.locked = true
    await assert.rejects(async () => advance.call(f.journal, record, 'task_created'))
    assert.equal(f.read().sessionId, replacement.sessionId)
    assert.equal(f.read().phase, 'reserved')
    assert.equal(f.attempts, 0)
  })
  const passed = results.filter(x => x.passed).length
  console.log(JSON.stringify({ passed, total: results.length, network, directory: path.basename(base), results }))
  if (passed !== results.length || network) process.exitCode = 1
}
main().catch(e => { console.error(e); process.exitCode = 1 })
