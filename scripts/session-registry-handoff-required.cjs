#!/usr/bin/env node
'use strict'

// node scripts/session-registry-handoff-required.cjs
// Exercise the production registry, format, restore and start code. The
// in-memory filesystem and engine never read a profile or contact a provider.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { transformSync } = require('esbuild')

function load(name, dependencies = {}, diagnostics = []) {
  const source = readFileSync(path.join(__dirname, '..', 'src/main', name + '.ts'), 'utf8')
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22' })
  const mod = { exports: {} }
  const resolve = id => {
    if (Object.hasOwn(dependencies, id)) return dependencies[id]
    if (id === 'node:path' || id === 'node:crypto') return require(id)
    throw new Error('Unexpected fixture dependency ' + id)
  }
  new Function('module', 'exports', 'require', 'console', code)(mod, mod.exports, resolve, {
    error: (...args) => diagnostics.push(args.join(' '))
  })
  return mod.exports
}

const format = load('active-session-registry-format')
const { SessionStartCoordinator } = load('session-start-coordinator')
const tick = () => new Promise(resolve => setImmediate(resolve))
const noop = () => {}
const identity = value => value

function fixture({ ids = ['a'], status = 'idle', legacy = false, failEngine, ownership, onEvent } = {}) {
  const dir = path.join(__dirname, 'in-memory-fixture')
  const file = path.join(dir, 'active-sessions.json')
  const records = ids.map(id => ({
    id, sdkSessionId: 'sdk-' + id, title: id, cwd: dir, unassigned: true,
    providerId: 'synthetic', model: 'fixture', engine: 'openai', permissionMode: 'default',
    taskStrategy: 'view', status, costUsd: 0, createdAt: 1
  }))
  const electron = { app: { getPath: () => dir } }
  const diagnostics = []
  const sessions = new Map()
  const counts = new Map()
  const engines = new Map()
  const generated = []
  const received = []
  const coordinator = new SessionStartCoordinator(id => sessions.get(id))
  const helper = load('session-active-registry-restore', {
    electron,
    './task-handoff/execution-gate': { getTaskHostExecutionGate: () => ({ assert: noop }), taskHostSubject: identity },
    './digital-worker/session-binding': { bindLegacyUnscopedSessionForRecovery: identity, resolveDigitalWorkerSessionScope: noop },
    './engine': {
      createEngine(kind, meta, deliver, sdk) {
        assert.equal(kind, 'openai')
        assert.equal(sdk, meta.sdkSessionId)
        const id = meta.id
        let seq = 100
        const engine = {
          meta, starts: 0, disposals: 0,
          emit(event) {
            seq++
            const token = { seq, eventId: id + '-' + seq, occurredAt: 1234 }
            generated.push({ id, event, seq, token })
            deliver(event, seq, token)
          },
          async start() {
            this.starts++
            this.meta.status = 'idle'
            this.emit({ kind: 'status', status: 'idle' })
          },
          dispose() {
            this.disposals++
            this.emit({ kind: 'status', status: 'closed' })
          }
        }
        engines.set(id, engine)
        engine.emit({ kind: 'init', sdkSessionId: sdk, model: meta.model })
        if (id === failEngine) throw new Error('synthetic construction failure')
        return engine
      }
    }
  }, diagnostics)
  const registry = load('session-active-registry', {
    electron,
    'node:fs': {
      existsSync: name => name === file,
      readFileSync(name) {
        assert.equal(name, file)
        return JSON.stringify(legacy ? records : format.activeSessionRegistryDocument(records))
      }
    },
    './active-session-registry-format': format,
    './session-active-registry-restore': helper,
    './projects': { touchProject: () => assert.fail('Unassigned tasks must not create a project') },
    './session-create-lifecycle': { sessionMetaForRecovery: identity },
    './session-local-plan': { isUnroutedLocalPlan: () => false },
    './permission/task-execution-authority-marker': { reconcileTaskExecutionAuthorityMarker: identity },
    './session-domain-activation': { prepareSessionDomainOwnershipForActivation: async record =>
      ownership?.(record, sessions) ?? {} }
  }, diagnostics)
  const restore = () => registry.restoreActiveSessionRegistry(new Set(), sessions, counts, (id, event, seq, token) => {
    received.push({ id, event, seq, token })
    onEvent?.(id, event, sessions)
  }, { startRestoredEngine: (record, engine) => coordinator.restore(record, engine) })
  return { registry, restore, diagnostics, sessions, counts, engines, generated, received, coordinator }
}

for (const legacy of [false, true]) {
  for (const status of ['idle', 'running', 'error', 'starting']) {
    test((legacy ? 'legacy' : 'v1') + ' ' + status + ' delivers constructor, start and follow-up events exactly once', async () => {
      const f = fixture({ legacy, status })
      assert.deepEqual(await f.restore(), { registryChanged: true, artifactsCanBePruned: true })
      await tick()
      const engine = f.sessions.get('a')
      assert.equal(engine.starts, Number(status === 'running' || status === 'starting'))
      assert.deepEqual(f.received[0], f.generated[0])
      await f.coordinator.ensure('a', engine)
      assert.equal(engine.starts, 1)
      engine.emit({ kind: 'user-message', text: 'example' })
      engine.emit({ kind: 'assistant-message', blocks: [] })
      engine.emit({ kind: 'turn-result', subtype: 'success', isError: false })
      engine.emit({ kind: 'status', status: 'idle' })
      assert.equal(f.generated.length, 6)
      assert.deepEqual(f.received, f.generated)
      assert.deepEqual(f.diagnostics, [])
    })
  }
}

test('all owners are installed before delivery and reentrant events retain global FIFO', async () => {
  const f = fixture({ ids: ['a', 'b'], onEvent(id, event, sessions) {
    assert.equal(sessions.size, 2)
    if (id === 'a' && event.kind === 'init') {
      for (const engine of sessions.values()) engine.emit({ kind: 'notice', text: 'queued' })
    }
  } })
  await f.restore()
  assert.deepEqual(f.received.map(e => e.token.eventId), ['a-101', 'b-101', 'a-102', 'b-102'])
  assert.deepEqual(f.received, f.generated)
})

test('removed, replaced and closed engines cannot deliver late events', async () => {
  const f = fixture({ ids: ['a', 'b', 'c'] })
  await f.restore()
  f.sessions.delete('a')
  f.sessions.set('b', { meta: { id: 'b' } })
  f.engines.get('c').emit({ kind: 'status', status: 'closed' })
  for (const engine of f.engines.values()) engine.emit({ kind: 'status', status: 'idle' })
  assert.deepEqual(f.received.map(e => e.token.eventId), ['a-101', 'b-101', 'c-101', 'c-102'])
})

test('a failed constructor leaves no partial registry and disposal cannot deliver stale events', async () => {
  const f = fixture({ ids: ['a', 'b'], failEngine: 'b' })
  assert.deepEqual(await f.restore(), { registryChanged: false, artifactsCanBePruned: false })
  assert.match(f.registry.activeSessionRegistryWriteQuarantineReason(), /preflight failed/)
  assert.equal(f.engines.get('a').disposals, 1)
  assert.equal(f.sessions.size, 0)
  assert.equal(f.counts.size, 0)
  assert.deepEqual(f.received, [])
})

test('handoff failure rolls back owners and restores pre-existing snapshot counters', async () => {
  const f = fixture({ ids: ['a', 'b'], onEvent() { throw new Error('synthetic failure') } })
  const previous = { total: 22, sinceSave: 1, lastSeq: 40, lastEventId: 'earlier' }
  f.counts.set('a', previous)
  const outcome = await f.restore()
  assert.deepEqual(outcome, { registryChanged: false, artifactsCanBePruned: false })
  assert.match(f.registry.activeSessionRegistryWriteQuarantineReason(), /handoff failed/)
  assert.equal(f.sessions.size, 0)
  assert.deepEqual([...f.counts], [['a', previous]])
  assert.deepEqual([...f.engines.values()].map(engine => engine.disposals), [1, 1])
  assert.equal(f.received.length, 1)
})

for (const id of ['a', 'another']) {
  test('a concurrent owner of ' + (id === 'a' ? 'the task' : 'its SDK identity') + ' is never displaced', async () => {
    const winner = { meta: { id, sdkSessionId: id === 'a' ? 'another-sdk' : 'sdk-a' } }
    const f = fixture({ ownership(_record, sessions) { sessions.set(id, winner) } })
    assert.deepEqual(await f.restore(), { registryChanged: false, artifactsCanBePruned: false })
    assert.equal(f.sessions.get(id), winner)
    assert.equal(f.engines.size, 0)
    assert.match(f.registry.activeSessionRegistryWriteQuarantineReason(), /ownership changed/)
  })
}

test('concurrent lazy starts share one promise, with one retry after a rejected start', async () => {
  const f = fixture()
  await f.restore()
  const engine = f.sessions.get('a')
  let attempts = 0
  engine.start = async () => { if (++attempts === 1) throw new Error('retry me') }
  const first = f.coordinator.ensure('a', engine)
  assert.equal(f.coordinator.ensure('a', engine), first)
  await assert.rejects(first, /retry me/)
  await Promise.all([f.coordinator.ensure('a', engine), f.coordinator.ensure('a', engine)])
  assert.equal(attempts, 2)
})

test('a stale rejected start cannot re-arm or consume a replacement engine', async () => {
  const f = fixture()
  await f.restore()
  const old = f.sessions.get('a')
  let reject
  old.start = () => new Promise((_resolve, fail) => { reject = fail })
  const pending = f.coordinator.ensure('a', old)
  await tick()
  const next = { meta: { id: 'a', status: 'idle' }, starts: 0, start() { this.starts++ } }
  f.sessions.set('a', next)
  f.coordinator.restore(next.meta, next)
  reject(new Error('retired'))
  await assert.rejects(pending, /retired/)
  await f.coordinator.ensure('a', next)
  assert.equal(next.starts, 1)
})

test('releasing a dormant owner before its scheduled start leaves it inactive', async () => {
  const f = fixture()
  await f.restore()
  const engine = f.sessions.get('a')
  const pending = f.coordinator.ensure('a', engine)
  f.sessions.delete('a')
  f.coordinator.forget('a')
  await pending
  assert.equal(engine.starts, 0)
})

const { previewCheckpoint, claimCheckpointPreview } = load('checkpoint-preview')
const { withSessionOperationQueue } = load('session-operation-queue')

function checkpointFixture() {
  const entries = [{ seq: 1, event: { kind: 'user-message', text: 'before' } }]
  const owner = { meta: { id: 'a', sdkSessionId: 'sdk-a', createdAt: 1 }, getTranscript: () => entries }
  const f = { owner, entries, active: owner }
  const current = () => f.active === owner
  const stale = { canRewind: false, error: 'stale' }
  f.preview = (read = async () => ({ canRewind: true })) =>
    previewCheckpoint(owner, 'checkpoint', 'chat', current, read, stale)
  f.claim = (token, id = 'checkpoint', mode = 'chat') =>
    claimCheckpointPreview(owner, id, mode, token, current)
  return f
}

test('checkpoint confirmation only claims its own preview once, with the original action and engine', async () => {
  const f = checkpointFixture()
  const { previewToken } = await f.preview()
  assert(previewToken)
  assert.equal(f.claim(undefined), undefined)
  assert.equal(f.claim(previewToken, 'other'), undefined)
  for (const action of ['code', 'both', 'rewindFiles']) {
    assert.equal(f.claim(previewToken, 'checkpoint', action), undefined)
  }
  const sameSession = { ...f.owner }
  assert.equal(claimCheckpointPreview(sameSession, 'checkpoint', 'chat', previewToken, () => true), undefined)
  const valid = f.claim(previewToken)
  assert.equal(f.claim(previewToken), undefined)
  assert.equal(valid(), true)
  f.active = sameSession
  assert.equal(valid(), false)
})

test('changes during a checkpoint preview or a failed transcript read never issue a receipt', async () => {
  const f = checkpointFixture()
  const read = Promise.withResolvers()
  const pending = f.preview(() => read.promise)
  f.entries[0].event.text = 'same position, updated contents'
  read.resolve({ canRewind: true })
  assert.deepEqual(await pending, { canRewind: false, error: 'stale' })
  f.owner.getTranscript = () => { throw Error('fixture read failed') }
  assert.deepEqual(await f.preview(), { canRewind: false, error: 'stale' })
})

test('queued confirmation rejects a new turn even if the preview was current on submission', async () => {
  const f = checkpointFixture()
  const { previewToken } = await f.preview()
  const pause = Promise.withResolvers()
  const first = withSessionOperationQueue('a', async () => {
    await pause.promise
    f.entries.push({ seq: 2, event: { kind: 'user-message', text: 'other window' } })
  })
  const valid = f.claim(previewToken)
  assert.equal(valid(), true)
  const later = withSessionOperationQueue('a', valid)
  pause.resolve()
  await first
  assert.equal(await later, false)
  assert.equal(f.claim((await f.preview()).previewToken)(), true)
})

test('two valid previews of one turn cannot both apply after the first replaces the transcript', async () => {
  const f = checkpointFixture()
  const previews = await Promise.all([f.preview(), f.preview()])
  const results = await Promise.all(previews.map(({ previewToken }) => {
    const valid = f.claim(previewToken)
    return withSessionOperationQueue('a', () => {
      if (!valid()) return false
      f.entries.splice(0)
      return true
    })
  }))
  assert.deepEqual(results, [true, false])
})
