'use strict'
// The real IPC and binding path with a synthetic clock, local window, and send queue.
const assert=require('node:assert/strict')
const {check,rows,deferred,preview,runtime,identity,provider,settings}=require('./desktop-takeover-required.cjs')
const wall=Date.now, original=Object.getOwnPropertyDescriptor(performance,'now')
let elapsed=0, steady=0
Date.now=()=>1800000000000+elapsed
Object.defineProperty(performance,'now',{configurable:true,value:()=>steady})
const expire=()=>{elapsed+=120000}
const clean=(f)=>{
  assert.equal(f.sent,0)
  assert.equal(f.writes,0)
  assert.ok(!f.updates.some(e=>e.returnUntil))
  if(f.meta)assert.equal(runtime.desktopTools(f.meta.id),undefined)
}
async function run(){
  for(const step of [false,true]){
    const label=step?'single step':'window'
    for(const phase of ['boundary','rollback','monotonic','read','initializing','creating','loading','queue']){
      await check(label+' expires at '+phase,async f=>{
        if(phase==='boundary')expire()
        else if(phase==='rollback')elapsed--
        else if(phase==='monotonic')steady+=120000
        else if(phase==='read')f.read=()=>{expire();return preview}
        else if(phase==='queue'){f.queue=deferred();f.entered=deferred()}
        else f[phase]=expire
        const rejection=assert.rejects(f.start(),/过期|expired/i)
        if(phase==='queue'){
          await f.entered.promise
          expire()
          f.queue.resolve()
        }
        await rejection
        clean(f)
        if(['boundary','rollback','monotonic','read','initializing'].includes(phase))assert.equal(f.meta,undefined)
        if(phase==='creating')assert.equal(f.messageId,undefined)
        if(phase==='loading')assert.ok(!f.updates.some(e=>e.phase==='running'))
        if(phase==='queue')assert.equal(f.canEnter,false)
      },step)
    }
    await check(label+' admitted within lifetime stays on its own clock',async f=>{
      elapsed+=119999
      const id=await f.start()
      assert.equal(f.sent,1)
      elapsed+=3000
      runtime.assertDesktopDestination(f.meta,'local','demo',()=>identity,provider.baseUrl)
      assert.ok(runtime.desktopTools(id).length>0)
      assert.ok((await f.click()).ok)
      assert.equal(f.writes,1)
    },step)
    await check(label+' cannot change receiver during window read',async f=>{
      const revision=identity.revision
      f.read=()=>{identity.revision++;return preview}
      try {
        await assert.rejects(f.start(),/模型连接/)
        clean(f)
        assert.equal(f.meta,undefined)
      }finally{identity.revision=revision}
    },step)
    await check(label+' cannot dispatch after access disabled during initialization',async f=>{
      f.initializing=()=>{settings.guiAutomationEnabled=false}
      try{
        await assert.rejects(f.start(),/权限/)
        assert.equal(f.meta,undefined)
        clean(f)
      }finally{settings.guiAutomationEnabled=true}
    },step)
  }
  await check('crossing deadline on local poll cannot capture new pixels',async f=>{
    const before=f.reads.length
    f.read=()=>{expire();return changedView()}
    await assert.rejects(f.ipc('poll',f.request),/过期|expired/i)
    assert.equal(f.reads.length,before+1)
    assert.equal(f.reads.at(-1).image,false)
    clean(f)
  })
  await check('discard delayed image when authorizing selection expires',async f=>{
    f.read=(_target,image)=>{if(image)expire();return changedView()}
    await assert.rejects(f.ipc('poll',f.request),/过期|expired/i)
    assert.equal(f.reads.at(-1).image,true)
    clean(f)
  })
  await check('an expired revision cannot be accepted after wall clock correction',async f=>{
    const stamp=elapsed
    expire()
    await assert.rejects(f.ipc('poll',f.request),/过期|expired/i)
    elapsed=stamp
    await assert.rejects(f.start(),/过期|expired/i)
    clean(f)
  })
  await check('explicit refresh after expiration mints new approval scope',async f=>{
    expire()
    await assert.rejects(f.start(),/过期|expired/i)
    const next=await f.ipc('observe',f.request.target)
    assert.notEqual(f.request.revision,next.revision)
    await assert.rejects(f.start())
    f.request.revision=next.revision
    await f.start()
    assert.equal(f.sent,1)
  })
  await check('expired selection cannot become a local checklist',async f=>{
    expire()
    const {target,revision}=f.request
    await assert.rejects(f.ipc('checklist',{target,revision,steps:[{ref:'1.1',goal:'on'}]}),/过期|expired/i)
    clean(f)
  })
  await check('no double start when the first request waits for a read',async f=>{
    const read=deferred()
    f.read=()=>read.promise
    const first=f.start()
    await assert.rejects(f.start())
    read.resolve(preview)
    await first
    assert.equal(f.sent,1)
    assert.equal(f.writes,0)
  })
  for(const cause of ['wall','monotonic']){
    await check('local follow changes cannot extend '+cause+' deadline',async f=>{
      const before=Date.now()
      elapsed+=100000
      steady+=100000
      f.read=()=>changedView()
      const next=await f.ipc('poll',f.request)
      assert.notEqual(next.revision,f.request.revision)
      assert.equal(next.capturedAt,before+100000)
      f.request.revision=next.revision
      if(cause==='wall')elapsed+=20000
      else steady+=20000
      const reads=f.reads.length
      await assert.rejects(f.start(),/过期|expired/i)
      assert.equal(f.reads.length,reads)
      clean(f)
    })
  }
  await check('a fresh changed preview can still be explicitly reviewed',async f=>{
    elapsed+=100000
    f.read=()=>changedView()
    const next=await f.ipc('poll',f.request)
    await assert.rejects(f.start())
    f.request.revision=next.revision
    elapsed+=19999
    await f.start()
    assert.equal(f.sent,1)
    assert.equal(f.writes,0)
  })
  for(const phase of ['prepare','reply']){
    await check('expired preview rejects speech at '+phase,async f=>{
      let calls=0
      f.speech=()=>{calls++;expire();return {text:'sample'}}
      if(phase==='prepare')expire()
      await assert.rejects(f.ipc('speech',{mode:'dictate',language:'zh'}),/过期|expired/i)
      assert.equal(calls,phase==='prepare'?0:1)
      clean(f)
    })
  }
  for(const phase of ['read','loading','denied']){
    await check('no late marker at '+phase,async f=>{
      f.point=()=>{
        if(phase==='read')expire()
        if(phase==='denied')f.denied='gui_point'
        return {x:2,y:3,width:40,height:18,visible:true}
      }
      if(phase==='loading')f.loading=expire
      await assert.rejects(f.ipc('point',f.request),phase==='denied'?/权限/:/过期|expired/i)
      assert.equal(f.shown??0,0)
      clean(f)
    })
  }
  await check('expired preview cannot show an idle takeover strip',async f=>{
    f.loading=expire
    await assert.rejects(f.start(),/过期|expired/i)
    assert.equal(f.shown??0,0)
    clean(f)
  })
  await check('failed dispatch after binding leaves no reopen shortcut',async f=>{
    f.rejectSend=true
    await assert.rejects(f.start())
    await assert.rejects(f.ipc('reopen',f.meta.id))
    clean(f)
  })
  for(const cause of ['model','language','visibility','permission']){
    await check('queued one-step review invalidated by '+cause,async f=>{
      f.queue=deferred()
      f.entered=deferred()
      const rejected=assert.rejects(f.start())
      await f.entered.promise
      const models=provider.models
      try{
        if(cause==='model')provider.models=['other']
        if(cause==='language')settings.language='en'
        if(cause==='visibility')f.window.isVisible=()=>false
        if(cause==='permission')f.denied='gui_point'
        f.queue.resolve()
        await rejected
        clean(f)
      }finally{
        settings.language='zh'
        provider.models=models
      }
    },true)
  }
  await check('a local checklist admitted just in time runs on its own clock',async f=>{
    elapsed+=119999
    steady+=119999
    const {target,revision}=f.request
    const plan=await f.ipc('checklist',{target,revision,steps:[{ref:'1.1',goal:'on'}]})
    elapsed+=1000
    steady+=1000
    const poll=await f.ipc('checklist-poll',plan.id)
    assert.equal(poll.phase,'watching')
    clean(f)
  })
  assert.equal(rows.length,43)
  for(const step of [false,true]){
    await check((step?'step':'window')+' expiry after queue gate blocks actual bind',async f=>{
      f.binding=expire
      await assert.rejects(f.start(),/过期|expired/i)
      assert.equal(f.canEnter,true)
      clean(f)
    },step)
  }
  await check('newly blocked provider credential invalidates queue admission',async f=>{
    f.binding=()=>{provider.credentialSelectable=false}
    try{
      await assert.rejects(f.start(),/接收方/)
      clean(f)
    }finally{delete provider.credentialSelectable}
  })
  for(const visible of [true,false]){
    await check((visible?'marker':'diagram')+' shows exactly once when authorized',async f=>{
      f.point=()=>({x:2,y:3,width:40,height:18,visible})
      assert.equal(await f.ipc('point',f.request),visible?'window':'diagram')
      assert.equal(f.shown,1)
      clean(f)
    })
  }
  await check('occluded target diagram cannot appear after deadline',async f=>{
    f.point=()=>({visible:false})
    f.loading=expire
    await assert.rejects(f.ipc('point',f.request),/过期|expired/i)
    assert.equal(f.shown??0,0)
    clean(f)
  })
  assert.equal(rows.length,49)
  console.log(JSON.stringify({scope:'desktop admission with simulated time, receivers, windows and queue',
    passed:rows.filter(r=>r.passed).length,total:rows.length,rows},null,2))
}
function changedView(){return {...preview,version:'D'.repeat(64)}}
run().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{
  Date.now=wall
  if(original)Object.defineProperty(performance,'now',original)
  else delete performance.now
})
