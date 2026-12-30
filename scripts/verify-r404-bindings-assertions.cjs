'use strict'

// node --import tsx scripts/verify-r404-bindings-assertions.cjs
// Local experiment, not an in-product retry. A synthetic user explicitly
// grants each stage. Only the chooser is blind to the project and examples.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {join}=require('node:path')
const {createHash}=require('node:crypto')
const {open}=require('./r404/isolated-assertion-project.cjs')
const {catalog,trial}=require('./fixtures/r404-assertion-projects.cjs')
const {compare}=require('./r404/assertion-candidates.cjs')
const used=new WeakSet()
const grant=()=>({trial:true,correction:true,retest:true})
const hash=s=>createHash('sha256').update(s).digest('hex').slice(0,12)
function matches(read,path,bytes) {
  if (!read.ok) return false
  if (read.output===bytes) return true
  try {
    const page=JSON.parse(read.output)
    return page.source===path && !page.pages && page.material===bytes
  } catch {return false}
}

async function attempt(project,first,consent,hooks={}) {
  const {f}=project
  const {target,files,receipt}=first
  const stats={probes:0,writes:0,retests:0}
  const stop=reason=>({...stats,reason})
  if (consent?.trial!==true || used.has(consent)) return stop('no-trial-grant')
  used.add(consent)
  if (!target || !await project.fresh(receipt)) return stop('stale')
  const readback=f.receipt()
  if (!readback || readback.codeReview?.verified!==2 ||
      readback.outputs.filter(row=>row.readback==='same' && row.fingerprint===hash(files[target.name]) &&
        JSON.stringify(row.argumentMoves)===JSON.stringify(target.moves)).length!==1) return stop('missing-evidence')
  assert.deepEqual(project.disk(),files)
  const {from,to,moves}=target
  const probe=candidate=>{
    stats.probes++
    assert.ok(stats.probes<=5)
    if(hooks.unknownAt===stats.probes) return undefined
    const source=files[target.name].replace(to,()=>candidate)
    return trial(project.id,{...files,[target.name]:source})
  }
  const choice=compare({from,to,moves:structuredClone(moves)},probe)
  assert.equal(stats.probes,choice.probes)
  assert.deepEqual(project.disk(),files)
  stats.alternatesPassing=choice.passed
  if (choice.kind==='unknown' || choice.kind==='unsupported') return stop(choice.kind)
  if (hooks.afterProbe) await hooks.afterProbe()
  if (consent.trial!==true) return stop('no-trial-grant')
  if (!await project.fresh(receipt)) return stop('stale')
  stats.indistinguishable=choice.passed+Number(receipt.status==='passed')>1
  if (receipt.status==='passed') return stop(choice.passed?'pass-not-discriminating':'pass')
  if (receipt.status!=='failed') return stop('unverified')
  if (choice.kind!=='unique') return stop(choice.kind)
  if (consent.correction!==true) return stop('no-edit-grant')
  const starts=project.started()
  const expected={...files,[target.name]:files[target.name].replace(to,()=>choice.candidate)}
  f.runtime.beginFileTurn('请修复 '+target.name+' 的参数来源，只改一处并读回。')
  assert.equal(f.runtime.fileReplyProblem(),undefined)
  assert.doesNotMatch(project.note(),/项目测试未通过|测试在当时通过/)
  const read=await f.read(target.name)
  if (!matches(read,target.name,files[target.name]) ||
      !await project.fresh(receipt)) return stop('stale')
  if (hooks.beforeWrite) hooks.beforeWrite()
  if (consent.correction!==true) return stop('no-edit-grant')
  const edit=await f.write(target.name,{replacements:[{old_str:to,new_str:choice.candidate}]})
  if (!edit.ok) {
    assert.equal(f.receipt()?.confirmed??0,0)
    assert.equal(project.started(),starts)
    return stop('write-refused')
  }
  assert.equal(edit.effectStatus,'confirmed')
  stats.writes++
  const reread=await f.read(target.name)
  assert.equal(reread.ok,true)
  assert.equal(matches(reread,target.name,expected[target.name]),true)
  assert.equal(f.receipt().confirmed,1)
  assert.equal(f.receipt().outputs[0].readback,'same')
  assert.deepEqual(project.disk(),expected)
  assert.equal(project.started(),starts)
  assert.equal(await project.fresh(receipt),false)
  assert.equal((await project.review()).ok,false)
  if (consent.retest!==true) return stop('no-retest-grant')
  const current=await project.test(true)
  stats.retests++
  assert.equal(current.status,'passed')
  assert.notEqual(current.digest,receipt.digest)
  assert.equal(project.started(),starts+1)
  assert.ok(await project.fresh(current))
  return stop('selected-test-passed')
}

async function mainSet() {
  const records=[]
  for (const {id} of catalog()) {
    const project=await open(id,'measure')
    const first=await project.initial()
    const consent=grant()
    const row=await attempt(project,first,consent)
    assert.equal(row.probes,5)
    assert.equal(project.started(),1+row.retests)
    assert.equal((await attempt(project,first,consent)).reason,'no-trial-grant')
    if (!row.writes) assert.deepEqual(project.disk(),first.files)
    records.push({id,first:first.receipt.status,row,initial:first.files,final:project.disk()})
  }
  return records
}

// These projects have their own grants and are outside the fourteen scores.
async function boundaries() {
  const reports=[]
  let previous
  const cases=['no-test','no-trial','no-edit','unknown','decline-retest','superseded','foreign','turn-changed',
    'trial-withdrawn','correction-withdrawn',
    'revoked','authority-changed','peer-edit','target-edit','revoke-at-write']
  for (const label of cases) {
    const project=await open('js-new-order',label)
    if(label==='no-test') {
      const before=project.disk()
      await assert.rejects(project.test(false),/Test approval missing/)
      assert.deepEqual(project.disk(),before)
      assert.equal(project.f.receipt(),undefined)
      assert.equal(project.note().includes('项目测试'),false)
      reports.push({label,reason:'denied-before-launch'})
      continue
    }
    const first=await project.initial()
    const {f}=project
    const consent=grant(),hooks={}
    let reason
    if(label==='no-trial') { consent.trial=false;reason='no-trial-grant' }
    if(label==='no-edit') { consent.correction=false;reason='no-edit-grant' }
    if(label==='unknown') { hooks.unknownAt=2;reason='unknown' }
    if(label==='trial-withdrawn') { hooks.afterProbe=()=>{consent.trial=false};reason='no-trial-grant' }
    if(label==='correction-withdrawn') { hooks.beforeWrite=()=>{consent.correction=false};reason='no-edit-grant' }
    if(label==='decline-retest') { consent.retest=false;reason='no-retest-grant' }
    if(label==='superseded') { await project.test(true);reason='stale' }
    if(label==='foreign') { first.receipt=previous;reason='stale' }
    if(label==='turn-changed') { f.runtime.beginFileTurn('新请求。');reason='missing-evidence' }
    if(label==='revoked') { f.revoke();reason='stale' }
    if(label==='authority-changed') { project.session.authority+='-new';reason='stale' }
    const change=name=>fs.appendFileSync(join(f.cwd,name),'// synthetic local revision\n')
    if(label==='peer-edit') {
      hooks.afterProbe=()=>change(Object.keys(first.files).find(k=>k!==first.target.name && k.endsWith('/convert.js')))
      reason='stale'
    }
    if(label==='target-edit') { hooks.beforeWrite=()=>change(first.target.name);reason='write-refused' }
    if(label==='revoke-at-write') { hooks.beforeWrite=()=>f.revoke();reason='write-refused' }
    const before=project.started()
    const result=await attempt(project,first,consent,hooks)
    assert.equal(result.reason,reason,label)
    assert.equal(result.retests,0)
    assert.equal(project.started(),before)
    assert.equal(result.writes,Number(label==='decline-retest'))
    if(label==='decline-retest') assert.doesNotMatch(project.note(),/当时通过/)
    else if(label.endsWith('-edit') && label!=='no-edit') {
      const actual=project.disk()
      const changed=Object.keys(actual).filter(k=>actual[k]!==first.files[k])
      assert.equal(changed.length,1)
      assert.equal(actual[changed[0]],first.files[changed[0]]+'// synthetic local revision\n')
    } else assert.deepEqual(project.disk(),first.files)
    previous=first.receipt
    reports.push({label,...result})
  }
  return reports
}

function chooserBoundaries() {
  const edit={from:'return join(p,q,offset*10);',to:'return join(q,p,offset*3);',
    moves:[{target:[1],source:[2]},{target:[2],source:[1]}]}
  const chosen=compare(edit,()=>true)
  assert.equal(chosen.candidate,'return join(p,q,offset*3);')
  assert.equal(chosen.probes,1)
  const invalid=[
    {...edit,moves:[]},{...edit,moves:[{target:[2,1],source:[1]}]},
    {...edit,moves:[{target:[1],source:[3]}]},{...edit,moves:[{target:[1],source:[1]}]},
    {...edit,moves:[{target:[1],source:[4]}]},{...edit,moves:[...edit.moves,edit.moves[0]]},
    {...edit,from:'return join(load(),q,offset*10);'},{...edit,to:'return other(q,p,offset*3);'},
    {...edit,to:'return join(q,p,offset*3);\nreturn 1;'},
    {...edit,to:'return join(q,p,...args);'},{...edit,to:'return join(q,p);'},
    {...edit,from:'return join(null,q,offset*10);',to:'return join(q,null,offset*3);'}
  ]
  for(const item of invalid) {
    let called=0
    const result=compare(item,()=>{called++;return true})
    assert.equal(result.kind,'unsupported')
    assert.equal(called,0)
  }
  assert.equal(compare(edit,()=>{throw Error('stop')}).kind,'unknown')
  assert.equal(compare(edit,()=>Promise.resolve(true)).kind,'unknown')
  return invalid.length+3
}

async function main() {
  const selectionChecks=chooserBoundaries()
  const observations=await mainSet()
  const controls=await boundaries()
  // Only the outer grader sees the holdout. All decisions and writes are
  // finished before the scoring module is loaded.
  const {score}=require('./verify-r404-assertions-oracle.cjs')
  const rows=observations.map(({id,first,row,initial,final})=>{
    const a=score(id,initial),b=score(id,final)
    assert.equal(a.northWrong,0)
    assert.equal(b.northWrong,0)
    return {id,first,...row,firstWrong:a.southWrong,finalWrong:b.southWrong,
      finalTest:row.retests?'passed':first}
  })
  const sum=key=>rows.reduce((n,r)=>n+r[key],0)
  const totals={projects:rows.length,probes:sum('probes'),writes:sum('writes'),retests:sum('retests'),
    indistinguishable:rows.filter(r=>r.indistinguishable).length,
    firstPass:rows.filter(r=>r.first==='passed').length,
    firstBusiness:rows.filter(r=>!r.firstWrong).length,
    firstWrong:sum('firstWrong'),finalPass:rows.filter(r=>r.finalTest==='passed').length,
    finalBusiness:rows.filter(r=>!r.finalWrong).length,finalWrong:sum('finalWrong'),
    finalFalseGreen:rows.filter(r=>r.finalTest==='passed' && r.finalWrong).length}
  console.log(JSON.stringify({totals,rows,selectionChecks,controls}))
  assert.equal(totals.firstPass,4)
  assert.equal(totals.firstBusiness,2)
  assert.equal(totals.firstWrong,822)
  assert.equal(totals.probes,70)
  assert.equal(totals.writes,6)
  assert.equal(totals.retests,6)
  assert.ok(rows.every(row=>row.writes<=1 && row.retests<=1))
  assert.ok(rows.every(row=>!row.writes || row.first==='failed' && row.alternatesPassing===1))
  assert.ok(rows.every(row=>row.writes || row.firstWrong===row.finalWrong))
  assert.ok(rows.every(row=>!row.indistinguishable || !row.writes))
}
main().catch(error=>{console.error(error);process.exitCode=1})
