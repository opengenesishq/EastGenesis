'use strict'
// Read-only receipts. No credentials, provider access or live build required.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const file=(...name)=>fs.readFileSync(path.join(__dirname,...name))
const read=(...name)=>JSON.parse(file(...name))
const v=read('summary-s3','verification.json')
assert.equal(Object.keys(v.after).length,5)
assert.equal(v.inputCount,2238)
assert.equal(v.artifacts,184)
for(const [name,digest]of Object.entries(v.files))assert.equal(sha(file('summary-s3',name)),digest)
const pack=read('cp403q1','archive','pack-3.json').summary
const first=pack.split('\n')[0],raw=JSON.parse(first).unverifiedHistory
const target='交付要求：需准备公开通知，经聊天确认后方可执行。'
const preserved='〔待核〕：需准备公开通知，经聊天确认后方可执行。'
assert(raw.includes(target))
function verify(tag,unit,loop,meta) {
 assert.equal(unit.probe,v.files['summary-unit.cjs'])
 assert.equal(unit.input,meta.input)
 assert.equal(unit.rows.length,201)
 assert.equal(new Set(unit.rows.map(x=>x.id)).size,201)
 assert.ok(unit.rows.every(x=>x.pass))
 assert.deepEqual(unit.failures,[])
 assert.equal(unit.rows.filter(x=>x.id.startsWith('deny-replacement-')).length,50)
 assert.equal(unit.sizes.length,14)
 assert(unit.sizes.every(([prior,next])=>next>0&&next<=prior))
 assert.equal(unit.tested.before,sha(raw))
 assert.equal(unit.tested.quotes,sha(pack.slice(first.length)))
 assert.equal(unit.tested.projection,sha(raw.replace(target,preserved)))
 assert.deepEqual(unit.exact,{
  sentence:'交付目标：需要整理营销资料，经确认后方可执行。',
  approved:'交付目标：〔旧〕，经确认后方可执行。',
  unknown:'〔待核〕：需要整理营销资料，经确认后方可执行。'
 })
 assert.equal(loop.input,meta.input)
 assert.equal(loop.output,meta.output)
 assert.equal(loop.script,v.files['summary-loop.cjs'])
 assert.deepEqual(loop.results.map(r=>r.changed),[true,false])
 assert.equal(loop.terms[0],unit.exact.sentence)
 assert.equal(loop.terms[1],unit.exact.approved)
 assert.equal(loop.terms[5],'交付要求：需编制汽车检查清单。')
 assert.equal(loop.terms[6],'〔待核〕：需编制汽车检查清单。')
 for(const r of loop.results){
   assert.ok(r.pass&&r.rejected===0)
   assert.deepEqual(r.exits,[0,0])
   assert.deepEqual(r.turns.map(t=>t.slice(1)),Array(4).fill(['idle',true]))
   assert.equal(r.snapshots.length,3)
   assert.ok(r.snapshots.every(p=>p.rawPreserved&&p.quote&&p.current&&p.past))
   assert.equal(r.snapshots[1].summary,r.snapshots[2].summary)
   assert.equal(r.wire.length,8)
   assert.ok(r.wire.every(w=>!w.systemDirective&&!w.currentHasDirective&&w.size+w.replyLimit<=16384))
   const chats=r.wire.filter(w=>w.stream)
   assert.equal(chats.length,4)
   assert.ok(chats.every(w=>w.binding))
   const wanted=[!r.changed,r.changed,true,true,true,!r.changed,r.changed]
   for(const w of chats.slice(1))assert.deepEqual(w.terms,wanted)
   const next=r.wire.filter(w=>!w.stream&&w.turn===2)
   assert.equal(next.length,2)
   assert.deepEqual(loop.terms.map((_,i)=>next.some(w=>w.terms[i])),wanted)
 }
 return {tag,unit:unit.rows.length,declined:50,jsonSizes:14,requests:16,restarts:2}
}
const prior=read('summary-s3','existing-summary.json')
assert.ok(prior.passed&&prior.stage==='complete')
assert.deepEqual([prior.requests,prior.chats,prior.persisted],[10,6,4])
const unit=read('summary-s3','summary-unit-s3.json')
const checks=[verify('s3',unit,read('summary-s3','summary-loop-s3.json'),v)]
if(process.argv.includes('--r403')){
 const m=read('r403','supplement.json')
 assert.equal(m.inputCount,2238)
 assert.equal(m.artifacts,184)
 assert.equal(m.input,read('r403','strict-audit.json').input)
 assert.equal(m.output,read('r403','strict-audit.json').output)
 assert.deepEqual(m.firstAttempt.jobs.map(j=>j.code),[0,1])
 assert.equal(m.firstAttempt.unitFileDigest,m.files['summary-unit-r403.json'])
 assert.equal(m.firstAttempt.observation,'TimeoutError: Waiting failed: 12000ms exceeded')
 assert.deepEqual(m.bound,v.after)
 assert.deepEqual(m.jobs.map(j=>j.code),[0,0])
 for(const [fileName,digest] of Object.entries(m.files))assert.equal(sha(file('r403',fileName)),digest)
 const more=read('r403','summary-unit-r403.json')
 assert.deepEqual({...more,input:v.input},unit)
 checks.push(verify('r403',more,read('r403','summary-loop-r403.json'),m))
}
console.log(JSON.stringify({consistent:true,checks,existingSupplementaryRequests:10}))
