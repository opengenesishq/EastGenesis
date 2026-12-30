'use strict'
// node --import tsx scripts/team-capacity-required.cjs
// Control promise boundaries explicitly. No timers, profiles, model or filesystem effects.
const assert = require('node:assert/strict')
const { AgentCapacityCoordinator } = require('../src/main/agent/agent-capacity-coordinator.ts')
const { TaskDagScheduler } = require('../src/main/agent/dag-scheduler.ts')
const { SubagentOrchestrationCoordinator } = require('../src/main/task/subagent-orchestration-coordinator.ts')

const tick = () => new Promise(resolve => setImmediate(resolve))
function gate() {
  let release
  const done = new Promise(resolve => { release = resolve })
  return { done, release }
}
function queue(parent, resume) {
  return { view: () => ({ parentSessionId:parent, tasks:[{status:'waiting'}], status:'waiting' }), resume }
}
function capacity(schedulers = [], sessions = [], direct = []) {
  return new AgentCapacityCoordinator({
    schedulers:() => schedulers.values(), sessions:() => sessions, orchestrations:() => direct
  })
}
const cases = []
function test(name, run) { cases.push([name, run]) }

test('independent parents can resume while the first is pending', async () => {
  const held = gate(), log = []
  const c = capacity([queue('a', async () => { log.push('a1'); await held.done }),
    queue('a', async () => log.push('a2')), queue('b', async () => log.push('b'))])
  const task = c.scheduleDrain()
  await tick()
  const before = [...log]
  held.release()
  await task
  assert.deepEqual(before,['a1','b'])
  assert.deepEqual(log,['a1','b','a2'])
})
test('capacity freed during a scan is not lost and notifications coalesce', async () => {
  let passes=0, granted=0, active=0, peak=0
  const held=gate()
  const c=capacity([queue('a', async () => {
    peak=Math.max(++active,peak)
    if (++passes===1) await held.done
    else granted++
    active--
  })])
  const tasks=[c.scheduleDrain()]
  await tick()
  for(let i=0;i<30;i++) tasks.push(c.scheduleDrain())
  held.release()
  await Promise.all(tasks)
  assert.deepEqual([passes,granted,peak],[2,1,1])
})
test('one failed scheduler cannot strand siblings or other parents', async () => {
  const log=[], caught=[]
  const c=capacity([queue('a',async()=>{throw Error('fixture-resume-failed')}),
    queue('a',async()=>log.push('a2')),queue('b', async()=>log.push('b'))])
  const original=console.error
  try {
    console.error=(...args)=>caught.push(args.join(' '))
    await c.scheduleDrain()
  } finally { console.error=original }
  assert.equal(caught.length,1)
  assert.match(caught[0],/fixture-resume-failed/)
  assert.deepEqual(log.sort(),['a2','b'])
})
test('clear cancels pending scans and late releases cannot spend a new reservation',async()=>{
  const log=[], held=gate()
  const c=capacity([queue('a',async()=>{log.push('first');await held.done}),queue('a',async()=>log.push('late'))])
  const stale=c.reserveDirect('b',1)
  const pending=c.scheduleDrain()
  await tick()
  c.clear()
  const current=c.reserveDirect('b',2)
  stale()
  held.release()
  await pending
  assert.deepEqual(log,['first'])
  assert.equal(c.has('b'),false)
  current()
  assert.equal(c.has('b',2),true)
})
test('three parent and six child limits remain atomic',async()=>{
  const c=capacity()
  const tickets=await Promise.all(Array.from({length:60},(_,i)=>Promise.resolve().then(()=>c.tryReserve('p'+(i%4)))))
  assert.equal(tickets.filter(Boolean).length,6)
  for(let i=0;i<4;i++)assert(!c.has('p'+i))
  tickets.forEach(ticket=>{ ticket?.(); ticket?.() })
  assert(c.has('p3',2))
})
test('real scheduler fills six different slots immediately, later wakes the fourth parent',async()=>{
  const schedulers=[], active=new Set(), order=[], done=[], c=capacity(schedulers)
  let peak=0
  for(const p of ['a','b','c','d']){
    const tasks=['x','y'].map(id=>({id,dependencies:[],title:id,prompt:id}))
    const dag={id:'dag-'+p,tasks,createdAt:1}
    schedulers.push(new TaskDagScheduler(p,{dag,taskTimeoutMs:0},{
      reserveTaskCapacity:()=>c.tryReserve(p),
      async runTask(t){
        const sessionId=p+t.id
        order.push(sessionId)
        active.add(sessionId)
        peak=Math.max(peak,active.size)
        await Promise.resolve()
        return {sessionId,dispatchItem:{meta:{id:sessionId}}}
      },
      onComplete:()=>{done.push(p)},onUpdate(){}
    }))
  }
  await Promise.all(schedulers.map(s=>s.start()))
  assert.deepEqual([...active].sort(),['ax','ay','bx','by','cx','cy'])
  const finish=async(i,id)=>{
    active.delete(id)
    await schedulers[i].completeSession(id,{ok:true})
  }
  await finish(0,'ax')
  await c.scheduleDrain()
  assert.equal(active.size,5,'keep the three-parent limit')
  await finish(0,'ay')
  await Promise.all(Array.from({length:20},()=>c.scheduleDrain()))
  assert.deepEqual([...active].sort(),['bx','by','cx','cy','dx','dy'])
  await Promise.all([...active].map(id=>finish('abcd'.indexOf(id[0]),id)))
  assert.deepEqual(done.sort(),['a','b','c','d'])
  assert.deepEqual([order.length,new Set(order).size,peak],[8,8,6])
})
test('global wake cannot resume a restored graph before recovery has reconciled',async()=>{
  const dag={id:'recover',tasks:[{id:'ready',dependencies:[]}],createdAt:1}
  const started=[]
  const callbacks={runTask(t){started.push(t.id);return {sessionId:'once',dispatchItem:{meta:{id:'once'}}}},onUpdate(){}}
  const source=new TaskDagScheduler('p',{dag,taskTimeoutMs:0},callbacks)
  const restored=TaskDagScheduler.fromRuntimeSnapshot(source.runtimeSnapshot(),source.view(),callbacks)
  await capacity([restored]).scheduleDrain()
  assert.deepEqual(started,[])
  await restored.resume()
  assert.deepEqual(started,['ready'])
  await restored.completeSession('once',{ok:true})
})
test('bad counts cannot allocate or release capacity',()=>{
  const c=capacity()
  for(const value of [0,-1,NaN,Infinity,0.5])assert.equal(c.tryReserve('a',value),undefined)
  const release=c.reserveDirect('a',2)
  for(const value of [NaN,-1,Infinity,0.5,0])release(value)
  assert(!c.has('a'))
  release(1)
  assert(c.has('a'))
  assert(!c.has('a',2))
  release()
  assert(c.has('a',2))
})
test('same child in session, DAG and pending table counts once',()=>{
  const c=capacity([{view:()=>({parentSessionId:'a',tasks:[{status:'running',sessionIds:['s']}]})}],
    [{id:'s',parentSessionId:'a',status:'running'}],[{parentSessionId:'a',pending:new Set(['s'])}])
  assert(c.has('a'))
  assert(!c.has('a',2))
})
test('a removed sibling is never resumed from an old snapshot',async()=>{
  const log=[]
  const group=[queue('a',async()=>{log.push('kept');group.splice(1,1)}),queue('a',async()=>log.push('stale'))]
  await capacity(group).scheduleDrain()
  assert.deepEqual(log,['kept'])
})

// Five roots contend for two slots. A four-step dependency chain is declared last.
async function timeline(isolated) {
  const tasks=['note1','note2','note3','note4','root','stage1','stage2','stage3'].map((id,i,list)=>({
    id,workItemId:'w-'+id,dependencies:i>4?[list[i-1]]:[],prompt:id,title:id,role:'general'
  }))
  const order=[],finished=[]
  const dag={id:'parallel',createdAt:1,tasks}
  const scheduler=new TaskDagScheduler('p',{dag,isolated,maxRetries:0,taskTimeoutMs:0},{
    runTask(t){order.push(t.id);return {sessionId:t.id,dispatchItem:{meta:{id:t.id}}}},
    onUpdate(){},onComplete(s){finished.push(s.status)}
  })
  await scheduler.start()
  const steps=[]
  while(!finished.length) {
    const group=scheduler.view().tasks.filter(t=>t.status==='running').map(t=>t.task.id)
    assert(group.length>0&&group.length<=2&&steps.length<8)
    steps.push(group)
    await Promise.all(group.map(id=>scheduler.completeSession(id,{ok:true,resultText:id})))
  }
  assert.deepEqual(finished,['success'])
  assert.equal(new Set(order).size,8)
  assert.equal(order.length,8)
  assert.deepEqual(scheduler.view().tasks.map(v=>v.task.id),tasks.map(t=>t.id))
  return {steps,order}
}
test('isolated branches prioritize the longest dependency chain', async()=>{
  const {steps,order}=await timeline(true)
  assert.equal(steps.length,4)
  assert.deepEqual(order.slice(0,2),['root','note1'])
})
test('shared workspace keeps the original ready order', async()=>{
  const {steps,order}=await timeline(false)
  assert.equal(steps.length,6)
  assert.deepEqual(order.slice(0,4),['note1','note2','note3','note4'])
})
async function directHandoff(separate){
  const log=[], held=gate(), summaries=[], result=[]
  const meta=id=>({id,parentSessionId:'p',childTaskId:id,orchestrationId:'team',isolated:true,cwd:'/fixture/'+(separate?id:'shared'),status:'idle'})
  const coordinator=new SubagentOrchestrationCoordinator({
    async send(id,text){if(id==='p'){summaries.push(text);return true}
      log.push(id);if(id==='one')await held.done;return id==='one'},
    emit(id,e){if(e.kind==='subagent-result')result.push(e.childSessionId)},
    getMeta:meta,acknowledgeSessionCreation(){}
  })
  coordinator.begin('team','p')
  const children=['one','two'].map(id=>({taskId:id,meta:meta(id),prompt:'test'}))
  for(const item of children)coordinator.addChild('team',item.meta.id)
  const ready=coordinator.finishProvisioning('team',children)
  await tick()
  const first=[...log]
  held.release()
  await ready
  assert.equal(summaries.length,0)
  for(let i=0;i<2;i++)coordinator.recordChildResult(meta('one'),{kind:'turn-result',isError:false,resultText:'done'})
  await tick()
  assert.deepEqual(first,separate?['one','two']:['one'])
  assert.deepEqual(result,['two'])
  assert.equal(summaries.length,1)
  assert.match(summaries[0],/1\/2/)
  assert.equal(coordinator.states().length,0)
}
test('isolated direct children start together and report rejection once',()=>directHandoff(true))
test('shared direct children keep ordered prompts and one summary',()=>directHandoff(false))
test('provision retries must reacquire capacity after a waiting-state notification', async()=>{
  const registries=[],c=capacity(registries),attempts=[]
  let release
  const s=new TaskDagScheduler('p',{dag:{id:'retry',createdAt:1,tasks:[{id:'x',dependencies:[]}]},
    taskTimeoutMs:0,maxRetries:1},{
    reserveTaskCapacity:()=>c.tryReserve('p'),
    onUpdate(e){if(!release&&e.tasks[0].status==='waiting'&&e.tasks[0].attempts===1)release=c.reserveDirect('p',2)},
    async runTask(t,{attempt}){attempts.push(attempt);if(attempt===1)throw Error('retry');return {sessionId:'s',dispatchItem:{meta:{id:'s'}}}},
  })
  registries.push(s)
  await s.start()
  assert.deepEqual(attempts,[1])
  assert.equal(s.view().tasks[0].status,'waiting')
  release()
  await c.scheduleDrain()
  assert.deepEqual(attempts,[1,2])
  await s.completeSession('s',{ok:true})
})
test('a snapshot read error stops admission and a later notification can recover',async()=>{
  let fail=true, count=0
  const q=queue('a',async()=>{count++}), view=q.view
  q.view=()=>{if(fail)throw Error('fixture-snapshot');return view()}
  const c=capacity([q]), errors=[], old=console.error
  try{
    console.error=(...args)=>errors.push(args.join(' '))
    await c.scheduleDrain()
    assert.equal(count,0)
    assert.equal(errors.length,1)
    fail=false
    await c.scheduleDrain()
    assert.equal(count,1)
  }finally{console.error=old}
})
async function delayedHandoff(mode){
  const held=gate(),log=[],events=[],acked=[]
  const item=id=>({taskId:id,meta:{id,orchestrationId:'team',parentSessionId:'p',isolated:true,
    cwd:mode==='nested'?'/repo/'+(id==='a'?'root':'root/src'):mode==='alias'?'/repo/'+(id==='a'?'same':'nested/../SAME/'):'/repo/shared'},prompt:'test'})
  const x=new SubagentOrchestrationCoordinator({
    async send(id){log.push(id);if(id==='a')await held.done;return id==='p'},
    getMeta:id=>({id,status:'idle'}),emit(id,e){events.push(e.kind)},acknowledgeSessionCreation(id){acked.push(id)}
  })
  x.begin('team','p')
  for(const id of ['a','b'])x.addChild('team',id)
  const pending=x.finishProvisioning('team',[item('a'),item('b')])
  await tick()
  const before=[...log]
  if(mode==='close')x.handleEvent('p',{kind:'status',status:'closed'})
  if(mode==='ready')x.recordChildResult(item('a').meta,{kind:'turn-result',resultText:'done',isError:false})
  held.release()
  await pending
  assert.deepEqual(before,['a'])
  if(mode==='close'){
    assert.deepEqual(log,['a'])
    assert.deepEqual(events,[])
    assert.deepEqual(acked,[])
  }else{
    assert.deepEqual(log,['a','b','p'])
    assert.deepEqual(acked,['a','b'])
    assert.equal(events.filter(k=>k==='subagent-result').length,mode==='ready'?1:2)
  }
}
for(const mode of ['close','ready','alias','nested'])test('late direct handoff: '+mode,()=>delayedHandoff(mode))
test('a late accepted summary cannot cancel a replacement plan',async()=>{
  const held=gate()
  const x=new SubagentOrchestrationCoordinator({send:async()=>{await held.done;return true},
    getMeta:id=>({id,status:'idle'}),emit(){},acknowledgeSessionCreation(){}})
  x.begin('id','old')
  const pending=x.finishProvisioning('id',[])
  await tick()
  x.cancel('id')
  x.begin('id','new')
  x.addChild('id','replacement')
  held.release()
  await pending
  assert.equal(x.hasPendingChild('id','replacement'),true)
})

// Manually controlled completions. No model, user workspace or clock needed.
function admissionHarness() {
  const registry=[], active=new Map(), starts=[], finished=[]
  const c=capacity(registry)
  let peak=0
  async function enqueue(parent,id,count=1) {
    const tasks=Array.from({length:count},(_,i)=>({id:id+'-'+i,title:id,prompt:id,
      dependencies:i?[id+'-'+(i-1)]:[]}))
    let scheduler
    scheduler=new TaskDagScheduler(parent,{dag:{id,createdAt:1,tasks},maxRetries:0,taskTimeoutMs:0},{
      reserveTaskCapacity:()=>c.tryReserve(parent),
      runTask(task) {
        const sessionId=task.id
        return {sessionId,dispatchItem:{meta:{id:sessionId}},start() {
          assert(!starts.includes(sessionId))
          starts.push(sessionId)
          active.set(sessionId,{scheduler,parent})
          const owners=[...active.values()].map(v=>v.parent)
          peak=Math.max(peak,owners.length)
          assert(owners.length<=6 && new Set(owners).size<=3)
          assert(owners.filter(p=>p===parent).length<=2)
        }}
      },
      onUpdate(){},onComplete(){finished.push(id)}
    })
    registry.push(scheduler)
    await scheduler.start()
    return scheduler
  }
  async function finish(id) {
    const {scheduler}=active.get(id)
    active.delete(id)
    await scheduler.completeSession(id,{ok:true}).finally(()=>c.scheduleDrain())
  }
  async function finishAll() {
    while(active.size) await finish(active.keys().next().value)
    assert.equal(finished.length,registry.length)
    assert.equal(new Set(finished).size,finished.length)
    assert(registry.every(g=>g.view().tasks.every(t=>t.status==='success'&&t.attempts===1)))
    return peak
  }
  return {registry,c,active,starts,enqueue,finish,finishAll}
}

test('a fourth ready parent gets the next primary vacancy before a 33-step chain refills',async()=>{
  const h=admissionHarness()
  for(const p of ['a','b','c'])await h.enqueue(p,p,33)
  const fourth=await h.enqueue('d','d')
  assert.equal(fourth.view().tasks[0].attempts,0)
  await h.finish('a-0')
  assert.deepEqual(h.starts,['a-0','b-0','c-0','d-0'])
  await h.finishAll()
  assert.equal(h.starts.length,100)
})

test('under rolling arrivals one parent yields and the other two may refill',async()=>{
  const h=admissionHarness()
  for(const i of [0,1]) for(const p of ['a','b','c'])await h.enqueue(p,p+i)
  assert.equal(h.active.size,6)
  await h.enqueue('d','d')
  for(let i=0;i<36;i++){
    const p='abc'[i%3]
    await h.enqueue(p,p+(i+2))
    await h.finish(h.active.keys().next().value)
    if(i===0)assert.equal(h.active.size,5)
    if(i===2)assert.deepEqual(h.starts.slice(6),['b3-0','c4-0'])
    if(i===3)assert(h.active.has('d-0'))
  }
  assert.equal(await h.finishAll(),6)
  assert.equal(h.starts.length,43)
  assert.equal(h.starts.indexOf('d-0'),8)
})

test('older queued parents survive reordered scans and a new arrival',async()=>{
  const h=admissionHarness()
  const leases=['a','b','c'].map(p=>h.c.reserveDirect(p,2))
  await h.enqueue('d','d')
  await h.enqueue('e','e')
  h.registry.reverse()
  leases[0]()
  assert.equal(h.c.tryReserve('new'),undefined)
  await h.enqueue('f','f')
  await h.c.scheduleDrain()
  assert.deepEqual(h.starts,['d-0'])
  await h.finish('d-0')
  assert.deepEqual(h.starts,['d-0','e-0'])
  await h.finish('e-0')
  assert.deepEqual(h.starts,['d-0','e-0','f-0'])
  leases.forEach(release=>release())
  await h.finishAll()
})

test('removed graphs and blocked recovery do not hold primary vacancies',async()=>{
  const h=admissionHarness()
  const leases=['a','b','c'].map(p=>h.c.reserveDirect(p,2))
  const queued=await h.enqueue('d','d')
  const restored=TaskDagScheduler.fromRuntimeSnapshot(queued.runtimeSnapshot(),queued.view(),{
    runTask(){throw Error('unexpected dispatch')},onUpdate(){}
  })
  h.registry.splice(0,1,restored)
  leases[0]()
  const fresh=h.c.reserveDirect('new',2)
  await h.c.scheduleDrain()
  assert.equal(restored.view().tasks[0].attempts,0)
  assert(!h.c.has('new'))
  fresh()
  leases.forEach(release=>release())
  assert(h.c.has('new',2))
})

test('failed direct attempts do not reserve a turn and clear resets queued admission',async()=>{
  const h=admissionHarness()
  const old=['a','b','c'].map(p=>h.c.reserveDirect(p,2))
  assert.equal(h.c.tryReserve('outside'),undefined)
  old[0](1)
  const refill=h.c.reserveDirect('a',1)
  await h.enqueue('d','d')
  h.c.clear()
  assert(h.c.has('x',2))
  const next=['x','y','z'].map(p=>h.c.reserveDirect(p,2))
  refill()
  old.forEach(release=>release())
  assert(!h.c.has('x'))
  next.forEach(release=>release())
  await h.c.scheduleDrain()
  await h.finishAll()
})
test('64 reversed parents retain admission order without a full scan per waiting parent',async()=>{
  const h=admissionHarness(), n=64
  const leases=['a','b','c'].map(p=>h.c.reserveDirect(p,2))
  for(let i=0;i<n;i++) await h.enqueue('p'+i,'p'+i)
  h.registry.reverse()
  let views=0
  for(const g of h.registry){
    const view=g.view.bind(g)
    g.view=()=>{ views++; return view() }
  }
  leases[0]()
  assert(!h.c.has('new'))
  assert(views<=2*n,'one admission probe must scan each scheduler at most twice on average')
  views=0
  await h.c.scheduleDrain()
  assert.deepEqual(h.starts,['p0-0'])
  // Each scheduler can check physical capacity and then reserve. Allow its own update views as well.
  assert(views<=n*(2*n+3),'a wake must not scan the entire registry once for each waiting parent per reservation')
  leases.forEach(release=>release())
  await h.finishAll()
  assert.deepEqual(h.starts,Array.from({length:n},(_,i)=>'p'+i+'-0'))
})

test('a blocked sibling cannot hide another runnable graph owned by the same parent',async()=>{
  const h=admissionHarness()
  const leases=['a','b','c'].map(p=>h.c.reserveDirect(p,2))
  const first=await h.enqueue('d','initial')
  const restored=TaskDagScheduler.fromRuntimeSnapshot(first.runtimeSnapshot(),first.view(),{
    runTask(){throw Error('unexpected dispatch')},onUpdate(){}
  })
  h.registry.splice(0,1,restored)
  await h.enqueue('d','live')
  await h.enqueue('e','next')
  leases[0]()
  assert(!h.c.has('new'))
  await h.c.scheduleDrain()
  assert.deepEqual(h.starts,['live-0'])
  await h.finish('live-0')
  assert.deepEqual(h.starts,['live-0','next-0'])
  assert.equal(restored.view().tasks[0].attempts,0)
  h.registry.splice(0,1)
  leases.forEach(release=>release())
  await h.finishAll()
})
test('rotate the yielding parent when one sibling is slow, even with reordered scans',async()=>{
  for (const reverse of [false,true])for(const slow of 'abc'){
    const h=admissionHarness(), fast=[...'abc'].filter(p=>p!==slow)
    for(const i of [0,1])for(const p of 'abc')await h.enqueue(p,p+i)
    await h.enqueue('d','d')
    await h.enqueue('e','e')
    for(const i of [2,3,4,5])for(const p of 'abc')await h.enqueue(p,p+i)
    if(reverse)h.registry.reverse()
    await h.finish(slow+'0-0')
    assert.equal(h.active.size,5)
    // A readiness query, a failed direct attempt or a spurious notification
    // cannot count as progress by other parents.
    for(let i=0;i<8;i++){
      assert(!h.c.has(slow))
      assert.equal(h.c.tryReserve('new'),undefined)
      await h.c.scheduleDrain()
      assert.equal(h.active.size,5)
    }
    for(let j=0;j<7&&!h.active.has('d-0');j++){
      const id=[...h.active.keys()].find(id=>id[0]===fast[j%2])
      assert(id,'one active child of the selected fast parent')
      await h.finish(id)
    }
    assert(h.active.has(slow+'1-0'))
    assert(h.active.has('d-0'),'queued parent must not wait for the slow child')
    assert(!h.active.has('e-0'))
    await h.finish('d-0')
    assert(h.active.has('e-0'))
    assert.equal(await h.finishAll(),6)
    assert.equal(h.starts.length,20)
  }
})

test('three held siblings never preempt or admit a fourth parent before a vacancy',async()=>{
  const h=admissionHarness()
  for(const i of [0,1])for(const p of 'abc')await h.enqueue(p,p+i)
  await h.enqueue('d','d')
  for(let i=2;i<=12;i++)for(const p of 'abc')await h.enqueue(p,p+i)
  for(let i=0;i<16;i++){
    const id=[...h.active.keys()].find(id=>id.slice(1)!=='0-0')
    assert(id,'one non-held child must remain runnable')
    await h.finish(id)
    assert(!h.active.has('d-0'))
    for(const p of 'abc')assert(h.active.has(p+'0-0'))
    assert.equal(h.active.size,5)
  }
  // Release the sole child of the currently yielding parent.
  const owner=[...'abc'].find(p=>[...h.active.keys()].filter(id=>id[0]===p).length===1)
  assert(owner)
  await h.finish(owner+'0-0')
  assert(h.active.has('d-0'))
  assert.equal(await h.finishAll(),6)
  assert.equal(h.starts.length,40)
})

async function main(){
  let passed=0
  for(const [name,run] of cases) {
    try{await run();passed++;console.log('PASS',name)}
    catch(error){console.error('FAIL',name,error.message);process.exitCode=1}
  }
  console.log(JSON.stringify({passed,total:cases.length}))
}
main().catch(error=>{console.error(error);process.exitCode=1})
