'use strict'
// A held sibling and two fast parents exercise the limits of admission fairness.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const crypto = require('node:crypto')
const [candidate,name] = process.argv.slice(2)
assert.match(candidate,/^r4[0-9]{2}$/)
assert.match(name,/^[a-z0-9-]{1,30}$/)
const file = path.join(__dirname,name+'.json')
assert(!fs.existsSync(file),'fresh output required')
const read = f => fs.readFileSync(f)
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const patch = JSON.parse(read(path.join(__dirname,'turn2-files.json')))
const final = JSON.parse(read(path.join(__dirname,'hot3-files.json')))
for (const entry of patch.changed) {
  const changed = final.changed.find(x=>x.file===entry.file)
  assert.equal(changed.before,entry.after)
  entry.after=changed.after
}
const policy = 'src/shared/agent-capacity-policy.ts'
const stamps = {}
function load(tag) {
  const dir = tag==='live' ? path.resolve(__dirname,'../../../..') :
    fs.realpathSync(path.join(os.tmpdir(),'eg4-'+tag+'-build'))
  const bytes = tag==='live'? null : read(path.join(dir,'manifest.json'))
  const manifest = bytes && JSON.parse(bytes)
  if (manifest) {
    assert.equal(hash(JSON.stringify(manifest.files)),manifest.inputGroupDigest)
    assert.equal(hash(JSON.stringify(manifest.outputs)),manifest.outputGroupDigest)
    if(tag==='r402')assert.equal(manifest.inputGroupDigest,patch.base)
  }
  const files = {}
  for (const item of [...patch.changed,{file:policy}]) {
    const digest = hash(read(path.join(dir,item.file)))
    if(manifest)assert.equal(digest,manifest.files[item.file])
    if(item.file!==policy)assert.equal(digest,tag==='r402'?item.before:item.after)
    if(item.file===policy && tag!=='r402')assert.equal(digest,stamps.r402.files[policy])
    files[item.file] = digest
  }
  const stamp = {manifest:bytes&&hash(bytes),input:manifest?.inputGroupDigest,
                 output:manifest?.outputGroupDigest,files}
  if(stamps[tag])assert.deepEqual(stamps[tag],stamp)
  stamps[tag] = stamp
  return {...require(path.join(dir,patch.changed[0].file)),...require(path.join(dir,patch.changed[1].file))}
}
async function measure(tag,held,order) {
  const {AgentCapacityCoordinator,TaskDagScheduler} = load(tag)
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
    if (id!=='d' && active.has('d'))await finish('d')
  }
  const other=[...'abc'].filter(p=>p!==held)
  for(const batch of [0,1])for(const p of 'abc')await enqueue(p,p+batch)
  assert.equal(active.size,6)
  await enqueue('d','d')
  assert(!active.has('d'))
  for(const p of 'abc')await enqueue(p,p+'2')
  for(let n=3;n<=20;n++)for(const p of other)await enqueue(p,p+n)
  assert.equal(submitted.length,46)
  // The completion stream up to releasing the slow child is identical except
  // for a permutation of the first three completions. Never rely on timers.
  for(const p of order)await finish(p+'0')
  for(let n=1;n<=17;n++)for(const p of other)await finish(p+n)
  assert(active.has(held+'1'))
  const startedBeforeRelease=starts.includes('d')
  await finish(held+'1')
  while(active.size)await finish(active.keys().next().value)
  assert.equal(starts.length,submitted.length)
  assert.deepEqual([...starts].sort(),[...submitted].sort())
  assert.deepEqual([...finished].sort(),[...submitted].sort())
  assert(registry.every(g=>g.view().tasks.every(t=>t.status==='success'&&t.attempts===1)))
  assert([...'abcd'].every(p=>coordinator.has(p,2)))
  const firstDPosition=starts.indexOf('d')+1
  const waitedCompletions=trace.findIndex(r=>r.active.includes('d'))+1
  assert(waitedCompletions>0)
  return {held,order,startedBeforeRelease,firstDPosition,waitedCompletions,
    activeBeforeRelease:trace.filter(t=>t.finished!=='d')[36].active.length,heldReleasedAfter:38,
    submitted,starts,completions:trace.map(t=>t.finished),total:starts.length}
}
async function main() {
  const rows={}
  for(const tag of ['r402',candidate]) {
    rows[tag]=[]
    for (const held of 'abc')for(const order of ['abc','acb','bac','bca','cab','cba']){
      const row=await measure(tag,held,order)
      if(tag!== 'r402'){
        const ref=rows.r402[rows[tag].length]
        assert.deepEqual(row.submitted,ref.submitted)
        assert.deepEqual(row.completions.filter(id=>id!=='d').slice(0,38),ref.completions.filter(id=>id!=='d').slice(0,38))
      }
      rows[tag].push(row)
      console.log(tag,held,order,row.firstDPosition,row.waitedCompletions,row.startedBeforeRelease,row.activeBeforeRelease)
    }
    load(tag)
  }
  fs.writeFileSync(file,JSON.stringify({status:'completed',generatedAt:new Date().toISOString(),
    scope:'One held child through 37 other A/B/C completions. D completes as soon as admitted. All 46 tasks submitted before first completion. No models, desktop, cancellation or timers.',
    node:process.version,script:hash(read(__filename)),stamps,rows},null,2)+'\n',{flag:'wx'})
}
main().catch(err=>{console.error(err);process.exitCode=1})
