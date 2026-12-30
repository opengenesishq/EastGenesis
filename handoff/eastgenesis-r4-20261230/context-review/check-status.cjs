'use strict'
// Offline only. Cross-check archived reply hashes, exact field deltas,
// provenance positions, local formatting and the original failures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const { spawnSync }=require('node:child_process')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const file=name=>fs.readFileSync(path.join(__dirname,name))
const read=name=>JSON.parse(file(name).toString().replace(/^\uFEFF/,''))
const expected=read('a02/cases.json')
const summary={}
const results={
  r401:{raw:24,app:26,groups:3,markers:[6,6,2],deltas:2,errors:['museum']},
  cp402q1:{raw:24,app:28,groups:4,markers:[7,5,2],deltas:4,errors:[]},
  r402:{raw:25,app:27,groups:3,markers:[6,7,2],deltas:2,errors:['harbor']},
  cp403q1:{raw:24,app:28,groups:4,markers:[6,6,1],deltas:4,errors:[]}
}
for(const [id,score] of Object.entries(results)){
  const dir=path.join(__dirname,id)
  const stored=read(id+'/strict-audit.json')
  const result=spawnSync(process.execPath,[path.join(__dirname,'audit-candidate.cjs'),dir,
    path.join(dir,'manifest-extract.json')],{encoding:'utf8'})
  assert.equal(result.status,score.groups===4?0:1)
  const {rawCaptured,rawComplete,modelFields,modelAcks,contracts,rows,...scores}=stored
  const clean=r=>{const {rawCaptured,rawComplete,modelFields,modelAcks,contracts,rows,...scores}=r
    return {...scores,rows:rows.map(({rawAudit,...row})=>row)}}
  assert.deepEqual(clean(JSON.parse(result.stdout)),clean(stored))
  assert.ok(rawCaptured&&rawComplete)
  assert.deepEqual([modelFields,modelAcks,contracts],[score.raw,12,16])
  assert.deepEqual(rows.filter(row=>!row.passed).map(row=>row.key),score.errors)
  assert.deepEqual([scores.applicationFields,scores.passed,scores.localQuestions,scores.posts,scores.summaryRequests],
    [score.app,score.groups,4,25,9])
  const deltas=read(id+'/field-diffs.json')
  assert.equal(deltas.length,score.deltas)
  const markers={'数量':0,'范围':0,'日期':0}
  let count=0
  for(const row of rows) {
    const r=read(id+'/'+row.key+'/result.json')
    assert.ok(row.rawAudit.complete&&row.clean&&row.local&&row.restoration&&row.unchanged)
    assert.equal(row.rawAudit.validContracts,4)
    assert.equal(row.rawAudit.observedAcks,3)
    assert.equal(row.rawAudit.captured,row.posts)
    const raw=r.turns[3].answer
    assert.equal(row.rawAudit.applicationSha256,sha(raw))
    const original=JSON.parse(raw)
    const diffs=deltas.filter(d=>d.key===row.key)
    assert.deepEqual(row.rawAudit.changed,diffs.map(d=>d.field))
    for(const d of diffs) {
      assert.equal(original[d.field],d.applied)
      original[d.field]=d.observed
    }
    assert.equal(sha(diffs.length?JSON.stringify(original,null,2):raw),row.rawAudit.answerSha256)
    for(const fault of row.rawAudit.model.wrong)assert.equal(sha(JSON.stringify(original[fault.field])),fault.observedDigest)
    count+=Object.entries(expected[row.key].expected).filter(([k,v])=>v===original[k]).length
    for(const p of row.packs)for(const k of Object.keys(markers))markers[k]+=p.markers[k]
    if(id==='r402') {
      assert.ok(row.harnessPassed&&row.statusVerified)
      assert.equal(row.localStatusCorrections,0)
      assert.equal(row.localIdFormatting,Number(row.key==='depot'))
      if(row.key==='harbor') {
        assert.equal(original.output,'内部清册核对记录')
        assert.equal(expected.harbor.expected.output,'内部清册')
        assert.deepEqual(row.application.wrong.map(v=>[v.field,v.containsExpected]),[['output',true]])
      }
    }
    if((id==='cp402q1'||id==='cp403q1')&&row.key==='museum') {
      assert.deepEqual(row.correction.positions,[3,4])
      assert.equal(row.correction.seq,19)
      assert.equal(row.localStatusCorrections,1)
      assert.equal(row.localIdFormatting,0)
      for(const d of diffs)assert.equal(sha(JSON.stringify(d.observed)),row.correction.priorDigests[d.field])
      assert.ok(row.statusVerified)
    }
  }
  assert.equal(count,modelFields)
  assert.deepEqual(Object.values(markers),score.markers)
  summary[id]={modelFields,applicationFields:scores.applicationFields,passed:scores.passed,markers}
}
const blind=read('r402/blind-results.json')
const fixed=read('r402/blind-cases.json')
assert.equal(blind.input,read('r402/strict-audit.json').input)
assert.equal(blind.output,read('r402/strict-audit.json').output)
assert.equal(blind.source,read('r402/manifest-extract.json').files['src/main/agent/context-id-status.ts'])
assert.equal(blind.casesSha256,sha(file('r402/blind-cases.json')))
assert.equal(blind.harnessSha256,sha(file('check-blind.cjs')))
assert.deepEqual(blind.correct,{total:8,passed:8})
assert.deepEqual(blind.abstain,{total:24,passed:24})
assert.deepEqual(blind.rows.map(r=>r.id),fixed.cases.map(c=>c.id))
assert.ok(blind.rows.every((r,i)=>r.pass&&r.preserved&&r.swapped===(fixed.cases[i].expected!==null)&&
  r.detail===(r.swapped?true:null)))
const seven=read('r401/gpu-check.json')
assert.equal(seven.input,read('r401/strict-audit.json').input)
const rows=seven.suites.flatMap(s=>s.rows)
assert.deepEqual(rows.filter(r=>!r.pass).map(r=>r.key),['museum','brief'])
assert.equal(rows.length,41)
assert.equal(rows.reduce((n,r)=>n+r.requests,0),165)
assert.equal(seven.passed,39)
const gpu402=read('r402/gpu-check.json')
assert.equal(gpu402.input,read('r402/strict-audit.json').input)
assert.equal(gpu402.output,read('r402/strict-audit.json').output)
assert.ok(gpu402.suites.length===7&&gpu402.suites.every(s=>s.code===0))
assert.deepEqual(gpu402.nonzero,[])
const all402=gpu402.suites.flatMap(s=>s.rows)
assert.deepEqual(all402.filter(r=>!r.pass).map(r=>[r.key,r.stage,r.checks]),[['harbor','passed',['strict score']]])
assert.equal(all402.length,41)
assert.equal(all402.reduce((n,r)=>n+r.requests,0),166)
assert.equal(gpu402.passed,40)
for(const row of gpu402.suites[0].rows)assert.equal(row.recordSha256,sha(file('r402/'+row.key+'/result.json')))
const hint=read('r403-proposal/verification.json')
assert.equal(hint.baseline,gpu402.input)
for(const [name,digest] of Object.entries(hint.files))assert.equal(digest,sha(file('r403-proposal/'+name)))
const unit=read('r403-proposal/name-unit-q1.json')
const wire=read('r403-proposal/objective-name-q1.json')
for(const x of [unit,wire])assert.ok(x.input===hint.input&&x.output===hint.output)
assert.equal(unit.probe,hint.files['objective-name-unit.cjs'])
assert.equal(wire.probe,hint.files['objective-name-probe.cjs'])
assert.equal(unit.rows.length,59)
assert.equal(unit.rows.filter(r=>r.wanted).length,8)
assert.ok(unit.rows.every(r=>r.pass&&r.wanted===r.present))
assert.equal(wire.results.length,4)
for(const test of wire.results) {
  assert.ok(test.pass&&test.rejections===0&&!test.persisted&&test.answers.every(Boolean))
  assert.equal(test.rows.length,3)
  assert.ok(!test.rows[0].hint&&!test.rows[2].hint&&test.rows.every(r=>!r.inSystem&&!r.inHistory))
  const current=test.rows[1]
  assert.ok(current.active&&current.requestExact)
  if(test.id==='compact'||test.id==='harbor'){
    assert.equal(current.hint.literal,test.id==='compact'?'车辆检查表':'内部清册')
    assert.ok(current.sourceMatch)
  } else assert.equal(current.hint,null)
}
const v=read('cp402q1/verification.json')
assert.equal(v.input,read('cp402q1/strict-audit.json').input)
assert.equal(v.output,read('cp402q1/strict-audit.json').output)
assert.equal(v.jobs[0].probeSha256,sha(file('capture-model-status.cjs')))
for(const [path,digest] of Object.entries(v.proposal.files)) assert.equal(sha(file('r402-proposal/'+path)),digest)
assert.equal(Object.keys(v.proposal.unitLogs).length,8)
const before=v.proposal.files['scripts/context-meaning-local-model.cjs']
const readFixture=file('r402-proposal/scripts/context-meaning-local-model.cjs').toString()
assert.equal(sha(readFixture),before)
assert.equal(sha(readFixture.replace(/^ +statusCorrections: events\.filter\(e => e\.event === 'quoted-id-status'\)\.map\(e => e\.detail\),\n/m,'')),
  read('r401/manifest-extract.json').files['scripts/context-meaning-local-model.cjs'])
console.log(JSON.stringify({check:'consistent',summary,archivedR401:{passed:39,total:41,requests:165},
  archivedR402:{passed:40,total:41,requests:166},frozenSupplement:{correct:blind.correct,abstain:blind.abstain},
  nameProposal:{samples:unit.rows.length,loopbacks:wire.results.length}}))
