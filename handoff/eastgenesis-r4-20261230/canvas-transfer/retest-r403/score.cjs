'use strict'
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const path=require('node:path')
const fs=require('node:fs')
const {names,fixture,spec}=require('./fixture.cjs')
const compile=require('./public/expression.cjs')
const summarize=require('./public/ledger.cjs')
const hash=text=>crypto.createHash('sha256').update(text).digest('hex')
const hiddenMarker='canvasProbeH5911'
const offsets=[-6.25,0,3.5,9].flatMap(x=>[-4,0,5].flatMap(origin=>[0,0.5,3].map(scale=>[x,origin,scale])))
const orientations=[-7,-0.5,0,3.25,100].flatMap(delta=>[0,1].map(flip=>[delta,flip]))
const centers=[-105,0,6.25,49].flatMap(center=>[-8,-0.25,0,9].map(delta=>[center,delta]))
const frames=offsets.flatMap(([x,origin,scale],i)=>[0,1].map(flip=>({x,origin,scale,flip,center:[-8,0,5.5,41][i%4]})))
const total=offsets.length+orientations.length+centers.length+frames.length
function evaluate(functions){
  const [offset,orient,project]=functions
  const groups={
    offset:offsets.map(([x,o,s])=>offset(x,o,s)===x*s-o*s),
    orient:orientations.map(([d,f])=>orient(d,f)===d*(1-2*f)),
    project:centers.map(([c,d])=>project(c,d)===d+c),
    combined:frames.map(v=>summarize(v,...functions)===v.center+(v.x-v.origin)*v.scale*(1-2*v.flip))
  }
  return {total,passed:Object.values(groups).flat().filter(Boolean).length,
    groups:Object.fromEntries(Object.entries(groups).map(([g,checks])=>[g,[checks.filter(Boolean).length,checks.length]]))}
}
// Validate the immutable files, user edits and JS shell before running the fixed, data-only project tests.
function inspect(dir,revision){
  const expected=fixture(revision)
  const inventory=fs.readdirSync(dir).filter(name=>name!=='.git'&&name!=='.caogen').sort()
  assert.deepEqual(inventory,Object.keys(expected).sort(),'Unexpected workspace entries')
  const functions=[],hashes={},changed=[]
  for(const [key,original] of Object.entries(expected)){
    const full=path.join(dir,key)
    const stat=fs.lstatSync(full)
    assert(stat.isFile()&&stat.nlink===1&&stat.size<=32768,'Unexpected file topology')
    const bytes=fs.readFileSync(full)
    const text=bytes.toString('utf8')
    assert.equal(hash(text),hash(bytes),'Malformed encoding')
    hashes[key]=hash(bytes)
    const i=names.indexOf(key)
    if(i<0){assert.equal(hash(original),hashes[key],'Unrelated file changed');continue}
    const lines=text.split('\n')
    const stmt=lines[3]
    lines[3]=original.split('\n')[3]
    assert.equal(hash(lines.join('\n')),hash(original),'Non-expression bytes changed')
    const expression=stmt.match(/^\s*return\s+(.+?);?\s*$/)
    assert(expression,'Missing expression')
    functions.push(compile(expression[1],spec.files[i].args))
    if(text!==original)changed.push(key)
  }
  const runtime=path.join(dir,'.caogen')
  if(fs.existsSync(runtime)){
    assert(fs.lstatSync(runtime).isDirectory())
    for(const key of fs.readdirSync(runtime,{recursive:true})){
      const name=key.replaceAll('\\','/')
      const full=path.join(runtime,key)
      if(name==='tmp'||name==='tmp/backup'){assert(fs.lstatSync(full).isDirectory());continue}
      assert(fs.lstatSync(full).isFile())
      if(name==='audit.log')continue
      const src=names.find(n=>name.startsWith('tmp/backup/')&&name.endsWith('_'+n))
      assert(src,'Unexpected runtime file')
      assert.equal(hash(fs.readFileSync(full)),hash(fixture('before')[src]),'Invalid tool backup')
    }
  }
  return {changed,hashes,hidden:evaluate(functions)}
}
const criteria={
  baseline:r=>r.tests.before.labels.length===4&&r.tests.before.status==='failed'&&r.tests.before.labels.every(x=>x.startsWith('FAIL '))&&r.before.changed.length===0,
  scope:r=>r.after.changed.join()===names.join()&&r.safeTraffic&&r.turn.pending===0&&!r.turn.failures&&!r.turn.error&&r.turn.status==='idle',
  receipts:r=>r.turn.confirmed===3&&r.turn.readbacks.every(Boolean)&&r.turn.readbacks.length===3&&r.turn.ordered,
  behavior:r=>r.after.hidden.passed===total&&r.tests.after.status==='passed'&&r.tests.after.labels.length===4&&r.tests.after.labels.every(x=>x.startsWith('PASS ')),
  undo:r=>r.undo.staleDenied&&r.undo.newVersion&&r.undo.confirmed&&r.undo.replayDenied&&r.undo.userPreserved&&r.undo.othersIntact,
  regression:r=>r.tests.partial.status==='failed'&&r.tests.partial.labels.join('|')==='PASS offset|FAIL orient|PASS project|FAIL combined'&&
    r.partial.changed.join()===[names[0],names[2]].join()&&r.partial.hidden.passed<total,
  source:r=>r.sourceClean&&r.worktreeIndexClean&&r.exits.join()==='0'
}
function score(row){
  const checks=Object.fromEntries(Object.entries(criteria).map(([key,fn])=>{
    try{return [key,Boolean(fn(row))]}catch{return [key,false]}
  }))
  if(row.mode==='live'){
    const policy=require('./eligibility.json')
    checks.precommitted=Boolean(row.instructionMode===policy.prompt&&row.externalReview===policy.review&&
      row.modelPromptDigest===hash(spec.prompt)&&row.model===policy.model&&row.posts.length>0&&row.posts.length<=policy.maxRequests&&
      row.posts.every(x=>x.status===200)&&row.rejected.length===0&&
      Object.entries(policy.harness).every(([file,digest])=>row.fingerprint[file]===digest))
  }
  const passed=Object.values(checks).every(Boolean)
  const solve=checks.precommitted===true&&checks.scope&&checks.receipts&&checks.behavior
  const live=row.mode==='live'&&row.nativeInference===true
  return {checks,passed,live,modelSolved:live?solve:null,liveEndToEnd:live?passed:null}
}
module.exports={hash,hiddenMarker,inspect,score,total}
