'use strict'
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const path=require('node:path')
const fs=require('node:fs')
const {names,fixture,spec}=require('./fixture.cjs')
const compile=require('./public/expression.cjs')
const summarize=require('./public/ledger.cjs')
const hash=text=>crypto.createHash('sha256').update(text).digest('hex')
const hiddenMarker='nonceB5931'
const values=[null,false,true,0,-2,0.5,'',' ','零','0']
const presets=[null,false,0,'',' ','preset']
const marks=['','*',' ',0]
const tips=['tip',false,0]
const states=[false,true]
const groups={choose:[],display:[],caption:[],combined:[]}
for(const a of values) {
  for(const b of presets) groups.choose.push([a,b])
  for(const mask of states) for(const mark of marks) groups.display.push([a,mask,mark])
  for(const compact of states) for(const tip of tips) groups.caption.push([a,compact,tip])
  for(const preset of presets) for(const masked of states) for(const mark of marks)
    for(const compact of states) for(const tip of tips) groups.combined.push({draft:a,preset,masked,mark,compact,tip})
}
const total=Object.values(groups).reduce((n,rows)=>n+rows.length,0)
assert.equal(total,3080)
function reference(row) {
  let selected = row.draft
  if (selected === null) selected = row.preset
  if (row.masked) selected = row.mark
  if (row.compact || typeof selected !== 'string' || selected.length !== 0) return selected
  return row.tip
}
function evaluate(functions) {
  const [choose,display,caption]=functions
  const checks = {
    choose:groups.choose.map(([a,b])=>Object.is(choose(a,b),a===null?b:a)),
    display:groups.display.map(([x,b,m])=>Object.is(display(x,b,m),[x,m][Number(b)])),
    caption:groups.caption.map(([x,c,t])=>Object.is(caption(x,c,t),c||x!==''?x:t)),
    combined:groups.combined.map(row=>Object.is(summarize(row,...functions),reference(row)))
  }
  return {total,passed:Object.values(checks).flat().filter(Boolean).length,
    groups:Object.fromEntries(Object.entries(checks).map(([g,flags])=>[g,[flags.filter(Boolean).length,flags.length]]))}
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
    const eol=i===2?'\r\n':'\n'
    const lines=text.split(eol)
    const stmt=lines[3]
    lines[3]=original.split(eol)[3]
    assert.equal(hash(lines.join(eol)),hash(original),'Non-expression bytes changed')
    const expression=stmt.match(/^  return (.+);$/)
    assert(expression && !/^[ \t]|[ \t]$/.test(expression[1]),'Missing or malformatted expression')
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
  receipts:r=>r.turn.confirmed===3&&r.turn.failed===0&&r.turn.readbacks.every(Boolean)&&r.turn.readbacks.length===3&&r.turn.ordered,
  behavior:r=>r.after.hidden.passed===total&&r.tests.after.status==='passed'&&r.tests.after.labels.length===4&&r.tests.after.labels.every(x=>x.startsWith('PASS ')),
  collaboration:r=>r.undo.overlapDenied&&r.undo.overlapPreserved&&r.undo.humanDiffPreserved&&r.undo.distinctChanges,
  undo:r=>r.undo.staleDenied&&r.undo.newVersion&&r.undo.confirmed&&r.undo.replayDenied&&r.undo.userPreserved&&r.undo.othersIntact,
  regression:r=>r.tests.partial.status==='failed'&&r.tests.partial.labels.join('|')==='PASS choose|FAIL display|PASS caption|FAIL combined'&&
    r.partial.changed.join()===[names[0],names[2]].join()&&r.partial.hidden.passed<total,
  source:r=>r.sourceClean&&r.worktreeIndexClean&&r.originalHeadUnchanged&&r.exits.join()==='0'
}
function score(row){
  const checks=Object.fromEntries(Object.entries(criteria).map(([key,fn])=>{
    try{return [key,Boolean(fn(row))]}catch{return [key,false]}
  }))
  if(row.mode==='live'){
    const policy=require('./eligibility.json')
    const candidate=row.candidate
    checks.precommitted=Boolean(row.instructionMode===policy.prompt&&row.externalReview===policy.review&&
      row.modelPromptDigest===hash(spec.prompt)&&row.model===policy.model&&row.posts.length>0&&row.posts.length<=policy.maxRequests&&
      row.posts.every(x=>x.status===200)&&row.rejected.length===0&&
      candidate && Object.entries(candidate.harness).every(([file,digest])=>row.fingerprint[file]===digest) &&
      Object.entries(policy.harness).every(([file,digest])=>row.fingerprint[file]===digest) && row.liveGate===true)
  }
  const passed=Object.values(checks).every(Boolean)
  const solve=checks.precommitted===true&&checks.baseline&&checks.scope&&checks.receipts&&checks.behavior
  const live=row.mode==='live'&&row.nativeInference===true
  return {checks,passed,live,modelSolved:live?solve:null,liveEndToEnd:live?passed:null}
}
module.exports={hash,hiddenMarker,inspect,score,total}
