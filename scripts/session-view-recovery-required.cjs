#!/usr/bin/env node
'use strict'

// node scripts/session-view-recovery-required.cjs
// Real renderer store and transcript hydrator, with deterministic synthetic IPC.
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { buildSync } = require('esbuild')
const root = path.resolve(__dirname, '..')
const compiled = buildSync({
  entryPoints: [path.join(root, 'src/renderer/src/store.ts')],
  bundle: true, platform: 'node', target: 'node22', format: 'cjs',
  write: false, packages: 'external', loader: { '.png': 'empty' }
}).outputFiles[0].text

const tick = () => new Promise(resolve => setImmediate(resolve))
const noop = () => {}
const empty = async () => []
const id = 'reopened-task'
const live = {
  id, status: 'idle', sdkSessionId: 'current-sdk', createdAt: 100,
  taskStrategy: 'view', permissionMode: 'default', businessLineId: 'assistant',
  model: 'current', providerId: 'current-provider', contextTokens: 23, costUsd: 0.02
}
const entry = (seq, event) => ({ seq, eventId: 'identity-' + seq, event })
const history = [
  entry(1, { kind: 'user-message', messageId: 'question', text: 'Original' }),
  entry(2, { kind: 'assistant-message', blocks: [{ type: 'text', text: 'Reply' }] }),
  entry(3, { kind: 'meta', meta: { ...live, id: 'parent', model: 'old', sdkSessionId: 'old-sdk',
    status: 'running', taskStrategy: 'execute', permissionMode: 'acceptEdits' } }),
  entry(4, { kind: 'turn-result', subtype: 'success', isError: false, costUsd: 5,
    usage: { input: 900, output: 100, cacheRead: 0, cacheCreation: 0 } }),
  entry(5, { kind: 'hook-event', event: 'context-compressed', detail: 'Synthetic compression' }),
  entry(6, { kind: 'permission-request', request: { requestId: 'historical-only', toolName: 'example' } }),
  entry(7, { kind: 'tool-start', toolUseId: 'old-run' }),
  entry(8, { kind: 'text-delta', text: 'stale partial' }),
  entry(9, { kind: 'status', status: 'closed' }),
  entry(10, { kind: 'init', sdkSessionId: 'old-sdk' })
]

function fixture(t, hooks = {}) {
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', '__filename', '__dirname', compiled)(
    require, mod, mod.exports, path.join(root, 'fixture.cjs'), root)
  const get = () => mod.exports.useStore.getState()
  let receive
  const api = {
    onSessionEvent(fn) { receive = fn }, onMemorySuggestion: noop, onTerminalEvent: noop,
    onBrowserEvent: noop, onSettingsChanged: noop, onDesktopNotification: noop,
    listSessions: async () => [{ ...live }], getSettings: async () => ({ experienceMode: 'assistant' }),
    getTranscript: async () => history, listPendingPermissions: empty,
    listHistory: empty, listProviders: empty, listProjects: empty, listProjectWorkspaces: empty,
    listTaskSnapshots: empty, listModelAttemptReconciliations: empty, listProjectWorkItems: empty,
    listSupervisorRuns: empty, setBrowserContextVisible: empty,
    closeSession: async () => receive(id, { kind: 'status', status: 'closed' }, 12, 'closing'),
    createSession: async () => ({ ...live }),
    ...hooks
  }
  globalThis.window = { agentDesk: api, setTimeout, clearTimeout }
  t.after(() => { delete globalThis.window })
  return {
    api, get, state: () => get().sessions[id],
    emit: e => receive(id, e.event, e.seq, e.eventId),
    select: async () => { get().selectSession(id); await tick() }
  }
}

function assertHealthyView(state) {
  assert.deepEqual(state.meta, live)
  assert.deepEqual(state.items.map(item => item.kind), ['user', 'assistant', 'turn-result', 'notice'])
  assert.equal(state.items[0].text, 'Original')
  assert.equal(state.items[1].blocks[0].text, 'Reply')
  assert.equal(state.hasContextCompression, true)
  assert.deepEqual(state.pendingPermissions, [])
  assert.deepEqual(state.runningTools, {})
  assert.equal(state.streamText, '')
  assert.equal(state.firstSeq, 1)
  assert.equal(state.lastSeq, 10)
}

test('a new task window restores chat, never the prior engine status, parent identity or stale approval', async t => {
  const f = fixture(t, { getTranscript: async () => [...history].reverse() })
  await f.get().init()
  assertHealthyView(f.state())
  await f.select()
  assertHealthyView(f.state())
  f.emit(entry(11, { kind: 'status', status: 'running' }))
  assert.equal(f.state().meta.status, 'running')
  f.emit(entry(12, { kind: 'meta', meta: { ...live, model: 'updated' } }))
  assert.equal(f.state().meta.model, 'updated')
})

test('delayed transcript restores the prefix once while live events retain their model and active tools', async t => {
  let finish
  const delayed = new Promise(resolve => { finish = resolve })
  const f = fixture(t, { getTranscript: () => delayed })
  const loading = f.get().init()
  await tick()
  f.emit(entry(11, { kind: 'init', sdkSessionId: live.sdkSessionId, model: 'live-model' }))
  f.emit(entry(12, { kind: 'status', status: 'running' }))
  f.emit(entry(13, { kind: 'tool-start', toolUseId: 'live-tool' }))
  finish(history)
  await loading
  await tick()
  await f.select()
  assert.equal(f.state().meta.status, 'running')
  assert.equal(f.state().effectiveModel, 'live-model')
  assert.deepEqual(f.state().runningTools, { 'live-tool': true })
  assert.equal(f.state().hasContextCompression, true)
  assert.deepEqual(f.state().items.map(item => item.kind), ['user', 'assistant', 'turn-result', 'notice'])
  assert.equal(f.state().lastSeq, 13)
})

test('close and immediate reopen of the same ID replays earlier event IDs exactly once', async t => {
  const f = fixture(t)
  await f.get().init()
  await f.get().closeSession(id)
  assert.equal(f.state(), undefined)
  assert.equal(await f.get().createSession({ resumeSdkSessionId: live.sdkSessionId }), id)
  assertHealthyView(f.state())
  await f.select()
  assertHealthyView(f.state())
  assert.deepEqual(f.get().order, [id])
})

test('an old in-flight transcript cannot supply a reopened task or overwrite its new history', async t => {
  const f = fixture(t)
  await f.get().init()
  let finish
  const delayed = new Promise(resolve => { finish = resolve })
  f.api.getTranscript = () => delayed
  await f.select()
  await f.get().closeSession(id)
  f.api.getTranscript = async () => history
  assert.equal(await f.get().syncSession(id), true)
  await f.select()
  assertHealthyView(f.state())
  finish([entry(50, { kind: 'user-message', text: 'retired task' })])
  await tick()
  assertHealthyView(f.state())
})

test('a rejected close retains the session and rehydrates a view interrupted by the close', async t => {
  const f = fixture(t, { getTranscript: empty, closeSession: async () => { throw new Error('fixture failure') } })
  await f.get().init()
  f.api.getTranscript = async () => history
  await assert.rejects(f.get().closeSession(id), /fixture failure/)
  await tick()
  assertHealthyView(f.state())
})

test('checkpoint replacement reuses event IDs without replacing current metadata or reviving stale tools', async t => {
  const f = fixture(t, { restoreCheckpoint: async () => ({ applied: true, transcript: history }) })
  await f.get().init()
  f.emit(entry(11, { kind: 'user-message', text: 'discarded turn' }))
  assert.equal(f.state().items.at(-1).text, 'discarded turn')
  await f.get().restoreCheckpoint('fixture', 'chat', false)
  assertHealthyView(f.state())
})

test('checkpoint confirmation forwards the displayed receipt and a stale response preserves the current turn', async t => {
  const requests = []
  const f = fixture(t, {
    async restoreCheckpoint(...args) {
      requests.push(args)
      return args[3] ? { canRewind: true, previewToken: 'fixture-preview' }
        : { canRewind: false, applied: false, error: 'preview expired' }
    }
  })
  await f.get().init()
  const preview = await f.get().restoreCheckpoint('fixture', 'chat', true)
  const result = await f.get().restoreCheckpoint('fixture', 'chat', false, preview.previewToken)
  assert.deepEqual(requests, [[id, 'fixture', 'chat', true], [id, 'fixture', 'chat', false, 'fixture-preview']])
  assert.equal(result.error, 'preview expired')
  assertHealthyView(f.state())
})

const checkpointAudit = entry(13, { kind: 'checkpoint-restore', messageId: 'chat:old', mode: 'chat', filesChanged: [] })
function oldTurn(f) {
  f.emit(entry(11, { kind: 'user-message', text: 'retired question', messageId: 'old' }))
  f.emit(entry(12, { kind: 'checkpoint', messageId: 'chat:old', userMessageId: 'old', scope: 'chat' }))
}

test('a checkpoint audit arriving before its receipt replaces the retired turn while preserving a live reply', async t => {
  const receipt = Promise.withResolvers()
  const before = Promise.withResolvers()
  const f = fixture(t, { restoreCheckpoint: () => receipt.promise })
  await f.get().init()
  oldTurn(f)
  f.api.getTranscript = () => before.promise
  await f.select()
  const pending = f.get().restoreCheckpoint('chat:old', 'chat', false)
  f.emit(checkpointAudit)
  assert.equal(f.state().items.some(item => item.text === 'retired question'), false)
  f.emit(entry(14, { kind: 'user-message', text: 'edited question', messageId: 'new' }))
  f.emit(entry(15, { kind: 'status', status: 'running' }))
  f.emit(entry(16, { kind: 'text-delta', text: 'streaming now' }))
  receipt.resolve({ applied: true, transcript: [history[0], history[1]] })
  assert.equal((await pending)?.applied, true)
  before.resolve([...history, entry(17, { kind: 'user-message', text: 'stale read' })])
  await tick()
  assert.deepEqual(f.state().items.map(item => item.kind), ['user', 'assistant', 'user'])
  assert.equal(f.state().items.at(-1).text, 'edited question')
  assert.equal(f.state().meta.status, 'running')
  assert.equal(f.state().streamText, 'streaming now')
  assert.equal(f.state().lastSeq, 16)
  assert.equal(Boolean(f.state().hasContextCompression), false)
})

test('a checkpoint in another window drops retired messages and replays post-restore output exactly once', async t => {
  const committed = Promise.withResolvers()
  const f = fixture(t)
  await f.get().init()
  oldTurn(f)
  f.api.getTranscript = () => committed.promise
  f.emit(checkpointAudit)
  assert.equal(f.state().items.some(item => item.text === 'retired question'), false)
  const fresh = entry(14, { kind: 'user-message', text: 'in new branch', messageId: 'new' })
  f.emit(fresh)
  f.emit(entry(15, { kind: 'assistant-message', blocks: [{ type: 'text', text: 'new answer' }] }))
  committed.resolve([checkpointAudit, fresh])
  await tick()
  assert.deepEqual(f.state().items.map(item => item.kind), ['user', 'assistant'])
  assert.equal(f.state().items[0].text, 'in new branch')
  assert.equal(f.state().items[1].blocks[0].text, 'new answer')
  assert.equal(f.state().lastSeq, 15)
})

test('a rollback read ahead of live IPC cannot swallow the error, cost, or editable state', async t => {
  const f = fixture(t)
  await f.get().init()
  oldTurn(f)
  f.emit(entry(13, { kind: 'status', status: 'running' }))
  const rollback = entry(14, { ...checkpointAudit.event, revertedRevision: true, messageId: 'chat:revision' })
  const failed = entry(15, { kind: 'turn-result', subtype: 'error', isError: true, costUsd: 0.04 })
  const error = entry(16, { kind: 'status', status: 'error', error: '已恢复原对话' })
  // Main has committed the complete rollback before the window receives the
  // last two messages. The old question is back in the committed transcript.
  f.api.getTranscript = async () => [...history,
    entry(11, { kind: 'user-message', text: 'original question', messageId: 'old' }),
    entry(12, { kind: 'checkpoint', messageId: 'chat:old', userMessageId: 'old', scope: 'chat' }),
    rollback, failed, error]
  f.emit(rollback)
  await tick()
  for (const event of [failed, error, failed, error]) f.emit(event)
  const state = f.state()
  assert.equal(state.meta.status, 'error')
  assert.equal(state.meta.costUsd, 0.04)
  assert.equal(state.meta.lastError, '已恢复原对话')
  assert.equal(state.items.filter(item => item.kind === 'turn-result' && item.isError).length, 1)
  assert.equal(state.items.filter(item => item.text === '已恢复原对话').length, 1)
  assert.equal(state.items.filter(item => item.text === 'original question' && item.checkpointId === 'chat:old').length, 1)
  assert.equal(state.lastSeq, 16)
})

test('the local restore receipt cannot consume the next live status or a second checkpoint', async t => {
  const receipt = Promise.withResolvers()
  const f = fixture(t, { restoreCheckpoint: () => receipt.promise })
  await f.get().init()
  oldTurn(f)
  const pending = f.get().restoreCheckpoint('chat:old', 'chat', false)
  const start = entry(14, { kind: 'status', status: 'running' })
  const retry = entry(15, { ...checkpointAudit.event, messageId: 'chat:replacement', revertedRevision: true })
  f.emit(checkpointAudit)
  receipt.resolve({ applied: true, transcript: [history[0], checkpointAudit, start, retry] })
  await pending
  f.emit(start)
  assert.equal(f.state().meta.status, 'running')
  f.api.getTranscript = async () => [history[0], history[1], retry]
  f.emit(retry)
  await tick()
  assert.deepEqual(f.state().items.map(item => item.kind), ['user', 'assistant'])
  f.emit(entry(16, { kind: 'status', status: 'idle' }))
  assert.equal(f.state().meta.status, 'idle')
})

test('closing and reopening a task invalidates an older checkpoint receipt even if the session id is reused', async t => {
  const receipt = Promise.withResolvers()
  const f = fixture(t, { restoreCheckpoint: () => receipt.promise })
  await f.get().init()
  const pending = f.get().restoreCheckpoint('chat:old', 'chat', false)
  await f.get().closeSession(id)
  await f.get().createSession({ resumeSdkSessionId: live.sdkSessionId })
  receipt.resolve({ applied: true, transcript: [] })
  assert.equal(await pending, undefined)
  assertHealthyView(f.state())
})

test('a superseded history creation registers exactly once without stealing selection or closing a new draft', async t => {
  const delayed = Promise.withResolvers()
  let creates = 0
  const first = { ...live, id: 'A', sdkSessionId: 'A-sdk' }
  const second = { ...live, id: 'B', sdkSessionId: 'B-sdk' }
  const f = fixture(t, {
    listSessions: async () => [live, second],
    createSession: async () => { creates++; return delayed.promise }
  })
  await f.get().init()
  let current = true
  const one = f.get().resumeFromHistory(first, () => current)
  const two = f.get().resumeFromHistory(first, () => current)
  f.get().selectSession('B')
  f.get().setShowNewSession(true)
  current = false
  delayed.resolve(first)
  await Promise.all([one, two])
  assert.equal(creates, 1)
  assert.equal(f.get().activeId, 'B')
  assert.equal(f.get().showNewSession, true)
  assert.equal(f.get().order.filter(key => key === 'A').length, 1)
  assert.equal(f.get().sessions.A.items[0].text, 'Original')
})

test('a failed history read keeps selection and draft, and retry can open the recovered conversation', async t => {
  const target = { ...live, id: 'recovered', sdkSessionId: 'recovered-sdk' }
  const f = fixture(t, { createSession: async () => target })
  await f.get().init()
  f.get().setShowNewSession(true)
  f.api.getTranscript = async () => { throw new Error('read interrupted') }
  await assert.rejects(f.get().resumeFromHistory(target), /read interrupted/)
  assert.equal(f.get().activeId, id)
  assert.equal(f.get().showNewSession, true)
  f.api.getTranscript = async () => history
  await f.get().resumeFromHistory(target)
  assert.equal(f.get().activeId, target.id)
  assert.equal(f.get().showNewSession, false)
  assert.equal(f.get().sessions[target.id].items[0].text, 'Original')
  await assert.rejects(f.get().resumeFromHistory({ ...target, sdkSessionId: ' ' }), /会话标识/)
})

test('search requires a unique live or historical SDK match, skips closed entries and ignores stale results', async t => {
  const f = fixture(t)
  await f.get().init()
  const hit = { sdkSessionId: 'shared-sdk' }
  const first = { ...live, ...hit, id: 'A' }, second = { ...live, ...hit, id: 'B' }
  f.api.listSessions = async () => [live, first, second]
  await assert.rejects(f.get().openTranscriptSearchHit(hit), /多个运行/)
  assert.equal(f.get().activeId, id)
  f.api.listSessions = async () => [live, { ...first, status: 'closed' }, second]
  assert.equal(await f.get().syncSession(first.id), false)
  await f.get().openTranscriptSearchHit(hit)
  assert.equal(f.get().activeId, second.id)
  f.api.listSessions = async () => [live]
  f.api.listHistory = async () => [first, second]
  await assert.rejects(f.get().openTranscriptSearchHit(hit), /多个历史/)
  const delayed = Promise.withResolvers()
  f.api.listSessions = () => delayed.promise
  let current = true
  const lookup = f.get().openTranscriptSearchHit(hit, () => current)
  current = false
  delayed.resolve([first])
  await lookup
  assert.equal(f.get().activeId, second.id)
})

test('a delayed prefix and reselect preserve live text and tools before running metadata arrives', async t => {
  const delayed = Promise.withResolvers()
  const f = fixture(t, { getTranscript: () => delayed.promise })
  const loading = f.get().init()
  await tick()
  f.emit(entry(11, { kind: 'text-delta', text: 'active' }))
  f.emit(entry(12, { kind: 'thinking-delta', text: 'draft' }))
  f.emit(entry(13, { kind: 'tool-start', toolUseId: 'current' }))
  delayed.resolve(history)
  await loading
  await f.select()
  assert.deepEqual(f.state().runningTools, { current: true })
  assert.equal(f.state().streamText, 'active')
  assert.equal(f.state().streamThinking, 'draft')
  f.emit(entry(14, { kind: 'status', status: 'idle' }))
  await f.select()
  assert.deepEqual(f.state().runningTools, {})
  assert.equal(f.state().streamText, '')
  assert.equal(f.state().streamThinking, '')
})

test('a delayed receipt without an audit refreshes the committed prefix and preserves new output', async t => {
  const receipt = Promise.withResolvers()
  const committed = Promise.withResolvers()
  const f = fixture(t, { restoreCheckpoint: () => receipt.promise })
  await f.get().init()
  let reads = 0
  f.api.getTranscript = () => { reads++; return committed.promise }
  const pending = f.get().restoreCheckpoint('legacy', 'chat', false)
  f.emit(entry(11, { kind: 'text-delta', text: 'current' }))
  // A duplicate before the animation frame must not clear the first live chunk.
  f.emit(entry(11, { kind: 'text-delta', text: 'current' }))
  receipt.resolve({ applied: true, transcript: [history[0]] })
  await tick()
  assert.equal(reads, 1)
  f.emit(entry(12, { kind: 'thinking-delta', text: 'later' }))
  committed.resolve([...history, entry(13, { kind: 'status', status: 'closed' })])
  await pending
  assert.deepEqual(f.state().items.slice(0, 2).map(item => item.kind), ['user', 'assistant'])
  assert.deepEqual(f.state().runningTools, {})
  assert.equal(f.state().streamText, 'current')
  assert.equal(f.state().streamThinking, 'later')
  assert.equal(f.state().lastSeq, 12)
  f.emit(entry(13, { kind: 'status', status: 'running' }))
  assert.equal(f.state().meta.status, 'running')
})

test('a failed legacy checkpoint reread uses the receipt without reviving discarded items', async t => {
  const receipt = Promise.withResolvers()
  const f = fixture(t, { restoreCheckpoint: () => receipt.promise })
  await f.get().init()
  f.api.getTranscript = async () => { throw new Error('unavailable') }
  const pending = f.get().restoreCheckpoint('legacy', 'chat', false)
  f.emit(entry(11, { kind: 'text-delta', text: 'working' }))
  receipt.resolve({ applied: true, transcript: [history[0]] })
  await pending
  assert.deepEqual(f.state().items.map(item => item.kind), ['user'])
  assert.equal(f.state().streamText, 'working')
})

test('an unmarked restore reread cannot overwrite a reopened session with the same id', async t => {
  const receipt = Promise.withResolvers()
  const committed = Promise.withResolvers()
  const f = fixture(t, { restoreCheckpoint: () => receipt.promise })
  await f.get().init()
  f.api.getTranscript = () => committed.promise
  const pending = f.get().restoreCheckpoint('legacy', 'chat', false)
  f.emit(entry(11, { kind: 'text-delta', text: 'old' }))
  receipt.resolve({ applied: true, transcript: [] })
  await tick()
  await f.get().closeSession(id)
  f.api.getTranscript = async () => history
  await f.get().createSession({ resumeSdkSessionId: live.sdkSessionId })
  committed.resolve([entry(99, { kind: 'user-message', text: 'wrong session' })])
  assert.equal(await pending, undefined)
  assertHealthyView(f.state())
})
