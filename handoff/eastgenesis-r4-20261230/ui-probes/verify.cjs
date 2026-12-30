'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const digest=f=>require('node:crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex')
function verify(base,out){
  const read=f=>JSON.parse(fs.readFileSync(path.join(out,f),'utf8'))
  const runs=read('runs.json')
  const summary={synthetic:true,scope:'Isolated UI and runtime fixtures only. No human, real provider or installer acceptance.',candidate:runs.hashes.manifest??null,rows:[],evidence:{},complete:false}
  assert.deepEqual(Object.keys(runs.steps).sort(),['css','filters','find','history','layout','mode','runtime','tall'])
  for(const [key,sha] of Object.entries(runs.hashes))if(key.startsWith('out/')||key.startsWith('scripts/'))assert.equal(digest(path.join(base,key)),sha,key)
  if(summary.candidate)assert.equal(digest(path.join(base,'manifest.json')),summary.candidate.sha256)
  function record(id,names,check){
    const row={id,names,passed:false}
    summary.rows.push(row)
    try{
      const data=names.map(f=>{
        summary.evidence[f]=digest(path.join(out,f))
        const step=f.split(/[./]/)[0]
        assert.equal(runs.steps[step]?.exit,0,step+' not completed')
        const data=read(f)
        for(const k of ['errors','warnings','network','violations','requestsBlocked','requests','forbidden'])if(data[k])assert.deepEqual(data[k],[])
        for(const [key,sum] of Object.entries(data.sources||{}))assert.equal(digest(path.join(base,key)),sum,key)
        for(const [key,sum] of Object.entries(data.hashes||{})){
          if(Object.hasOwn(runs.adapted,key))assert.equal(runs.adapted[key],sum,key)
          else assert.equal(digest(path.join(base,step==='filters'?'out':'',key)),sum,key)
        }
        for(const [key,sum] of Object.entries(data.loaded||{}))assert.equal(digest(path.join(base,'out/renderer',key)),sum,key)
        const proof=data.screenshots||data.screens||data.rows?.flatMap(row=>row.screens)||[]
        const listed=Array.isArray(proof)?proof:Object.keys(proof)
        if(step!=='runtime'){
          assert(listed.length>0)
          assert.deepEqual(listed.sort(),fs.readdirSync(path.join(out,step)).filter(f=>f.endsWith('.png')).sort())
          if(!Array.isArray(proof))for(const key of listed)assert.equal(digest(path.join(out,step,key)),proof[key])
        }
        return data
      })
      row.metrics=check(...data)
      row.passed=true
    }catch(e){row.error=e.message.slice(0,180)}
    console.log(id,row.passed?'PASS':'FAIL',row.metrics||row.error)
  }
  record('MODE-01',['mode/report.json','runtime.json'],(ui,r)=>{
    const ids=[]
    for(const win of ['main','task'])for(const mode of ['view','plan','execute'])for(const method of ['click','enter']){
      const id=[win,mode,method].join('-')
      const c=ui.cases.find(s=>s.id===id)
      assert(c?.ok && c.visible.onScreen && c.visible.mode===mode && c.ui.configured===mode && c.backend.final===mode,id)
      assert.equal(c.ui.submissions.length,1)
      assert.equal(c.ui.submissions[0].taskStrategy,mode)
      ids.push(id)
    }
    assert(ui.pendingPlanAndReplay && ui.staleWindowAndValidation)
    assert(ui.cases.length>=25 && ui.cases.every(c=>c.ok))
    assert(ui.contracts.length>=24 && ui.contracts.every(c=>c.final===c.expected))
    assert(ui.local.length>=11 && ui.local.every(c=>c.ok))
    assert(r.cases.length>=12 && r.localPlanCases.length>=16)
    return {ids,ui:ui.cases.length,contracts:ui.contracts.length,drafts:ui.local.length,runtime:r.cases.length,localPlans:r.localPlanCases.length}
  })
  record('UI-01',['layout/results.json','css/results.json'],(...sets)=>sets.map((s,i)=>{
    assert.equal(s.built,!!i)
    assert(s.samples.length===23 && s.checks.length>=318 && s.checks.every(c=>c.ok))
    const running=s.samples.filter(c=>c.followUp), files=running.filter(c=>c.followUp.withFiles)
    assert.equal(files.length,9)
    assert(files.every(c=>c.followUp.initial))
    assert.equal(running.length,15)
    assert(running.every(c=>c.followUp.afterFocus && c.followUp.unchangedDraft && c.followUp.reasonStillVisible))
    const count=label=>s.checks.filter(c=>c.tag===label&&c.ok).length
    const blocked=count('blocked reason present and fully visible')
    const approval=count('first request decision buttons initially in view')
    const stop=count('stop remains available')
    assert.equal(blocked,12);assert.equal(approval,12);assert.equal(stop,15)
    return {css:i?'built':'source',scenarios:s.samples.length,checks:s.checks.length,initial:files.length,focus:running.length,blocked,approval,stop}
  }))
  record('UI-02',['filters/electron-flow.json'],s=>{
    assert.equal(s.outcome,'passed')
    assert.deepEqual(s.rows.map(r=>r.id).sort(),['360-en-dark-compact','360-en-light-comfortable','360-zh-dark-compact','360-zh-light-comfortable'])
    return s.rows.map(r=>{
      assert(r.finished && r.width===360 && r.checks.every(c=>c.pass))
      assert(r.outcomes.draftPersisted && !r.outcomes.enterTriggeredRuntime && !r.ipc['sessions:send'])
      for(const action of ['pointer','keyboard']){
        const selected=r.checks.filter(c=>c.id.startsWith(action+' selects ')).map(c=>c.id)
        assert.equal(new Set(selected).size,5)
      }
      return {id:r.id,checks:r.checks.length,pointer:5,keyboard:5,draft:true,sends:0}
    })
  })
  record('UI-03',['find/report.json','history/report.json','tall/report.json'],(...sets)=>sets.map((s,i)=>{
    assert(s.cases.length===4 && s.checks.length>=[101,234,234][i] && s.checks.every(c=>c.ok))
    return {scenario:['find','history','tall'][i],checks:s.checks.length,frames:s.summary.frames}
  }))
  for(const f of ['runs.json','filters.log','mode.log','runtime.log','layout.log','css.log','find.log','history.log','tall.log'])summary.evidence[f]=digest(path.join(out,f))
  for(const k of ['mode','filters','layout','css','find','history','tall']){
    for(const p of fs.readdirSync(path.join(out,k)).filter(f=>f.endsWith('.png')))summary.evidence[k+'/'+p]=digest(path.join(out,k,p))
  }
  summary.verifier=digest(__filename)
  summary.complete=runs.complete && summary.rows.every(r=>r.passed)
  const destination=path.join(out,'summary.json')
  if(fs.existsSync(destination)){
    const saved=read('summary.json')
    assert.deepEqual(summary.rows,saved.rows,'Recorded UI results changed')
    assert.deepEqual(summary.evidence,saved.evidence,'Recorded evidence changed')
    assert.equal(summary.complete,saved.complete,'Recorded UI status changed')
    assert.deepEqual(summary.candidate,saved.candidate??null,'Candidate binding changed')
  } else fs.writeFileSync(destination,JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
  if(!summary.complete)process.exitCode=1
}
module.exports=verify
if(require.main===module)verify(path.resolve(process.argv[2]),path.resolve(process.argv[3]))
