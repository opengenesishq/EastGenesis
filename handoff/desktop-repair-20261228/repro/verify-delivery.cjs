// Read only. Run inside the archived project tree. No install or network access.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..')
const project=path.resolve(root,'../..')
const read=name=>fs.readFileSync(path.resolve(root,name),'utf8').replace(/^\ufeff/,'')
const data=name=>JSON.parse(read(name+'.json'))
const hash=loc=>crypto.createHash('sha256').update(fs.readFileSync(loc)).digest('hex')
const report=data('build'),summary=data('source/summary')
const manifest=data('source/manifest'),verify=data('source/verification')
const expected='bba653edbd7dcdf4b50c2ba81f07e7450d4f38311e67f5c17986a62976a117c6'
assert.equal(hash(path.join(root,'desktop-patches.zip')),expected)
function tree(names){
  let paths=[]
  function walk(name){
    const loc=path.join(project,name), st=fs.lstatSync(loc)
    assert(!st.isSymbolicLink(),'Unexpected symlink '+name)
    if(st.isDirectory())for(const f of fs.readdirSync(loc))walk(name+'/'+f)
    else{assert(st.isFile());paths.push(name)}
  }
  for (const name of names)walk(name)
  const digest=crypto.createHash('sha256')
  for (const n of paths.sort())digest.update(n+'\t'+hash(path.join(project,n))+'\n')
  return [paths.length,digest.digest('hex')]
}
assert.deepEqual(tree(manifest.inputScope),[manifest.candidateInputs,manifest.candidateDigest])
assert.deepEqual(tree(report.input.files),[report.input.count,report.input.rootDigests.workspace])
assert(report.input.stableAmongThree && report.input.mainUnchanged && report.input.ipcUnchanged)
assert(report.build.workspaceOutUnchanged && !report.build.markerMatches.length)
assert.equal(report.build.runs.length,8)
assert(report.build.runs.every(x=>x.exitCode===0))
assert(verify.snapshotsStableDuringRun)
for(const changes of [verify.complete,verify.grouped]){
  for(const key of ['forward','reverse']){
    const v=changes[key]
    assert(v.checked && v.applied && v.byteExact)
    assert.equal(v.reconstructedDigest,key==='forward'?manifest.candidateDigest:manifest.beforeDigest)
  }
}
for (const entry of manifest.files)assert.equal(hash(path.join(project,entry.path)),entry.candidate,entry.path)
const sources=[]
function checkSources(folder,dict){
  const files=Object.entries(dict)
  assert(files.length>0)
  for(const [name,digest] of files){
    const from=name.startsWith('src/') || name==='package-lock.json' ? project : path.join(root,folder)
    assert.equal(hash(path.join(from,name)),digest,name)
  }
  sources.push({folder,count:files.length})
}
for(const id of ['run-FPz0tC','run-hoQGAF'])checkSources('checks/hidden',data('checks/hidden/'+id+'/evidence').sources)
for(const id of ['verify-08','verify-09','narrow-01'])checkSources('checks/approval',data('checks/approval/'+id+'/result').sha256)
checkSources('checks/panels',data('checks/panels/inputs'))
for(const id of ['test-02','test-03']){
  const t=data('checks/stream/'+id)
  assert.equal(t.total,43);assert.equal(t.passed,43);assert.equal(t.errors.length,0)
  checkSources('checks/stream',t.sha256)
}
assert.equal(hash(path.join(root,'checks/stream/test-02.json')),hash(path.join(root,'checks/stream/test-03.json')))
assert.equal(data('desktop-checks').passed,36)
assert.deepEqual(data('desktop-checks').failed,[])
assert.equal(data('visual').views,44)
assert.equal(data('visual').failures.length,0)
for (const target of data('visual').targets)assert(fs.existsSync(path.join(root,target)),target)
const fields=data('checks/fields/ast')
assert.equal(fields.eventDrift.length,0)
assert.equal(Object.values(fields.perFile).reduce((n,x)=>n+x.events,0),615)
assert.equal(summary.egConsumers.length,77)
assert.equal(summary.areas.reduce((n,x)=>n+x.total,0),570)
assert.equal(data('source/inventory').records.length,570)
assert.equal(read('source/remaining.csv').trim().split(/\r?\n/).length-1,570)
assert.equal(data('scripts-checks/fields').frames.length,40)
assert(data('scripts-checks/fields').passed && data('scripts-checks/form').passed)
const seq=data('scripts-checks/sequence')
assert.equal(seq.length,25)
assert(seq.every(v=>v.exit===0))
assert.deepEqual(data('results').summary.current,[36,24,9])
for (const id of ['layers','layers-front']){
  const v=data(id);assert(v.complete);assert.deepEqual(v.warnings,[]);assert.deepEqual(v.errors,[])
}
for(const k of [2,3,4]){
  const state=data('dialogs').states['decision'+k]
  assert(state.activeInHost && state.hasFocus && state.activeClass.includes('eg-tag'))
}
const docs=['README.md','../../docs/EastGenesis-桌面简化与组件统一第二批修复-20261228.md','checks/stream/README.md']
let links=0
for(const doc of docs){
  for(const m of read(doc).matchAll(/\]\(([^)]+)\)/g)){
    const file=path.resolve(path.dirname(path.resolve(root,doc)),m[1])
    assert(fs.existsSync(file),'Missing file: '+m[1]);links++
  }
}
console.log(JSON.stringify({result:'passed',source:manifest.candidateDigest,build:report.input.rootDigests.workspace,patch:expected,sources,links},null,2))
