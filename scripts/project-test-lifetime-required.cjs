'use strict'
// Exercises the main-process lifetime shared by the two renderers. The IPC
// integration in project-test-authority-required also verifies real children.
const assert = require('node:assert/strict')
const {
  beginProjectTest, projectTestActivity, cancelPendingProjectTest,
  cancelDependentProjectTests, cancelAllPendingProjectTests
} = require('../src/main/task/project-test-lifetime.ts')

const seen = []
const start = (id, parent) => beginProjectTest(id, 'same-command',
  { owners: [id, parent], fingerprint: 'not-a-permit' }, () => seen.push(id))
const a = start('a','parent')
const b = start('b','parent')
const c = start('c','other')
assert.throws(() => start('a','other'), /already running/)
assert.equal(cancelPendingProjectTest('a', b.requestId), false)
assert.equal(cancelPendingProjectTest('a', a.requestId), true)
assert.equal(cancelPendingProjectTest('a', a.requestId), false)
assert.equal(projectTestActivity('a').phase, 'stopping')
assert.equal(a.finalize(),false)
a.release()
assert.equal(projectTestActivity('a'), null)
const next = start('a','parent')
assert.notEqual(next.requestId,a.requestId)
a.release()
assert.equal(projectTestActivity('a').requestId,next.requestId)
assert.equal(cancelPendingProjectTest('a',a.requestId),false)
assert.equal(next.finalize(),true)
assert.equal(next.finalize(),false)
assert.equal(projectTestActivity('a').phase,'finalizing')
assert.equal(cancelPendingProjectTest('a',next.requestId),false)
assert.equal(cancelPendingProjectTest('a'),false)
assert.equal(next.signal.aborted,false)
cancelDependentProjectTests('parent')
assert(next.signal.aborted && b.signal.aborted && !c.signal.aborted)
assert.deepEqual(seen,['a','b','a'])
cancelAllPendingProjectTests()
assert(c.signal.aborted)
assert.deepEqual(seen,['a','b','a','c'])
for (const test of [b,c,next]) test.release()
for (const id of ['a','b','c']) assert.equal(projectTestActivity(id),null)
console.log('PASS concurrent sessions, owned cancellation, queued work, reused command, finalization, inherited revocation, shutdown')
