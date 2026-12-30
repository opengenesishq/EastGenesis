'use strict'
// Observe the real IPC -> SessionManager -> approval contract -> DAG boundary
// using an empty local profile. No user windows, network calls or child engines.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { mkdtempSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const root = mkdtempSync(join(require('node:os').tmpdir(), 'eg-plan-app-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CAOGEN_USER_DATA', 'ELECTRON_OVERRIDE_DIST_PATH']) {
  process.env[key] = root
}
let network = 0
global.fetch = require('node:net').Socket.prototype.connect = () => { network++; throw Error('Network disabled') }
const original = Module._load
Module._load = function(name, ...args) {
  if (name === 'electron') return {
    app: { getPath: () => root, getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => '0.1.9' },
    safeStorage: { isEncryptionAvailable: () => false }, BrowserWindow: { getAllWindows: () => [] }
  }
  return original.call(this, name, ...args)
}
const { sessionManager: manager } = require('../src/main/sessionManager.ts')
const { handleTaskPlanIpc } = require('../src/main/ipc/task-plan-handlers.ts')
const { createProvider, updateProvider, deleteProvider, getProviderConnectionIdentities, getProviderConnectionIdentity } = require('../src/main/providers.ts')
Module._load = original
const provider = (name, port) => createProvider({ name, engine: 'openai', authMode: 'none',
  models: ['mini', 'wide'], openaiProtocol: 'chat', baseUrl: 'http://127.0.0.1:' + port + '/v1' })
const receiver = provider('Receiver', 1)
const different = provider('Other', 2)
const event = { sender: { id: 701 } }
const pane = { sender: { id: 702 } }
const failed = []
let passed = 0
async function check(name, callback) {
  try { await callback(); passed++ }
  catch (error) { failed.push({ name, message: error.message.slice(0, 160) }) }
}
let starts = 0
const atDispatch = []
manager.dispatchTaskDag = async (id, { dag }) => {
  starts++
  atDispatch.push({ id, event: manager.getTaskPlan(id).approvalEvents.at(-1).id })
  return { execution: { id: dag.id, status: 'waiting', tasks: dag.tasks }, children: [] }
}
const plan = { objective: 'Compare local paths', steps: [{ id: 'first', title: 'Read the note' }], acceptanceCriteria: ['Original text retained'] }
async function fixture(id) {
  const meta = { id, createdAt: 100, cwd: root, title: id, status: 'idle', model: 'mini', providerId: receiver.id,
    routingScope: 'fixed', engine: 'openai', taskStrategy: 'plan', permissionMode: 'default' }
  const engine = { meta, setTaskStrategy: async value => { meta.taskStrategy = value } }
  manager.sessions.set(id, engine)
  const call = (operation, payload, origin = event) => handleTaskPlanIpc(origin, operation, id, payload)
  const state = await call('create-version', plan)
  const input = view => ({ version: view.currentVersion.version, digest: view.currentVersion.digest,
    expectedRecipientDigest: view.recipientReview?.digest, expectedApprovalEventId: view.approvalEvents.at(-1)?.id ?? null })
  return { id, meta, engine, call, state, input, get: () => call('get') }
}
const stale = /审批|批准|已变化|连接|接收方|模型/
async function main() {
  await check('batch identity uses the same real generations as the original single-provider path', () => {
    const ids = getProviderConnectionIdentities([receiver.id, different.id, receiver.id])
    assert.equal(ids.size, 2)
    for (const [id, identity] of ids) assert.deepEqual(identity, getProviderConnectionIdentity(id))
    assert.throws(() => getProviderConnectionIdentities([receiver.id, 'missing']))
  })
  const f = await fixture('review-click')
  const preview = f.input(f.state)
  await check('no private connection data in review', () => {
    assert.match(preview.expectedRecipientDigest, /^sha256:[0-9a-f]{64}$/)
    assert.equal(f.state.recipientReview.status, 'ready')
    assert.doesNotMatch(JSON.stringify(f.state), /127\.0\.0\.1|generationId|Authorization|configuredKeyId/)
  })
  await check('same-address replacement, then reverting, invalidates an old review', async () => {
    updateProvider(receiver.id, { baseUrl: 'http://127.0.0.1:3/v1' })
    updateProvider(receiver.id, { baseUrl: 'http://127.0.0.1:1/v1' })
    assert.notEqual(f.input(f.get()).expectedRecipientDigest, preview.expectedRecipientDigest)
    await assert.rejects(f.call('approve', preview), stale)
    assert.equal(f.get().approvalStatus, 'pending')
    assert.equal(starts, 0)
  })
  const fresh = f.input(f.get())
  const first = await f.call('approve', { ...fresh, actorId: 'forged' })
  await check('reviewed receipt belongs to the IPC actor', () => {
    assert.equal(first.approvalEvents.at(-1).actorId, 'local-user:webcontents-701')
    assert.equal(first.approvalEvents.at(-1).recipientDigest, fresh.expectedRecipientDigest)
  })
  await check('unrelated edits do not expire a locked review', () => {
    updateProvider(different.id, { baseUrl: 'http://127.0.0.1:4/v1' })
    assert.equal(f.get().recipientReview.status, 'ready')
  })
  await check('same provider and model with another endpoint does not dispatch', async () => {
    updateProvider(receiver.id, { baseUrl: 'http://127.0.0.1:5/v1' })
    assert.equal(f.get().recipientReview.status, 'changed')
    await assert.rejects(f.call('dispatch', f.input(first)), stale)
    assert.equal(starts, 0)
    assert.equal(f.meta.taskStrategy, 'plan')
  })
  const revoked = await f.call('revoke', f.input(first), pane)
  const second = await f.call('approve', f.input(revoked), pane)
  await check('revocation still works with changed recipient and creates a different review', () => {
    assert.equal(revoked.approvalStatus, 'pending')
    assert.equal(revoked.approvalEvents.at(-1).actorId, 'local-user:webcontents-702')
    assert.notEqual(second.approvalEvents.at(-1).recipientDigest, first.approvalEvents.at(-1).recipientDigest)
    assert.equal(second.recipientReview.status, 'ready')
    assert.equal(second.approvalEvents.length, 3)
  })
  await check('delayed revoke, replay and fresh concurrent dispatch remain distinct', async () => {
    await assert.rejects(f.call('revoke', f.input(first)), stale)
    const current = f.input(second)
    const [one, two, late] = await Promise.allSettled([
      f.call('dispatch', current), f.call('dispatch', current, pane), f.call('dispatch', f.input(first))
    ])
    assert.equal(one.status, 'fulfilled')
    assert.deepEqual(two, one)
    assert.equal(late.status, 'rejected')
    assert.match(late.reason.message, stale)
    assert.equal(starts, 1)
    assert.equal(atDispatch[0].event, current.expectedApprovalEventId)
  })
  await check('cross-window reapproval during strategy persistence invalidates the original dispatch', async () => {
    const r = await fixture('reapprove')
    const old = await r.call('approve', r.input(r.state))
    const before = starts
    r.engine.setTaskStrategy = async value => {
      const changed = await r.call('revoke', r.input(old), pane)
      await r.call('approve', r.input(changed), pane)
      r.meta.taskStrategy = value
    }
    await assert.rejects(r.call('dispatch', r.input(old)), stale)
    assert.equal(starts, before)
  })
  await check('a revoked approval during the first asynchronous projection cannot return', async () => {
    const r = await fixture('interrupt')
    const pending = assert.rejects(r.call('approve', r.input(r.state)), stale)
    await r.call('revoke', r.input(r.state), pane)
    await pending
    assert.equal(r.get().approvalStatus, 'pending')
  })
  await check('deleted provider blocks execution but not reading or revocation', async () => {
    const r = await fixture('remove')
    const approved = await r.call('approve', r.input(r.state))
    deleteProvider(receiver.id)
    assert.equal(r.get().recipientReview.status, 'unavailable')
    await assert.rejects(r.call('dispatch', r.input(approved)), stale)
    const view = await r.call('revoke', r.input(approved))
    assert.equal(view.approvalStatus, 'pending')
    assert.equal(view.recipientReview.status, 'unavailable')
  })
  await check('private store contains immutable stamps only and no live decision', () => {
    const raw = readFileSync(join(root, 'task-plans', 'task-plan-contracts.json'), 'utf8')
    assert.match(raw, /recipientDigest/)
    assert.doesNotMatch(raw, /recipientReview|expectedApprovalEventId|expectedRecipientDigest|127\.0\.0\.1|generationId|configuredKeyId/)
    assert.equal(network, 0)
  })
  console.log(JSON.stringify({ passed, total: passed + failed.length, failed, starts, network }))
  if (failed.length) process.exitCode = 1
}
main().catch(error => { console.error(error); process.exitCode = 1 })
