'use strict'
// This file is part of the task lock. A second candidate cannot replace the first.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict')
const {hash}=require('./score.cjs')
const policy=require('./eligibility.json')
const slot=path.join(__dirname,'candidate.json')
function candidate(source,create=false) {
  const lock=require('./freeze.cjs')()
  const root=fs.realpathSync(source)
  const relative=path.relative(fs.realpathSync(os.tmpdir()),root)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative))
  assert(!fs.existsSync(path.join(root,'.git')))
  const file=name=>fs.readFileSync(path.join(root,name))
  const manifest=JSON.parse(file('manifest.json').toString('utf8'))
  const harness={}
  for(const name of ['out/main/index.js','out/main/desktop.js',...Object.keys(policy.harness)]) {
    harness[name]=hash(file(name))
    assert.equal(harness[name],manifest.files[name]||manifest.outputs[name])
    if(name.startsWith('scripts/'))assert.equal(harness[name],policy.harness[name])
  }
  const details={lock,harness,inventory:hash(file('manifest.json')),input:manifest.inputGroupDigest,output:manifest.outputGroupDigest}
  if(create) {
    assert(!fs.existsSync(path.join(__dirname,'live-first')))
    const bound={...details,boundAt:new Date().toISOString()}
    fs.writeFileSync(slot,JSON.stringify(bound,null,2)+'\n',{flag:'wx'})
  }
  const record=JSON.parse(fs.readFileSync(slot,'utf8'))
  assert.deepEqual(record,{...details,boundAt:record.boundAt})
  assert(Date.parse(record.boundAt)>=Date.parse(lock.createdAt))
  return record
}
if(require.main===module) {
  const record=candidate(process.argv[2],process.argv[3]==='create')
  console.log({lock:record.lock.digest,candidate:record.inventory,bound:record.boundAt})
}
module.exports=candidate
