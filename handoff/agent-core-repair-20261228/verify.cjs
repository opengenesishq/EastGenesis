'use strict'
// Checks only recorded evidence and source identity. Does not start the product.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '../..')
const sha = data => createHash('sha256').update(data).digest('hex')
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/^\uFEFF/, '')
const json = name => JSON.parse(read(name))
const integrated = file => json('integrated/' + file + '.json')
const manifest = integrated('manifest')
const rows = json('backlog.json')
assert.equal(rows.length, 43)
assert.equal(new Set(rows.map(row => row.编号)).size, 43)
for (const row of rows) assert.ok(fs.existsSync(path.join(__dirname, row.证据)), row.编号)
assert.equal(rows.filter(row => row.当前状态 === '专项通过').length, 17)
const actual = {}
function collect(name) {
  const file = path.join(root, name)
  if (fs.statSync(file).isDirectory()) {
    for (const child of fs.readdirSync(file).sort()) collect(name + '/' + child)
  } else {
    actual[name] = sha(fs.readFileSync(file))
    assert.equal(actual[name], manifest.files[name], 'Input changed since the review: ' + name)
  }
}
for (const name of new Set(Object.keys(manifest.files).map(s => s.split('/')[0]))) collect(name)
assert.equal(sha(JSON.stringify(actual)), manifest.inputRootSha256)
for (const hash of manifest.matchedHashes) assert.equal(hash, manifest.inputRootSha256)
const dual = json('sesfix/checkpoint/dual-window/run.json')
assert.equal(dual.after.hashes['out/main/index.js'], manifest.output['out/main/index.js'])
assert.equal(dual.after.rounds.length, 4)
for (const round of dual.after.rounds) {
  assert.ok(round.passed && round.stale.preserved && !round.stale.applied)
  assert.equal(round.stale.status, 'idle')
  assert.equal(round.stale.posts, 2)
  assert.equal(round.decisions.filter(v => v.applied).length, 1)
  assert.equal(round.after.restores, 1)
  assert.equal(round.after.posts, round.action === 'restore' ? 2 : 3)
}
for (const [name, hash] of Object.entries(dual.after.hashes)) {
  if (name.startsWith('src/')) assert.equal(hash, actual[name], name)
}
const checks = integrated('runs')
for (const rec of checks) {
  assert.equal(rec.code, 0, rec.command)
  assert.equal(rec.signal, null)
  if (rec.groups) assert.deepEqual(rec.invoked, rec.groups)
}
assert.equal(checks.filter(t => t.set === '原审查').length, 31)
assert.equal(checks.filter(t => t.details?.includes('312 checks')).length, 9)
assert.equal(checks.find(t => t.set === '默认回归').groups.length, 67)
assert.equal(checks.find(t => t.set === '专项回归').groups.length, 19)
assert.equal(integrated('baseline').status, 'passed')
for (const probe of ['restart-probe', 'strict-restart']) {
  const cases = integrated(probe).cases
  assert.equal(cases.length, 3)
  for (const item of cases) {
    const {before,after} = item
    assert.ok(before.packWritten && after.requestHasSummary && after.requestHasOriginalEarlyGoal && after.requestHasNextQuestion)
    if (probe === 'strict-restart') {
      assert.ok(before.summaryInputEarly && before.summaryInputTail && before.segments > 1)
      assert.deepEqual(after.counts, [1, 1, 1])
    }
  }
}
for (const [file, count] of Object.entries({'goal-contract':10,'goal-intake':16,'plan-confirmation-ui':11,
  'mission-compile-ui':14,'project-goal-submission':12,'project-goal-preparation':15,'project-goal-start':11})) {
  const result = integrated(file)
  assert.ok(['passed','pass'].includes(result.status))
  assert.equal(result.checks.length, count)
  for (const name of [...(result.localScreenshots || []), ...(result.screenshots || [])]) assert.ok(fs.statSync(path.join(__dirname,'integrated',name)).size > 1000, name)
}
const pack = integrated('context-pack-electron-runtime')
assert.equal(pack.status, 'passed')
assert.equal(pack.requestOutput.checks.length, 18)
for (const [limit, size] of Object.entries(pack.requestOutput.sizes)) assert.ok(size.total <= Number(limit))
for (const name of ['README.md','index.html']) {
  const regex = name.endsWith('.md') ? /\]\(([^)#]+)\)/g : /(?:href|src)="([^"]+)"/g
  for (const [,target] of read(name).matchAll(regex)) {
    if (target === 'integrated/verification.json' && process.argv.includes('--record')) continue
    assert.ok(fs.existsSync(path.resolve(__dirname,target)), target)
  }
}
const report = JSON.stringify({status:'passed', inputs:Object.keys(actual).length,
  recordedBuildFiles:Object.keys(manifest.output).length, main:manifest.output['out/main/index.js'],
  runs:checks.length, backlog:rows.length, strictRestarts:3, dualWindow:dual.after.rounds.length,
  note:'Evidence integrity check only. No application or provider invoked.'},null,2)
if (process.argv.includes('--record')) fs.writeFileSync(path.join(__dirname,'integrated/verification.json'), report + '\n')
console.log(report)
