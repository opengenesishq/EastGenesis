'use strict'
// Superseding a static scope label only. Original verdicts and files are immutable.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {hash,score}=require('./score.cjs')
const lock=require('./freeze.cjs')()
const read=file=>fs.readFileSync(path.join(__dirname,file))
const json=file=>JSON.parse(read(file).toString('utf8'))
for(const version of ['v6','v7','r401']){
  const old=version+'-semantic.json', report=json(old)
  const file=report.label+'/results.json', original=json(file)
  assert.deepEqual(original.lock,lock)
  assert.equal(report.result,hash(read(file)))
  assert.equal(report.script,hash(read('cross-check.cjs')))
  assert.deepEqual(report.originalVerdict,score(original))
  assert.deepEqual(report.originalReadbacks,original.turn.readbacks)
  assert(original.rejectedFormat.every(f=>report.originalInputs[f.name]===f.digest))
  assert.equal(original.after,undefined)
  assert.equal(original.tests.after,undefined)
  const count=original.turn.readbacks.filter(Boolean).length
  const corrected={...report,
    scope:'Post-hoc semantic diagnostic only. The original syntax rejection and verdict are unchanged. Verified readbacks '+count+'/3. No post-edit public test, undo or regression was performed. No generated program was executed.',
    correction:{supersedes:old,previousDigest:hash(read(old)),script:hash(fs.readFileSync(__filename)),
      note:'The previous scope sentence assumed a missing readback in every cohort. Use the verified readback count from that exact run. All other fields remain unchanged.'}}
  const dest=version+'-semantic-verified.json'
  if(process.argv[2]==='create')fs.writeFileSync(path.join(__dirname,dest),JSON.stringify(corrected,null,2)+'\n',{flag:'wx'})
  assert.deepEqual(json(dest),corrected)
  console.log(version,count,'verified readbacks',hash(read(dest)))
}
