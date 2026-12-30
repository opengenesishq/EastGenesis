/* node --import tsx scripts/goal-due-inheritance-required.cjs [report.json]
 * Isolated real ProjectWorkspace, journal and SQLite migration. No model requests. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { report } = require('./lib/provider-routing-fixture.cjs')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store.ts')
const { createProjectWorkspaceCommandService, openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service.ts')
const { migrateProjectWorkspaceToWorkflowLedger, commitProjectWorkspaceStateToWorkflowLedger } = require('../src/main/project-workspace/ledger-migration.ts')
const { taskSnapshotsDbFile } = require('../src/main/task/task-snapshot.ts')
const { assertWorkflowLedgerMigrationPreservesSource } = require('../src/main/task/workflow-ledger-migration-preservation.ts')
const { openWorkflowLedgerDatabase } = require('../src/main/task/workflow-ledger-readiness.ts')
const { listMigrationJournals } = require('../src/main/task/workflow-ledger-migration-storage.ts')
const { readWorkItems } = require('../src/main/task/workflow-ledger-query.ts')
const { insertWorkItem } = require('../src/main/task/workflow-ledger-sql.ts')
const results = report('goal-due-inheritance')
const projectId = 'project', goalId = 'first'
const dueAt = Date.now() + 86_400_000
const billingDeadlineAt = dueAt - 3_600_000
const patch = { dueAt, budget: { billingDeadlineAt } }
const denied = { code: 'MIGRATION_PRESERVATION_WORKFLOW_WORK_ITEM_OWNERSHIP_CHANGED' }

async function fixture() {
  const root = fs.mkdtempSync(path.join(process.env.CAOGEN_USER_DATA, 'goal-'))
  const workspace = await openProjectWorkspaceStore(root)
  await workspace.createWorkspace({ id: projectId, name: 'Local' })
  const commands = await openProjectWorkspaceCommandService(root)
  await commands.createGoal({ id: goalId, projectId, title: 'First', objective: 'Read a document' })
  await commands.createWorkItem({ id: 'task', projectId, goalId, title: 'First task' })
  const db = taskSnapshotsDbFile(root)
  return { root, workspace, commands, db }
}

async function main() {
  const { root, workspace, commands, db } = await fixture()
  await commands.createWorkItem({ id: 'sooner', projectId, goalId, title: 'Already scheduled', dueAt: dueAt - 10_000 })
  await commands.createGoal({ id: 'other', projectId, title: 'Other', objective: 'Separate goal' })
  await commands.createWorkItem({ id: 'sibling', projectId, goalId: 'other', title: 'Separate task' })
  await assert.rejects(commands.updateGoal(goalId, patch, { expectedRevision: 22 }), { code: 'stale_revision' })
  await assert.rejects(commands.updateGoal(goalId, patch, { actor: { type: 'human', id: 'unregistered' } }), { code: 'actor_forbidden' })
  assert.equal((await workspace.getWorkItem('task')).dueAt, undefined)
  results.pass('Stale and unauthorized edits retain the original task')

  const source = { sourceKind: 'sqlite', sourcePath: db, targetPath: db, sourceBytes: fs.readFileSync(db), targetExisted: true }
  const goal = await commands.updateGoal(goalId, patch, { expectedRevision: 1 })
  const item = await workspace.getWorkItem('task')
  assert.equal(goal.revision, 2)
  assert.equal(item.revision, 2)
  assert.equal(item.dueAt, dueAt)
  assert.equal(item.inheritedGoalContract.budget.billingDeadlineAt, billingDeadlineAt)
  assert.equal((await workspace.getWorkItem('sooner')).dueAt, dueAt - 10_000)
  assert.equal((await workspace.getWorkItem('sibling')).dueAt, undefined)
  results.pass('Only the undated child inherits the first delivery date, keeping its independent billing deadline')
  const candidate = fs.readFileSync(db)
  const journals = await listMigrationJournals(path.join(root, 'backups', 'workflow-ledger'))
  const approvals = journals.filter(row => row.journal.firstGoalDue)
  assert.equal(approvals.length, 1)
  const scope = approvals[0].journal.firstGoalDue
  assert.deepEqual(scope, { projectId, goalId, revision: 2, dueAt })
  const verify = (bytes, grant) => assertWorkflowLedgerMigrationPreservesSource(source, bytes, undefined, grant)
  await verify(candidate, scope)
  await assert.rejects(verify(candidate), denied)
  for (const bad of [{ projectId: 'other' }, { goalId: 'other' }, { revision: 3 }, { dueAt: dueAt + 1 }]) {
    await assert.rejects(verify(candidate, { ...scope, ...bad }), denied)
  }
  results.pass('The same candidate fails ordinary migration and mismatched project, goal, revision or date checks')

  const modified = async (id, change) => {
    const copy = await openWorkflowLedgerDatabase(Uint8Array.from(candidate))
    try {
      const row = readWorkItems(copy).find(it => it.id === id)
      insertWorkItem(copy, { ...row, ...change })
      if (change.projectId) copy.run('UPDATE workflow_work_items SET project_id = ? WHERE id = ?', [change.projectId, id])
      return copy.export()
    } finally { copy.close() }
  }
  for (const change of [{ projectId: 'other' }, { goalId: 'other' }, { parentId: 'sibling' }, { businessLineId: 'video' },
    { title: 'unrelated change' }, { dueAt: dueAt + 1 }, { revision: 1 }, { revision: 3 }, { runIds: ['extra'] }]) {
    await assert.rejects(verify(await modified('task', change), scope), denied)
  }
  await assert.rejects(verify(await modified('sooner', { dueAt }), scope), denied)
  await assert.rejects(verify(await modified('sibling', { dueAt, revision: 2 }), scope), denied)
  results.pass('No ownership, title, run, revision or extra date changes, including previously scheduled and sibling tasks')
  const normal = await migrateProjectWorkspaceToWorkflowLedger(projectId, root)
  assert.equal(normal.status, 'already_current')
  await commands.updateGoal(goalId, { title: 'Still editable' }, { expectedRevision: goal.revision })
  assert.equal((await workspace.getWorkItem('task')).dueAt, dueAt)
  results.pass('Normal migration and later unrelated edits still succeed')

  const plain = await fixture()
  await plain.workspace.updateGoal(goalId, patch, { expectedRevision: 1 })
  await assert.rejects(migrateProjectWorkspaceToWorkflowLedger(projectId, plain.root, { firstGoalDue: scope }), denied)
  results.pass('Plain projection cannot authorize a date change through migration options')

  for (const checkpoint of ['before_canonical_commit', 'after_migrated_verified', 'after_source_rename', 'after_canonical_commit']) {
    const test = await fixture()
    const canonicalWrite = ['after_migrated_verified', 'after_source_rename'].includes(checkpoint) ? {
      migrate: (state, id, root, options) => commitProjectWorkspaceStateToWorkflowLedger(state, id, root, { ...options, faultAt: checkpoint })
    } : { faultAt: checkpoint }
    const failing = createProjectWorkspaceCommandService(test.workspace, { rootDir: test.root, canonicalWrite })
    await assert.rejects(failing.updateGoal(goalId, patch, { expectedRevision: 1 }), new RegExp(checkpoint))
    const recovered = await openProjectWorkspaceCommandService(test.root)
    assert.equal((await recovered.getShadowProjectionReadiness()).ready, true)
    const child = await test.workspace.getWorkItem('task')
    assert.equal(child.revision, 2)
    assert.equal(child.dueAt, dueAt)
    assert.equal(child.inheritedGoalContract.budget.billingDeadlineAt, billingDeadlineAt)
    assert.equal((await migrateProjectWorkspaceToWorkflowLedger(projectId, test.root)).status, 'already_current')
    results.pass('Recovered the exact authorized edit once after ' + checkpoint)
  }
  results.end()
}
main().catch(error => { console.error(error); process.exitCode = 1 })
