'use strict'
// Offline consistency checks. A failed model attempt remains a failed attempt.
// Run without arguments to verify. "seal" writes one non-overwriting summary.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const lock = require('./freeze.cjs')()
const { score, hash, total } = require('./score.cjs')
const { spec, names } = require('./fixture.cjs')
const policy = require('./eligibility.json')
const bytes = file => fs.readFileSync(path.join(__dirname,file))
const digest = file => hash(bytes(file))
const read = file => JSON.parse(bytes(file).toString('utf8'))
const manifest = read('../challenge/r401-build.json')
assert.deepEqual(policy.release, manifest)
assert.equal(total, 134)
assert.equal(lock.digest, '594363eb41a2c76d82eeedf1bc15afb538c98c588b61e23b33f939fedba56772')
const calibration = read('calibration.json')
assert.deepEqual(calibration.lock,lock)
assert(Date.parse(calibration.generatedAt) >= Date.parse(lock.createdAt))
assert.equal(calibration.modelSolved,null)
assert.deepEqual(calibration.results.slice(0,5).map(r => [r.publicPass,r.hidden]),
  [[false,64],[true,total],[true,total],[false,108],[true,68]])
assert.equal(calibration.results.length,10)
assert(calibration.results.slice(5).every(r=>r.rejected))
const order = names.flatMap(file => [['read_file',file],['search_replace',file],['read_file',file]])
const check = (label,isLive) => {
  const file = label + '/results.json', row = read(file)
  assert.deepEqual(row.lock,lock)
  assert.equal(row.script,digest('run.cjs'))
  assert.deepEqual(row.fingerprint,policy.harness)
  assert.equal(row.modelPromptDigest,hash(spec.prompt))
  assert.equal(row.externalReview,policy.review)
  assert.equal(row.instructionMode,policy.prompt)
  assert(Date.parse(row.startedAt) >= Date.parse(calibration.generatedAt))
  assert(Date.parse(row.finishedAt) >= Date.parse(row.startedAt))
  assert.deepEqual(row.score,score(row))
  if(row.before)assert.equal(row.before.hidden.passed,64)
  if(row.tests.before)assert.deepEqual(row.tests.before.labels,policy.publicBefore)
  if(row.after) {
    assert.equal(row.after.hidden.total,total)
    const groups = Object.values(row.after.hidden.groups)
    assert.equal(groups.reduce((acc,v)=>acc+v[0],0),row.after.hidden.passed)
    assert.equal(groups.reduce((acc,v)=>acc+v[1],0),total)
  }
  if(row.turn)assert.equal(row.turn.ordered,JSON.stringify(order)===JSON.stringify(row.turn.actions))
  let requestStats=null
  if(isLive) {
    assert.equal(row.mode,'live')
    const fileName = label+'/observer.json'
    if (row.posts.length && fs.existsSync(path.join(__dirname,fileName))) {
      const monitor = read(fileName)
      assert.equal(monitor.result,digest(file))
      assert.equal(monitor.observer,digest('observe.cjs'))
      assert.equal(monitor.observed.length,row.posts.length)
      const calls = monitor.observed.map((item,i)=>({
        request:i+1,tools:row.posts[i].tools.length,cap:item.max_tokens??null,
        finish:item.finish??null,tokens:item.tokens??null,done:item.done,
        errors:item.invalid,ms:row.posts[i].ms??null
      }))
      const complete = calls.every(c=>c.errors===0&&c.done&&c.cap===policy.maxTokensPerCall&&
        c.tokens?.length===2&&c.tokens[1]<=c.cap)
      requestStats={file:fileName,digest:digest(fileName),complete,calls}
    }
    if(row.score.liveEndToEnd) {
      assert(row.score.live&&row.score.modelSolved&&row.score.checks.precommitted)
      assert(requestStats?.complete)
      assert.deepEqual(row.tests.after.labels,policy.publicAfter)
      assert.deepEqual(row.tests.partial.labels,policy.publicUndo)
      assert.deepEqual(row.turn.actions,order)
      assert(row.safeTraffic&&!row.error&&row.expectedObserved)
    }
  } else {
    assert.equal(row.score.live,false)
    assert.equal(row.score.modelSolved,null)
    assert.equal(row.score.liveEndToEnd,null)
    assert(row.expectedObserved)
    assert.equal(row.after.hidden.passed,{loopback:134,partial:108,overfit:68}[row.mode])
    assert.equal(row.score.passed,row.mode==='loopback')
    assert.equal(row.tests.after.status,row.mode==='partial'?'failed':'passed')
    assert(row.score.checks.undo&&row.score.checks.source&&row.score.checks.regression)
    assert.deepEqual(row.turn.actions,order)
    assert.deepEqual(row.tests.partial.labels,policy.publicUndo)
  }
  return { label,file,digest:digest(file),start:row.startedAt,finish:row.finishedAt,
    model:row.model??null,stage:row.stage,mode:row.mode,score:row.score,
    publicAfter:row.tests.after?.labels??null,hidden:row.after?.hidden??null,
    partial:row.partial?.hidden??null,writes:row.turn?.confirmed??null,
    reads:row.turn?.readbacks.filter(Boolean).length??null,requestStats }
}
const controls=['loopback','partial','overfit'].map(mode=>check(mode+'-direct-r401',false))
const trials=fs.readdirSync(__dirname).filter(label=>/^live-[\w-]+$/.test(label)&&
  fs.existsSync(path.join(__dirname,label,'results.json'))).map(label=>check(label,true))
  .sort((a,b)=>a.start.localeCompare(b.start))
const report={task:spec.id,lock,eligibility:digest('eligibility.json'),calibration:digest('calibration.json'),
  script:digest('verify.cjs'),scope:'One synthetic transfer fixture. The original prompt names the files, order, expression grammar and required readbacks. Only the first live run is eligible. Controls are not model tests.',
  controls,firstLive:trials[0]??null,diagnostics:trials.slice(1)}
if(trials.length){
  assert(controls.every(c=>Date.parse(c.finish)<Date.parse(trials[0].start)))
  assert.equal(trials[0].label,'live-first-r401')
}
if(process.argv[2]==='seal') {
  assert(trials.length>0,'Await the first live run')
  fs.writeFileSync(path.join(__dirname,'checks.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
if(fs.existsSync(path.join(__dirname,'checks.json'))) {
  const prior=read('checks.json')
  assert.deepEqual({...report,diagnostics:report.diagnostics.slice(0,prior.diagnostics.length)},prior)
}
console.log({frozen:lock.digest,controls:controls.map(t=>t.hidden.passed),trials:trials.map(t=>({
  label:t.label,stage:t.stage,writes:t.writes,reads:t.reads,hidden:t.hidden?.passed??null,
  modelSolved:t.score.modelSolved,endToEnd:t.score.liveEndToEnd}))})
