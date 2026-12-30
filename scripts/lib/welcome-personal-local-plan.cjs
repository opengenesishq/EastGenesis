// Invoked twice by welcome-personal-task-runtime-required.cjs in an isolated profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const root = process.env.CAOGEN_USER_DATA
const phase = process.argv[2]
assert(['create', 'restart'].includes(phase))
assert(root && path.dirname(root) === path.resolve(require('node:os').tmpdir()))
assert(/^eg-personal-local-plan-[a-z0-9]{6}$/i.test(path.basename(root)))
assert.equal(process.env.USERPROFILE, root)
const load = Module._load
Module._load = function (id, ...args) {
  if (id === 'electron') return {
    app: { getPath: () => root, getAppPath: () => process.cwd(), getVersion: () => '0.1.9', isPackaged: false },
    safeStorage: { isEncryptionAvailable: () => false },
    BrowserWindow: { getAllWindows: () => [] }, Notification: { isSupported: () => false }
  }
  if (id === 'tree-sitter') return class { setLanguage() {} }
  if (id.startsWith('tree-sitter-')) return {}
  return load.call(this, id, ...args)
}
let network = 0, sends = 0
function blockNetwork() { network++; throw new Error('Network disabled in personal task fixture') }
globalThis.fetch = async () => blockNetwork()
require('node:net').Socket.prototype.connect = blockNetwork
const { sessionManager: manager } = require('../../src/main/sessionManager.ts')
const { PersonalTaskService } = require('../../src/main/personal-task/personal-task-service.ts')
const { PersonalTaskSubmissionStore } = require('../../src/main/personal-task/personal-task-submission-store.ts')
const { createProjectWorkspaceReadService } = require('../../src/main/project-workspace/canonical-read-service.ts')
const { updateSettings } = require('../../src/main/settings.ts')
const { createDefaultBusinessLines } = require('../../src/shared/business-line-types.ts')
const { createProvider, providerIsReady } = require('../../src/main/providers.ts')
const { listHistory } = require('../../src/main/history.ts')
const { readTranscriptEntriesStrict } = require('../../src/main/transcript.ts')
const { planningObjectiveMessageId } = require('../../src/main/task/planning-objective-message.ts')
const { TaskPlanContractStore } = require('../../src/main/task/task-plan-contract-store.ts')
const { listTaskRuns } = require('../../src/main/task/task-snapshot.ts')
const { queryPersistedModelAttempts } = require('../../src/main/task/model-attempt-api.ts')
const receipts = new PersonalTaskSubmissionStore(root)
const plans = new TaskPlanContractStore(() => root)
const created = [], generated = [], manual = [], checks = []
manager.send = async () => { sends++; throw new Error('Local planning cannot submit a turn') }
const runtime = {
  whenInitialized: () => manager.whenInitialized(),
  get: id => manager.get(id),
  getTaskPlan: id => manager.getTaskPlan(id),
  createManaged: (opts, lifecycle) => {
    assert.equal(lifecycle.localPlanOnly, true)
    assert.equal(lifecycle.awaitStart, true)
    assert.equal(opts.localPlanOnly, undefined)
    created.push(lifecycle.reservedSessionId)
    return manager.createManaged(opts, lifecycle)
  },
  generateTaskPlan: (id, input) => { generated.push(id); return manager.generateTaskPlan(id, input) },
  createTaskPlanVersion: (id, draft) => { manual.push(id); return manager.createTaskPlanVersion(id, draft) },
  send: manager.send,
  persistTaskRunLifecycleBarrier: () => assert.fail('Local planning crossed the send barrier')
}
const service = new PersonalTaskService(root, runtime)
const withHooks = hooks => new PersonalTaskService(root, { ...runtime, ...hooks })
const task = name => ({ clientRequestId: 'local-' + name, businessLineId: 'assistant', text: '分析报名人数，制作报告。',
  taskStrategy: 'plan', localPlanOnly: true, driveMode: 'core', budgetUsd: 2 })
const settings = (defaultTaskStrategy = 'plan', patch = {}) => updateSettings({
  defaultTaskStrategy, notificationsEnabled: false, businessLines: [{ ...createDefaultBusinessLines()[0], ...patch }]
})
const contract = { workflow: ['核对来源', '整理报名表'], deliverables: ['报名表'], acceptanceCriteria: ['注明统计口径', '去重后再计数'] }
function pass(name, details = {}) {
  checks.push({ phase, name, ...details })
  console.log('PASS', phase, name)
}
function planned(view, input, source = 'genesis', approval = 'pending') {
  assert.equal(view.status, 'planned', JSON.stringify(view.error))
  assert.equal(view.error, undefined)
  assert.equal(view.runId, undefined)
  const record = receipts.read(input.clientRequestId)
  assert.deepEqual(view.binding, record.binding)
  assert.equal(record.input.localPlanOnly, true)
  assert.equal(record.input.text, input.text)
  assert.equal(record.execution.requestedStrategy, 'plan')
  const state = plans.get(record.binding.sessionId)
  assert.equal(state.approvalStatus, approval)
  assert.equal(state.versions.length, 1)
  assert.equal(state.currentVersion.version, 1)
  assert.equal(state.currentVersion.source, source)
  assert.equal(state.currentVersion.objective, input.text)
  for (const [key, value] of Object.entries(record.binding)) assert.equal(state.currentVersion.binding[key], value)
  return state
}
function checkSession(meta) {
  assert.equal(meta.providerId, '')
  assert.equal(meta.model, 'auto')
  assert.equal(meta.modelRoutingDecision, undefined)
  assert.equal(meta.routingScope, 'global')
  assert.equal(meta.taskStrategy, 'plan')
  assert.equal(meta.permissionMode, 'default')
  assert.equal(meta.personalWorkspaceId, meta.workspaceId)
  assert.equal(meta.unassigned, false)
  assert.equal(meta.projectId, undefined)
  assert.equal(meta.budgetUsd, 2)
  assert.equal(meta.costUsd, 0)
}
async function checkNoExecution() {
  assert.equal(sends, 0)
  assert.equal(network, 0)
  assert.equal((await queryPersistedModelAttempts({}, root)).total, 0)
  assert.deepEqual(await listTaskRuns(undefined, root), [])
  for (const record of receipts.list()) {
    assert.equal(record.dispatchClaimedAt, undefined)
    assert.equal(record.runId, undefined)
    if (!record.sdkSessionId) continue
    const id = record.binding.sessionId
    const events = readTranscriptEntriesStrict(record.sdkSessionId).map(row => row.event)
    assert(events.every(e => ['init', 'meta', 'status', 'user-message'].includes(e.kind) && e.status !== 'running'))
    const messages = events.filter(e => e.kind === 'user-message')
    assert(messages.length <= 1)
    if (plans.get(id).currentVersion?.source === 'genesis') assert.equal(messages.length, 1)
    for (const message of messages) {
      assert.equal(message.text, plans.get(id).versions[0].objective)
      assert.equal(message.messageId, planningObjectiveMessageId(id, message.text))
      assert.notEqual(message.messageId, record.messageId)
      assert.equal(message.payloadDigest, undefined)
      assert.equal(message.attachments, undefined)
    }
  }
  pass('no dispatch claim, model attempt, run, tool event or network access', { sends, network })
}
async function checkPolicy() {
  const bad = task('invalid')
  for (const patch of [{ taskStrategy: 'view' }, { taskStrategy: 'execute' }, { taskStrategy: undefined },
    { providerId: 'auto-provider' }, { model: 'auto' }, { routingScope: 'global' }, { attachments: [] }, { localPlanOnly: false }]) {
    await assert.rejects(async () => service.submit({ ...bad, ...patch }), { code: 'PERSONAL_TASK_INVALID_INPUT' })
  }
  settings('execute', { toolScope: 'view' })
  await assert.rejects(async () => service.submit(bad), /工具范围/)
  settings('execute', { taskBudgetUsd: 1 })
  await assert.rejects(async () => service.submit(bad), /预算/)
  assert.equal(receipts.read(bad.clientRequestId), null)
  pass('reject incompatible strategies, routing, attachments and out-of-policy budgets before reservation')
  settings('view')
  const frozen = task('frozen')
  const blocked = await service.submit(frozen)
  assert.equal(blocked.status, 'not_sent')
  assert.equal(blocked.error.code, 'PERSONAL_TASK_STRATEGY_CHANGED')
  settings('execute')
  assert.equal((await service.submit(frozen)).status, 'not_sent')
  assert.deepEqual(created, [])
  pass('a frozen read-only receipt cannot gain planning permission on retry')
  for (const kind of ['automatic', 'manual']) {
    settings('plan', kind === 'manual' ? contract : {})
    const input = task('drift-' + kind)
    const delayed = withHooks({ createManaged: async (...args) => {
      const meta = await runtime.createManaged(...args)
      updateSettings({ defaultTaskStrategy: 'view' })
      return meta
    } })
    const result = await delayed.submit(input)
    assert.equal(result.status, 'not_sent')
    assert.equal(result.error.code, 'PERSONAL_TASK_STRATEGY_CHANGED')
    assert.equal((await service.submit(input)).status, 'not_sent')
    assert.equal(plans.get(result.binding.sessionId).versions.length, 0)
    assert.deepEqual([...manual, ...generated], [])
    pass('permission tightened during creation blocks ' + kind + ' plan and replay')
  }
}
async function checkConcurrency() {
  settings('execute')
  const input = { ...task('concurrent'), text: '分析报名人数，\r\n制作报告，最多3页。\n\t输出 PDF，注明来源。\n禁止发送原始名单\n不得覆盖原稿。' }
  const conflict = { code: 'PERSONAL_TASK_REQUEST_CONFLICT' }
  const first = service.submit(input)
  const simultaneous = service.submit(input)
  const otherService = withHooks({}).submit(input)
  await assert.rejects(async () => service.submit({ ...input, localPlanOnly: undefined }), conflict)
  const [result, ...retries] = await Promise.all([first, simultaneous, otherService])
  const plan = planned(result, input)
  checkSession(result.session)
  const id = result.binding.sessionId
  assert.equal(result.replayed, false)
  for (const retry of [...retries, await service.get(input.clientRequestId), await withHooks({}).submit(input)]) {
    assert.equal(retry.replayed, true)
    assert.deepEqual(planned(retry, input), plan)
  }
  for (const patch of [{ text: '另一任务' }, { budgetUsd: 3 }, { localPlanOnly: undefined }]) {
    await assert.rejects(async () => service.submit({ ...input, ...patch }), conflict)
  }
  assert.equal(created.filter(key => key === id).length, 1)
  assert.deepEqual(generated, [id])
  pass('concurrent calls, second service and retry share one unbound session and v1')
  pass('active and persisted requests reject a different objective, budget or online route')
  const reads = createProjectWorkspaceReadService(root, 'canonical')
  const goal = await reads.getGoal(result.binding.goalId)
  const item = await reads.getWorkItem(result.binding.workItemId)
  const singleLine = input.text.replace(/[\r\n\t]+/g, ' ')
  assert.equal(goal.objective, singleLine)
  assert.equal(item.description, singleLine)
  for (const criterion of ['最多3页', '输出 PDF', '注明来源', '禁止发送原始名单', '不得覆盖原稿']) {
    assert(goal.acceptance.some(row => row.id.startsWith('request:') && row.criterion.includes(criterion)), criterion)
    assert(item.acceptanceSpec.some(row => row.id.startsWith('request:') && row.criterion.includes(criterion)), criterion)
    assert(plan.currentVersion.acceptanceCriteria.includes(criterion), criterion)
  }
  pass('multiline objective preserved with page, format and source requirements and separate no-send and no-overwrite criteria')
  const approved = await manager.approveTaskPlan(id, { version: 1, digest: plan.currentVersion.digest })
  assert.deepEqual(planned(await service.submit(input), input, 'genesis', 'approved'), approved)
  pass('local approval survives replay without binding or running')
  fs.writeFileSync(path.join(root, 'before.json'), JSON.stringify({ input, approved, binding: result.binding, sdk: result.session.sdkSessionId }))
}
async function checkFailures() {
  const input = task('failed')
  const broken = withHooks({ generateTaskPlan: async () => { throw Error('fixture before commit') } })
  const blocked = await broken.submit(input)
  assert.equal(blocked.status, 'not_sent')
  assert.equal(blocked.error.message, 'fixture before commit')
  const id = blocked.binding.sessionId
  assert.equal(plans.get(id).versions.length, 0)
  settings('view')
  assert.equal((await service.submit(input)).error.code, 'PERSONAL_TASK_STRATEGY_CHANGED')
  assert.equal(plans.get(id).versions.length, 0)
  settings()
  const retry = await service.submit(input)
  assert.deepEqual(retry.binding, blocked.binding)
  planned(retry, input)
  assert.equal(created.filter(key => key === id).length, 1)
  pass('pre-commit failure retains identity and retry rechecks permission')
  const lost = task('lost')
  const interrupted = withHooks({ generateTaskPlan: async (...args) => {
    await runtime.generateTaskPlan(...args)
    throw Error('fixture after commit')
  } })
  const original = await interrupted.submit(lost)
  assert.notEqual(original.status, 'submitted')
  const saved = planned(await service.get(lost.clientRequestId), lost)
  assert.deepEqual(planned(await service.submit(lost), lost), saved)
  assert.equal(generated.filter(key => key === saved.sessionId).length, 1)
  pass('lost acknowledgement after durable v1 recovers without regeneration', { initial: original.status })
}
async function checkContract() {
  settings('plan', contract)
  const input = { ...task('contract'), text: '分析报名人数。\n保留原始文稿。' }
  const saved = planned(await service.submit(input), input, 'manual')
  const version = saved.currentVersion
  assert.deepEqual(version.acceptanceCriteria, contract.acceptanceCriteria)
  assert.deepEqual(version.expectedArtifacts, contract.deliverables)
  assert.deepEqual(version.steps.map(step => step.title), contract.workflow)
  settings('plan', { acceptanceCriteria: ['另一验收条件'] })
  assert.deepEqual(planned(await service.submit(input), input, 'manual'), saved)
  assert.deepEqual(manual, [saved.sessionId])
  assert(!generated.includes(saved.sessionId))
  pass('business workflow, deliverables and acceptance criteria stay frozen across retries')
  const mismatch = task('mismatch')
  const altered = withHooks({ createTaskPlanVersion: (id, draft) =>
    runtime.createTaskPlanVersion(id, { ...draft, acceptanceCriteria: ['错误验收条件'] }) })
  for (const view of [await altered.submit(mismatch), await service.get(mismatch.clientRequestId), await service.submit(mismatch)]) {
    assert(['not_sent', 'needs_reconciliation'].includes(view.status))
    assert.match(view.error.message, /验收合同/)
  }
  assert.equal(plans.get(receipts.read(mismatch.clientRequestId).binding.sessionId).versions.length, 1)
  pass('same objective with mismatched first acceptance contract never yields planned')
  settings()
}
async function checkRestart() {
  const { input, approved, binding, sdk } = JSON.parse(fs.readFileSync(path.join(root, 'before.json'), 'utf8'))
  const id = binding.sessionId
  assert.equal(manager.get(id), undefined)
  const before = receipts.read(input.clientRequestId)
  const transcript = readTranscriptEntriesStrict(sdk)
  for (const view of [await service.get(input.clientRequestId), await service.submit(input)]) {
    assert.equal(view.replayed, true)
    assert.deepEqual(view.binding, binding)
    assert.deepEqual(planned(view, input, 'genesis', 'approved'), approved)
  }
  assert.equal(manager.get(id), undefined)
  assert.deepEqual(receipts.read(input.clientRequestId), before)
  assert.deepEqual(readTranscriptEntriesStrict(sdk), transcript)
  pass('read approved v1 without reopening, rewriting the receipt or appending transcript events')
  const history = listHistory().find(entry => entry.id === id)
  assert.equal(history.sdkSessionId, sdk)
  const restored = await manager.createManaged({ cwd: history.cwd, resumeSdkSessionId: sdk }, { awaitStart: true })
  assert.equal(restored.id, id)
  assert.equal(restored.sdkSessionId, sdk)
  checkSession(restored)
  assert.deepEqual(planned(await service.submit(input), input, 'genesis', 'approved'), approved)
  assert.deepEqual([...created, ...manual, ...generated], [])
  pass('explicit history reopen preserves session, ownership, budget, unbound route, approval and v1')
}
async function main() {
  if (phase === 'create') settings()
  await manager.whenInitialized()
  try {
    if (phase === 'create') {
      await checkPolicy()
      const provider = createProvider({ name: 'Offline fixture', engine: 'openai', authMode: 'none',
        models: ['fixture-agent'], openaiProtocol: 'chat', baseUrl: 'http://127.0.0.1:1/v1' })
      assert(providerIsReady(provider))
      await checkConcurrency()
      await checkFailures()
      await checkContract()
    } else await checkRestart()
    manager.list().forEach(checkSession)
  } finally { await manager.disposeAll() }
  await checkNoExecution()
  fs.writeFileSync(path.join(root, phase + '.json'), JSON.stringify(checks))
}
main().catch(error => { process.exitCode = 1; console.error(error) })
