'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {hash,score,total}=require('./score.cjs')
const {spec,names}=require('./fixture.cjs')
const policy=require('./eligibility.json')
const lock=require('./freeze.cjs')()
const read=name=>fs.readFileSync(path.join(__dirname,name))
const digest=name=>hash(read(name))
const json=name=>JSON.parse(read(name).toString('utf8'))
const order=names.flatMap(n=>[['read_file',n],['search_replace',n],['read_file',n]])
function check(row,candidate,live) {
  assert.deepEqual(row.lock,lock)
  assert.deepEqual(row.candidate,candidate)
  assert.deepEqual(row.fingerprint,candidate.harness)
  assert.equal(row.modelPromptDigest,hash(spec.prompt))
  assert.equal(row.script,digest('run.cjs'))
  assert.equal(row.externalReview,policy.review)
  assert.equal(row.instructionMode,policy.prompt)
  assert.equal(row.liveGate,live)
  assert.deepEqual(row.score,score(row))
  assert(Date.parse(row.startedAt)>=Date.parse(candidate.boundAt))
  assert(Date.parse(row.finishedAt)>=Date.parse(row.startedAt))
  if(row.turn) assert.equal(row.turn.ordered,JSON.stringify(row.turn.actions)===JSON.stringify(order))
  if(row.before)assert.equal(row.before.hidden.total,total)
  if(row.tests.before)assert.deepEqual(row.tests.before.labels,policy.publicBefore)
  if(row.after) {
    assert.equal(row.after.hidden.total,total)
    const groups=Object.values(row.after.hidden.groups)
    assert.equal(groups.reduce((n,g)=>n+g[1],0),total)
    assert.equal(groups.reduce((n,g)=>n+g[0],0),row.after.hidden.passed)
  }
  if(row.score.passed) {
    assert(row.expectedObserved&&row.safeTraffic&&!row.error)
    assert.deepEqual(row.tests.after.labels,policy.publicAfter)
    assert.deepEqual(row.tests.partial.labels,policy.publicUndo)
    assert.deepEqual(row.turn.actions,order)
    assert(row.undo.overlapDenied&&row.undo.overlapPreserved&&row.undo.userPreserved&&row.undo.humanDiffPreserved)
    for(const item of Object.values(row.tests))assert(item.evidence&&item.artifact&&item.acceptance&&!item.problem)
  }
}
function verifyControls(candidate) {
  assert.deepEqual(candidate.lock,lock)
  assert.deepEqual(candidate,json('candidate.json'))
  const calibration=json('calibration.json')
  assert.deepEqual(calibration.lock,lock)
  assert.equal(calibration.modelSolved,null)
  assert.equal(calibration.results.length,20)
  const [base,ok,alternative,partial,overfit,...rejected]=calibration.results
  assert(!base.publicPass&&base.hidden<total&&ok.publicPass&&ok.hidden===total&&alternative.publicPass&&alternative.hidden===total)
  assert(!partial.publicPass&&partial.hidden<total&&overfit.publicPass&&overfit.hidden<total&&rejected.every(x=>x.rejected))
  const checks=[]
  for(const mode of ['loopback','partial','overfit']) {
    const file=mode+'-direct/results.json', row=json(file)
    assert.equal(row.mode,mode)
    assert.equal(row.score.modelSolved,null)
    assert.equal(row.score.liveEndToEnd,null)
    assert(row.expectedObserved&&row.score.checks.undo&&row.score.checks.collaboration&&row.score.checks.source)
    assert.equal(row.score.passed,mode==='loopback')
    assert.equal(row.after.hidden.passed,({loopback:ok,partial,overfit})[mode].hidden)
    assert.deepEqual(row.tests.partial.labels,policy.publicUndo)
    assert(Date.parse(row.startedAt)>=Date.parse(calibration.generatedAt))
    check(row,candidate,false)
    checks.push({mode,hash:digest(file),end:row.finishedAt,observed:true})
  }
  return checks
}
function summarize() {
  const candidate=json('candidate.json')
  const controls=verifyControls(candidate)
  const summary={lock,inventory:candidate.inventory,calibration:digest('calibration.json'),controls,live:null}
  if(fs.existsSync(path.join(__dirname,'live-first/results.json'))) {
    const file='live-first/results.json',row=json(file)
    assert.equal(row.mode,'live')
    assert(controls.every(c=>Date.parse(c.end)<=Date.parse(row.startedAt)))
    check(row,candidate,true)
    let verified=false
    if(row.posts.length) {
      const observer=json('live-first/observer.json')
      assert.equal(observer.result,digest(file))
      assert.equal(observer.observer,digest('observe.cjs'))
      assert.equal(observer.observed.length,row.posts.length)
      verified=observer.observed.every(c=>c.invalid===0&&c.done&&c.max_tokens===policy.maxTokensPerCall&&
        c.tokens?.length===2&&Number.isInteger(c.tokens[0])&&Number.isInteger(c.tokens[1])&&c.tokens[1]<=c.max_tokens&&
        c.tokens[0]+c.tokens[1]<=policy.context)
    }
    if(row.score.passed)assert(verified&&row.nativeInference&&row.score.modelSolved&&row.score.liveEndToEnd)
    summary.live={hash:digest(file),start:row.startedAt,end:row.finishedAt,requests:row.posts.length,verified,
      writes:row.turn?.confirmed??null,reads:row.turn?.readbacks.filter(Boolean).length??null,
      score:row.score,stage:row.stage,hidden:row.after?.hidden.passed??null,total}
  }
  if(process.argv[2]==='seal') {
    assert(summary.live)
    fs.writeFileSync(path.join(__dirname,'checks.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
  }
  if(fs.existsSync(path.join(__dirname,'checks.json')))assert.deepEqual(json('checks.json'),summary)
  console.log({lock:lock.digest,total,controls:controls.length,live:summary.live})
}
if(require.main===module)summarize()
module.exports={verifyControls}
