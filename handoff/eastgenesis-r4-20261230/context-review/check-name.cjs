'use strict'
// Offline recheck. Name hints and scores are independent, no model launched.
const fs = require('node:fs'), path=require('node:path'),assert=require('node:assert/strict')
const sha = b => require('node:crypto').createHash('sha256').update(b).digest('hex')
const file=name=>fs.readFileSync(path.join(__dirname,name))
const read=name=>JSON.parse(file(name))
const prop=read('r403-proposal/verification.json')
const dir='cp403q1/'
const {rows,job,checkedJob}=read(dir+'name-review.json')
const m=read(dir+'manifest-extract.json'),a=read(dir+'strict-audit.json')
assert.equal(m.inputGroupDigest,prop.input)
assert.equal(m.outputGroupDigest,prop.output)
assert.equal(a.input,prop.input)
assert.equal(a.output,prop.output)
for (const [name,digest] of Object.entries(prop.after))assert.equal(m.files[name],digest)
assert.equal(job.probeSha256,sha(file('r403-proposal/capture-model-name.cjs')))
assert.equal(checkedJob.jobs,1)
assert.equal(job.id,'long-all')
assert.equal(rows.length,a.posts)
assert.ok(a.rawComplete&&a.rawCaptured)
const cases=read('a02/cases.json')
for(const score of a.rows){
  const key=score.key,data=read(dir+key+'/result.json')
  const seen=rows.filter(r=>r.key===key)
  assert.equal(seen.length,score.posts)
  for(const post of data.posts){
    const marks=seen.filter(r=>r.n===post.n)
    assert.equal(marks.length,1)
    const row=marks[0],o=row.scope
    assert.equal(row.stage,post.stage)
    assert.equal(row.stream,!post.summary)
    assert.ok(!o.prior&&!o.invalid)
    assert.equal(o.count,Number(row.stream&&row.stage==='turn-3'&&['harbor','depot'].includes(key)))
    if (post.summary)assert.equal(row.reply,score.rawAudit.summaries.find(s=>s.n===post.n).textSha256)
    else if(row.stage==='turn-3')assert.equal(row.reply,score.rawAudit.answerSha256)
    if(o.count) {
      const text=cases[key].amendment.slice(o.start,o.end)
      assert.equal(sha(text),o.literalDigest)
      assert.equal(text,cases[key].expected.output)
      assert.ok(o.role==='user'&&o.task&&o.exact&&o.field&&o.revision)
      const actual=JSON.parse(data.turns[3].answer).output
      assert.equal(actual,text)
      assert.ok(!score.rawAudit.changed.includes('output'))
    }
  }
}
console.log(JSON.stringify({check:'consistent',modelFields:a.modelFields,applicationFields:a.applicationFields,nameReferences:rows.filter(r=>r.scope.count).map(r=>r.key),turns:a.posts}))
