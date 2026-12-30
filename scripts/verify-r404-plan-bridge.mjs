// A shared in-memory transport. Use the product's task version, digest, approval
// and revision logic. No SessionManager, scheduler, credential, database or model.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'

const require = createRequire(import.meta.url)
require('tsx/cjs')
const { TaskPlanContractStore, validateTaskPlanSessionRecord } = require('../src/main/task/task-plan-contract-store.ts')
const { TASK_PLAN_SCHEMA_VERSION } = require('../src/shared/task-plan-types.ts')
const { previewSessionGoalRevision } = require('../src/shared/session-goal-revision.ts')
const { previewSessionRequirementRevision } = require('../src/shared/session-requirement-revision.ts')
const sha = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const id = 'club'
const binding = { sessionId: id, workspaceId: 'reading', goalId: 'draft', workItemId: 'proof' }

class MemoryPlans extends TaskPlanContractStore {
  state = { schemaVersion: TASK_PLAN_SCHEMA_VERSION, revision: 0, sessions: {} }
  constructor() { super(() => { throw Error('Disk access forbidden') }) }
  load() { return structuredClone(this.state) }
  persist(value) {
    for (const [key, record] of Object.entries(value.sessions)) validateTaskPlanSessionRecord(key, record)
    this.state = structuredClone(value)
  }
}

export function memoryBridge() {
  const calls = [], blocked = []
  let plans, goal, item, rows, source, held, failGeneration, failSync, loseReply, meta, nextSession
  const run = { id: 'trial', ...binding, projectId: binding.workspaceId, taskId: 'proof', status: 'completed',
    revision: 2, attempt: 1, taskRunDigest: 'example' }
  let review
  const version = () => plans.get(id).currentVersion
  const reviewed = state => review ? { ...state, recipientReview: review } : state
  const view = () => ({ meta: structuredClone(meta), goal: structuredClone(goal), item: structuredClone(item),
    rows: structuredClone(rows), plan: reviewed(plans.get(id)) })
  function create(objective = goal.objective) {
    const draft = { objective, changeReason: 'Fixture update', source: 'genesis', riskLevel: 'low', estimatedCostUsd: null,
      dataEgress: ['仅在本机规划'], expectedArtifacts: ['清单'], acceptanceCriteria: goal.contract.acceptance.map(a => a.criterion),
      steps: [{ id: 'step1', title: '核对段落', riskLevel: 'low', estimatedCostUsd: null,
        dataEgress: [], expectedArtifacts: ['清单'], dependsOn: [] }],
      ...(source && { requirementSource: source }) }
    return plans.createVersion(binding, draft, 'agent')
  }
  function reset(approved = false, extra = {}) {
    assert.ok(!held, 'Pending operation must be released before reset')
    review = undefined
    plans = new MemoryPlans()
    rows = []
    source = undefined
    failGeneration = false
    failSync = false
    loseReply = false
    nextSession = undefined
    meta = { id, workspaceId: binding.workspaceId, goalId: binding.goalId, workItemId: binding.workItemId,
      status: 'idle', taskStrategy: 'plan', providerId: 'fixture', model: 'local', routingScope: 'provider', ...extra }
    calls.length = 0
    const objective = '生成六页汇报稿。'
    const contract = { objective, successCriteria: [objective], constraints: ['禁止外发'],
      acceptance: [{ id: 'result', criterion: objective, required: true }] }
    goal = { id: binding.goalId, projectId: binding.workspaceId, objective, contract, revision: 1, status: 'planned' }
    item = { id: binding.workItemId, goalId: binding.goalId, projectId: binding.workspaceId, title: objective,
      status: 'complete', currentRunId: run.id, runIds: [run.id], revision: 1, acceptanceSpec: contract.acceptance }
    create()
    if (approved) plans.approve(id, { version: 1, digest: version().digest })
    return view()
  }
  function apply(key) {
    const row = rows.find(r => r.id === key)
    assert.ok(row)
    if (row.phase !== 'queued') return row
    const payload = row.payload
    const replacing = !!payload.goalRevisionIntent
    const intent = payload.goalRevisionIntent || payload.requirementRevisionIntent
    if (intent.expectedGoalRevision !== goal.revision || intent.expectedWorkItemRevision !== item.revision) throw Error('Revision changed')
    const receipt = { schemaVersion: 1, sourceEventId: 'goal-' + (replacing ? 'objective' : 'requirement') + ':' + sha(payload),
      goalRevision: goal.revision + 1, workItemRevision: item.revision + 1 }
    if (replacing) {
      goal.contract = previewSessionGoalRevision(goal, payload.text)
      item.acceptanceSpec = goal.contract.acceptance
      row.phase = 'goal_revised'
      row.goalRevision = { ...receipt, objective: goal.contract.objective }
    } else {
      const preview = previewSessionRequirementRevision(goal, item, payload.text)
      assert.ok(preview.changed)
      goal.contract = preview.goalContract
      item.acceptanceSpec = preview.acceptanceSpec
      row.phase = 'requirements_applied'
      row.requirementRevision = { ...receipt, requirements: preview.requirements }
    }
    goal.objective = goal.contract.objective
    goal.revision++
    item.revision++
    source = { eventId: receipt.sourceEventId, goalRevision: goal.revision, contractDigest: sha(goal.contract) }
    return row
  }
  const operations = {
    getTaskPlan: () => reviewed(plans.get(id)),
    getProjectGoal: () => goal,
    getProjectWorkItem: () => item,
    listSessionInputs: () => rows,
    listWorkflowLedger: () => ({ goals: { items: [goal] }, workItems: { items: [item] }, runs: { items: [run] },
      events: { items: [] }, evidenceLinks: { items: [] }, artifacts: { items: [] }, acceptances: { items: [] } }),
    queueSessionInput(session, key, payload) {
      assert.ok(payload.goalRevisionIntent || payload.requirementRevisionIntent)
      let row = rows.find(r => r.id === key)
      if (!row) {
        row = { ...binding, id: key, payload, phase: 'queued', followUpBehavior: 'manual', revision: 1 }
        rows.push(row)
      }
      return row
    },
    applySessionInput: (session, key) => apply(key),
    setTaskStrategy(session, strategy) { assert.equal(strategy, 'plan'); meta.taskStrategy = strategy },
    listSessions() {
      if (failSync) { failSync = false; throw Error('Synthetic sync interruption') }
      const next = nextSession
      nextSession = undefined
      if (next === 'missing') return []
      if (next === 'closed') return [{ ...meta, status: 'closed' }]
      if (next === 'strategy') meta.taskStrategy = 'execute'
      return [meta]
    },
    generateTaskPlan(session, input) {
      if (failGeneration) { failGeneration = false; throw Error('Synthetic generation interruption') }
      assert.equal(input.expectedGoalRevision, goal.revision)
      assert.equal(input.objective, goal.objective)
      const plan = create()
      if (loseReply) { loseReply = false; throw Error('Synthetic generation reply lost') }
      return plan
    },
    createTaskPlanVersion: (session, input) => plans.createVersion(binding, input, 'local-user'),
    approveTaskPlan: (session, input) => reviewed(plans.approve(id, input)),
    revokeTaskPlanApproval: (session, input) => {
      if (review?.status === 'changed' || review?.status === 'legacy') review = { ...review, status: 'ready' }
      return reviewed(plans.revoke(id, input))
    },
    dispatchApprovedTaskPlan(session, input) {
      // Count the attempt before validation. Nothing is scheduled or sent.
      const approval = plans.assertExecutionAuthorized(id, true)
      assert.equal(approval.version, input.version)
      assert.equal(approval.digest, input.digest)
      return { executionId: plans.get(id).expectedExecutionId, status: 'waiting', taskCount: 1, reused: false }
    }
  }
  function hold(method, pane = 0) {
    assert.ok(!held)
    const started = Promise.withResolvers(), release = Promise.withResolvers()
    held = { pane, method, started, release }
    return {
      async wait() {
        let timer
        try {
          await Promise.race([started.promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('No held call to ' + method)), 5000)
          })])
        } finally { clearTimeout(timer) }
      },
      release() { held = undefined; release.resolve() }
    }
  }
  async function call(pane, name, args) {
    if (!Object.hasOwn(operations, name)) {
      blocked.push(name)
      throw Error('Unexpected bridge operation ' + name)
    }
    if (name === 'getProjectGoal') assert.equal(args[0], binding.goalId)
    else if (name === 'getProjectWorkItem') assert.equal(args[0], binding.workItemId)
    else if (name !== 'listWorkflowLedger' && name !== 'listSessions') assert.equal(args[0], id)
    if (review && ['approveTaskPlan', 'dispatchApprovedTaskPlan', 'revokeTaskPlanApproval'].includes(name)) {
      assert.equal(args[1]?.expectedApprovalEventId, plans.get(id).approvalEvents.at(-1)?.id ?? null)
      if (name !== 'revokeTaskPlanApproval') {
        assert.equal(review.status, 'ready')
        assert.equal(args[1]?.expectedRecipientDigest, review.digest)
      }
    }
    calls.push({ pane, name, version: args[1]?.version, goalRevision: args[1]?.expectedGoalRevision })
    const result = structuredClone(operations[name](...args))
    // Delay the reply, not the authoritative write, to test stale UI reads.
    if (held?.method === name && held.pane === pane && !held.arrived) {
      held.arrived = true
      held.started.resolve()
      await held.release.promise
    }
    return result
  }
  return { reset, view, create, calls, blocked, call, hold, interruptGeneration: () => { failGeneration = true },
    interruptSync: () => { failSync = true }, loseReply: () => { loseReply = true },
    switchOnSync: state => { nextSession = state },
    review: status => { review = status === 'unavailable' ? { status } : { status, digest: 'sha256:' + sha(id) } } }
}
