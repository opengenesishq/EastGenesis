'use strict'
// node --import tsx scripts/discard-source-review-required.cjs [new-report.json]
// Real Git, workspace store, acceptance checks and SQLite bridge. Only the
// session lookup and Electron profile are stand-ins. The operation gateway
// must not be entered by any of these rejected preview attempts.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const Module = require('node:module')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-discard-check-')))
const profile = path.join(root, 'profile')
fs.mkdirSync(profile)
for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CAOGEN_USER_DATA']) process.env[name] = profile
for (const name of Object.keys(process.env)) if (/^GIT_/i.test(name)) delete process.env[name]
Object.assign(process.env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(root, 'empty'),
  GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0' })
global.fetch = async () => { throw Error('Offline fixture') }
const projectId = 'warehouse', goalId = 'stock', workItemId = 'task'
const meta = { id: 'stock-session', createdAt: 1, cwd: path.join(root, 'repo'), status: 'idle',
  taskStrategy: 'execute', title: 'Inventory', providerId: 'fixture', model: 'fixture', engine: 'openai',
  permissionMode: 'default', costUsd: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 },
  contextTokens: 0, workspaceId: projectId, projectId, goalId, workItemId, childTaskId: 'stock-task' }
const load = Module._load
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => profile, isPackaged: false } }
  if (id === '../sessionManager') return { sessionManager: { get: id => id === meta.id ? { meta } : undefined } }
  return load.call(this, id, ...args)
}
const { executeInteractiveOperationEffectDiscardHunk: discard } = require('../src/main/ipc/renderer-mutation-handlers.ts')
const { getWorkspaceDiff } = require('../src/main/gitDiff.ts')
const { buildTaskSnapshot, saveTaskSnapshot, taskSnapshotsDbFile } = require('../src/main/task/task-snapshot.ts')
const { registerCanonicalProducedArtifact } = require('../src/main/task/artifact-production-boundary.ts')
const { verifyPersistedWorkflowLedger, listPersistedWorkflowLedger, listWorkflowEvidence } = require('../src/main/task/workflow-ledger-api.ts')
const { listMigrationJournals } = require('../src/main/task/workflow-ledger-migration-storage.ts')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store.ts')
const { createProjectWorkspaceCanonicalWriteBoundary } = require('../src/main/project-workspace/canonical-write.ts')
const { openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service.ts')
const { projectWorkspaceFile } = require('../src/main/project-workspace/persistence.ts')
const { migrateProjectWorkspaceToWorkflowLedger: migrate,
  commitProjectWorkspaceStateToWorkflowLedger: commit } = require('../src/main/project-workspace/ledger-migration.ts')
Module._load = load
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const cases = []
function pass(test) { cases.push(test); console.log('PASS', test) }
const journals = dir => listMigrationJournals(path.join(dir, 'backups', 'workflow-ledger'))
async function fixture(dir) {
  const workspace = await openProjectWorkspaceStore(dir)
  await workspace.createWorkspace({ id: projectId, name: 'Stock' })
  const commands = await openProjectWorkspaceCommandService(dir)
  await commands.createGoal({ id: goalId, projectId, title: 'Original', objective: 'Inventory', status: 'verifying' })
  await commands.createWorkItem({ id: workItemId, projectId, goalId, title: 'Movements', status: 'verifying' })
  return { workspace, commands, db: taskSnapshotsDbFile(dir) }
}
async function review() {
  const { workspace, commands, db } = await fixture(profile)
  const run = { schemaVersion: 1, id: 'run:stock', sessionId: meta.id, taskId: meta.childTaskId,
    status: 'executing', revision: 1, attempt: 1, recoveryCount: 0, createdAt: 1, updatedAt: 2,
    steps: [], toolExecutions: [], effects: [] }
  await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created', now: 2 }), profile)
  await commands.updateWorkItem(workItemId, { runRefs: [run.id] }, { expectedRevision: 1 })
  fs.mkdirSync(meta.cwd)
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=' + path.join(root, 'none'), ...args],
    { cwd: meta.cwd, encoding: 'utf8', windowsHide: true }).trim()
  const name = 'movement.js', file = path.join(meta.cwd, name)
  const before = 'return qty\n' + '// stable\n'.repeat(12) + '// user A\n'
  const model = before.replace('qty', '-qty')
  git('init', '--quiet', '-b', 'main')
  fs.writeFileSync(file, before)
  git('add', '--', name)
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid.test', 'commit', '--quiet', '-m', 'Inventory')
  fs.writeFileSync(file, model)
  await registerCanonicalProducedArtifact({
    lifecycle: { id: 'artifact:movement', projectId, goalId, workItemId, runId: run.id, lineageId: 'line:movement',
      kind: 'report', title: name, version: 1, provenance: 'explicit', mediaType: 'text/plain', retention: { mode: 'retain' },
      metadata: { producer: 'review-fixture' }, content: { storageKind: 'source_ref', sourceRef: file } },
    evidence: { id: 'evidence:movement', kind: 'delivery_check', title: name, summary: 'Original bytes verified', verifier: 'fixture' },
    acceptance: { id: 'acceptance:movement', criterionId: 'criterion:movement', criterion: 'Original bytes match',
      status: 'passed', verifier: 'fixture' }, attachToStage: false
  }, profile)
  const boundary = createProjectWorkspaceCanonicalWriteBoundary(profile)
  const evidence = await listWorkflowEvidence({ projectId }, profile)
  assert(evidence.some(e => e.evidenceId === 'evidence:movement'))
  const preview = () => {
    const file = getWorkspaceDiff(meta.cwd, meta.id).files.find(f => f.newPath === name)
    assert(file.reviewDigest && file.hunks.length)
    return { patch: file.hunks[0].patch, digest: file.reviewDigest }
  }
  const never = () => { assert.fail('Rejected preview entered operation gateway') }
  const request = h => discard(meta.id, name, h.patch, never, profile, h.digest)
  const original = preview(), edited = model.replace('user A', 'user B')
  const count = (await journals(profile)).length
  const source = digest(db), json = digest(projectWorkspaceFile(profile))
  fs.writeFileSync(file, edited)
  assert.match((await request(original)).error, /过期/)
  assert.equal(digest(db), source)
  assert.equal(digest(projectWorkspaceFile(profile)), json)
  assert.equal(fs.readFileSync(file, 'utf8'), edited)
  pass('Stale preview is rejected before registration or a new operation')
  const changed = preview()
  meta.workItemId = 'nonexistent'
  assert.match((await request(changed)).error, /无法核验/)
  meta.workItemId = workItemId
  assert.equal(digest(db), source)
  assert.equal(fs.readFileSync(file, 'utf8'), edited)
  pass('An unverified owner leaves the source, acceptance and Git index alone')
  const initial = await boundary.readiness()
  for (let n = 1; n <= 2; n++) {
    await assert.rejects(commands.updateGoal(goalId, { title: 'Blocked' }, { expectedRevision: 1 }), error =>
      error.code === 'canonical_write_failed' && /artifact bytes are invalid/.test(error.message) &&
      error.details.sourceCommitted === false && error.details.reconciliationRequired === false)
    const checked = await boundary.readiness()
    assert.equal(checked.aborted, initial.aborted + n)
    assert.equal(checked.pendingJournals, 0)
    assert.equal((await journals(profile)).length, count)
    assert.equal(digest(db), source)
    assert.equal(digest(projectWorkspaceFile(profile)), json)
  }
  pass('Two stale canonical writes are audited as aborted without starting a bridge')
  const racing = request(changed)
  const latest = edited.replace('user B', 'user C')
  fs.writeFileSync(file, latest)
  assert.match((await racing).error, /过期/)
  assert.equal(fs.readFileSync(file, 'utf8'), latest)
  const ledger = await listPersistedWorkflowLedger({ projectId, limit: 500 }, profile)
  assert.equal(ledger.acceptances.items.find(a => a.id === 'acceptance:movement').status, 'pending')
  assert.deepEqual(await listWorkflowEvidence({ projectId }, profile), evidence)
  assert.equal((await verifyPersistedWorkflowLedger(profile)).valid, true)
  pass('An edit during observation invalidates the preview and preserves the original evidence')
  const ownership = request(preview())
  meta.goalId = 'other'
  assert.match((await ownership).error, /过期/)
  meta.goalId = goalId
  assert.equal(git('diff', '--cached', '--name-only'), '')
  assert.equal(fs.readFileSync(file, 'utf8'), latest)
  pass('Goal reassignment during review cannot redirect the approved operation')
  const goal = await workspace.getGoal(goalId)
  await commands.updateGoal(goalId, { title: 'Retry' }, { expectedRevision: goal.revision })
  assert.equal((await workspace.getGoal(goalId)).title, 'Retry')
  assert.equal((await boundary.readiness()).pendingJournals, 0)
  assert((await journals(profile)).every(j => ['committed', 'rolled_back'].includes(j.journal.state)))
  pass('Explicit retry succeeds after registration without replaying rejected commands')
}
async function interrupted() {
  const dir = path.join(root, 'bridge')
  const { workspace, db } = await fixture(dir)
  await workspace.updateGoal(goalId, { title: 'Pending' }, { expectedRevision: 1 })
  const desired = await workspace.getState()
  const bytes = digest(db), identity = fs.statSync(db, { bigint: true })
  const before = await journals(dir)
  let calls = 0
  await assert.rejects(commit(desired, projectId, dir, { assertCurrentJsonUnchanged: async () => {
    if (++calls === 2) throw Error('late source fence')
  } }), /late source fence/)
  assert.equal(calls, 2)
  const after = await journals(dir)
  const added = after.filter(next => !before.some(old => old.path === next.path))
  assert.equal(added.length, 1)
  const { journal } = added[0]
  assert.deepEqual(journal.transitions.map(t => t.state), ['prepared', 'backup_verified', 'rollback_pending', 'rolled_back'])
  assert.equal(journal.candidate, undefined)
  assert.equal(digest(journal.backup.path), bytes)
  assert.equal(digest(db), bytes)
  const unchanged = fs.statSync(db, { bigint: true })
  assert.equal(unchanged.ino, identity.ino)
  assert.equal(unchanged.mtimeNs, identity.mtimeNs)
  pass('Failed pre-publication validation retains the backup and only finalizes its own journal')
  assert.equal((await migrate(projectId, dir)).status, 'migrated')
  assert.equal((await migrate(projectId, dir)).status, 'already_current')
  assert.equal((await verifyPersistedWorkflowLedger(dir)).valid, true)
  pass('An interrupted bridge retries successfully and subsequent migration is idempotent')
  await workspace.updateGoal(goalId, { title: 'Install once' }, { expectedRevision: 2 })
  await assert.rejects(migrate(projectId, dir, { faultAt: 'after_migrated_verified' }), /after_migrated_verified/)
  const pending = (await journals(dir)).filter(j => j.journal.state === 'migrated_verified')
  assert.equal(pending.length, 1)
  const intact = fs.readFileSync(db), journalDigest = digest(pending[0].path)
  fs.appendFileSync(db, 'simulated interrupted writer')
  const drifted = digest(db), prior = (await journals(dir)).length
  await assert.rejects(migrate(projectId, dir), { code: 'MIGRATION_JOURNAL_CONFLICT' })
  assert.equal((await journals(dir)).length, prior)
  assert.equal(digest(pending[0].path), journalDigest)
  assert.equal(digest(db), drifted)
  pass('A changed target with a verified candidate blocks a second migration without rewriting either')
  fs.writeFileSync(db, intact)
  assert.equal((await migrate(projectId, dir)).migrationId, pending[0].journal.migrationId)
  assert.equal((await migrate(projectId, dir)).status, 'already_current')
  assert.equal((await verifyPersistedWorkflowLedger(dir)).valid, true)
  pass('Restoring the fixture source resumes the original verified candidate once')
}
async function main() {
  await review()
  await interrupted()
  if (process.argv[2]) {
    const source = ['ipc/renderer-mutation-handlers', 'project-workspace/canonical-write', 'project-workspace/ledger-migration',
      'task/workflow-ledger-migration', 'task/workflow-ledger-migration-types'].map(f => 'src/main/' + f + '.ts')
    const fingerprints = Object.fromEntries(source.map(f => [f, digest(path.join(__dirname, '..', f))]))
    fs.writeFileSync(process.argv[2], JSON.stringify({ createdAt: new Date().toISOString(), passed: cases.length, cases,
      fingerprints, script: digest(__filename), scope: 'Isolated Git and SQLite. Stub session lookup. No model or network.' }, null, 2) + '\n', { flag: 'wx' })
  }
  console.log('PASS', cases.length)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
