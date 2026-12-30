#!/usr/bin/env node
'use strict'

// node scripts/permission-snapshot-required.cjs
// Real main snapshot functions, native permission queue, and renderer store.
// No executor, provider, real profile or OS permission grant. Transport is synthetic.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { buildSync, transformSync } = require('esbuild')
const root = path.resolve(__dirname, '..')
const id = 'test-session'
const meta = { id, sdkSessionId: 'fixture-sdk', status: 'running', taskStrategy: 'execute', businessLineId: 'assistant' }
const tick = () => new Promise(resolve => setImmediate(resolve))
const noop = () => {}
const empty = async () => []

function bundle(file) {
  const code = buildSync({
    entryPoints: [path.join(root, file)], bundle: true, platform: 'node', target: 'node22', format: 'cjs',
    write: false, packages: 'external', loader: { '.png': 'empty' }
  }).outputFiles[0].text
  return () => {
    const mod = { exports: {} }
    new Function('require', 'module', 'exports', '__filename', '__dirname', code)(
      require, mod, mod.exports, __filename, __dirname)
    return mod.exports
  }
}
const { recordSessionPosition, sessionPermissionSnapshot, submitSessionPermission } =
  bundle('src/main/session-permission-state.ts')()
const createStore = bundle('src/renderer/src/store.ts')
const item = requestId => ({ requestId, toolName: 'fixture_review', toolUseId: requestId })
const snapshot = (seq, ids, instanceId = 'current') =>
  ({ sessionId: id, instanceId, seq, pending: ids.map(item) })

function renderer(t, hooks = {}) {
  const { useStore } = createStore()
  const get = useStore.getState
  let receive
  const api = {
    onSessionEvent(fn) { receive = fn }, onMemorySuggestion: noop, onTerminalEvent: noop,
    onBrowserEvent: noop, onSettingsChanged: noop, onDesktopNotification: noop,
    listSessions: async () => [{ ...meta }], getSettings: async () => ({ experienceMode: 'assistant' }),
    getTranscript: empty, getPermissionSnapshot: async () => snapshot(0, []),
    listHistory: empty, listProviders: empty, listProjects: empty, listProjectWorkspaces: empty,
    listTaskSnapshots: empty, listModelAttemptReconciliations: empty, listProjectWorkItems: empty,
    listSupervisorRuns: empty, setBrowserContextVisible: empty, ...hooks
  }
  globalThis.window = { agentDesk: api, setTimeout, clearTimeout }
  t.after(() => { delete globalThis.window })
  const state = () => get().sessions[id]
  return {
    get, api, state, ids: () => state().pendingPermissions.map(p => p.requestId),
    sync: () => get().refreshPermissions(id),
    emit: (seq, requestId, resolved = false, instance = 'current') => receive(
      id, resolved ? { kind: 'permission-resolved', requestId, behavior: 'deny' }
        : { kind: 'permission-request', request: item(requestId) },
      seq, instance + '-' + seq, 'fixture', instance)
  }
}

function isolatedNativeRuntime(effects) {
  const runtime = { exports: {} }
  const isolated = {
    'node:crypto': require('node:crypto'),
    'node:path': require('node:path'),
    './agent/read-context': bundle('src/main/agent/read-context.ts')(),
    './agent/source-citations': bundle('src/main/agent/source-citations.ts')(),
    './agent/decision-excerpts': bundle('src/main/agent/decision-excerpts.ts')(),
    './agent/text-layout': bundle('src/main/agent/text-layout.ts')(),
    './agent/file-turn-receipt': bundle('src/main/agent/file-turn-receipt.ts')(),
    './agent/file-continuation': bundle('src/main/agent/file-continuation.ts')(),
    './desktop-assist/runtime': bundle('src/main/desktop-assist/runtime.ts')(),
    './permission/limited-file-execution-policy': bundle('src/main/permission/limited-file-execution-policy.ts')(),
    './permission/permission-manager': { GUI_TEMPORARY_GRANT_MESSAGE: 'fixture-gui', TOOL_TEMPORARY_GRANT_MESSAGE: 'fixture-tool' },
    './permission/tool-capabilities': { classifyToolCapabilities: () => [] },
    './permission/audit-log': { writeSessionAuditLog: (_meta, e) => effects.push(e.finalDecision) }
  }
  const code = transformSync(fs.readFileSync(path.join(root, 'src/main/native-tool-runtime.ts'), 'utf8'),
    { loader: 'ts', format: 'cjs', target: 'node22' }).code
  new Function('module', 'exports', 'require', code)(runtime, runtime.exports, name => isolated[name] ?? {})
  return runtime.exports.NativeToolRuntime
}

test('two simultaneous native requests are visible during emission, scoped to one engine and claimed once', async () => {
  const effects = []
  const NativeToolRuntime = isolatedNativeRuntime(effects)
  const snapshots = []
  const queue = new NativeToolRuntime(meta, () => {
    recordSessionPosition(queue, snapshots.length + 1)
    snapshots.push(sessionPermissionSnapshot(queue))
  })
  const tasks = ['a', 'b'].map(name => queue.requestToolPermission(
    'fixture_review', { item: name, token: 'synthetic' }, name, 'Review only', undefined, false))
  const current = snapshots[1]
  assert.equal(current.seq, 2)
  assert.equal(recordSessionPosition(queue, 1), current.instanceId)
  assert.equal(sessionPermissionSnapshot(queue).seq, 2)
  assert.equal(current.pending[0].input.token, '[REDACTED]')
  const [a, b] = current.pending.map(p => p.requestId)
  const choose = (key, instance = current.instanceId) => submitSessionPermission(queue, key, false, undefined, instance).status
  assert.equal(choose(a, 'old-engine'), 'session-changed')
  assert.equal(choose(a), 'submitted')
  assert.equal(choose(a), 'already-processed')
  assert.equal(choose(b), 'submitted')
  assert.equal(choose(b), 'already-processed')
  assert.deepEqual(snapshots.map(s => s.pending.map(p => p.toolUseId)), [['a'], ['a', 'b'], ['b'], []])
  assert.deepEqual(effects, ['denied', 'denied'])
  assert.deepEqual((await Promise.all(tasks)).map(r => r.allow), [false, false])
  const successor = new NativeToolRuntime({ ...meta }, noop)
  assert.notEqual(sessionPermissionSnapshot(successor).instanceId, current.instanceId)
  assert.equal(submitSessionPermission(successor, a, false, undefined, current.instanceId).status, 'session-changed')
  assert.throws(() => sessionPermissionSnapshot(undefined))
  assert.throws(() => submitSessionPermission(queue, a, 'false'))
})

test('revocation claims only older task-authority requests before notifying either window', async () => {
  const NativeToolRuntime = isolatedNativeRuntime([])
  const settled = []
  let commandId
  const queue = new NativeToolRuntime(meta, event => {
    if (event.kind !== 'permission-resolved') return
    if (!settled.length) {
      assert.equal(submitSessionPermission(queue, commandId, true).status, 'already-processed')
    }
    settled.push(event)
  })
  // Isolate the permission queue from disk and executors. Simulate a preflight
  // asking for duplicate confirmation, preserving the actual scope classifier.
  const ask = (toolName, toolUseId, revision, preparation = false) =>
    queue.gateTool(toolName, {}, toolUseId, undefined, undefined, {
      owner: meta, toolName, toolUseId, liveGate: () => ({
        allow: true, policy: { risk: {} }, executionScope: { preparation },
        taskExecutionAuthorityRevision: revision, idempotency: { kind: 'ask', reason: 'fixture' }
      })
    })
  const tasks = [ask('write_file', 'legacy', 0), ask('bash', 'command', 1),
    ask('write_file', 'preparation', 0, true), ask('web_search', 'read', 1),
    ask('write_file', 'current', 2), ask('write_file', 'newer', 3)]
  const before = queue.pendingPermissions()
  assert.equal(before.length, 6)
  commandId = before[1].requestId
  queue.invalidateRevokedPermissions(2)
  queue.invalidateRevokedPermissions(2)
  queue.invalidateRevokedPermissions(1)
  assert.deepEqual(queue.pendingPermissions(), before.slice(2))
  assert.deepEqual(settled.map(e => e.requestId), before.slice(0, 2).map(p => p.requestId))
  assert(settled.every(e => e.behavior === 'deny' && e.reasonKind === 'authorization-lost' &&
    e.permissionOutcome.finalDecision === 'not-authorized' && e.permissionOutcome.userDecision === undefined))
  queue.rejectAllPending('fixture ended')
  assert.deepEqual((await Promise.all(tasks)).map(decision => decision.reasonKind), [
    'authorization-lost', 'authorization-lost', ...Array(4).fill('runtime-interrupted')
  ])
})

test('an older read cannot overwrite a newer read while an independent transcript is loading', async t => {
  const transcript = Promise.withResolvers(), previous = Promise.withResolvers()
  const f = renderer(t, { getTranscript: () => transcript.promise, getPermissionSnapshot: () => previous.promise })
  const loading = f.get().init()
  await tick()
  assert.equal(f.state().permissionSync, 'syncing')
  f.api.getPermissionSnapshot = async () => snapshot(9, ['new'])
  assert.equal(await f.sync(), true)
  previous.resolve(snapshot(4, ['old']))
  transcript.resolve([{ seq: 1, event: { kind: 'user-message', text: 'preserved' } },
    { seq: 2, event: { kind: 'permission-request', request: item('history') } }])
  await loading
  assert.equal(f.state().items[0].text, 'preserved')
  assert.equal(f.state().permissionSync, 'pending')
  assert.deepEqual(f.ids(), ['new'])
})

test('a response only adds newer changes of the same instance and keeps an earlier sibling', async t => {
  const f = renderer(t, { getPermissionSnapshot: async () => snapshot(9, ['a', 'b']) })
  await f.get().init()
  const read = Promise.withResolvers()
  f.api.getPermissionSnapshot = () => read.promise
  const waiting = f.sync()
  f.emit(13, 'd')
  f.emit(12, 'a', true)
  f.emit(11, 'c')
  assert.deepEqual([...f.ids()].sort(), ['b', 'c', 'd'])
  read.resolve(snapshot(10, ['a', 'b']))
  assert.equal(await waiting, true)
  assert.deepEqual([...f.ids()].sort(), ['b', 'c', 'd'])
  f.emit(10, 'not-live')
  f.emit(11, 'a')
  assert.deepEqual([...f.ids()].sort(), ['b', 'c', 'd'])
  f.api.getPermissionSnapshot = async () => snapshot(11, ['a', 'b'])
  assert.equal(await f.sync(), false)
  assert.equal(f.state().permissionSync, 'error')
  assert.deepEqual([...f.ids()].sort(), ['b', 'c', 'd'])
  f.api.getPermissionSnapshot = async () => snapshot(14, [])
  assert.equal(await f.sync(), true)
  assert.equal(f.state().permissionSync, 'empty')
  assert.deepEqual(f.ids(), [])
})

test('settlement before the request prevents resurrection even when another request is active', async t => {
  const f = renderer(t)
  await f.get().init()
  f.emit(6, 'other')
  f.emit(5, 'first', true)
  f.emit(4, 'first')
  assert.deepEqual(f.ids(), ['other'])
  f.emit(3, 'already-live')
  assert.deepEqual(f.ids(), ['other', 'already-live'])
  assert.equal(f.state().lastSeq, 6)
})

test('changing the engine resets the approval cursor and blocks a delayed prior-instance event', async t => {
  const f = renderer(t, { getPermissionSnapshot: async () => snapshot(30, ['previous']) })
  await f.get().init()
  f.api.getPermissionSnapshot = async () => snapshot(1, ['new'], 'successor')
  f.emit(1, 'new', false, 'successor')
  await tick()
  assert.equal(f.state().permissionSnapshotSeq, 1)
  f.emit(35, 'old')
  await tick()
  assert.deepEqual(f.ids(), ['new'])
  assert.equal(f.state().permissionInstanceId, 'successor')
  f.emit(2, 'new', true, 'successor')
  assert.deepEqual(f.ids(), [])
})

test('timeout or malformed snapshot never authorizes a choice or declares the list empty', async t => {
  let submits = 0
  const f = renderer(t, { getPermissionSnapshot: async () => snapshot(10, ['old']),
    submitPermissionDecision: async () => { submits++; return { status: 'submitted' } } })
  await f.get().init()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  f.api.getPermissionSnapshot = () => new Promise(noop)
  const reading = f.sync()
  assert.equal(f.state().permissionSync, 'syncing')
  await assert.rejects(f.get().respondPermission(id, 'old', false))
  t.mock.timers.tick(5000)
  assert.equal(await reading, false)
  assert.equal(f.state().permissionSync, 'error')
  assert.deepEqual(f.ids(), ['old'])
  for (const invalid of [{ ...snapshot(10, []), sessionId: 'other' }, snapshot(-1, []),
    snapshot(11, [], ''), snapshot(11, ['a', 'a']), snapshot(11, [' '])]) {
    f.api.getPermissionSnapshot = async () => invalid
    assert.equal(await f.sync(), false)
    await assert.rejects(f.get().respondPermission(id, 'old', false))
    assert.deepEqual(f.ids(), ['old'])
  }
  assert.equal(submits, 0)
  f.api.getPermissionSnapshot = async () => snapshot(11, [])
  assert.equal(await f.sync(), true)
  assert.equal(f.state().permissionSync, 'empty')
})

test('a stale submission refreshes once without resending, even if a sibling is still actionable', async t => {
  const submitted = []
  const f = renderer(t, {
    getPermissionSnapshot: async () => snapshot(7, ['a', 'b']),
    submitPermissionDecision: async (...args) => { submitted.push(args); return { status: 'already-processed' } }
  })
  await f.get().init()
  f.api.getPermissionSnapshot = async () => snapshot(8, ['b'])
  await f.get().respondPermission(id, 'a', false)
  assert.deepEqual(submitted, [[id, 'current', 'a', false, undefined]])
  assert.deepEqual(f.ids(), ['b'])
  await assert.rejects(f.get().respondPermission(id, 'a', false))
  assert.equal(submitted.length, 1)
})

test('legacy transport must recheck the live queue before submission and never rely on history', async t => {
  let submits = 0, reads = 0
  const f = renderer(t, {
    getPermissionSnapshot: undefined,
    listPendingPermissions: async () => ++reads === 1 ? [item('pending')] : [],
    getTranscript: async () => [{ seq: 1, event: { kind: 'permission-request', request: item('stale') } }],
    respondPermission: async () => { submits++ }
  })
  await f.get().init()
  assert.deepEqual(f.ids(), ['pending'])
  await f.get().respondPermission(id, 'pending', false)
  assert.equal(reads, 2)
  assert.equal(submits, 0)
  assert.deepEqual(f.ids(), [])
})
