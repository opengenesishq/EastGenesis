// node --import tsx scripts/verify-r404-plan-recipient.cjs
// Real private plans, ledger, policy checks and projection. Memory-only Engine
// and provider catalogue. No provider credentials, real profile or transport.
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const root = mkdtempSync(join(tmpdir(), 'eg-plan-review-'))
let network = 0
globalThis.fetch = require('node:net').Socket.prototype.connect = () => {
  network++
  throw Error('External calls disabled')
}
const { TaskPlanSessionCoordinator } = require('../src/main/task/task-plan-session-coordinator.ts')
const { TaskPlanContractStore, validateTaskPlanSessionRecord } = require('../src/main/task/task-plan-contract-store.ts')
const { readTaskSnapshotDatabase } = require('../src/main/task/task-snapshot.ts')
const { readWorkflowEventChain } = require('../src/main/task/workflow-ledger-query.ts')
const store = new TaskPlanContractStore(() => root)
const sessions = new Map()
const views = new Map()
const generations = new Map()
const catalog = {
  list: () => [...views.values()],
  identities: ids => new Map(ids.map(id => {
    if (!generations.has(id)) throw Error('Connection unavailable')
    return [id, structuredClone(generations.get(id))]
  }))
}
const make = () => new TaskPlanSessionCoordinator(id => sessions.get(id), () => root, catalog)
const plans = make()
const draft = {
  objective: '核对一份临时清单', source: 'manual', riskLevel: 'low', estimatedCostUsd: null,
  dataEgress: ['接收方由任务选择'], expectedArtifacts: ['清单'], acceptanceCriteria: ['核对步骤有回执'],
  steps: [{ id: 'check', title: '核对段落', riskLevel: 'low', estimatedCostUsd: null,
    dataEgress: [], expectedArtifacts: ['清单'], dependsOn: [] }]
}
const a = 'provider-a', b = 'provider-b'
const createProvider = id => {
  views.set(id, { id, engine: 'openai', baseUrl: 'https://example.invalid/' + id, models: ['mini', 'wide'],
    ready: true, configuredKeyId: 'configured-1', authorization: { accountId: 'account-1' },
    openaiProtocol: 'chat', name: 'Local ' + id })
  generations.set(id, { generationId: 'synthetic-generation-' + id, revision: 1 })
}
const create = (id, extra = {}) => {
  views.clear()
  generations.clear()
  createProvider(a)
  createProvider(b)
  const meta = { id, createdAt: 100, status: 'idle', providerId: a, model: 'mini', engine: 'openai',
    taskStrategy: 'plan', routingScope: 'fixed', ...extra }
  const engine = { meta, setTaskStrategy: async value => { meta.taskStrategy = value } }
  sessions.set(id, engine)
  const state = store.createVersion({ sessionId: id }, draft, 'local-user')
  const { version, digest } = state.currentVersion
  return { id, meta, engine, input: { version, digest } }
}
const results = []
async function check(name, run) {
  try { await run(); results.push({ name, passed: true }) }
  catch (error) { results.push({ name, passed: false, reason: error.message.slice(0, 220) }) }
}
const rejected = /接收方|连接|审批|批准|模型|归属|会话|运行|已变化|失效/
const token = state => ({ expectedApprovalEventId: state.approvalEvents.at(-1)?.id ?? null })
const approve = f => plans.approve(f.id, { ...f.input, ...token(plans.get(f.id)) })
async function gate(object, name, action, change) {
  const previous = object[name]
  let release
  const held = new Promise(resolve => { release = resolve })
  let enter
  const entered = new Promise(resolve => { enter = resolve })
  object[name] = async function (...args) {
    const result = await previous.apply(this, args)
    enter()
    await held
    return result
  }
  try {
    const pending = action()
    await Promise.race([entered, pending.then(() => { throw Error('Gate not reached: ' + name) })])
    try { await change() } finally { release() }
    return await pending
  } finally { object[name] = previous }
}

async function main() {
  const base = create('ordinary')
  const state = await plans.approve(base.id, { ...base.input, recipientDigest: 'sha256:' + '0'.repeat(64) })
  const event = state.approvalEvents.at(-1)
  await check('one server-owned stamp, no configuration or client-supplied stamp in the contract', () => {
    assert.match(event.recipientDigest ?? '', /^sha256:[0-9a-f]{64}$/)
    assert.notEqual(event.recipientDigest, 'sha256:' + '0'.repeat(64))
    const raw = readFileSync(join(root, 'task-plans', 'task-plan-contracts.json'), 'utf8')
    assert.doesNotMatch(raw, /example\.invalid|configured-1|account-1|synthetic-generation/)
  })
  await check('workflow event carries the exact same stamp', async () => {
    const chain = await readTaskSnapshotDatabase(root, db => readWorkflowEventChain(db))
    const saved = chain.find(e => e.payload.approval?.id === event.id)
    assert.ok(saved?.payload.approval.recipientDigest)
    assert.equal(saved.payload.approval.recipientDigest, event.recipientDigest)
  })
  await check('unchanged duplicate and reopened coordinator reuse one approval', async () => {
    assert.equal((await approve(base)).approvalEvents.length, 1)
    assert.equal((await make().requireApprovedVersion(base.id, base.input)).version.version, 1)
    await make().reconcileLedger()
  })
  await check('changing a different provider, display name, budget, last decision or health is harmless', async () => {
    generations.get(b).revision++
    Object.assign(views.get(a), { name: 'New label', health: 'unknown' })
    Object.assign(base.meta, { budgetUsd: 12, costUsd: 1, modelRoutingDecision: { decisionDigest: 'observed' } })
    await plans.requireApprovedVersion(base.id, base.input)
  })
  const original = structuredClone(base.meta)
  const mutations = {
    'same provider different model': m => { m.model = 'wide' },
    'same model different provider': m => { m.providerId = b },
    'routing scope': m => { m.routingScope = 'global' },
    'control changed beneath the physical selection': m => { m.routingControl = { kind: 'locked', target: { model: 'wide', providerId: b } } },
    'same ID different creation': m => { m.createdAt++ },
    'same ID different project': m => { m.projectId = 'other' },
    'same ID different parent': m => { m.parentSessionId = 'other' },
    'same ID different executor': m => { m.engine = 'anthropic' },
    'connection generation': () => { generations.get(a).generationId = 'recreated' },
    'connection revision': () => { generations.get(a).revision++ },
    'new configured key': () => { views.get(a).configuredKeyId = 'configured-2' },
    'new account': () => { views.get(a).authorization.accountId = 'account-2' },
    'protocol': () => { views.get(a).openaiProtocol = 'responses' },
    'endpoint': () => { views.get(a).baseUrl += '/new' },
    'advanced endpoint': () => { views.get(a).advancedConfig = { endpoints: [{ id: 'nested', url: 'https://nested.invalid', enabled: true }], appBindings: { openai: { endpointId: 'nested' } } } },
    'connection removed': () => { views.delete(a) },
    'unable to read identity': () => { generations.delete(a) }
  }
  for (const [name, apply] of Object.entries(mutations)) {
    base.engine.meta = structuredClone(original)
    createProvider(a)
    apply(base.engine.meta)
    await check(name + ' blocks dispatch after reload', () => assert.rejects(
      make().requireApprovedVersion(base.id, base.input), rejected))
  }
  base.engine.meta = base.meta
  createProvider(a)
  await check('malformed approval stamp is not a legacy permission', () => {
    assert.throws(() => validateTaskPlanSessionRecord(base.id, {
      sessionId: base.id, versions: state.versions, approvalEvents: [{ ...event, recipientDigest: 'bad' }]
    }), /审批/)
  })
  await check('approval interrupted by a route change cannot commit a receipt', async () => {
    const f = create('race-model')
    await assert.rejects(gate(plans.projector, 'project', () => approve(f), () => { f.meta.model = 'wide' }), rejected)
    assert.equal(plans.get(f.id).approvalStatus, 'pending')
  })
  await check('approval interrupted by connection rotation cannot commit', async () => {
    const f = create('race-generation')
    await assert.rejects(gate(plans.projector, 'project', () => approve(f), () => { generations.get(a).revision++ }), rejected)
    assert.equal(plans.get(f.id).approvalStatus, 'pending')
  })
  await check('replaced engine during approval cannot grant a reused ID', async () => {
    const f = create('race-owner')
    await assert.rejects(gate(plans.projector, 'project', () => approve(f),
      () => { sessions.set(f.id, { meta: { ...f.meta, createdAt: 101 } }) }), rejected)
    assert.equal(plans.get(f.id).approvalStatus, 'pending')
  })
  await check('concurrent revoke cannot be silently undone by approval in flight', async () => {
    const f = create('race-revoke')
    await approve(f)
    await assert.rejects(gate(plans.projector, 'project', () => approve(f), () => plans.revoke(f.id, f.input)), rejected)
    assert.equal(plans.get(f.id).approvalStatus, 'pending')
  })
  await check('revocation and new approval during review invalidate the original event', async () => {
    const f = create('race-review')
    await approve(f)
    await assert.rejects(gate(plans, 'assertMissionSourceCurrent', () => plans.requireApprovedVersion(f.id, f.input), async () => {
      const other = make()
      await other.revoke(f.id, f.input)
      await other.approve(f.id, f.input)
    }), rejected)
  })
  await check('an old click cannot dispatch or revoke a later approval of identical text', async () => {
    const f = create('delayed-action')
    const old = { ...f.input, ...token(await approve(f)) }
    await plans.revoke(f.id, old)
    const current = await approve(f)
    await assert.rejects(plans.requireApprovedVersion(f.id, old), rejected)
    await assert.rejects(plans.revoke(f.id, old), rejected)
    await plans.requireApprovedVersion(f.id, { ...f.input, ...token(current) })
    assert.equal(plans.get(f.id).approvalStatus, 'approved')
  })
  await check('a delayed older approve click cannot undo a revoke', async () => {
    const f = create('delayed-approve')
    const old = { ...f.input, ...token(plans.get(f.id)) }
    await plans.approve(f.id, old)
    await plans.revoke(f.id, f.input)
    await assert.rejects(plans.approve(f.id, old), rejected)
    assert.equal(plans.get(f.id).approvalStatus, 'pending')
  })
  await check('dispatch interrupted by connection swap fails before launch', async () => {
    const f = create('race-dispatch')
    await approve(f)
    await assert.rejects(gate(plans, 'assertMissionSourceCurrent', () => plans.requireApprovedVersion(f.id, f.input),
      () => { generations.get(a).revision++ }), rejected)
  })
  await check('old approval cannot be rebound by a repeated click, explicit revoke and review work', async () => {
    const f = create('new-review')
    const one = await approve(f)
    generations.get(a).revision++
    await assert.rejects(approve(f), rejected)
    assert.equal(plans.get(f.id).approvalEvents.length, 1)
    await plans.revoke(f.id, { ...f.input, ...token(one) })
    const two = await approve(f)
    assert.notEqual(two.approvalEvents.at(-1).recipientDigest, one.approvalEvents.at(-1).recipientDigest)
    await plans.requireApprovedVersion(f.id, f.input)
  })
  await check('strategy cannot change into execution after a provider edit', async () => {
    const f = create('strategy')
    await approve(f)
    generations.get(a).revision++
    await assert.rejects(plans.setStrategy(f.id, 'execute'), rejected)
    assert.equal(f.meta.taskStrategy, 'plan')
  })
  await check('a previous parent approval cannot authorize a later child send or project tests', async () => {
    const f = create('ancestor')
    await approve(f)
    await plans.setStrategy(f.id, 'execute')
    const child = { meta: { ...f.meta, id: 'child', parentSessionId: f.id, orchestrationId: 'dag', childTaskId: 'one' } }
    sessions.set(child.meta.id, child)
    assert.equal(await plans.authorizeSend(child), true)
    assert.ok(plans.projectTestAuthority(child.meta.id).fingerprint)
    generations.get(a).revision++
    assert.equal(await plans.authorizeSend(child), false)
    assert.match(child.meta.lastError, rejected)
    assert.throws(() => plans.projectTestAuthority(child.meta.id), rejected)
  })
  await check('automatic global choice survives a real selection inside the same candidate set', async () => {
    const f = create('automatic', { model: 'auto', routingScope: 'global' })
    await approve(f)
    Object.assign(f.meta, { providerId: b, modelRoutingDecision: { providerId: b, model: 'wide', decisionDigest: 'last-run' } })
    await plans.requireApprovedVersion(f.id, f.input)
    generations.get(a).revision++
    await assert.rejects(plans.requireApprovedVersion(f.id, f.input), rejected)
  })
  await check('preferred route also binds its named alternative, order and policy', async () => {
    const routingControl = { kind: 'preferred', primary: { providerId: a, model: 'mini' },
      alternatives: [{ providerId: b, model: 'wide' }], failure: { kind: 'pause' } }
    const f = create('preferred', { model: 'auto', routingScope: 'global', routingControl })
    await approve(f)
    generations.get(b).revision++
    await assert.rejects(plans.requireApprovedVersion(f.id, f.input), rejected)
    createProvider(b)
    routingControl.alternatives[0].model = 'mini'
    await assert.rejects(plans.requireApprovedVersion(f.id, f.input), rejected)
  })
  await check('offline approvals remain readable, but legacy authority needs explicit review', async () => {
    const f = create('history')
    const old = store.approve(f.id, f.input)
    assert.equal(plans.get(f.id).approvalStatus, 'approved')
    await assert.rejects(plans.requireApprovedVersion(f.id, f.input), rejected)
    await plans.revoke(f.id, { ...f.input, ...token(old) })
    await approve(f)
    await plans.requireApprovedVersion(f.id, f.input)
  })
  await check('no network', () => assert.equal(network, 0))
  const failed = results.filter(x => !x.passed)
  console.log(JSON.stringify({ passed: results.length - failed.length, total: results.length, failed, network }))
  if (failed.length) process.exitCode = 1
}
main().catch(error => { console.error(error); process.exitCode = 1 })
