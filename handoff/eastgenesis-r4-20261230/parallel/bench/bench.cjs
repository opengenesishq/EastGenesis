'use strict'
// Both inputs use the real capacity coordinator and DAG scheduler. This host
// replaces models, child provisioning and persistence with bounded async waits.
const assert=require('node:assert/strict')
const {performance}=require('node:perf_hooks')
const {setTimeout:wait}=require('node:timers/promises')
const loader=require('./loader.cjs')
const save=loader.output(process.argv[2])
const identity=loader.inputs('bench.cjs')
const repeats=Number(process.argv[3]||21)
assert(Number.isSafeInteger(repeats)&&repeats>=1&&repeats<=51)
const variants={r3:loader.load('r3'),r402:loader.load('r402')}
const scenarios={
  'direct':{mode:'start',parents:3,width:2,provision:[4,4,4],work:32},
  'queued':{mode:'drain',parents:3,width:2,provision:[4,4,4],work:48},
  'slow-first':{mode:'drain',parents:3,width:2,provision:[20,1,1],work:10},
  'mixed-late':{mode:'drain',parents:3,width:2,provision:[1,1,20],work:10},
  'fourth':{mode:'start',parents:4,width:2,provision:[1,1,1,1],work:14},
  'deep':{mode:'start',parents:1,width:8,provision:[0],work:7,chain:4,isolated:true},
  'shared':{mode:'start',parents:1,width:8,provision:[0],work:7,chain:4,isolated:false},
  'wide':{mode:'start',parents:1,width:33,provision:[0],work:3},
  'provision-fault':{mode:'drain',parents:3,width:1,provision:[15,1,1],work:10,fail:'provision'},
  'finalizer-fault':{mode:'drain',parents:3,width:1,provision:[12,1,1],work:8,fail:'finalizer'},
  'chain-queue':{mode:'start',parents:4,width:12,provision:[0,0,0,0],work:3,chain:12,shortD:true}
}
const round=value=>Math.round(value*1000)/1000
function tasks(p,s) {
  const width=p==='d'&&s.shortD?1:s.width
  return Array.from({length:width},(_,i)=>({
    id:p+i,title:'Local test',prompt:'Local test',
    dependencies:s.chain&&i>Math.max(0,width-s.chain)?[p+(i-1)]:[]
  }))
}
async function measure(api,scenario){
  const s=scenarios[scenario]
  const registry=new Map(), graphs=[], sessions=new Map(), inflight=new Set()
  const cap=new api.AgentCapacityCoordinator({
    schedulers:()=>registry.values(), sessions:()=>sessions.values(), orchestrations:()=>[]
  })
  const parents='abcd'.slice(0,s.parents).split('')
  const expected=parents.flatMap(p=>tasks(p,s).map(t=>t.id))
  const children=[], attempts=[], completions=[], denied=[], errors=[], violations=[]
  let t0=performance.now(), peak=0, parentPeak=0, ownerPeak=0, workPeak=0, finalizerCalls=0
  const now=()=>round(performance.now()-t0)
  function track(promise){
    inflight.add(promise)
    promise.then(()=>inflight.delete(promise),err=>{
      inflight.delete(promise)
      errors.push(err)
    })
  }
  function inspect(){
    let active=0, owners=0
    for(const g of registry.values()){
      const n=g.view().tasks.filter(t=>t.status==='running').length
      if(n>2) violations.push('per-parent')
      ownerPeak=Math.max(ownerPeak,n)
      if(n) owners++
      active+=n
    }
    if(owners>3 || active>6 || sessions.size>6) violations.push('global')
    peak=Math.max(peak,active)
    parentPeak=Math.max(parentPeak,owners)
    workPeak=Math.max(workPeak,sessions.size)
  }
  for(const [i,parent] of parents.entries()){
    const dag={id:'test-'+parent,createdAt:1,tasks:tasks(parent,s)}
    let scheduler
    scheduler=new api.TaskDagScheduler(parent,{dag,taskTimeoutMs:0,maxRetries:0,isolated:s.isolated!==false},{
      reserveTaskCapacity:task=>{
        const lease=cap.tryReserve(parent)
        if(!lease) denied.push(task.id)
        return lease
      },
      async runTask(task,context) {
        const id=task.id
        attempts.push({id,at:now(),attempt:context.attempt})
        inspect()
        if(context.dependencyResults.some(r=>r.status!=='success')) violations.push('dependency')
        if(s.provision[i]) await wait(s.provision[i])
        if(s.fail && parent==='a') throw new Error('controlled-provision-fault')
        const meta={id,parentSessionId:parent,status:'running'}
        return {sessionId:id,dispatchItem:{meta},start(){
          const row={id,at:now()}
          children.push(row)
          if(sessions.has(id)||!scheduler.hasSession(id)) violations.push('registration')
          sessions.set(id,meta)
          inspect()
          track((async()=>{
            await wait(s.work)
            row.finish=now()
            sessions.delete(id)
            await scheduler.completeSession(id,{ok:true,resultText:'ok'}).finally(()=>cap.scheduleDrain())
          })())
        }}
      },
      onUpdate(){inspect()},
      async onComplete(view){
        if(parent==='a'&&s.fail==='finalizer'&&++finalizerCalls===1) throw new Error('controlled-finalizer-fault')
        completions.push({id:parent,at:now(),status:view.status})
        registry.delete(dag.id)
        // Match the separate notification on successful graph finalization.
        track(cap.scheduleDrain())
      }
    })
    registry.set(dag.id,scheduler)
    graphs.push(scheduler)
  }
  const initial=[]
  if(s.mode==='drain'){
    const hold=parents.map(p=>cap.reserveDirect(p,2))
    await Promise.all(graphs.map(g=>g.start()))
    const before=graphs.flatMap(g=>g.view().tasks)
    assert(before.every(t=>t.attempts===0&&t.status==='waiting'))
    assert.equal(attempts.length,0)
    initial.push(...denied.splice(0))
    hold.forEach(release=>release())
  }
  const trapped=[],previous=console.error
  try {
    console.error=(...args)=>{
      if(!args.some(a=>a?.message==='controlled-finalizer-fault')) errors.push(new Error('Unexpected scheduler exception'))
      trapped.push(now())
    }
    t0=performance.now()
    if(s.mode==='drain') track(cap.scheduleDrain())
    else for(const g of graphs) track(g.start())
    // No periodic poke. Record a lost wake as a dormant graph, without an
    // artificial extra scan. Drain all promises including nested completions.
    while(inflight.size) await Promise.allSettled([...inflight])
  } finally {
    console.error=previous
  }
  const settle=now()
  if(errors.length)throw errors[0]
  const views=graphs.map(g=>g.view())
  const flat=views.flatMap(v=>v.tasks)
  const starts=children.map(c=>c.id), unique=new Set(starts)
  const failed=flat.filter(t=>t.status==='failed').map(t=>t.task.id)
  const missing=expected.filter(id=>!(s.fail&&id==='a0')&&!unique.has(id))
  const nonterminal=flat.filter(t=>['waiting','running'].includes(t.status)).map(t=>t.task.id)
  const repeated=starts.length-unique.size
  const success=flat.filter(t=>t.status==='success').length
  const terminal=nonterminal.length===0
  const allNotified=completions.length===parents.length&&new Set(completions.map(c=>c.id)).size===parents.length
  if(views.some((v,i)=>v.tasks.some((task,j)=>task.task.id!==tasks(parents[i],s)[j].id)))violations.push('presentation-order')
  if(flat.some(t=>t.attempts>1||t.sessionIds.length>1)) violations.push('attempt-limit')
  if(attempts.length!==new Set(attempts.map(row=>row.id)).size) violations.push('repeated-provision')
  if(sessions.size || parents.some(p=>!cap.has(p,2))) violations.push('retained-capacity')
  if(s.isolated===false&&starts.slice(0,4).join()!=='a0,a1,a2,a3')violations.push('shared-reordering')
  if(s.fail && failed.join()!=='a0') violations.push('wrong-failure')
  if(!s.fail && failed.length) violations.push('unexpected-failure')
  const firstByParent=Object.fromEntries(parents.map(p=>[p,children.find(c=>c.id.startsWith(p))?.at??null]))
  const allDone=terminal&&allNotified&&missing.length===0&&repeated===0&&!violations.length
  return {settleMs:settle, completeMs:allDone?settle:null, firstStartMs:children[0]?.at??null,
    firstByParent, lastStartMs:children.at(-1)?.at??null, peak,workPeak,parentPeak,ownerPeak,
    expected:expected.length,success,failed,missing,nonterminal,repeated,allNotified,violations,
    initialBlocked:initial.length,blocked:denied.length,controlledErrors:trapped.length,
    attempts,children,completions}
}
function distribution(values){
  const sorted=values.filter(n=>typeof n==='number').sort((a,b)=>a-b), n=sorted.length
  if(!n)return {count:0,median:null,p95:null}
  return {count:n,median:round((sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2),p95:sorted[Math.ceil(.95*n)-1]}
}
function summarize(rows){
  const total=k=>rows.reduce((n,r)=>n+(Array.isArray(r[k])?r[k].length:r[k]),0)
  const dist=k=>distribution(rows.map(r=>r[k]))
  const max=k=>Math.max(...rows.map(r=>r[k]))
  const firstParents=Object.keys(rows[0].firstByParent)
  return {rounds:rows.length, initial:{firstStartMs:rows[0].firstStartMs,completeMs:rows[0].completeMs,
    order:rows[0].children.map(c=>c.id)}, firstStartMs:dist('firstStartMs'),
    firstByParent:Object.fromEntries(firstParents.map(p=>[p,distribution(rows.map(row=>row.firstByParent[p]))])),
    lastStartMs:dist('lastStartMs'), completeMs:dist('completeMs'),settleMs:dist('settleMs'),peak:max('peak'),
    workPeak:max('workPeak'),ownerPeak:max('ownerPeak'),parentPeak:max('parentPeak'),
    expected:total('expected'),successful:total('success'),controlledFailures:total('failed'),
    missing:total('missing'),repeated:total('repeated'),violations:total('violations'),
    incompleteGraphs:rows.filter(r=>!r.allNotified).length,controlledErrors:total('controlledErrors')}
}
async function main(){
  const results={}
  for(const [index,label] of Object.keys(scenarios).entries()){
    const runs={r3:[],r402:[]}
    for(let n=0;n<repeats;n++){
      const order=(index+n)%2?['r402','r3']:['r3','r402']
      for(const version of order)runs[version].push(await measure(variants[version],label))
    }
    const r3=summarize(runs.r3), r402=summarize(runs.r402)
    results[label]={summary:{r3,r402},runs}
    console.log(label,'n',repeats,'medians',r3.completeMs.median,r402.completeMs.median,
      'missing',r3.missing,r402.missing,'violations',r3.violations,r402.violations)
  }
  assert.deepEqual(loader.inputs('bench.cjs'),identity)
  save({schemaVersion:1,generatedAt:new Date().toISOString(),identity,scenarios,repeats,
    scope:'Actual DAG and capacity classes only. Local in-process timed waits replace I/O and child work. Runs alternate variant order by scenario and repetition. No warmup discarded. Null completion means the graph did not finish or safety checks failed. First=start callback, not reservation. P95=nearest rank.',results})
}
main().catch(err=>{console.error(err);process.exitCode=1})
