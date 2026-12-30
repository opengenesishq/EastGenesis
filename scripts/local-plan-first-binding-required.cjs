#!/usr/bin/env node
'use strict'
// node --import tsx scripts/local-plan-first-binding-required.cjs
// Redirect Electron paths into an empty profile. Use the actual writer, plan
// store, canonical workflow chain and provider first-binding evidence gate.
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const Module = require('node:module')
const root = mkdtempSync(join(tmpdir(), 'eg-planning-evidence-'))
const load = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { getPath: () => root, getAppPath: () => process.cwd(), isPackaged: false } }
  return load.call(this, name, ...args)
}
globalThis.fetch = async () => { throw Error('Local check cannot contact a provider') }
const { TranscriptWriter } = require('../src/main/transcript.ts')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store.ts')
const { createProjectGoalTask } = require('../src/main/project-workspace/goal-task-service.ts')
const { TaskPlanSessionCoordinator } = require('../src/main/task/task-plan-session-coordinator.ts')
const { createAutomaticTaskPlan } = require('../src/main/task/automatic-task-plan.ts')
const { planningObjectiveMessageId } = require('../src/main/task/planning-objective-message.ts')
const { assertFrozenRunUnstarted } = require('../src/main/task/frozen-routing-evidence.ts')
const { createSessionTaskRun } = require('../src/main/task/task-run.ts')
const snapshotStore = require('../src/main/task/task-snapshot.ts')
const { buildTaskSnapshot, readTaskSnapshotDatabase } = snapshotStore
const { readAndVerifyEvents } = require('../src/main/task/workflow-ledger-query.ts')

async function followUpChecks() {
  // Keep the actual SessionManager cleanup method. Stop its asynchronous
  // snapshot write halfway through, then start another Run in the session.
  const ts = require('typescript')
  const path = require.resolve('../src/main/sessionManager.ts')
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true)
  const owner = source.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'SessionManager')
  const method = 'persistBindAndDeleteActiveTaskSnapshot'
  const member = owner.members.find(node => node.name?.getText(source) === method)
  const barrier = owner.members.find(node => node.name?.getText(source) === 'hasStoppedDag')
  const js = ts.transpileModule('class Subject { ' + member.getText(source) + '\n' + barrier.getText(source) + ' }',
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const deletions = []
  const subject = new Function('deleteTaskSnapshot', js + ';return Subject.prototype')(
    async (_id, _root, run) => deletions.push(run?.id))
  const cleanup = subject[method]
  const id = 'same-session'
  const taskRuns = new Map([[id, { id: 'completed' }]])
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const manager = { taskRuns, writeTaskSnapshot: () => pending, council: { snapshots: () => [] },
    hasStoppedDag: subject.hasStoppedDag, dagSchedulers: new Map(), stoppedDagOwners: new WeakMap(),
    sessions: new Map([[id, { meta: { createdAt: 101 } }]]) }
  const earlier = cleanup.call(manager, id, 'important-event', 4, 'turn-result')
  taskRuns.set(id, { id: 'successor' })
  finish()
  await earlier
  assert.deepEqual(deletions, [], 'An older turn submitted its successor for cleanup')
  await cleanup.call(manager, id, 'important-event', 8, 'turn-result')
  assert.deepEqual(deletions, ['successor'], 'A matching cleanup must still work')

  const graph = { parentSessionId: id, isStopped: () => true }
  manager.dagSchedulers.set('retained', graph)
  manager.stoppedDagOwners.set(graph, { parentCreatedAt: 101, parentRunId: 'successor' })
  await cleanup.call(manager, id, 'important-event', 9, 'turn-result')
  assert.deepEqual(deletions, ['successor'], 'A stopped DAG must retain its own parent snapshot')
  taskRuns.set(id, { id: 'next-run' })
  await cleanup.call(manager, id, 'important-event', 10, 'turn-result')
  assert.deepEqual(deletions, ['successor', 'next-run'], 'A stopped DAG must not retain an unrelated newer Run')

  const { verifySequentialRunReplacement } = await import('./lib/task-snapshot-sequential-run-checks.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'eg-sequential-runs-'))
  await verifySequentialRunReplacement(snapshotStore, dir, (id, status) => ({
    id, title: id, status, createdAt: 1, unassigned: true, cwd: dir, model: 'fixture', providerId: 'fixture',
    permissionMode: 'default', taskStrategy: 'view', engine: 'openai', costUsd: 0, contextTokens: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
  }), assert.equal)
  return { delayedCleanupSkipped: true, matchingCleanupAllowed: true, successorSnapshotRetained: true,
    stoppedDagSnapshotRetained: true, newerRunCleanupAllowed: true }
}

async function main() {
  const project = await (await openProjectWorkspaceStore(root)).createWorkspace({ id: 'plan-check', name: 'Plan check' })
  const text = '核对本地文稿，保留原文。'
  const { goal, workItem } = await createProjectGoalTask({ projectId: project.id, requestId: 'plan-a', objective: text }, root)
  const meta = { id: 'plan-session', workspaceId: project.id, goalId: goal.id, workItemId: workItem.id, businessLineId: 'studio',
    taskStrategy: 'plan', status: 'idle', createdAt: Date.now(), cwd: root, title: 'Plan only', model: 'local', providerId: 'local',
    permissionMode: 'default', engine: 'openai', costUsd: 0, contextTokens: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } }
  const plans = new TaskPlanSessionCoordinator(id => id === meta.id ? { meta } : undefined, () => root)
  const draft = await plans.createGeneratedVersion(meta.id, await createAutomaticTaskPlan(text))
  await plans.approve(meta.id, draft.currentVersion)
  meta.taskStrategy = 'execute'
  const run = createSessionTaskRun(meta)
  const id = planningObjectiveMessageId(meta.id, text)
  const local = { kind: 'user-message', messageId: id, text }
  const snapshot = (...items) => {
    const sdkSessionId = randomUUID()
    const writer = new TranscriptWriter()
    writer.next({ kind: 'init', sdkSessionId })
    for (const event of items) writer.next(event)
    const transcript = writer.readAll()
    return buildTaskSnapshot({ meta: { ...meta, sdkSessionId }, run, transcript, lastSeq: transcript.at(-1).seq,
      eventCount: transcript.length, reason: 'important-event' })
  }
  const checks = []
  await readTaskSnapshotDatabase(root, db => {
    const events = readAndVerifyEvents(db)
    function check(label, allowed, snap, chain = events, nextMessageId = 'start') {
      const invoke = () => assertFrozenRunUnstarted(db, run, [snap], nextMessageId, chain)
      if (allowed) invoke()
      else assert.throws(invoke, error => error.code === 'RUN_ALREADY_STARTED', label)
      checks.push(label)
    }
    const fresh = snapshot(local)
    check('new session without prior conversation', true, snapshot())
    check('local plan objective proven by sealed chat and plan ledger', true, fresh)
    check('missing plan ledger entry', false, fresh, [])
    for (const field of ['projectId', 'goalId', 'workItemId', 'sessionId', 'streamId']) {
      check('different ledger ' + field, false, fresh, events.map(row => ({ ...row, [field]: 'other' })))
    }
    check('ordinary message', false, snapshot({ ...local, messageId: 'ordinary' }))
    check('same id and text with actual send digest', false, snapshot({ ...local, payloadDigest: '1'.repeat(64) }))
    check('same id and text with attachments', false, snapshot({ ...local, attachments: [] }))
    check('wrong id for this objective', false, snapshot({ ...local, messageId: planningObjectiveMessageId('other', text) }))
    check('different objective with valid local-looking id', false,
      snapshot({ ...local, text: '另一个目标', messageId: planningObjectiveMessageId(meta.id, '另一个目标') }))
    check('duplicate objective', false, snapshot(local, local))
    check('preceded by real user message', false, snapshot({ ...local, messageId: 'other' }, local))
    check('assistant reply', false, snapshot(local, { kind: 'assistant-message', blocks: [{ type: 'text', text: 'old' }] }))
    check('failed turn', false, snapshot(local, { kind: 'turn-result', isError: true }))
    check('execution status', false, snapshot(local, { kind: 'status', status: 'running' }))
    check('same message being submitted', false, fresh, events, id)
    check('replay candidate', false, { ...fresh, replayCandidate: { messageId: id } })
    check('started Run', false, { ...fresh, run: { ...run, startedAt: Date.now() } })
    check('missing seal', false, { ...fresh, conversationLedger: undefined })
    check('wrong head', false, { ...fresh, conversationLedger: { ...fresh.conversationLedger, headDigest: 'bad' } })
    const damaged = structuredClone(fresh)
    damaged.transcript.at(-1).digest = 'bad'
    check('corrupt transcript', false, damaged)
  })
  console.log(JSON.stringify({ passed: checks.length, checks, followUp: await followUpChecks() }, null, 2))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
