// Verify the archived comparison, current files and the two disposable Electron reports.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), assert=require('node:assert/strict')
const read=rel=>fs.readFileSync(path.resolve(__dirname,rel))
const load=f=>JSON.parse(read(f).toString().replace(/^\uFEFF/,''))
const sha=f=>crypto.createHash('sha256').update(read(f)).digest('hex')
const files=load('source-matches.json').map(({file,sha256,isolatedBuild})=>{
  const relative='src/renderer/src/components/experience/'+file
  assert.equal(isolatedBuild,true)
  assert.equal(sha('../../../'+relative),sha256.toLowerCase(),file+' changed since build')
  return relative
})
const runs={}
for(const sample of ['before','verified','actions-final','matrix-final']){
  const r=load(sample+'/report.json')
  runs[sample]=r
  assert.equal(r.network.length+r.errors.length+r.warnings.length,0,sample+' reported side effects')
  const checks=new Set(r.checks.map(c=>c.id))
  assert.equal(checks.size,r.checks.length)
  if(sample!=='before'){
    for(const key of files)assert.equal(sha('../../../'+key),r.sources[key])
    for(const [key,value] of Object.entries(r.fixtures||{}))assert.equal(sha('../../../'+key),value)
    assert(r.checks.every(c=>c.ok))
  }
  for(const [key,digest] of Object.entries(r.screens))assert.equal(sha(sample+'/'+key),digest,key)
  console.log(sample,r.checks.filter(c=>c.ok).length+'/'+r.checks.length,Object.keys(r.screens).length+' screenshots')
}
const {before,verified}=runs
const previous=new Set(before.checks.map(c=>c.id))
const common=verified.checks.filter(c=>previous.has(c.id)&&c.ok)
assert.equal(common.length,before.checks.length)
console.log('common checks passing now',common.length,'additional checks',verified.checks.length-common.length)
for(const scene of verified.cases){
  const old=before.cases.find(c=>c.id===scene.id)
  for(const key of ['width','height','theme','density','language','long'])assert.equal(scene[key],old[key])
  assert.equal(scene.approval.typed,old.approval.typed)
  assert.equal(scene.approval.permission,old.approval.permission)
  assert.equal(scene.approval.composer,old.approval.composer)
  assert.equal(old.approval.chat,0)
  assert(scene.approval.chat>0)
  assert.equal(scene.approval.panel,38)
  console.log(scene.id,'chat px',old.approval.chat,scene.approval.chat,'manually expanded',scene.inspect.chat)
}
for(const suite of ['plan-confirmation-ui','mission-compile-ui']){
  const r=load(suite+'/latest.json'), nested=load(suite+'/'+path.win32.basename(r.nestedReport))
  assert.equal(r.status,'passed')
  assert(r.checks.every(c=>c.status==='passed'))
  assert.equal(r.providerCalls,false)
  assert.equal(r.humanEvidence,false)
  assert.equal(r.nestedRunId,nested.runId)
  console.log(suite,r.checks.length,'passed')
}
const controls=load('buttons-verified.json')
assert.equal(controls.cases.length,8)
assert.equal(controls.errors.length,0)
assert(controls.cases.every(c=>Object.keys(c.sizes).length===15))
console.log('verified all keyboard, mutation, layout and screenshot reports')
