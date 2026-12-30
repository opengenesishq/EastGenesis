'use strict'
// Read-only offline verification for the archived A04 run.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const sha = x => require('node:crypto').createHash('sha256').update(x).digest('hex')
const dir = path.join(__dirname,'a04')
const read = file => JSON.parse(fs.readFileSync(path.join(dir,file),'utf8').replace(/^\uFEFF/,''))
const report = read('strict-audit.json')
const inputs = read('tests/inputs.json')
const manifest = read('manifest-extract.json')
const cases = read('../a02/cases.json')
assert.equal(inputs.inputGroupDigest,report.input)
assert.equal(inputs.outputGroupDigest,report.output)
assert.equal(inputs.buildExit,0)
assert.equal(inputs.nodeTypecheckExit,0)
assert.deepEqual(inputs.files,{matched:2226,total:2226})
assert.deepEqual(inputs.outputs,{matched:184,total:184})
assert.equal(Object.keys(inputs.tests).length,8)
assert.ok(Object.values(inputs.tests).every(t=>t.exit===0))
for(const [file,hash] of Object.entries(inputs.source)){
  if(manifest.files[file]) assert.equal(manifest.files[file],hash)
}
const electron = read('tests/electron.json')
assert.equal(electron.status,'passed')
assert.ok(electron.readOutput.restored && electron.readOutput.summaryRestored)
assert.equal(electron.requestOutput.checks.length,31)
for(const v of ['original','plain','explicit']){
  const t = read('tests/'+v+'.json')
  assert.equal(t.variant,v)
  assert.ok(t.passed)
  assert.equal(t.scriptSha256,manifest.files['scripts/context-fidelity-loopback-required.cjs'])
  assert.deepEqual(t.exits,[0,0,0,0])
  assert.equal(t.responseReceiptsChecked,10)
  assert.equal(t.requests.length,10)
  const chats = t.requests.filter(q=>q.stream)
  assert.equal(chats.length,6)
  for(const [i,q] of chats.entries()){
    assert.equal(q.currentRole,'user')
    assert.equal(q.active.goalRevision,i?3:2)
    assert.equal(q.active.planVersion,i?2:1)
    assert.equal(q.oldInCurrent,!i)
    assert.deepEqual(q.oldRoles,[i?'assistant':'user'])
    assert.equal(q.lossy.length,i>0&&i<5?1:0)
    for(const line of q.lossy) assert.match(line,/unverifiedHistory.*〔数量待核〕.*〔日期待核〕/)
  }
  const snapshots = ['compression-1','compression-2','restart-1','restart-2'].map(file=>{
    const {digest,...body} = read('tests/'+v+'/'+file+'.json')
    assert.equal(digest,'sha256:'+sha(JSON.stringify(body)))
    const [line,...tail] = body.summary.split('\n')
    assert.match(JSON.parse(line).unverifiedHistory,/〔数量待核〕.*〔日期待核〕/)
    assert.match(tail.join(''),/38,506\.70.*2027 年 3 月 18 日/)
    return digest
  })
  assert.notEqual(snapshots[0],snapshots[1])
  assert.ok(snapshots.slice(2).every(d=>d===snapshots[1]))
}
const offline = JSON.parse(execFileSync(process.execPath,[
  path.join(__dirname,'audit-candidate.cjs'),dir,path.join(dir,'manifest-extract.json')
],{encoding:'utf8'}))
const omitTrace = ({rawCaptured,rawComplete,modelFields,modelAcks,contracts,rows,...rest}) =>
  ({...rest,rows:rows.map(({rawAudit,...row})=>row)})
assert.deepEqual(omitTrace(offline),omitTrace(report))
assert.ok(report.rawCaptured && report.rawComplete)
const diffs = read('field-diffs.json')
assert.equal(diffs.length,2)
let modelFields=0, modelAcks=0, contracts=0, captures=0, restarts=0
const markers={'数量':0,'范围':0,'日期':0}
for(const r of report.rows){
  const result=read(r.key+'/result.json')
  assert.ok(r.passed && r.local && r.unchanged && r.rawAudit.complete)
  const raw=r.rawAudit
  const original=JSON.parse(result.turns[3].answer)
  const changes=diffs.filter(d=>d.key===r.key)
  assert.deepEqual(changes.map(d=>d.field),raw.changed)
  assert.equal(sha(result.turns[3].answer),raw.applicationSha256)
  assert.equal(raw.model.wrong.length,changes.length)
  for(const d of changes) {
    const fault=raw.model.wrong.find(f=>f.field===d.field)
    assert.equal(fault.observedDigest,sha(JSON.stringify(d.observed)))
    assert.equal(original[d.field],d.applied)
    assert.equal(fault.expected,d.applied)
    assert.equal(d.observed.split(' ').at(-1),d.applied)
    original[d.field]=d.observed
  }
  // The fourth reply was byte-identical in three cases. In the fourth,
  // reinsert the two archived labels and compare the observed stream digest.
  assert.equal(sha(changes.length?JSON.stringify(original,null,2):result.turns[3].answer),raw.answerSha256)
  const exact=Object.entries(cases[r.key].expected).filter(([k,v])=>original[k]===v).length
  assert.equal(raw.model.exact,exact)
  modelFields+=exact
  modelAcks+=raw.observedAcks
  contracts+=raw.validContracts
  captures+=raw.captured
  restarts+=result.restarts.filter(Boolean).length
  for(const p of r.packs) for(const k in markers) markers[k]+=p.markers[k]
}
assert.deepEqual([modelFields,modelAcks,contracts,captures],[report.modelFields,report.modelAcks,report.contracts,report.posts])
assert.deepEqual([modelFields,modelAcks,contracts,captures,restarts],[26,12,16,25,8])
assert.deepEqual([report.applicationFields,report.exactAcks,report.summaryRequests,report.localQuestions],[28,12,9,4])
assert.deepEqual(markers,{'数量':4,'范围':5,'日期':1})
console.log(JSON.stringify({status:'passed',loopbackReceipts:30,loopbackPacks:12,electronChecks:31,modelFields,
  applicationFields:report.applicationFields,modelAcks,contracts,captures,restarts,markers,
  note:'Reply hashes verified from saved fields and two deltas. Contract and ack observations are archived statistics.'}))
