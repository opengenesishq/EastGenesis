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
const report=data('final/build'),summary=data('final/source/summary')
const manifest=data('final/source/manifest'),verify=data('final/source/verification')
const expected='6bd428342caeec6c2b43dc25583db08224a4f79650f412f154488e02f77224b0'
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
assert(report.input.stableAmongThree && report.input.mainUnchanged && report.input.previousKeyDigestsConfirmed)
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
for(const id of ['run-1CpssC','run-giURTD'])checkSources('checks/hidden',data('checks/hidden/'+id+'/evidence').sources)
for(const id of ['normal','reverse','narrow'])checkSources('checks/approval',data('checks/approval/'+id+'/result').sha256)
checkSources('checks/panels',data('checks/panels/inputs'))
for(const id of ['first','second']){
  const t=data('checks/stream/'+id)
  assert.equal(t.total,43);assert.equal(t.passed,43);assert.equal(t.errors.length,0)
  checkSources('checks/stream',t.sha256)
}
assert.equal(hash(path.join(root,'checks/stream/first.json')),hash(path.join(root,'checks/stream/second.json')))
assert.equal(data('desktop-checks').passed,36)
assert.deepEqual(data('desktop-checks').failed,[])
assert.equal(data('visual').views,44)
assert.equal(data('visual').failures.length,0)
for (const target of data('visual').targets)assert(fs.existsSync(path.join(root,target)),target)
const fields=data('checks/fields/ast')
assert.equal(fields.eventDrift.length,1)
assert.equal(Object.values(fields.perFile).reduce((n,x)=>n+x.events,0),197)
assert.equal(summary.egConsumers.length,163)
assert.equal(summary.areas.reduce((n,x)=>n+x.total,0),7)
assert.equal(data('final/source/inventory').records.length,7)
assert.equal(read('final/source/remaining.csv').trim().split(/\r?\n/).length-1,7)
assert.equal(data('final/scripts-checks/fields').frames.length,40)
assert(data('final/scripts-checks/fields').passed && data('final/scripts-checks/form').passed)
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

const versions=data('final/versions')
assert.equal(versions.previous,data('build').input.rootDigests.workspace)
assert.equal(versions.final,report.input.rootDigests.workspace)
assert.equal(versions.delta.length,4)
assert.deepEqual(versions.changedSinceKeyboard,['src/renderer/src/components/settings/settings-layout.css'])
assert(versions.workspaceOutStable)
assert.deepEqual(versions.mainChanged,[])
assert.deepEqual(versions.preloadChanged,[])
assert.deepEqual(versions.sharedChanged,['src/shared/desktop-shortcuts.ts'])
for (const [file,digest] of Object.entries(versions.originalOut))assert.equal(hash(path.join(project,file)),digest,file)
for (const change of versions.delta)assert.equal(hash(path.join(project,change.name)),change.after)
assert.equal(fields.eventDrift[0].added[0][1],'onKeyDown')
assert.deepEqual(fields.eventDrift[0].dropped,[])
assert.equal(data('final/adoption/adoption').summary.controlSites,1118)
assert(data('final/adoption/adoption').summary.passed)
assert.equal(data('final/adoption/adoption').summary.buttons.all.family,419)
const stages=['keyboard-rc','final']
for(const [i,stage] of stages.entries()){
  const steps=data(stage+'/scripts-checks/sequence')
  assert.equal(steps.length,[8,4][i])
  for(const {name,exit} of steps){
    assert.equal(exit,0)
    const dev=/^(dialogs|chain-|layers)/.test(name)
    const run=data(stage+'/'+(i?'desktop/':'')+name+(dev?'/result':'/electron'))
    assert.equal(run.exit,0)
    assert(dev?run.complete:run.finished)
    assert(!run.errors?.length&&!run.warnings?.length&&!run.externalRequestsBlocked)
  }
}
assert.equal(data('final/settings-checks').passed,8)
assert.deepEqual(data('final/settings-checks').failed,[])
for (const color of ['dark','light']){
 const v=data('final/styles/settings').samples[color]
 assert.equal(v.frameCount,21)
 assert.equal(v.rows.length,34)
 assert(v.rows.every(row=>row.font==='13px'&&row.radius==='8px'&&row.box[3]===32))
}
const keyboard=data('keyboard-rc/keyboard/manifest')
const selected=keyboard.selected.filter(x=>['editor-final','sidebar-final','ime-after','boundary-after'].includes(x.name))
assert(selected.every(x=>x.failed===0))
assert.equal(selected.reduce((n,s)=>n+s.passed,0),203)
let tracked=0
for(const [dir,entries] of [['keyboard-rc/keyboard',keyboard.files],['checks/chat',data('checks/chat/archive-sha256')],['checks/files',data('checks/files/archive-sha256')]]){
  for(const e of entries){
    assert.equal(hash(path.join(root,dir,e.path)),e.sha256,e.path);tracked++
  }
}
for(const f of selected)for(const o of data('keyboard-rc/keyboard/'+f.name+'/report').sources)assert.equal(hash(path.join(project,o.file)),o.sha256,o.file)
const routine=data('final/routine/electron')
assert(routine.noAssistantRoutine&&routine.finished&&routine.exit===0&&!routine.errors.length)
assert.equal(routine.frames.length,18)
assert(routine.frames.every(f=>f.trusted&&f.selectorMatched&&f.focus&&!f.rewind))
assert.equal(data('checks/menus/rapid').success,90)
assert.equal(data('checks/scale/summary').metrics.scale.pass,224)
assert.equal(data('checks/workbench/report').checks.filter(x=>x.pass).length,40)
const docs=['README.md','../../docs/EastGenesis-桌面简化与组件统一第三批修复-20261228.md','final/adoption/README.md','checks/chat/README.md','checks/scale/README.md','keyboard-rc/keyboard/README.md']
let links=0
for(const doc of docs){
  for(const m of read(doc).matchAll(/\]\(([^)]+)\)/g)){
    const file=path.resolve(path.dirname(path.resolve(root,doc)),m[1])
    assert(fs.existsSync(file),'Missing file: '+m[1]);links++
  }
}
console.log(JSON.stringify({result:'passed',source:manifest.candidateDigest,build:report.input.rootDigests.workspace,patch:expected,sources,tracked,links},null,2))
