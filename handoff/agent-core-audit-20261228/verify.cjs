'use strict'
// Verify a 2026-12-28 audit snapshot. Passing means these observations are supported,
// not that the UI or request assembly is fixed. Reproduce against changed code separately.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const assert = require('node:assert/strict')
const dir = __dirname, root = path.resolve(dir, '../..')
const read = f => fs.readFileSync(path.resolve(dir, f), 'utf8').replace(/^\uFEFF/, '')
const json = f => JSON.parse(read(f))
const sources = new Map()
const verifyHash = (file, expected) => {
  const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  assert.equal(actual, expected, file)
}
function checkSources(files, map = k => k) {
  for (const [name, digest] of Object.entries(files)) {
    const file = path.join(root, map(name))
    verifyHash(file, digest)
    sources.set(file, digest)
  }
}
function ui(folder, n) {
  const report = json(folder+'/report.json')
  for (const field of ['errors','warnings','network']) assert.deepEqual(report[field],[])
  assert.equal(report.cases.length,n)
  for(const c of report.cases) {
    assert.deepEqual(c.log.blocked,[])
    assert.deepEqual(c.log.writes,[])
  }
  checkSources(report.sources)
  assert.equal(Object.keys(report.screens).length,6)
  for(const [name,digest] of Object.entries(report.screens)) verifyHash(path.join(dir,folder,name),digest)
  return report
}
const plan = ui('plan/attempt1',12)
const home = plan.cases.filter(c=>c.home)
assert.equal(home.length,6)
for(const c of home) {
  assert.equal(c.initial.configured,c.defaultStrategy)
  assert.equal(c.log.submissions.length,1)
  assert.equal(c.log.submissions[0].taskStrategy,'execute')
}
assert.equal(home.filter(c=>c.initial.configured!==c.log.submissions[0].taskStrategy).length,4)
for (const c of plan.cases.filter(c=>!c.home)) {
  const count = Number(c.comparison), controls = c.navigated.controls
  assert.equal(c.navigated.status,c.approvalStatus)
  assert.equal(controls.plan,count)
  assert.equal(controls[c.approvalStatus==='approved'?'revoke':'approve'],count)
}
const goal = ui('goal/attempt2',3)
for (const c of goal.cases) {
  assert.equal(c.after.goalVersion,2)
  assert.equal(c.after.planVersion,2)
  assert.equal(c.after.planTextMatches,true)
  assert.equal(c.after.approval,'pending')
  assert.equal(c.log.navigation.length,1)
  assert.equal(c.navigated.taskStrategy,'plan')
  assert.equal(c.after.editorCount,0)
  assert.deepEqual(c.after.errors,[])
  for (const k of ['plan','approve','dispatch']) assert.equal(c.navigated.controls[k],Number(c.comparison))
}
const restart = json('restart/result.json')
assert.deepEqual(restart.cases.map(c=>c.name),['packOnly','normalReply','extraTurn'])
checkSources(restart.cases[0].before.sourceHashes,k=>'src/main/'+k+'.ts')
for(const {before,after} of restart.cases) {
  assert(before.packWritten && after.packStillHasSummary)
  for (const k of ['requestHasOriginalEarlyGoal','requestHasSummary']) {
    assert.equal(before.sameProcessControl[k],true)
    assert.equal(after[k],false)
  }
  assert(before.sameProcessControl.requestHasNextQuestion && after.requestHasNextQuestion)
}
const pack = json('compression/result.json')
for(const entry of [pack.noBoundary,pack.summaryFailure,pack.afterCompression]) assert(entry.preparedChatTokens>entry.window)
assert.equal(pack.summaryInput.length,40000)
assert(!pack.summaryInput.tailOfFirstIncluded && !pack.summaryInput.laterInOlderIncluded)
const [preview,capacity,residual]=['results','capacity','residual'].map(f=>json('context/captured/'+f+'.json'))
for(const record of [preview,capacity,residual]) checkSources(record.hashes)
assert.equal(capacity.defaultPressure.usageRatio,0.5)
assert.equal(capacity.pressureWithExplicitWindow.usageRatio,30000/32768)
assert.equal(capacity.defaultPressure.shouldCompress,false)
assert.equal(capacity.pressureWithExplicitWindow.shouldCompress,true)
assert.equal(preview.extraCallsWhileIdle,6)
assert.equal(preview.idle.ms-preview.initial.ms,1266)
assert.equal(preview.afterDraftChange.ms-preview.changedAt,71)
assert.equal(preview.settled.ms-preview.changedAt,259)
assert(preview.afterDraftChange.hasRestrictedDoc&&!preview.afterDraftChange.sendDisabled)
assert(preview.settled.restrictedWarning&&preview.settled.sendDisabled)
assert.equal(preview.requests.length+preview.errors.length+preview.forbidden.length,0)
assert(residual.foundOnDisk && residual.restored && residual.sum===0)
const checks=json('checks.json')
const stats=['primary','adjacent','children','diagnostics'].map(k=>{
  for (const row of checks[k]) assert(read(row.log).trim().length>0)
  return [checks[k].filter(c=>c.code===0).length,checks[k].length]
})
assert.deepEqual(stats,[[15,21],[7,7],[2,3],[3,3]])
const rt=json('diagnostics/electron-readback.json').readOutput
assert(rt.restored&&rt.summaryRestored&&rt.historyLength===13)
const csv=read('backlog.csv').trim().split(/\r?\n/)
assert.equal(csv.length,44)
assert.deepEqual(csv.slice(13),read('../desktop-backlog-20261228/backlog.csv').trim().split(/\r?\n/).slice(1))
assert.equal(read('checks.csv').trim().split(/\r?\n/).length,35)
for(const match of read('README.md').matchAll(/\]\(([^)]+)\)/g)) assert(fs.existsSync(path.resolve(dir,match[1])),match[1])
console.log(JSON.stringify({auditSnapshot:'consistent',sourceFiles:sources.size,screenshots:12,observedStrategyMismatches:4,missingPlanSurfaces:4,missingGoalReviewSurfaces:2,restartSamplesMissingSummary:3,checks:stats,backlog:csv.length-1}))
