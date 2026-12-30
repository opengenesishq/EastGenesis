'use strict'
// Run the same immutable workloads against the two experimental copies.
// Substitute class loading, labels and pin validation only.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createRequire} = require('node:module')
const hash = x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const read = file=>fs.readFileSync(file)
const [tag] = process.argv.slice(2)
const kind='held-sibling'
assert(['bench','fairness','backlog','rolling','held-sibling'].includes(kind))
assert.match(tag,/^[a-z0-9-]{1,28}$/)
const output = path.join(__dirname,tag+'.json')
assert(!fs.existsSync(output))
const program = read(__filename).toString()
const patch = JSON.parse(read(path.join(__dirname,'rotate2-files.json')))
assert.equal(hash(read(path.join(__dirname,'rotate2.patch'))),patch.patch)
const roots = {first:'eg4-r403-build',second:'eg4-rotate2-addon'}
const dag = 'src/main/agent/dag-scheduler.ts'
const policy = 'src/shared/agent-capacity-policy.ts'
const stamp = {node:process.version,script:hash(read(__filename)),workload:hash(program)}
function load(tag) {
  const root=fs.realpathSync(path.join(os.tmpdir(),roots[tag]))
  const original=JSON.parse(read(path.join(root,'manifest.json')))
  assert.equal(original.inputGroupDigest,patch.base)
  assert.equal(hash(read(path.join(root,'manifest.json'))),patch.manifest)
  const compiler=createRequire(path.join(root,'package.json'))('esbuild')
  const files={}
  for(const e of patch.changed) {
    files[e.file]=hash(read(path.join(root,e.file)))
    assert.equal(files[e.file],e[tag==='first'?'before':'after'])
    assert.equal(e.before,original.files[e.file])
  }
  files[dag]=hash(read(path.join(root,dag)))
  assert.equal(files[dag],original.files[dag])
  files[policy]=hash(read(path.join(root,policy)))
  assert.equal(files[policy],original.files[policy])
  const pin={files,compiler:compiler.version}
  if(stamp[tag])assert.deepEqual(stamp[tag],pin)
  stamp[tag]=pin
  const compiled=(file,shared)=>{
    const bytes=read(path.join(root,file))
    assert.equal(hash(bytes),files[file])
    const mod={exports:{}}
    const {code}=compiler.transformSync(bytes.toString(),{target:'node24',loader:'ts',format:'cjs'})
    new Function('module','exports','require',code)(mod,mod.exports,id=>{
      assert.equal(id,'../../shared/agent-capacity-policy')
      assert(shared)
      return shared
    })
    return mod.exports
  }
  const shared=compiled(policy)
  return {...compiled(patch.changed[0].file,shared),...compiled(dag,shared)}
}
const api={first:load('first'),second:load('second')}
const check=()=>{load('first');load('second');return JSON.parse(JSON.stringify(stamp))}
const save=data=>{
  check()
  fs.writeFileSync(output,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
}
async function measure(key,held,order,reverse) {
  const {AgentCapacityCoordinator,TaskDagScheduler} = api[key]
  const registry = [], active = new Map(), submitted = [], starts = [], finished = [], trace = []
  const coordinator = new AgentCapacityCoordinator({
    schedulers:()=>registry, sessions:()=>[],orchestrations:()=>[]
  })
  async function enqueue(parent,id) {
    submitted.push(id)
    const task = {id,prompt:'Fixture',title:'Fixture',dependencies:[]}
    const g = new TaskDagScheduler(parent,{dag:{id,createdAt:1,tasks:[task]},maxRetries:0,taskTimeoutMs:0},{
      reserveTaskCapacity:()=>coordinator.tryReserve(parent),
      runTask() {
        return {sessionId:id,dispatchItem:{meta:{id}},start(){
          assert(!starts.includes(id))
          starts.push(id)
          active.set(id,{parent,g})
          const owners = [...active.values()].map(row=>row.parent)
          assert(owners.length<=6 && new Set(owners).size<=3 && owners.filter(val=>val===parent).length<=2)
        }}
      },
      onUpdate(){},onComplete(){finished.push(id)}
    })
    registry.push(g)
    await g.start()
  }
  async function finish(id) {
    assert(active.has(id),'unknown '+id)
    const {g}=active.get(id)
    active.delete(id)
    await g.completeSession(id,{ok:true}).finally(()=>coordinator.scheduleDrain())
    trace.push({finished:id,active:[...active.keys()]})
    // The one-step probe completes immediately once admitted. This leaves
    // the A/B/C completion stream comparable even after D has finished.
    if(active.has('d'))await finish('d')
    if(active.has('e'))await finish('e')
  }
  for(const batch of [0,1])for(const p of 'abc')await enqueue(p,p+batch)
  for(const p of 'de')await enqueue(p,p)
  for(let n=2;n<=12;n++)for(const p of 'abc')await enqueue(p,p+n)
  assert.equal(submitted.length,41)
  if(reverse)registry.reverse()
  const slow=[...held].map(id=>id+'1')
  let firstVacancy=null
  for(const p of order)await finish(p+'0')
  // Give the oldest runnable non-held child the next completion. D and E
  // each complete immediately. Parent admission order remains D before E.
  const history=[]
  for(let i=0;i<12;i++){
    for(const id of slow)assert(active.has(id))
    if(held.length===3)assert(!starts.includes('d')&&!starts.includes('e'))
    history.push(active.size)
    const id=[...active.keys()].find(id=>!slow.includes(id))
    assert(id,'unheld work remains')
    await finish(id)
  }
  const beforeRelease=starts.includes('d')
  const prefix=[...starts]
  for(const id of slow)if(active.has(id)){
    await finish(id)
    if(firstVacancy===null&&starts.includes('d'))firstVacancy=id
  }
  while(active.size)await finish(active.keys().next().value)
  assert(starts.indexOf('d')<starts.indexOf('e'))
  assert.equal(starts.length,submitted.length)
  assert.deepEqual([...starts].sort(),[...submitted].sort())
  assert.deepEqual([...finished].sort(),[...submitted].sort())
  assert(registry.every(g=>g.view().tasks.every(t=>t.status==='success'&&t.attempts===1)))
  assert([...'abcde'].every(p=>coordinator.has(p,2)))
  return {beforeRelease,firstD:starts.indexOf('d')+1,firstE:starts.indexOf('e')+1,firstVacancy,
    wait:trace.findIndex(t=>t.active.includes('d'))+1,history,prefix,starts,
    completions:trace.map(t=>t.finished),total:starts.length}
}
async function main(){
 const rows=[]
 for(const held of ['','a','b','c','ab','ac','bc','abc'])
 for(const order of ['abc','acb','bac','bca','cab','cba'])
 for(const reverse of [false,true]){
   const first=await measure('first',held,order,reverse)
   const second=await measure('second',held,order,reverse)
   assert(first.total===41&&second.total===41)
   rows.push({held,order,reverse,first,second})
 }
 for(const n of [0,1,2,3])for(const key of ['first','second']){
   const group=rows.filter(r=>r.held.length===n).map(r=>r[key])
   console.log(n,key,group.length,group.filter(r=>r.beforeRelease).length,
     Math.min(...group.map(r=>r.wait)),Math.max(...group.map(r=>r.wait)),
     Math.min(...group.flatMap(r=>r.history)),Math.max(...group.flatMap(r=>r.history)))
 }
 save({status:'completed',generatedAt:new Date().toISOString(),identity:stamp,
  scope:'Same 41 submissions. Six completion orders followed by 12 oldest non-held completions. D/E finish immediately. No model, desktop or timers.',
  rows})
}
main().catch(err=>{console.error(err);process.exitCode=1})
