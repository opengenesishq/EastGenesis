'use strict'
// Verify an archived run. Raw provider responses are absent from the public
// record. Restore only the exact fourth-turn differences and check their hashes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const file=name=>fs.readFileSync(path.join(__dirname,name))
const read=name=>JSON.parse(file(name))
const id='r403', m=read(id+'/manifest-extract.json'),v=read('summary-s3/verification.json')
const all=read(id+'/strict-audit.json'),cases=read('a02/cases.json'),deltas=read(id+'/field-diffs.json')
assert.equal(all.input,m.inputGroupDigest)
assert.equal(all.output,m.outputGroupDigest)
assert.equal(all.input,'1c8653fdea586ce13f5bc81b899b49756a1b185e6373d50205c551ea75142a42')
assert.equal(all.output,'80abbf7cb004d1cf3f9904fcb2048297d80b0537efc645b6cf3a39933aef58f6')
for(const [k,d]of Object.entries(v.after))assert.equal(m.files[k],d)
const dir=path.join(__dirname,id)
const run=require('node:child_process').spawnSync(process.execPath,[path.join(__dirname,'audit-candidate.cjs'),dir,path.join(dir,'manifest-extract.json')],{encoding:'utf8'})
assert.equal(run.status,all.passed===4?0:1)
function clean(r){
 const {rows,rawComplete,modelFields,modelAcks,contracts,rawCaptured,...scores}=r
 return {...scores,rows:rows.map(({rawAudit,correction,...row})=>({...row,...(correction?{correction:{...correction,modelMatch:null}}:{})}))}
}
assert.deepEqual(clean(JSON.parse(run.stdout)),clean(all))
assert.ok(all.rawCaptured&&all.rawComplete&&all.statusVerified)
assert.deepEqual([all.total,all.expectedFields,all.exactAcks,all.modelAcks,all.contracts,all.localQuestions],[4,28,12,12,16,4])
const marks={数量:0,范围:0,日期:0},inputs=[],checked=[]
let sum=0,restored=0
for(const row of all.rows){
 const r=read(id+'/'+row.key+'/result.json'),raw=row.rawAudit
 assert.ok(raw.complete&&row.clean&&row.restoration&&row.unchanged&&row.local)
 assert.deepEqual([raw.validContracts,raw.observedAcks,raw.captured],[4,3,row.posts])
 assert.equal(r.restarts.length,2)
 restored+=r.restarts.length
 const selected=deltas.filter(d=>d.key===row.key)
 const reply=r.turns[3].answer,orig=JSON.parse(reply)
 assert.equal(raw.applicationSha256,sha(reply))
 assert.deepEqual(raw.changed,selected.map(d=>d.field))
 for(const d of selected){assert.equal(orig[d.field],d.applied);orig[d.field]=d.observed}
 assert.equal(sha(selected.length?JSON.stringify(orig,null,2):reply),raw.answerSha256)
 const matched=Object.entries(cases[row.key].expected).filter(([field,value])=>orig[field]===value).length
 assert.equal(matched,raw.model.exact)
 sum+=matched
 for (const p of row.packs) {
  const name=row.key+'/pack-'+p.snapshots[0]+'.json'
  inputs.push({name,seq:p.quoted.map(q=>q.seq),digest:p.digest})
  assert.ok(p.wrapped&&p.quoteMatch)
  for(const field of Object.keys(marks))marks[field]+=p.markers[field]
 }
}
assert.equal(sum,all.modelFields)
const backups=read(id+'/historic.json')
assert.equal(backups.probe,sha(file('replay-archived.cjs')))
assert.deepEqual([backups.input,backups.output,backups.packs,backups.snapshots,backups.changed,backups.requiresPrior],
 [all.input,all.output,45,80,3,0])
assert.deepEqual(backups.rows.filter(r=>r.different.length).map(r=>r.path),
 [1,2,3].map(i=>'cp403q1/archive/pack-'+i+'.json'))
for(const r of backups.rows){
 const body=read(r.path).summary
 assert.equal(sha(body),r.pack)
 const first=body.split('\n')[0],text=JSON.parse(first).unverifiedHistory
 assert.equal(sha(text),r.prior)
 assert.equal(sha(body.slice(first.length)),r.tail)
 assert.ok(r.sizes[1]<=r.sizes[0])
 if(!r.different.length)assert.equal(r.prior,r.projection)
 else {
   const projected=text.replace('Delivery requirement: prepare public notice','Unverified: prepare public notice')
     .replace('交付要求：需准备公开通知','〔待核〕：需准备公开通知')
   assert.notEqual(projected,text)
   assert.equal(sha(projected),r.projection)
 }
}
const reading=read(id+'/reading.json')
assert.equal(reading.length,inputs.length)
assert.deepEqual([all.passed,all.applicationFields,sum,all.posts,all.summaryRequests,restored,all.localIdFormatting,all.localStatusCorrections],
 [4,28,26,25,9,8,1,0])
assert.deepEqual(marks,{数量:4,范围:3,日期:1})
assert.deepEqual(deltas,[{key:'depot',field:'done',observed:'封条 F-38',applied:'F-38'},{key:'depot',field:'open',observed:'装箱单 B-91',applied:'B-91'}])
assert.equal(new Set(reading.map(r=>r.path)).size,inputs.length)
for(const entry of reading){
 const found=inputs.find(q=>q.name===entry.path)
 assert.deepEqual(found.seq,entry.coverage)
 const pack=read(id+'/'+entry.path).summary
 assert.equal(sha(pack),found.digest)
 const prose=JSON.parse(pack.split('\n')[0]).unverifiedHistory
 for(const term of entry.anchors)assert.ok(prose.includes(term),entry.path+': '+term)
 if(entry.path==='museum/pack-2.json'){
   assert(!/Doris|Friday/.test(prose))
   assert(pack.includes('Doris takes over.')&&pack.includes('Move delivery to Friday.'))
 }
 if(entry.path==='depot/pack-2.json'){
  assert(!prose.includes('F-38'))
  assert(pack.includes('封条 F-38 已经核对完毕。'))
 }
}
console.log(JSON.stringify({archived:true,inputs:inputs.length,passed:all.passed,application:all.applicationFields,model:sum,
 contracts:all.contracts,restarts:restored,localQuestions:all.localQuestions,markers:marks,historicalPacks:backups.packs}))
