// node --import tsx scripts/local-plan-dispatch-required.cjs
// Exercise local planning, the first routing decision and review in a disposable profile.
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const Module = require('node:module')
const root = mkdtempSync(join(tmpdir(), 'eg-local-dispatch-'))
const load = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return {
    app: { getPath: () => root, getAppPath: () => process.cwd(), getVersion: () => '0.1.9', isPackaged: false },
    safeStorage: { isEncryptionAvailable: () => false }
  }
  if (name === 'tree-sitter') return class { setLanguage() {} }
  if (name.startsWith('tree-sitter-')) return {}
  return load.call(this, name, ...args)
}
let fetchCalls = 0
globalThis.fetch = async () => { fetchCalls++; throw Error('No network in this test') }
require('node:net').Socket.prototype.connect = function () { throw Error('TCP disabled') }
const { prepareSessionCreationDraft } = require('../src/main/session-create-lifecycle.ts')
const { prepareSessionIdentityForActivation } = require('../src/main/session-domain-activation.ts')
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { ensureManagedPersonalWorkspace } = require('../src/main/project-workspace/managed-personal-workspace.ts')
const { createProjectGoalTask } = require('../src/main/project-workspace/goal-task-service.ts')
const { createAutomaticTaskPlan } = require('../src/main/task/automatic-task-plan.ts')
const { TaskPlanSessionCoordinator } = require('../src/main/task/task-plan-session-coordinator.ts')
const { approvedTaskPlanToDag } = require('../src/main/task/task-plan-dag.ts')
const { provisionDagChildSession } = require('../src/main/agent/dag-child-provisioner.ts')
const { planningObjectiveMessageId } = require('../src/main/task/planning-objective-message.ts')
const { createProvider, updateProvider, restoreProviderProfileStoreMemory } = require('../src/main/providers.ts')
const { applySessionRoutingControl } = require('../src/main/ipc/session-model-switch-handler.ts')
const { assertSessionModelChangeReady, sealSessionModelChange } = require('../src/main/session-model-change.ts')
const { writeActiveSessionRegistry } = require('../src/main/session-active-registry.ts')
const { upsertHistory } = require('../src/main/history.ts')
const { sessionHistoryEntry } = require('../src/main/session-history-entry.ts')
const { conversationLedgerArchiveIdentity } = require('../src/main/task/conversation-ledger-store.ts')
const { archiveConversationLedgerFromJsonl } = require('../src/main/task/conversation-ledger-archive.ts')
const { buildTaskSnapshot } = require('../src/main/task/task-snapshot-builder.ts')
const checks = []
async function main() {
  const { workspace, cwd } = await ensureManagedPersonalWorkspace(root)
  const objective = '核对本地文稿，保留原文。'
  const { goal, workItem } = await createProjectGoalTask({ projectId: workspace.id, objective,
    requestId: 'offline-test', businessLineId: 'assistant' }, root)
  const options = { cwd, title: objective, initialPrompt: objective, workspaceId: workspace.id,
    personalWorkspaceId: workspace.id, goalId: goal.id, workItemId: workItem.id, unassigned: false,
    businessLineId: 'assistant', experienceModeOverride: 'assistant', budgetUsd: 12, providerId: 'auto-provider',
    routingScope: 'global', taskStrategy: 'plan', model: 'auto' }
  const meta = await prepareSessionIdentityForActivation(prepareSessionCreationDraft(options).baseMeta, root, false)
  const id = meta.id
  const events = []
  let engine = new OpenAIEngine(meta, e => events.push(e))
  await engine.start()
  const sdk = engine.meta.sdkSessionId
  let child
  const plans = new TaskPlanSessionCoordinator(key => id === key ? engine : key === child?.meta.id ? child : undefined, () => root)
  const plan = await plans.createGeneratedVersion(id, await createAutomaticTaskPlan(objective))
  engine.emitSyntheticEvent({ kind: 'user-message', text: objective, messageId: planningObjectiveMessageId(id, objective) })
  const input = { version: 1, digest: plan.currentVersion.digest }
  const writes = []
  const change = control => plans.withFirstModelBinding(id, () => applySessionRoutingControl(engine, control, {
    rootDir: root, getRun: () => undefined, isCurrent: candidate => candidate === engine,
    assertRecoveryAllowed: async () => {}, persist: async () => {
      writeActiveSessionRegistry([engine.meta], true)
      writes.push(engine.meta.modelChange.state)
    }
  }))
  const reopen = async () => {
    await engine.dispose()
    const history = sessionHistoryEntry(engine.meta)
    upsertHistory(history)
    assert(await archiveConversationLedgerFromJsonl(conversationLedgerArchiveIdentity(history), { rootDir: root }))
    const draft = prepareSessionCreationDraft({ cwd, resumeSdkSessionId: sdk })
    const restored = await prepareSessionIdentityForActivation(draft.baseMeta, root, true)
    const transcript = engine.getTranscript()
    const snapshot = buildTaskSnapshot({ meta: restored, transcript, lastSeq: transcript.at(-1).seq,
      eventCount: transcript.length, reason: 'created' })
    assert.equal(snapshot.replayCandidate, undefined)
    for (const key of ['id','sdkSessionId','goalId','workspaceId','personalWorkspaceId','workItemId',
      'permissionMode','taskStrategy','budgetUsd','costUsd','providerId','model','routingScope']) {
      assert.equal(restored[key], history[key], key)
    }
    engine = new OpenAIEngine(restored, e => events.push(e), sdk)
    await engine.start()
    assert.equal(engine.meta.status, 'idle')
  }
  const assertBlocked = async name => {
    for (const strategy of ['execute', 'view']) await assert.rejects(plans.setStrategy(id, strategy), /本地计划/)
    await assert.rejects(plans.requireApprovedVersion(id, input), /本地计划/)
    assert.equal(await plans.authorizeSend(engine), false)
    assert.equal(engine.meta.providerId, '')
    assert.equal(engine.meta.taskStrategy, 'plan')
    assert.equal(engine.meta.permissionMode, 'default')
    writeActiveSessionRegistry([engine.meta], true)
    checks.push(name)
  }
  await assertBlocked('pending blocks strategy, dispatch and send')
  const approved = await plans.approve(id, input)
  await assertBlocked('offline approval grants no route or execution')
  await reopen()
  assert.deepEqual(plans.get(id), approved)
  checks.push('offline identity, budget, approval and archive survive reopen')
  const providerOptions = { name: 'Fixture', engine: 'openai', authMode: 'none',
    models: ['fixture-agent'], openaiProtocol: 'chat', baseUrl: 'http://127.0.0.1:1/v1',
    advancedConfig: { schemaVersion: 1, modelProfiles: [{ model: 'fixture-agent', contextWindow: 128000,
      capabilities: ['text', 'tools'], pricing: { currency: 'USD', inputPerMillion: 1, outputPerMillion: 2, source: 'user' } }] } }
  const recipient = createProvider(providerOptions)
  const locked = { kind: 'locked', target: { providerId: recipient.id, model: recipient.models[0] } }
  await assertBlocked('adding a provider neither binds nor starts a plan')
  await assert.rejects(change(locked), /撤销/)
  assert.deepEqual(plans.get(id), approved)
  await plans.revoke(id, input)
  await assert.rejects(change({ kind: 'auto', scope: { kind: 'provider', providerId: recipient.id } }), /锁定/)
  assert.deepEqual(writes, [])
  checks.push('requires deliberate revoke and explicit lock')
  const binding = change(locked)
  await assert.rejects(plans.approve(id, input), /审批/)
  await binding
  assert.deepEqual(writes, ['prepared','committed'])
  assert.equal(engine.meta.providerId, recipient.id)
  assert.equal(engine.meta.model, recipient.models[0])
  assert.equal(engine.meta.taskStrategy, 'plan')
  assert.equal(plans.get(id).approvalStatus, 'pending')
  assertSessionModelChangeReady(engine.meta)
  checks.push('explicit first lock persisted without simultaneous approval or execution')
  const receipt = engine.meta.modelChange
  for (const patch of [{ goalId: 'other' }, { sdkSessionId: 'other' }, { providerId: 'other' },
    { model: 'other' }, { parentSessionId: 'other' }]) {
    assert.throws(() => assertSessionModelChangeReady({ ...engine.meta, ...patch }))
  }
  assert.throws(() => assertSessionModelChangeReady({ ...engine.meta, modelChange: sealSessionModelChange({
    ...receipt, from: { ...receipt.from, routingScope: 'provider' } }) }))
  checks.push('rejects mismatched session, goal, target, parent or source')
  await reopen()
  assertSessionModelChangeReady(engine.meta)
  assert.equal(engine.meta.modelChange.digest, receipt.digest)
  await assert.rejects(plans.approve(id, input), /接收方/)
  await assert.rejects(plans.setStrategy(id, 'execute'), /批准/)
  const reviewed = { ...input, firstModelDigest: receipt.digest }
  const approvedAgain = await plans.approve(id, reviewed)
  assert.deepEqual(approvedAgain.approvalEvents.map(e => e.kind), ['approved','revoked','approved'])
  assert.deepEqual(approvedAgain.currentVersion, plan.currentVersion)
  await assert.rejects(plans.requireApprovedVersion(id, input), /接收方/)
  await plans.requireApprovedVersion(id, reviewed)
  checks.push('bound history reopens, stale approval is refused, current receipt validates')
  await assert.rejects(change({ kind: 'auto' }), /撤销/)
  updateProvider(recipient.id, { baseUrl: 'http://127.0.0.1:2/v1' })
  await assert.rejects(plans.requireApprovedVersion(id, reviewed), /接收方/)
  await assert.rejects(plans.setStrategy(id, 'execute'), /接收方/)
  checks.push('same provider ID with a changed connection cannot reuse approval')
  await plans.revoke(id, reviewed)
  await change(locked)
  const refreshed = engine.meta.modelChange
  assert.notEqual(refreshed.firstConnectionDigest, receipt.firstConnectionDigest)
  await assert.rejects(plans.approve(id, reviewed), /接收方/)
  await assert.rejects(change({ kind: 'auto' }), /锁定/)
  checks.push('reselecting the same model after a connection change requires a new review')
  const second = createProvider({ ...providerOptions, name: 'Second', baseUrl: 'http://127.0.0.1:3/v1' })
  await change({ kind: 'locked', target: { providerId: second.id, model: second.models[0] } })
  const rebound = engine.meta.modelChange
  assert.equal(rebound.from.providerId, recipient.id)
  assert.equal(rebound.to.providerId, second.id)
  assert.match(rebound.firstConnectionDigest, /^[a-f0-9]{64}$/)
  assert.notEqual(rebound.firstConnectionDigest, refreshed.firstConnectionDigest)
  assert(!events.some(e => e.kind === 'hook-event' && e.event === 'session-model-changed'))
  await reopen()
  assert.equal(engine.meta.modelChange.digest, rebound.digest)
  await assert.rejects(plans.approve(id, input), /接收方/)
  await assert.rejects(plans.approve(id, { ...input, firstModelDigest: refreshed.digest }), /接收方/)
  const secondReview = { ...input, firstModelDigest: rebound.digest }
  await plans.approve(id, secondReview)
  await assert.rejects(change(locked), /撤销/)
  await assert.rejects(plans.requireApprovedVersion(id, reviewed), /接收方/)
  const approvedSecond = await plans.requireApprovedVersion(id, secondReview)
  checks.push('a replacement lock survives reopen and rejects both unbound and prior-target reviews')
  await plans.setStrategy(id, 'execute')
  const dag = approvedTaskPlanToDag(id, approvedSecond.version, approvedSecond.projection)
  let accepted = 0
  const provisioned = await provisionDagChildSession(engine.meta, { dag, isolated: false }, dag.tasks[0],
    { attempt: 1, dependencyResults: [] }, {
      createManaged: async options => {
        const draft = prepareSessionCreationDraft(options, engine.meta)
        child = { meta: { ...draft.baseMeta, status: 'idle' } }
        return child.meta
      },
      send: async key => {
        assert.equal(key, child.meta.id)
        const allowed = await plans.authorizeSend(child)
        if (allowed) accepted++
        return allowed
      }
    })
  assert.equal(child.meta.modelChange, undefined)
  assert.equal(child.meta.providerId, second.id)
  assert.equal(await plans.authorizeSend(child), true, child.meta.lastError)
  for (const patch of [{ providerId: recipient.id }, { model: 'another-model' },
    { routingControl: locked }, { routingScope: 'global' }]) {
    assert.equal(await plans.authorizeSend({ meta: { ...child.meta, ...patch } }), false)
  }
  checks.push('DAG child inherits the approved lock and cannot override provider, model or routing')
  updateProvider(second.id, { baseUrl: 'http://127.0.0.1:4/v1' })
  await assert.rejects(plans.assertExecution(engine.meta, '继续执行任务 DAG'), /接收方/)
  await assert.rejects(provisioned.start(), /rejected/)
  assert.match(child.meta.lastError, /接收方/)
  assert.equal(accepted, 0)
  checks.push('connection changed after provisioning blocks both DAG resumption and deferred child send')
  await plans.setStrategy(id, 'plan')
  restoreProviderProfileStoreMemory([])
  await assert.rejects(plans.setStrategy(id, 'execute'))
  assert.equal(engine.meta.taskStrategy, 'plan')
  assert.equal(engine.meta.costUsd, 0)
  assert.equal(events.filter(e => e.kind === 'user-message').length, 1)
  assert(events.every(e => e.kind !== 'turn-result' && e.kind !== 'tool-use' && e.status !== 'running'))
  assert.equal(fetchCalls, 0)
  checks.push('lost provider blocks execution without strategy or cost change')
  await engine.dispose()
  console.log(JSON.stringify({ status: 'passed', checks, fetchCalls, providerCalls: false, humanEvidence: false,
    limitations: ['Electron shell and source parser stubs', 'no real provider or paid execution'], generatedAt: new Date() }, null, 2))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
