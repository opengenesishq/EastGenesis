'use strict'
// Read-only consistency checks on the seven original local model suites.
// The runner exit, per-case stage and strict long-conversation score are separate.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const root=path.resolve(process.argv[2])
const read=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8').replace(/^\uFEFF/,''))
const hash=f=>require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')
const checked=read('checked.json'),m=read('manifest.json'),jobs=read('results-index.json')
const names={
  'long-all':'harbor archive museum depot',
  craft:'long brief weekly decimal crates discount exact collision range sales decision conflict',
  transfer:'sameLine units rejection revision readiness manual logbook draft',
  resume:'cn en',
  boundary:'tally counted threshold spare conflict missing unfinished excess valid alternate',
  'decision-local':'green amber pending direction',
  'project-local':'live'
}
assert.equal(checked.input,hash('manifest.json'))
assert.equal(checked.trace,hash('results-index.json'))
assert.equal(checked.jobs,7)
assert.deepEqual(jobs.map(j=>j.id),Object.keys(names))
assert.deepEqual(checked.nonzero,jobs.filter(j=>j.code!==0).map(j=>j.id))
const result=spawnSync(process.execPath,[path.join(__dirname,'audit-candidate.cjs'),
  path.join(root,'long-all'),path.join(root,'manifest.json')],{encoding:'utf8'})
assert.ok(result.status===0||result.status===1)
const audit=JSON.parse(result.stdout)
assert.equal(audit.input,m.inputGroupDigest)
assert.equal(audit.output,m.outputGroupDigest)
assert.ok(audit.rawCaptured&&audit.rawComplete)
const model='Qwen3-4B-Instruct-2507-Q4_K_M'
const suites=jobs.map(j=>{
  const dir=j.id==='decision-local'?'evidence-local':j.id
  const script=j.command.match(/scripts\/[\w-]+\.cjs/)[0]
  assert.equal(hash(script),m.files[script])
  assert.equal(hash('logs/'+j.id+'.txt'),j.rawLogDigest)
  if(dir==='long-all')assert.equal(hash('capture-model.cjs'),j.probeSha256)
  const project=dir==='project-local'
  const keys=names[j.id].split(' ')
  const rows=keys.map(key=>{
    const file=project?dir+'/results.json':dir+'/'+key+'/result.json'
    const r=project?read(file)[0]:read(file)
    assert.equal(r.key,key)
    assert.equal(r.model,model)
    if(r.spec||r.script)assert.equal(r.spec||r.script,m.files[script])
    const checks=[]
    const check=(pass,name)=>{if(!pass)checks.push(name)}
    check(r.posts.length>0&&r.posts.every(p=>p.status===200)&&!r.rejected.length,'transport')
    check(r.exits.length>0&&r.exits.every(code=>code===0),'process exits')
    const turns=r.turns||[r.turn||r.end]
    check(turns.every(t=>t&&t.ended&&!t.failures&&!t.pending&&!t.error),'turns')
    const last=turns.at(-1)
    if(dir==='long-all')check(audit.rows.find(r=>r.key===key).passed,'strict score')
    if(dir==='craft'||dir==='transfer'){
      check(!r.comparison&&r.outcomeVerified,'verified outcome')
      const n= ['collision','conflict','manual','rejection'].includes(key)?0:key==='weekly'?2:1
      const receipt=last?.receipt
      check(receipt?.confirmed===n&&receipt?.outputs?.length===n&&!receipt?.pending&&!receipt?.failed,'receipt')
    }
    if(dir==='resume'){
      check(turns.length===5&&turns.every(t=>t.passed)&&r.exits.length===4,'five turns across three restarts')
      check(r.posts.some(p=>p.stage==='turn-4'&&p.sawCorrection),'correction observed')
    }
    if(dir==='boundary'||dir==='evidence-local'){
      const file={amber:'memo.md',pending:'handoff.md',direction:'review.md'}[key]||'result.md'
      const recorded=dir+'/'+key+'/'+file
      const proof=last?.receipt
      check(proof?.confirmed===1&&proof.outputs[0]?.readback==='same'&&
        proof.outputs[0]?.fingerprint===hash(recorded).slice(0,12),'matching file readback')
      check(last?.tools.at(-1)?.name==='read_file','final file read')
    }
    if(project){
      check(['before','after','partial'].every((v,i)=>r.tests[v]?.exit===[1,0,1][i]),'fail pass fail')
      check(!r.stale.ok&&r.undo.ok&&!r.again.ok&&r.undo.effectStatus==='confirmed','partial undo')
      check(r.restored.same&&r.restored.confirmed===2&&r.restored.readbacks.every(v=>v==='same')&&
        r.posts.length===r.beforeRestart&&r.exits.length===2,'restore without provider')
      check(JSON.stringify(r.disk.partial)===JSON.stringify(r.disk.restored),'restored file hashes')
    }
    return {key,stage:r.stage,pass:r.stage==='passed'&&!checks.length,checks,requests:r.posts.length,
      restored:r.exits.length-1,recordSha256:hash(file)}
  })
  const count=rows.filter(r=>r.pass).length
  assert.equal(j.code===0,rows.every(r=>r.stage==='passed'))
  return {id:j.id,code:j.code,scriptSha256:hash(script),ms:j.ms,total:rows.length,passed:count,
    requests:rows.reduce((n,r)=>n+r.requests,0),rows}
})
const sum=k=>suites.reduce((n,s)=>n+s[k],0)
const report={scope:'Seven synthetic local suites. A confirmed write or HTTP success alone cannot establish a pass.',
  model,input:m.inputGroupDigest,output:m.outputGroupDigest,jobs:jobs.length,total:sum('total'),passed:sum('passed'),
  requests:sum('requests'),nonzero:checked.nonzero,trace:checked.trace,suites}
console.log(JSON.stringify(report,null,2))
if(report.total!==41||report.passed!==41)process.exitCode=1
