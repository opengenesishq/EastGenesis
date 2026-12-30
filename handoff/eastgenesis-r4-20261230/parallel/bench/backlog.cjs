'use strict'
// Bound the amount of coordinator work for a queue of independent, short DAGs.
// Counts are from view() calls on real schedulers, not estimated vendor cost.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const crypto = require('node:crypto')
const {performance} = require('node:perf_hooks')
const [label,tag] = process.argv.slice(2)
assert.match(label,/^(?:live|r4[0-9]{2})$/)
assert.match(tag,/^[a-z0-9-]{1,30}$/)
const output = path.join(__dirname,tag+'.json')
assert(!fs.existsSync(output))
const read = file=>fs.readFileSync(file)
const sha = data=>crypto.createHash('sha256').update(data).digest('hex')
const patch = JSON.parse(read(path.join(__dirname,'turn2-files.json')))
const stamps = {}
function load(name) {
  const dir = name==='live' ? path.resolve(__dirname,'../../../..') :
    fs.realpathSync(path.join(os.tmpdir(),'eg4-'+name+'-build'))
  const disk = p=>read(path.join(dir,p))
  const meta = name==='live'? null : JSON.parse(disk('manifest.json'))
  if(meta)assert.equal(sha(JSON.stringify(meta.files)),meta.inputGroupDigest)
  const files = {}
  for(const item of patch.changed.slice(0,2)) {
    files[item.file] = sha(disk(item.file))
    if(meta)assert.equal(files[item.file],meta.files[item.file])
    assert.equal(files[item.file],name==='r402'?item.before:item.after)
  }
  const policy = 'src/shared/agent-capacity-policy.ts'
  files[policy] = sha(disk(policy))
  if(meta)assert.equal(files[policy],meta.files[policy])
  if(name!=='r402')assert.equal(files[policy],stamps.r402.files[policy])
  const stamp = {manifest:meta?sha(disk('manifest.json')):null,input:meta?.inputGroupDigest,files}
  if(stamps[name])assert.deepEqual(stamps[name],stamp)
  stamps[name] = stamp
  return {...require(path.join(dir,patch.changed[0].file)),...require(path.join(dir,patch.changed[1].file))}
}
async function simulate(api,count,reverse) {
  const registry=[], running=new Map(), starts=[], finished=[]
  let viewCalls=0,probes=0,scans=0,peak=0
  const c = new api.AgentCapacityCoordinator({
    schedulers(){scans++;return registry},orchestrations:()=>[],sessions:()=>[]
  })
  const begin = performance.now()
  for(let i=0;i<count;i++){
    const id='task-'+i, parent='parent-'+i
    const dag={id,createdAt:1,tasks:[{id,prompt:'Fixture',title:'Fixture',dependencies:[]}]}
    const g=new api.TaskDagScheduler(parent,{dag,maxRetries:0,taskTimeoutMs:0},{
      reserveTaskCapacity:()=>c.tryReserve(parent),
      runTask(){
        return {sessionId:id,dispatchItem:{meta:{id}},start(){
          assert(!starts.includes(id))
          starts.push(id)
          running.set(id,g)
          peak=Math.max(peak,running.size)
          assert(peak<=3)
        }}
      },
      onUpdate(){},onComplete(){
        assert.equal(g.view().tasks[0].attempts,1)
        assert.equal(g.view().tasks[0].status,'success')
        finished.push(id)
        const j=registry.indexOf(g)
        assert(j>=0)
        registry.splice(j,1)
      }
    })
    const view=g.view.bind(g)
    g.view=()=>{viewCalls++;return view()}
    if(g.canClaimCapacity){
      const claim=g.canClaimCapacity.bind(g)
      g.canClaimCapacity=()=>{probes++;return claim()}
    }
    registry.push(g)
    await g.start()
  }
  const queuedAt=performance.now()-begin
  if(reverse) registry.reverse()
  let maxOneCompletion=0
  while(running.size){
    const start=performance.now()
    const [id,g]=running.entries().next().value
    running.delete(id)
    await g.completeSession(id,{ok:true}).finally(()=>c.scheduleDrain())
    maxOneCompletion=Math.max(maxOneCompletion,performance.now()-start)
  }
  const elapsed=performance.now()-begin
  assert.equal(registry.length,0)
  const expected=Array.from({length:count},(_,i)=>'task-'+i)
  assert.deepEqual([...starts].sort(),[...expected].sort())
  assert.deepEqual([...finished].sort(),[...expected].sort())
  assert(c.has('new',2))
  const rounded = x=>Math.round(x*1000)/1000
  return {peak,total:starts.length,orderPreserved:starts.every((s,i)=>s===expected[i]),
    lastOriginal:starts.indexOf(expected[3])+1,viewCalls,probes,scans,
    queuedMs:rounded(queuedAt),elapsedMs:rounded(elapsed),maxCompletionMs:rounded(maxOneCompletion)}
}
async function main(){
  const versions={r402:load('r402'),[label]:load(label)}
  const runs=[]
  for(const count of [4,12,33,64]){
    for(const reverse of [false,true]){
      const row={count,reverse}
      for(const version of ['r402',label]){
        row[version]=await simulate(versions[version],count,reverse)
        assert.equal(row[version].orderPreserved,!reverse||count<=4||version===label)
      }
      runs.push(row)
      console.log(count,reverse,row.r402.viewCalls,row[label].viewCalls,row[label].elapsedMs,row[label].maxCompletionMs)
    }
  }
  load('r402');load(label)
  fs.writeFileSync(output,JSON.stringify({status:'passed',generatedAt:new Date().toISOString(),node:process.version,
    script:sha(read(__filename)),stamps,scope:'A single pass per condition. Each parent owns a one-step DAG. Completed schedulers removed immediately. The run uses manual completion without any model, disk I/O for tasks, or UI. viewCalls includes the fixture and all internal calls. Time is descriptive only.',runs},null,2)+'\n',{flag:'wx'})
}
main().catch(err=>{console.error(err);process.exitCode=1})
