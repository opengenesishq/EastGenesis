'use strict'
// Compare identical finite arrival streams even when a refill is intentionally held.
// Choose the oldest active child to complete, and submit all 36 arrivals before draining.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const crypto = require('node:crypto')
const [candidate,name] = process.argv.slice(2)
assert.match(candidate,/^(?:live|r4[0-9]{2})$/)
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
async function measure(tag,n) {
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
  async function finishOldest(added) {
    const id = active.keys().next().value
    assert(active.has(id))
    const {g} = active.get(id)
    active.delete(id)
    await g.completeSession(id,{ok:true}).finally(()=>coordinator.scheduleDrain())
    trace.push({added,finished:id,active:[...active.keys()]})
  }
  for(const batch of [0,1])for(const p of 'abc')await enqueue(p,p+batch)
  assert.equal(active.size,6)
  await enqueue('d','d')
  assert(!active.has('d'))
  for(let i=0;i<n;i++) {
    const p = 'abc'[i%3], id = p+(i+2)
    await enqueue(p,id)
    await finishOldest(id)
  }
  while(active.size)await finishOldest(null)
  assert.equal(starts.length,7+n)
  assert.deepEqual([...starts].sort(),[...submitted].sort())
  assert.deepEqual([...finished].sort(),[...submitted].sort())
  assert(registry.every(g=>g.view().tasks.every(t=>t.status==='success'&&t.attempts===1)))
  const firstDPosition = starts.indexOf('d')+1
  assert.equal(firstDPosition,tag==='r402'?7+n:9)
  assert('abcd'.split('').every(p=>coordinator.has(p,2)))
  load(tag)
  return {submitted,starts,finished,trace,firstDPosition,laterArrivalsAheadOfD:firstDPosition-7,
          total:starts.length,capacityReleased:true}
}
async function main() {
  const rows = {}
  for(const tag of ['r402',candidate]) {
    rows[tag] = await measure(tag,36)
    console.log(tag,rows[tag].firstDPosition,rows[tag].total)
  }
  assert.deepEqual(rows.r402.submitted,rows[candidate].submitted)
  fs.writeFileSync(file,JSON.stringify({status:'passed',generatedAt:new Date().toISOString(),
    scope:'Real scheduler code with controlled FIFO completions and 36 new arrivals, no model or desktop. Positions start at 1.',
    node:process.version,script:hash(read(__filename)),stamps,rows},null,2)+'\n',{flag:'wx'})
}
main().catch(err=>{console.error(err);process.exitCode=1})
