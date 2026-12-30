'use strict'
// node --import tsx scripts/verify-r404-merge-rollback.cjs
// Real Git, descriptor construction, replay/reconciliation, DAG finalizer and summary receipts.
// Only disposable worktrees are mutated. No shell verifier, user profile, network or message delivery.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { basename, dirname, join, resolve } = require('node:path')
const temp = resolve('tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const base = fs.mkdtempSync(join(temp, 'merge-rollback-'))
for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'XDG_CONFIG_HOME', 'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA']) process.env[key] = base
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Network disabled') }
const { isolatedLocalGitEnv } = require('../src/main/git/safe-git.ts')
const env = { ...isolatedLocalGitEnv(process.env), GIT_CEILING_DIRECTORIES: base }
const hooks = join(base, 'empty')
fs.mkdirSync(hooks)
const original = Module._load
let fixture
function git(cwd, ...args) {
  assert.equal(dirname(cwd), base)
  return execFileSync('git', ['-c', 'core.hooksPath=' + hooks, '-c', 'core.fsmonitor=false',
    '-c', 'core.autocrlf=false', '-c', 'commit.gpgSign=false', '-c', 'protocol.allow=never',
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd, env, windowsHide: true, encoding: 'utf8' }).trim()
}
const write = (dir, name, text) => fs.writeFileSync(join(dir, name), text + '\n')
const read = (dir, name) => fs.readFileSync(join(dir, name), 'utf8').trim()
function state(record) {
  return { record, snapshots: [], notices: [], updates: [], messages: [], transcript: [] }
}
const snapshots = {
  buildTaskSnapshot: value => structuredClone(value),
  listTaskDagFinalizations: async () => fixture.store.record ? [structuredClone(fixture.store.record)] : [],
  getTaskSnapshot: async () => undefined,
  getTaskDagFinalization: async id => fixture.store.record?.executionId === id ? structuredClone(fixture.store.record) : undefined,
  saveTaskDagFinalizationBarrier: async (snapshot, record, { expectedRevision }) => {
    const { store } = fixture
    assert.equal(expectedRevision, store.record?.revision ?? 0)
    assert.equal(record.revision, expectedRevision + 1)
    assert.deepEqual(snapshot.dagExecutions[0].autoMerge, record.autoMergeResult)
    store.snapshots.push(structuredClone(record))
    store.record = structuredClone(record)
    return { finalization: structuredClone(record) }
  },
  listTaskRuns: async id => {
    if (!fixture.runs.has(id)) return []
    const effect = structuredClone(fixture.runs.get(id))
    fixture.onRead?.(id)
    return [{ id, operation: { operationId: id.slice('operation:'.length) }, effects: [effect] }]
  }
}
Module._load = function (name, parent, main) {
  const caller = basename(parent?.filename || '')
  if (name === 'electron') return { app: { getAppPath: () => process.cwd(), getPath: () => base, isPackaged: false } }
  if (name === '../git/worktree-pr-draft-runtime' && caller === 'worktree-operation-handlers.ts') return {}
  if (name.endsWith('/sessionManager')) throw Error('Unexpected session dependency from ' + caller)
  if (name === '../task/task-snapshot' && caller === 'worktree-operation-handlers.ts') return snapshots
  if (name === './task-snapshot' && caller === 'dag-finalization-coordinator.ts') return snapshots
  if (name === '../task/operation-effect-gateway' && caller === 'auto-merge-finalization.ts') {
    return { executeInteractiveOperationEffect: simulateGateway }
  }
  const loaded = original.call(this, name, parent, main)
  if (name === 'node:child_process' && caller === 'auto-merger.ts') return {
    ...loaded,
    spawnSync(_cmd, args, options) {
      assert.equal(options.cwd, fixture.root)
      assert(args.join(' ').includes('fixture-check'))
      fixture.verifies++
      return { status: fixture.exitCode, stdout: 'in-memory verifier', stderr: '' }
    }
  }
  if (name === 'node:child_process' && caller === 'worktreeMerge.ts') return {
    ...loaded,
    spawnSync(command, args, options) {
      assert.equal(command, 'git')
      assert.equal(dirname(options.cwd), base)
      return loaded.spawnSync(command, args, { ...options, windowsHide: true })
    }
  }
  return loaded
}
const { TaskDagFinalizationCoordinator } = require('../src/main/task/dag-finalization-coordinator.ts')
const { runTaskDagAutoMerge } = require('../src/main/git/auto-merger.ts')
const { buildEffectDescriptor, reconcileEffect } = require('../src/main/task/effect-reconciler.ts')
const { applySquashPatch, reverseSquashPatch } = require('../src/main/worktreeMerge.ts')
const { taskDagAutoMergePatchOperationId } = require('../src/main/ipc/worktree-operation-handlers.ts')
const { createTaskRun } = require('../src/main/task/task-run.ts')
const { manuallyResolveEffect } = require('../src/main/task/effect-ledger.ts')
const finalizer = require('../src/main/agent/dag-finalization.ts')

async function simulateGateway(spec) {
  const { root, runs, attempts } = fixture
  const { direction, taskId } = spec.toolInput
  assert.equal(spec.kind, 'worktree_patch_apply')
  assert.equal(spec.cwd, root)
  assert.equal(spec.operationId, taskDagAutoMergePatchOperationId(spec.toolInput))
  const scope = 'operation:' + spec.operationId
  const prior = runs.get(scope)
  if (prior) assert(prior.status === 'abandoned' && prior.evidence.some(e => e.kind === 'retry_authorized'),
    'unexpected repeated mutation')
  const descriptor = await buildEffectDescriptor(spec)
  const effect = {
    ...descriptor, toolName: spec.toolName, status: 'executing', evidence: [], id: spec.operationId,
    schemaVersion: 1, runId: scope, sessionId: scope, toolUseId: scope + ':effect:' + (prior?.generation || 0),
    effectKey: spec.operationId, resourceKey: spec.operationId, createdAt: 1,
    updatedAt: 1, generation: (prior?.generation || 0) + 1, revision: 2
  }
  attempts.push(direction + '-' + taskId)
  if (direction === 'reverse' && fixture.conflict === taskId) {
    // The user edits between the real preflight and the actual Git apply.
    write(root, taskId + '.txt', 'independent local edit')
  }
  if (fixture.suspend === direction + '-' + taskId && !prior) {
    if (fixture.performed) assert.equal(spec.isSuccess(await spec.execute(effect)), true)
    effect.status = 'waiting_reconciliation'
    runs.set(scope, effect)
    return { status: effect.status, effectStatus: effect.status, operationId: spec.operationId, error: 'receipt pending' }
  }
  const value = await spec.execute(effect)
  const ok = spec.isSuccess(value)
  effect.status = ok ? 'confirmed' : 'failed'
  runs.set('operation:' + spec.operationId, effect)
  if (ok) assert.equal((await reconcileEffect(effect)).kind, 'confirmed')
  return {
    status: ok ? 'completed' : 'failed', value, effect,
    operationId: spec.operationId, effectStatus: effect.status, error: value.error
  }
}

let serial = 0
function project(ids, exitCode = 1) {
  const root = join(base, 'repo-' + ++serial)
  fs.mkdirSync(root)
  git(root, 'init', '-q', '--template=' + hooks)
  for (const id of ids) write(root, id + '.txt', id + ' original')
  write(root, 'personal.txt', 'personal')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'disposable fixture')
  const head = git(root, 'rev-parse', 'HEAD')
  const sessions = ids.map(id => {
    const worktreePath = join(base, serial + '-' + id)
    git(root, 'worktree', 'add', '-q', '--detach', worktreePath, head)
    write(worktreePath, id + '.txt', id + ' changed')
    return { taskId: id, sessionId: 'session-' + id, repoRoot: root, worktreePath, baseSha: head }
  })
  write(root, 'personal.txt', 'staged')
  git(root, 'add', 'personal.txt')
  write(root, 'personal.txt', 'unstaged')
  write(root, 'untracked.txt', 'untracked')
  const tasks = ids.map((id, index) => ({ id, role: 'general', dependencies: index ? [ids[index - 1]] : [] }))
  const execution = {
    id: 'dag-' + serial, parentSessionId: 'parent', status: 'success', completedAt: 1,
    dag: { source: 'offline fixture', tasks }, layers: ids.map(id => [id]),
    tasks: tasks.map(task => ({ task, status: 'success', attempts: 1, sessionIds: ['session-' + task.id] }))
  }
  fixture = {
    ids, execution, root, sessions, head, index: git(root, 'ls-files', '--stage'),
    runs: new Map(), attempts: [], verifies: 0, exitCode, store: state()
  }
  return fixture
}
function verifyUserData() {
  const { root, sessions, index, head } = fixture
  assert.equal(git(root, 'ls-files', '--stage'), index)
  assert.equal(git(root, 'rev-parse', 'HEAD'), head)
  assert.equal(read(root, 'personal.txt'), 'unstaged')
  assert.equal(read(root, 'untracked.txt'), 'untracked')
  for (const { worktreePath, taskId } of sessions) {
    assert.equal(read(worktreePath, taskId + '.txt'), taskId + ' changed')
  }
}
function coordinator() {
  const { store } = fixture
  const sessions = new Map([['parent', { meta: { id: 'parent', status: 'idle' }, getTranscript: () => store.transcript }]])
  return new TaskDagFinalizationCoordinator({
    sessions, snapshotCursor() {}, snapshotSubtasks: () => [], snapshotDagExecutions: () => [], snapshotDagRuntimes: () => [],
    send: async (id, payload) => {
      assert.equal(id, 'parent')
      store.messages.push(structuredClone(payload))
      store.transcript.push({ seq: store.messages.length, event: { kind: 'user-message', ...payload } })
      return true
    },
    emitParentEvent: (id, event) => store.notices.push({ id, event }),
    updateExecution: (_id, view) => store.updates.push(structuredClone(view)),
    releaseScheduler() {}, cleanupExecution() {}, recoverParent: async () => assert.fail('unexpected user session recovery')
  })
}
async function finish() {
  const { execution, sessions } = fixture
  await coordinator().finish(execution, { enabled: true, verificationCommand: 'fixture-check' }, sessions)
  assert.equal(fixture.verifies, fixture.suspend?.startsWith('apply-') ? 0 : 1)
  return fixture.store.record
}
async function restart(frozen) {
  fixture.store = state(structuredClone(frozen))
  const instance = coordinator()
  await instance.load()
  await instance.resumeForParent('parent')
  await instance.resumeForParent('parent')
  return fixture.store.record
}
function assertDelivery(record) {
  const { store } = fixture
  assert.equal(record.phase, 'completed')
  assert.equal(store.messages.length, 1)
  assert.equal(store.notices.length, 0)
  assert.equal(record.summary.text, store.messages[0].text)
  assert.equal(record.summary.digest, finalizer.buildTaskDagFinalizationSummaryForRecord(record).digest)
  assert.deepEqual(record.autoMergeResult, record.terminalExecution.autoMerge)
  assert.deepEqual(store.updates.at(-1).autoMerge, record.autoMergeResult)
  assert.equal(record.summary.deliveryAttempts, 1)
  assert(record.summary.text.includes(record.autoMergeResult.summary))
}
function assertWaiting(record) {
  assert.equal(record.phase, 'waiting_reconciliation')
  assert.equal(fixture.store.messages.length, 0)
  assert.equal(fixture.store.notices.length, 1)
  assert.equal(fixture.store.notices[0].event.event, 'task-dag-finalization-blocked')
}
const tests = []
function check(name, run) { tests.push({ name, run }) }
check('successful-verification-no-rollback', async () => {
  const f = project(['first', 'last'], 0)
  const record = await finish()
  assertDelivery(record)
  assert.equal(record.autoMergeResult.status, 'success')
  assert.equal(record.autoMergeResult.mergedCount, 2)
  assert.equal(record.autoMergeResult.verification.status, 'passed')
  assert.equal(record.autoMergeResult.rollback, undefined)
  assert.deepEqual(f.attempts, ['apply-first', 'apply-last'])
  assert.equal(read(f.root, 'first.txt'), 'first changed')
  assert.equal(read(f.root, 'last.txt'), 'last changed')
})
check('full-reverse-and-confirmed-replay', async () => {
  const f = project(['first', 'last'])
  const record = await finish()
  assertDelivery(record)
  assert.equal(record.autoMergeResult.status, 'rolled-back')
  assert.equal(record.autoMergeResult.mergedCount, 0)
  assert.deepEqual(record.autoMergeResult.entries.map(e => e.status), ['rolled-back', 'rolled-back'])
  const frozen = f.store.snapshots.find(row => row.phase === 'rollback_pending')
  const replay = await restart(frozen)
  assertDelivery(replay)
  assert.equal(replay.autoMergeResult.status, 'rolled-back')
  assert.deepEqual(replay.autoMergeResult.entries, record.autoMergeResult.entries)
  assert.deepEqual(f.attempts, ['apply-first', 'apply-last', 'reverse-last', 'reverse-first'])
  assert.equal(f.verifies, 1)
  assert.equal(read(f.root, 'first.txt'), 'first original')
  assert.equal(read(f.root, 'last.txt'), 'last original')
})
check('middle-conflict-preserves-per-task-history-and-notice', async () => {
  const f = project(['first', 'middle', 'last'])
  f.conflict = 'middle'
  const record = await finish()
  assertDelivery(record)
  const view = record.autoMergeResult
  assert.equal(view.status, 'failed')
  assert.equal(view.verification.status, 'failed')
  assert.equal(view.rollback.ok, false)
  assert.deepEqual(view.rollback.entries.map(e => [e.taskId, e.status]), [['last', 'rolled-back'], ['middle', 'failed']])
  assert.deepEqual(f.attempts, ['apply-first', 'apply-middle', 'apply-last', 'reverse-last', 'reverse-middle'])
  assert.equal(read(f.root, 'first.txt'), 'first changed')
  assert.equal(read(f.root, 'middle.txt'), 'independent local edit')
  assert.equal(read(f.root, 'last.txt'), 'last original')
  const frozen = f.store.snapshots.find(row => row.phase === 'rollback_pending')
  assert.deepEqual(frozen.autoMergeResult.entries.map(e => e.status), ['merged', 'merged', 'merged'])
  assert.deepEqual(view.entries.map(e => e.operationId), frozen.autoMergeResult.entries.map(e => e.operationId))
  assert.deepEqual(view.entries.map(e => e.status), ['merged', 'merged', 'rolled-back'])
  assert.equal(view.mergedCount, 2)
  assert.match(view.summary, /已回滚[^/]*last/)
  assert.match(view.summary, /回滚失败[^/]*middle/)
  assert.match(view.summary, /未尝试回滚[^/]*first/)
  assert(!view.summary.includes('independent local edit'))
  const pending = structuredClone(frozen)
  pending.autoMergeResult.rollback = structuredClone(view.rollback)
  const resumed = await restart(pending)
  assertDelivery(resumed)
  assert.equal(resumed.autoMergeResult.summary, view.summary)
  assert.equal(resumed.autoMergeResult.status, 'failed')
  assert.deepEqual(resumed.autoMergeResult.entries, view.entries)
  const historical = structuredClone(record)
  await restart(record)
  assert.deepEqual(f.store.record, historical)
  assert.equal(f.store.messages.length, 0)
  assert.equal(f.store.updates.at(-1).autoMerge.mergedCount, 2)
  assert.deepEqual(f.attempts, ['apply-first', 'apply-middle', 'apply-last', 'reverse-last', 'reverse-middle'])
})
check('replay-drift-stays-blocked-without-extra-writes-or-notice', async () => {
  const f = project(['first', 'last'])
  await finish()
  const frozen = f.store.snapshots.find(row => row.phase === 'rollback_pending')
  const [last, first] = frozen.rollbackOperationIds.map(id => f.runs.get('operation:' + id))
  assert.equal((await reconcileEffect(last)).kind, 'confirmed')
  assert.equal((await reconcileEffect(first)).kind, 'confirmed')
  write(f.root, 'first.txt', 'edited after rollback')
  assert.equal((await reconcileEffect(first)).kind, 'unresolved')
  const waiting = await restart(frozen)
  assertWaiting(waiting)
  assert.equal(waiting.autoMergeResult.mergedCount, 1)
  assert.equal(waiting.autoMergeResult.rollback.entries[1].reconciliationRequired, true)
  assert.match(waiting.autoMergeResult.summary, /已回滚[^/]*last/)
  assert.match(waiting.autoMergeResult.summary, /待核对[^/]*first/)
  assert.deepEqual(f.attempts, ['apply-first', 'apply-last', 'reverse-last', 'reverse-first'])
  assert.equal(read(f.root, 'first.txt'), 'edited after rollback')
  assert.equal(f.verifies, 1)
  const pending = f.store.snapshots.filter(row => row.phase === 'rollback_pending').at(-1)
  f.runs.delete('operation:' + first.id)
  assertWaiting(await restart(pending))
  assert.equal(read(f.root, 'first.txt'), 'edited after rollback')
  assert.deepEqual(f.attempts, ['apply-first', 'apply-last', 'reverse-last', 'reverse-first'])
})
function directResult(input, direction = 'apply') {
  const action = direction === 'apply' ? applySquashPatch : reverseSquashPatch
  const value = action(input.repoRoot, input.patchText)
  return { ...value, operationId: taskDagAutoMergePatchOperationId({ ...input, direction }),
    effectStatus: value.ok ? 'confirmed' : 'failed' }
}
check('direct-reverse-does-not-count-user-conflict-as-complete', async () => {
  const f = project(['first', 'last'])
  const view = await runTaskDagAutoMerge({
    execution: f.execution, sessions: f.sessions, verificationCommand: 'fixture-check',
    applyPatch: async i => directResult(i),
    onRollbackStart: () => write(f.root, 'first.txt', 'new user file')
  })
  assert.equal(view.status, 'failed')
  assert.equal(view.mergedCount, 1)
  assert.equal(view.rollback.ok, false)
  assert.deepEqual(view.entries.map(row => row.status), ['merged', 'rolled-back'])
  assert.match(view.summary, /已回滚[^/]*last/)
  assert.match(view.summary, /回滚失败[^/]*first/)
  assert.equal(read(f.root, 'first.txt'), 'new user file')
  assert.equal(read(f.root, 'last.txt'), 'last original')
})
// Synthetic response shapes exercise the interface contract. The built-in
// effect executor normally returns applied:true for non-empty successful patches.
check('skipped-forward-never-reverses-user-matching-content', async () => {
  const f = project(['first', 'last'])
  let frozen
  const view = await runTaskDagAutoMerge({
    execution: f.execution, sessions: f.sessions, verificationCommand: 'fixture-check',
    applyPatch: async i => i.taskId === 'first' ? {
      ok: true, applied: false, effectStatus: 'confirmed', operationId: taskDagAutoMergePatchOperationId(i),
      repoRoot: f.root, bytes: 0, changedFiles: 0
    } : directResult(i),
    onRollbackStart: p => {
      frozen = p
      write(f.root, 'first.txt', 'first changed')
    }
  })
  assert.equal(read(f.root, 'first.txt'), 'first changed')
  assert.equal(read(f.root, 'last.txt'), 'last original')
  assert.deepEqual(frozen.appliedPatches.map(p => p.taskId), ['last'])
  assert.deepEqual(view.entries.map(row => row.status), ['skipped', 'rolled-back'])
  assert.deepEqual(view.rollback.entries.map(row => row.taskId), ['last'])
})
for (const kind of ['no-change', 'requires-reconciliation', 'no-receipt']) {
  check('unconfirmed-reverse-' + kind, async () => {
    const f = project(['first', 'last'])
    const calls = []
    const view = await runTaskDagAutoMerge({
      execution: f.execution, sessions: f.sessions, verificationCommand: 'fixture-check',
      applyPatch: async i => directResult(i),
      rollbackPatch: async input => {
        calls.push(input.taskId)
        return {
          ok: true, applied: kind !== 'no-change', effectStatus: 'confirmed',
          reconciliationRequired: kind === 'requires-reconciliation',
          operationId: kind === 'no-receipt' ? undefined : taskDagAutoMergePatchOperationId({ ...input, direction: 'reverse' }),
          repoRoot: f.root, bytes: 0, changedFiles: 0
        }
      }
    })
    assert.equal(view.status, 'failed')
    assert.equal(view.rollback.ok, false)
    assert.equal(view.rollback.entries[0].reconciliationRequired, true)
    assert.equal(view.mergedCount, 2)
    assert.deepEqual(calls, ['last'])
    assert.match(view.summary, /待核对[^/]*last/)
    assert.match(view.summary, /未尝试回滚[^/]*first/)
    assert.equal(read(f.root, 'first.txt'), 'first changed')
    assert.equal(read(f.root, 'last.txt'), 'last changed')
  })
}
async function operationWake(waiting, operationId) {
  fixture.store = state(structuredClone(waiting))
  const instance = coordinator()
  await instance.load()
  await instance.resumeForOperation(operationId)
  await instance.resumeForParent('parent')
  return fixture.store.record
}
function manual(id, resolution) {
  const scope = 'operation:' + id
  const run = createTaskRun({ id: scope, sessionId: scope, taskId: id, now: 1 })
  run.effects = [fixture.runs.get(scope)]
  const updated = manuallyResolveEffect(run, id, resolution, 5)
  fixture.runs.set(scope, updated.effects[0])
  return updated.effects[0]
}
check('stale-confirmation-wont-clear-current-drift', async () => {
  const f = project(['first', 'last'])
  await finish()
  const frozen = f.store.snapshots.find(r => r.phase === 'rollback_pending')
  const id = frozen.rollbackOperationIds.at(-1)
  const scope = 'operation:' + id
  const original = f.runs.get(scope)
  write(f.root, 'first.txt', 'drift after receipt')
  const waiting = await restart(frozen)
  assertWaiting(waiting)
  assert.equal((await reconcileEffect(original)).kind, 'unresolved')
  for (const operationId of [id, frozen.rollbackOperationIds[0], frozen.patchOperationIds[0]]) {
    const retained = await operationWake(waiting, operationId)
    assert.deepEqual(retained, waiting)
    assert.equal(f.store.messages.length, 0)
    assert.equal(f.store.snapshots.length, 0)
    assert.equal(f.verifies, 1)
  }
  assert.equal(read(f.root, 'first.txt'), 'drift after receipt')
  assert.equal(f.attempts.length, 4)
})
check('old-forward-callback-cannot-rerun-unknown-verification', async () => {
  const f = project(['first'], 0)
  await finish()
  const frozen = f.store.snapshots.find(r => r.phase === 'verifying')
  const waiting = await restart(frozen)
  assertWaiting(waiting)
  const retained = await operationWake(waiting, frozen.patchOperationIds[0])
  assert.deepEqual(retained, waiting)
  assert.equal(f.store.messages.length, 0)
  assert.equal(f.verifies, 1)
  assert.deepEqual(f.attempts, ['apply-first'])
})
check('stale-revision-generation-and-target-stay-blocked', async () => {
  const f = project(['first'])
  f.suspend = 'reverse-first'
  f.performed = true
  const waiting = await finish()
  assertWaiting(waiting)
  const id = waiting.rollbackOperationIds[0]
  const scope = 'operation:' + id
  const original = manual(id, 'confirmed_applied')
  for (const replacement of [
    { ...original, revision: original.revision + 1 },
    { ...original, generation: 2, id: 'new-generation' },
    { ...original, id: 'different-current-effect' }
  ]) {
    f.runs.set(scope, original)
    f.onRead = key => {
      if (key !== scope) return
      delete f.onRead
      f.runs.set(scope, replacement)
    }
    assert.deepEqual(await operationWake(waiting, id), waiting)
    assert.equal(f.store.messages.length, 0)
    assert.equal(f.store.snapshots.length, 0)
  }
  for (const replacement of [
    { ...original, target: { ...original.target, worktreePath: f.root } },
    { ...original, targetDigest: '0'.repeat(64) },
    { ...original, runId: 'operation:unrelated' }
  ]) {
    f.runs.set(scope, replacement)
    assert.deepEqual(await operationWake(waiting, id), waiting)
    assert.equal(f.store.messages.length, 0)
  }
  f.runs.set(scope, original)
  const updated = await operationWake(waiting, id)
  assertDelivery(updated)
  assert.equal(updated.autoMergeResult.status, 'rolled-back')
  assert.deepEqual(f.attempts, ['apply-first', 'reverse-first'])
})
for (const direction of ['apply', 'reverse']) {
  for (const resolution of ['confirmed_applied', 'confirmed_not_applied', 'abandoned_by_user']) {
    check('manual-' + direction + '-' + resolution, async () => {
      const f = project(['first'], direction === 'apply' ? 0 : 1)
      f.suspend = direction + '-first'
      f.performed = resolution === 'confirmed_applied'
      const waiting = await finish()
      assertWaiting(waiting)
      const id = direction === 'apply' ? waiting.patchOperationIds[0] : waiting.rollbackOperationIds[0]
      const effect = manual(id, resolution)
      const authorized = resolution === 'confirmed_not_applied'
      assert.equal(effect.evidence.some(e => e.kind === 'retry_authorized'), authorized)
      const settled = await operationWake(waiting, id)
      if (resolution === 'abandoned_by_user') {
        assert.deepEqual(settled, waiting)
        assert.equal(f.store.messages.length, 0)
      } else {
        assertDelivery(settled)
        assert.equal(settled.autoMergeResult.status, direction === 'apply' ? 'success' : 'rolled-back')
        assert.equal(read(f.root, 'first.txt'), direction === 'apply' ? 'first changed' : 'first original')
      }
      const expected = direction === 'apply' ? ['apply-first'] : ['apply-first', 'reverse-first']
      if (authorized) expected.push(f.suspend)
      assert.deepEqual(f.attempts, expected)
      assert.equal(f.verifies, direction === 'apply' && resolution === 'abandoned_by_user' ? 0 : 1)
    })
  }
}
for (const mutation of ['new-diff', 'empty-diff', 'different-head', 'metadata-only', 'same-bytes', 'stage-only']) {
  check('resume-source-' + mutation, async () => {
    const f = project(['first'], 0)
    f.suspend = 'apply-first'
    const waiting = await finish()
    assertWaiting(waiting)
    const id = waiting.patchOperationIds[0]
    manual(id, 'confirmed_not_applied')
    delete f.suspend
    const source = f.sessions[0].worktreePath
    const file = join(source, 'first.txt')
    if (mutation === 'new-diff') write(source, 'first.txt', 'not reviewed')
    if (mutation === 'empty-diff') write(source, 'first.txt', 'first original')
    if (mutation === 'different-head') git(source, 'commit', '--allow-empty', '-qm', 'temporary alternate head')
    if (mutation === 'metadata-only') fs.utimesSync(file, new Date(1000), new Date(2000))
    if (mutation === 'same-bytes') {
      fs.copyFileSync(file, file + '.tmp')
      fs.renameSync(file + '.tmp', file)
    }
    if (mutation === 'stage-only') git(source, 'add', 'first.txt')
    const before = read(source, 'first.txt')
    const staged = git(source, 'ls-files', '--stage')
    const latest = await operationWake(waiting, id)
    assert.equal(read(source, 'first.txt'), before)
    assert.equal(git(source, 'ls-files', '--stage'), staged)
    if (['new-diff', 'empty-diff', 'different-head'].includes(mutation)) {
      assertWaiting(latest)
      assert.match(latest.error, /工作树|补丁/)
      assert.match(latest.autoMergeResult.error, /工作树|补丁/)
      assert.equal(latest.autoMergeResult.entries[0].patchSha256, waiting.autoMergeResult.entries[0].patchSha256)
      assert.equal(latest.autoMergeResult.entries[0].commitSha, waiting.autoMergeResult.entries[0].commitSha)
      assert.equal(read(f.root, 'first.txt'), 'first original')
      assert.equal(f.verifies, 0)
      assert.deepEqual(f.attempts, ['apply-first'])
      if (mutation === 'different-head') return
      // Only the test owner changes the child back. The original authenticated
      // retry remains tied to that patch and must not become a permanent block.
      write(source, 'first.txt', 'first changed')
      assertDelivery(await operationWake(latest, id))
    } else assertDelivery(latest)
    assert.equal(read(f.root, 'first.txt'), 'first changed')
    assert.equal(f.verifies, 1)
    assert.deepEqual(f.attempts, ['apply-first', 'apply-first'])
  })
}
async function main() {
  const failures = []
  for (const { name, run } of tests) {
    try {
      await run()
      verifyUserData()
      console.log('PASS', name)
    } catch (error) {
      failures.push(name)
      console.error('FAIL', name, error.stack.slice(0, 500))
    }
  }
  console.log(JSON.stringify({ passed: tests.length - failures.length, total: tests.length, failures }))
  if (failures.length) process.exitCode = 1
}
main().finally(() => {
  Module._load = original
  assert.equal(dirname(base), temp)
  assert.match(basename(base), /^merge-rollback-[\w-]+$/)
  fs.rmSync(base, { recursive: true, force: true })
})
