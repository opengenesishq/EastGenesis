// node --import tsx scripts/welcome-personal-task-runtime-required.cjs [report.json]
// Real settings, receipts, task service and ledger in a disposable data root.
// The original strategy matrix uses a synthetic session. Separate local-plan
// workers exercise the real SessionManager and offline engine across a restart.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'eg-personal-strategy-'))
process.env.CAOGEN_USER_DATA = root
const originalLoad = Module._load
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => root, isPackaged: false, getAppPath: () => process.cwd() } }
  return originalLoad.call(this, id, ...args)
}
const { PersonalTaskService } = require('../src/main/personal-task/personal-task-service.ts')
const { PersonalTaskSubmissionStore } = require('../src/main/personal-task/personal-task-submission-store.ts')
const { updateSettings, getSettings } = require('../src/main/settings.ts')
const { createDefaultBusinessLines } = require('../src/shared/business-line-types.ts')
const { TaskPlanContractStore } = require('../src/main/task/task-plan-contract-store.ts')
const { syncTaskPlanLedger } = require('../src/main/task/task-plan-ledger.ts')
const { TranscriptWriter } = require('../src/main/transcript.ts')
const { derivePermissionModeFromStrategy } = require('../src/main/task/task-strategy.ts')
const sessions = new Map(), calls = [], plans = new TaskPlanContractStore(() => root)
const runtime = {
  whenInitialized: async () => {},
  get: id => sessions.get(id),
  createManaged: async (opts, lifecycle) => {
    const id = lifecycle.reservedSessionId
    const meta = { ...opts, id, sdkSessionId: id, status: 'idle', permissionMode: derivePermissionModeFromStrategy(opts.taskStrategy) }
    sessions.set(id, { meta })
    return meta
  },
  getTaskPlan: id => plans.get(id),
  createTaskPlanVersion: async (sessionId, draft) => {
    const { goalId, workItemId, workspaceId } = sessions.get(sessionId).meta
    const plan = plans.createVersion({ sessionId, goalId, workItemId, workspaceId }, draft, 'local-user')
    await syncTaskPlanLedger(root, plan)
    return plan
  },
  send: async (id, payload) => {
    const meta = sessions.get(id).meta
    calls.push({ strategy: meta.taskStrategy, approvalStatus: plans.get(id).approvalStatus })
    new TranscriptWriter(meta.sdkSessionId).next({ kind: 'user-message', ...payload })
    return true
  },
  persistTaskRunLifecycleBarrier: async () => {}
}
const service = new PersonalTaskService(root, runtime)
const baseLine = createDefaultBusinessLines()[0]
const report = {
  scope: 'Temporary settings, canonical task, plan, transcript and durable receipt. Synthetic session and engine for the strategy matrix.',
  cases: [],
  localPlanScope: 'Real SessionManager, offline engine and two Node processes. Stub Electron and source parser. No external model, paid execution or UI.',
  localPlanCases: []
}
function verifyLocalPlans() {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'eg-personal-local-plan-'))
  const worker = path.join(__dirname, 'lib', 'welcome-personal-local-plan.cjs')
  for (const phase of ['create', 'restart']) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|lang|systemdrive)$/i.test(key)))
    Object.assign(env, { HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir, CAOGEN_USER_DATA: dir })
    execFileSync(process.execPath, ['--import', 'tsx', worker, phase], { env, stdio: 'inherit', timeout: 120_000 })
    report.localPlanCases.push(...JSON.parse(fs.readFileSync(path.join(dir, phase + '.json'), 'utf8')))
  }
  console.log('PASS', report.localPlanCases.length, 'isolated personal local-plan cases')
}
async function main() {
  const checks = [
    ['view', 'view', {}, 'view'], ['plan', 'plan', {}, 'plan'], ['execute', 'execute', {}, 'execute'],
    ['view', 'execute', {}, 'view'], ['plan', 'execute', {}, 'plan'], ['execute', 'view', {}, 'view'],
    ['view', undefined, { toolScope: 'execute' }, 'view'], ['execute', undefined, { toolScope: 'plan' }, 'plan'],
    ['view', undefined, { acceptanceCriteria: ['核验来源'] }, 'view'],
    ['execute', 'execute', { acceptanceCriteria: ['核验来源'] }, 'plan']
  ]
  for (const [preference, requested, patch, expected] of checks) {
    updateSettings({ defaultTaskStrategy: preference, businessLines: [{ ...baseLine, ...patch }] })
    assert.equal(getSettings().defaultTaskStrategy, preference)
    const input = { businessLineId: 'assistant', clientRequestId: 'case-' + report.cases.length,
      text: '核对读书会报名人数。', taskStrategy: requested }
    const count = calls.length
    const [first, simultaneous] = await Promise.all([service.submit(input), service.submit(input)])
    assert.equal(first.status, 'submitted', JSON.stringify(first.error))
    assert.equal(first.session.taskStrategy, expected)
    assert.equal(first.session.permissionMode, expected === 'execute' ? 'acceptEdits' : 'default')
    assert.equal(first.binding.sessionId, simultaneous.binding.sessionId)
    const persisted = new PersonalTaskSubmissionStore(root).read(input.clientRequestId)
    assert.equal(persisted.execution.requestedStrategy, expected)
    assert.equal(persisted.input.taskStrategy, requested)
    const reopened = new PersonalTaskService(root, runtime)
    const retry = await reopened.submit(input)
    assert.equal(retry.replayed, true)
    assert.equal(retry.status, 'submitted')
    assert.equal(retry.binding.sessionId, first.binding.sessionId)
    assert.equal(calls.length, count + 1)
    const sent = calls.at(-1)
    assert.equal(sent.strategy, expected)
    assert.equal(sent.approvalStatus, patch.acceptanceCriteria && expected !== 'view' ? 'pending' : 'not_created')
    report.cases.push({ preference, requested, patch, expected, sent, sessionStrategy: first.session.taskStrategy, recovered: retry.status })
    console.log('PASS', report.cases.length, preference, requested, expected, sent.approvalStatus)
  }
  for (const changed of ['session', 'settings']) {
    const original = changed === 'session' ? 'view' : 'execute'
    updateSettings({ defaultTaskStrategy: original, businessLines: [baseLine] })
    const delayed = new PersonalTaskService(root, {
      ...runtime,
      createManaged: async (...args) => {
        const meta = await runtime.createManaged(...args)
        if (changed === 'session') meta.taskStrategy = 'execute'
        else updateSettings({ defaultTaskStrategy: 'view' })
        return meta
      }
    })
    const count = calls.length
    const input = { clientRequestId: 'drift-' + changed, text: '任务启动时权限发生变化', taskStrategy: original }
    const result = await delayed.submit(input)
    assert.equal(result.status, 'not_sent')
    assert.equal(result.error?.code, 'PERSONAL_TASK_STRATEGY_CHANGED')
    assert.equal(calls.length, count)
    const retry = await service.submit(input)
    assert.equal(retry.status, 'not_sent')
    assert.equal(calls.length, count)
    report.cases.push({ changed, status: result.status, code: result.error.code, replay: retry.status, sends: 0 })
    console.log('PASS', changed, 'drift and replay stay unsent')
  }
  console.log('PASS', report.cases.length, 'isolated personal task cases')
  verifyLocalPlans()
}
main().catch(error => { process.exitCode = 1; console.error(error) }).finally(() => {
  Module._load = originalLoad
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(report, null, 2))
})
