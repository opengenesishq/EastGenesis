// node --import tsx test-results/home-local-20261229/dispatch/proof.cjs
// Add a read-only assertion to the source fixture, leaving the frozen tree unchanged.
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { createRequire } = require('node:module')
const assert = require('node:assert/strict')
const entry = resolve('scripts/local-plan-dispatch-required.cjs')
const marker = '  await plans.requireApprovedVersion(id, reviewed)'
const fixture = readFileSync(entry, 'utf8')
assert.equal(fixture.split(marker).length, 2)
const extra = `
  const { readTaskSnapshotDatabase } = require('../src/main/task/task-snapshot.ts')
  const { createSessionTaskRun } = require('../src/main/task/task-run.ts')
  const { readAndVerifyEvents } = require('../src/main/task/workflow-ledger-query.ts')
  const { assertFrozenRunUnstarted } = require('../src/main/task/frozen-routing-evidence.ts')
  await plans.setStrategy(id, 'execute')
  assert.equal(engine.meta.permissionMode, 'acceptEdits')
  const fresh = createSessionTaskRun(engine.meta)
  const restoredTranscript = engine.getTranscript()
  const freshSnapshot = buildTaskSnapshot({ meta: engine.meta, run: fresh, transcript: restoredTranscript,
    lastSeq: restoredTranscript.at(-1).seq, eventCount: restoredTranscript.length, reason: 'important-event' })
  await readTaskSnapshotDatabase(root, db => {
    const ledger = readAndVerifyEvents(db)
    assertFrozenRunUnstarted(db, fresh, [freshSnapshot], 'new-message', ledger)
    assert.throws(() => assertFrozenRunUnstarted(db, fresh, [freshSnapshot], planningObjectiveMessageId(id, objective), ledger))
  })
  assert.equal(await plans.authorizeSend(engine), true)
  await plans.setStrategy(id, 'plan')
  assert.equal(engine.meta.permissionMode, 'default')
  checks.push('fresh execution passes the first Run gate after reapproval, replaying the objective is denied')
`
new Function('require', fixture.replace(marker, marker + '\n' + extra))(createRequire(entry))
