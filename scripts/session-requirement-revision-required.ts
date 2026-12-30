import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Engine } from '../src/main/engine'
import type { SessionMeta, TaskRunRecord } from '../src/shared/types'
import { createProjectGoalTask } from '../src/main/project-workspace/goal-task-service'
import { openProjectWorkspaceStore } from '../src/main/project-workspace/store'
import { createProjectWorkspaceReadService } from '../src/main/project-workspace/canonical-read-service'
import { SessionInputService } from '../src/main/task/session-input-service'
import { TaskPlanSessionCoordinator } from '../src/main/task/task-plan-session-coordinator'
import { createAutomaticTaskPlan } from '../src/main/task/automatic-task-plan'
import { approvedTaskPlanToDag } from '../src/main/task/task-plan-dag'
import { previewSessionRequirementRevision } from '../src/shared/session-requirement-revision'
import { sessionInputIntent } from '../src/renderer/src/components/composer/session-input-intent'
import { buildTaskSnapshot } from '../src/main/task/task-snapshot-builder'
import { readTaskSnapshotDatabase, saveTaskSnapshot } from '../src/main/task/task-snapshot'
import { findWorkflowRun } from '../src/main/task/workflow-ledger-store'
import { taskRuntimeRegistry } from '../src/main/task/task-runtime-registry'
import { buildSessionRequirementContext } from '../src/main/task/session-requirement-context'
import { readOfficeRunRequirements } from '../src/main/task/office-delivery-requirement-ledger'
import { SupervisorStateStore } from '../src/main/task/supervisor-state'

async function checkTerminalAccounting(root: string) {
  const store = new SupervisorStateStore(root)
  const run = await store.createRun({ projectId: 'project', goalId: 'goal', workItemId: 'item', origin: 'task_run' })
  const usage = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
  await store.observeRun(run.id, { taskRunStatus: 'executing', sourceEventId: 'start', usage, costUsd: 0 })
  const terminal = { taskRunStatus: 'completed' as const, sourceEventId: 'turn-result', turnCompleted: true,
    usage: { ...usage, input: 800, output: 2855 }, costUsd: 0.00651 }
  const fsp: typeof import('node:fs/promises') = require('node:fs/promises')
  const originalRename = fsp.rename
  const previous = await fsp.readFile(store.filePath)
  const attempts: string[] = []
  let failures: string[] = []
  try {
    // Inject at the atomic replace boundary so the test never races a timer.
    fsp.rename = async (from, to) => {
      if (to === store.filePath) {
        attempts.push(String(from))
        const code = failures.shift()
        if (code) throw Object.assign(new Error('fixture rename conflict'), { code })
      }
      return originalRename(from, to)
    }
    for (const code of ['EIO', 'EPERM']) {
      attempts.length = 0
      failures = Array(6).fill(code)
      await assert.rejects(store.observeRun(run.id, terminal), { code })
      assert.equal(attempts.length, code === 'EPERM' && process.platform === 'win32' ? 5 : 1)
      assert.equal(new Set(attempts).size, 1)
      assert.deepEqual(await fsp.readFile(store.filePath), previous)
      assert.deepEqual(await fsp.readdir(root), ['supervisor-state.json'])
    }
    attempts.length = 0
    failures = process.platform === 'win32' ? ['EPERM', 'EACCES', 'EBUSY'] : []
    await store.observeRun(run.id, terminal)
    assert.equal(attempts.length, process.platform === 'win32' ? 4 : 1)
    assert.equal(new Set(attempts).size, 1)
  } finally {
    fsp.rename = originalRename
  }
  const reopened = new SupervisorStateStore(root)
  const committed = await reopened.read()
  assert.equal(committed.runs[0].status, 'completed')
  assert.deepEqual(committed.runs[0].usage, { ...terminal.usage, costUsd: terminal.costUsd, turns: 1 })
  assert.equal(committed.events.filter(event => event.kind === 'run.accounting').length, 1)
  await reopened.observeRun(run.id, terminal)
  assert.deepEqual(await reopened.read(), committed)
  console.log('PASS Supervisor replacement failures preserve the prior Run and terminal replay bills exactly once')
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'caogen-requirement-revision-'))
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('Provider calls forbidden in this local check') }
  try {
    await checkTerminalAccounting(join(root, 'terminal-accounting'))
    const workspace = await openProjectWorkspaceStore(root)
    await workspace.createWorkspace({ id: 'requirements-project', name: 'Requirements' })
    const objective = '把这些数据做成客户汇报，控制在六页，输出 PPTX。'
    const original = await createProjectGoalTask({ projectId: 'requirements-project', requestId: 'original', objective }, root)
    const reads = createProjectWorkspaceReadService(root, 'canonical')
    const meta = { id: 'requirements-session', workspaceId: original.goal.projectId, goalId: original.goal.id,
      workItemId: original.workItem.id, businessLineId: 'studio', taskStrategy: 'plan', status: 'idle',
      createdAt: 1, cwd: root, title: 'Requirements', providerId: 'fixture', model: 'fixture', engine: 'openai',
      permissionMode: 'default', costUsd: 0, contextTokens: 0,
      usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } } as SessionMeta
    const engine = { meta, setTaskStrategy: async (value: SessionMeta['taskStrategy']) => { meta.taskStrategy = value } } as Engine
    const plans = new TaskPlanSessionCoordinator(id => id === meta.id ? engine : undefined, () => root)
    const initial = await plans.createGeneratedVersion(meta.id, await createAutomaticTaskPlan(objective))
    await plans.approve(meta.id, initial.currentVersion!)
    const run: TaskRunRecord = { schemaVersion: 1, id: 'old-run', sessionId: meta.id, taskId: meta.id,
      status: 'planning', revision: 1, attempt: 1, recoveryCount: 0, createdAt: 1, updatedAt: 2, steps: [], toolExecutions: [], effects: [] }
    await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created', now: 2 }), root)
    const frozen = await readTaskSnapshotDatabase(root, db => findWorkflowRun(db, run.id))
    assert(frozen)
    const before = await readOfficeRunRequirements(frozen, root)
    taskRuntimeRegistry.set(meta.id, run)
    assert.equal(await buildSessionRequirementContext(meta, root), '', 'planning mode must not execute an approved plan')
    const first = await buildSessionRequirementContext({ ...meta, taskStrategy: 'execute' }, root)
    assert(first.includes('"planVersion":1') && first.includes(objective))
    assert(first.includes(initial.currentVersion!.steps[0].description))
    assert(first.includes(initial.currentVersion!.acceptanceCriteria.at(-1)!))
    console.log('PASS approved initial plan carries the original goal, step instructions and acceptance into execution')
    await saveTaskSnapshot(buildTaskSnapshot({ meta, run: { ...run, status: 'completed', revision: 2, updatedAt: 3 },
      transcript: [], lastSeq: 0, eventCount: 0, reason: 'important-event', now: 3 }), root)
    let sends = 0
    const runtime = { meta: () => meta, send: async () => { sends++; return true }, accepted: async () => false,
      preflight: async () => { await plans.assertInteractiveExecution(meta.id, '继续任务') } }
    const inputs = new SessionInputService(root, runtime)
    const goal = (await reads.getGoal(original.goal.id))!, item = (await reads.getWorkItem(original.workItem.id))!
    const text = '第二页补来源；改成八页。'
    const preview = previewSessionRequirementRevision(goal, item, text)
    assert(preview.changed)
    assert(preview.goalContract.acceptance.some(entry => entry.criterion === '第二页补来源'))
    assert(!preview.goalContract.acceptance.some(entry => entry.criterion.includes('六页')))
    await inputs.queue(meta.id, 'amendment', { text, requirementRevisionIntent: { schemaVersion: 1,
      kind: 'revise_delivery_requirements', expectedGoalRevision: goal.revision, expectedWorkItemRevision: item.revision } })
    const result = await inputs.apply(meta.id, 'amendment')
    assert.equal(result.phase, 'requirements_applied'); assert.equal(sends, 0)
    const revised = (await reads.getGoal(goal.id))!
    assert.deepEqual(revised.contract, preview.goalContract)
    assert.equal(revised.objective, objective, 'initial submission identity is preserved')
    assert.deepEqual(await readOfficeRunRequirements(frozen, root), before, 'old Run keeps six-page contract')
    assert.deepEqual(await new SessionInputService(root, runtime).apply(meta.id, 'amendment'), JSON.parse(JSON.stringify(result)))
    assert.equal((await reads.getGoal(goal.id))!.revision, revised.revision)
    console.log('PASS canonical amendment, child inheritance, original identity, frozen Run and durable retry')
    await assert.rejects(plans.approve(meta.id, initial.currentVersion!), /交付要求已更新/)
    meta.taskStrategy = 'execute'
    await inputs.queue(meta.id, 'continue', { text: '继续修改' })
    await assert.rejects(inputs.apply(meta.id, 'continue'), /交付要求已更新/)
    assert.equal((await inputs.list(meta.id)).find(record => record.id === 'continue')?.phase, 'queued')
    assert.equal(sends, 0)
    await plans.setStrategy(meta.id, 'plan')
    const updated = await plans.refreshRequirements(meta.id, revised.revision)
    assert.equal(updated.currentVersion?.version, 2)
    assert.deepEqual(await plans.refreshRequirements(meta.id, revised.revision), updated)
    const approved = await plans.approve(meta.id, updated.currentVersion!)
    const dag = approvedTaskPlanToDag(meta.id, updated.currentVersion!, approved.projection)
    assert.equal(dag.tasks.length, 1)
    assert(dag.tasks[0].prompt.includes('第二页补来源'))
    assert(dag.tasks[0].prompt.includes('八页'))
    assert.notEqual(dag.tasks[0].id, initial.currentVersion!.steps[0].id)
    console.log('PASS stale approval blocked before dispatch and same-task amendment plan uses current requirements')
    const nextRun = { ...run, id: 'new-run', status: 'executing' as const, createdAt: 3, updatedAt: 3 }
    const next = await saveTaskSnapshot(buildTaskSnapshot({ meta, run: nextRun, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created', now: 3 }), root)
    taskRuntimeRegistry.set(meta.id, next.run!)
    const context = await buildSessionRequirementContext(meta, root)
    assert(context.includes('第二页补来源')); assert(context.includes('八页')); assert(!context.includes('六页'))
    assert(context.includes('"planVersion":2'))
    assert(context.includes('"goalRevision":' + revised.revision))
    assert(context.includes(updated.currentVersion!.requirementSource!.eventId))
    taskRuntimeRegistry.set(meta.id, run)
    const historical = await buildSessionRequirementContext(meta, root)
    assert(historical.includes('六页'))
    assert(!historical.includes('八页') && !historical.includes('"planVersion":2'))
    taskRuntimeRegistry.set(meta.id, next.run!)
    console.log('PASS active requirement source and plan version take precedence without changing historical Runs')
    assert.equal(sessionInputIntent(text), 'requirements')
    assert.equal(sessionInputIntent('第二页需要补来源吗？'), 'message')
    await inputs.queue(meta.id, 'stale', { text: '控制在九页', requirementRevisionIntent: { schemaVersion: 1,
      kind: 'revise_delivery_requirements', expectedGoalRevision: goal.revision, expectedWorkItemRevision: item.revision } })
    await assert.rejects(inputs.apply(meta.id, 'stale'), /revision|版本/)
    console.log('PASS native Run context, explicit revision intent and stale contract refusal; no Provider calls')

    // A dispatched child is a separate Session with its own projected WorkItem,
    // not a second copy of the parent plan. Read its authority back from disk.
    const [step] = dag.tasks
    assert(step.workItemId)
    const projected: SessionMeta = { ...meta, id: 'amended-child', parentSessionId: meta.id, taskStrategy: 'execute',
      orchestrationId: dag.id, childTaskId: step.id, childRole: step.role, workItemId: step.workItemId }
    const child = { meta: { ...projected } } as Engine
    const resumed = new TaskPlanSessionCoordinator(id => id === meta.id ? engine : id === child.meta.id ? child : undefined, () => root)
    assert.equal(await resumed.authorizeSend(child), false, 'the parent must have entered execution')
    await resumed.setStrategy(meta.id, 'execute')
    assert.equal(await resumed.authorizeSend(child), true, 'an approved revision authorizes its exact child step')
    for (const patch of [{ parentSessionId: undefined }, { parentSessionId: 'missing' }, { workspaceId: 'other' },
      { goalId: 'other' }, { workItemId: meta.workItemId }, { workItemId: undefined }, { childTaskId: undefined },
      { childTaskId: 'other' }, { childRole: 'other' }, { orchestrationId: undefined }]) {
      Object.assign(child.meta, patch)
      assert.equal(await resumed.authorizeSend(child), false, 'invalid child ' + Object.keys(patch)[0])
      Object.assign(child.meta, projected)
    }
    const checking = resumed.assertInteractiveExecution(child.meta.id, '检查子任务')
    child.meta.childTaskId = 'changed-during-check'
    await assert.rejects(checking, /归属在授权过程中变化/)
    Object.assign(child.meta, projected)
    await resumed.revoke(meta.id, updated.currentVersion!)
    assert.equal(await resumed.authorizeSend(child), false, 'revoked approval')
    console.log('PASS only the exact approved revision child can send; missing, changed and revoked bindings fail closed')

    await resumed.setStrategy(meta.id, 'plan')
    const version = updated.currentVersion!
    const edited = await resumed.createManualVersion(meta.id, { ...version, changeReason: '追加复核步骤',
      acceptanceCriteria: [...version.acceptanceCriteria, '完成逐项复核并保留记录'],
      steps: [...version.steps, { ...version.steps[0], id: 'recheck', title: '复核修订稿' }] })
    const confirmed = await resumed.approve(meta.id, edited.currentVersion!)
    const nextDag = approvedTaskPlanToDag(meta.id, edited.currentVersion!, confirmed.projection)
    await resumed.setStrategy(meta.id, 'execute')
    const priorPlan = await buildSessionRequirementContext(meta, root)
    assert(priorPlan.includes('"planVersion":2') && !priorPlan.includes('复核修订稿'))
    assert(!priorPlan.includes('完成逐项复核并保留记录'))
    await saveTaskSnapshot(buildTaskSnapshot({ meta, run: { ...nextRun, status: 'completed', revision: 2, updatedAt: 4 },
      transcript: [], lastSeq: 0, eventCount: 0, reason: 'important-event', now: 4 }), root)
    const editedRun = { ...nextRun, id: 'edited-run', createdAt: 4, updatedAt: 4 }
    const editedSnapshot = await saveTaskSnapshot(buildTaskSnapshot({ meta, run: editedRun, transcript: [], lastSeq: 0,
      eventCount: 0, reason: 'created', now: 4 }), root)
    taskRuntimeRegistry.set(meta.id, editedSnapshot.run!)
    const latestPlan = await buildSessionRequirementContext(meta, root)
    assert(latestPlan.includes('"planVersion":3') && latestPlan.includes('复核修订稿') && latestPlan.includes('完成逐项复核并保留记录'))
    assert(!latestPlan.includes('六页'))
    console.log('PASS manual acceptance and plan edits apply only to the next Run at the same goal revision')
    assert.equal(nextDag.tasks[0].workItemId, step.workItemId)
    assert.equal(await resumed.authorizeSend(child), false, 'old DAG with a reused step and WorkItem')
    child.meta.orchestrationId = nextDag.id
    child.meta.childTaskId = nextDag.tasks[1].id
    assert.equal(await resumed.authorizeSend(child), false, 'cannot borrow a sibling step')
    child.meta.childTaskId = step.id
    assert.equal(await resumed.authorizeSend(child), true)
    await inputs.queue(meta.id, 'later', { text: '控制在九页', requirementRevisionIntent: { schemaVersion: 1,
      kind: 'revise_delivery_requirements', expectedGoalRevision: (await reads.getGoal(goal.id))!.revision,
      expectedWorkItemRevision: (await reads.getWorkItem(item.id))!.revision } })
    assert.equal((await inputs.apply(meta.id, 'later')).phase, 'requirements_applied')
    assert.equal(await resumed.authorizeSend(child), false, 'approval predates the latest amendment')
    assert.equal(sends, 0)
    console.log('PASS changed DAG version, sibling step and new amendment invalidate prior child authorization')
  } finally { taskRuntimeRegistry.clear(); globalThis.fetch = previousFetch; rmSync(root, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
