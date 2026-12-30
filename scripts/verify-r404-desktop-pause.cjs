'use strict'
// The project fixture replaces Electron, UI Automation, the model queue,
// shortcuts, settings and device access. All time advances below are synthetic.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {EventEmitter}=require('node:events')
const {execFileSync}=require('node:child_process')
const {Module}=require('node:module')
const {transformSync}=require('esbuild')
const root=path.resolve(__dirname,'..')
const baseline=process.argv.includes('--baseline')
const ref='6e171de95a5c4c295f121c58eef875e9b7fdf6c9'
require('tsx/cjs')
const originalExtension=Module._extensions['.ts']
const touched=new Set(['src/main/ipc/desktop-assist-handlers.ts','src/main/desktop-assist/runtime.ts',
  'src/main/desktop-assist/indicators.ts','src/main/desktop-assist/controls.ts'])
const loaded=new Set()
if(baseline) Module._extensions['.ts']=(mod,file)=>{
  const logical=path.relative(root,file).split(path.sep).join('/')
  if(!touched.has(logical))return originalExtension(mod,file)
  const content=execFileSync('git',['show',ref+':'+logical],{encoding:'utf8',windowsHide:true,cwd:root,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}})
  loaded.add(logical)
  mod._compile(transformSync(content,{format:'cjs',loader:'ts',target:'node22'}).code,file)
}
const {check,rows,runtime,identity,deferred,preview,revoke}=require('./desktop-takeover-required.cjs')
Module._extensions['.ts']=originalExtension
if(baseline)assert.deepEqual(loaded,touched)
// Already loaded above under the fixture's Electron and native mocks.
const ipcModule=require.cache[require.resolve('../src/main/ipc/desktop-assist-handlers.ts')]
assert.ok(ipcModule)
const foreign=()=>{
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false,send:()=>{throw Error('unrelated window received data')}})
  return (action,data)=>ipcModule.exports.handleDesktopAssistIpc({sender},action,data)
}
async function captureTimer(ms,work) {
  const prior=global.setTimeout
  let fire
  global.setTimeout=(callback,delay,...args)=>{
    if(delay===ms && !fire)fire=()=>callback(...args)
    return prior(callback,delay,...args)
  }
  try {await work()} finally {global.setTimeout=prior}
  assert.ok(fire,'timer was never installed')
  return fire
}
const originalNow=Object.getOwnPropertyDescriptor(performance,'now'),wallNow=Date.now
let wall=1800000000000,steady=0
const advance=(ms,clock=ms)=>{steady+=ms;wall+=clock}
Date.now=()=>wall
Object.defineProperty(performance,'now',{configurable:true,value:()=>steady})

async function guide(f,visible,single) {
  if(single){
    const plan=await f.ipc('checklist',{target:f.request.target,revision:f.request.revision,
      steps:[{ref:'1.1',goal:'on'}]})
    const review=await f.ipc('review-practice',{id:plan.id,ref:'1.1',goal:'on',mode:'guide'})
    Object.assign(f.request,{target:review.view.target.key,revision:review.view.revision,instruction:review.instruction})
  }
  f.request.mode='guide'
  f.point=async()=>({x:5,y:5,width:100,height:42,visible})
  const id=await f.start()
  assert.equal(f.sent,1)
  // A handoff has already shown and retired its own local checklist strip.
  assert.equal(f.shown,single?2:1)
  return id
}
function highlight(f,signal) {
  return runtime.runDesktopCall(f.meta,f.run,'gui_point',{ref:'1.1'},'point',signal,()=>true)
}
async function verify() {
  for(const single of [false,true]) {
    const flow=single?'handed-off step':'window'
    for(const visible of [true,false]) {
      const surface=visible?'outline':'diagram'
      for(const event of ['normal','manual pause','signal','takeover','revocation','policy loss','destination change','owner navigation']) {
        await check(flow+' '+surface+' during load: '+event,async f=>{
          const id=await guide(f,visible,single)
          const cancel=new AbortController(),revision=identity.revision
          let stopping
          f.loading=()=>{
            if(event==='manual pause')runtime.stopDesktopTurn(id)
            if(event==='signal')cancel.abort()
            if(event==='takeover')stopping=f.stop()
            if(event==='revocation')revoke()
            if(event==='policy loss')f.denied='gui_point'
            if(event==='destination change')identity.revision++
            if(event==='owner navigation')f.owner.emit('did-start-navigation',{},'file://fixture',false,true)
          }
          try {
            const result=await highlight(f,cancel.signal)
            await stopping
            assert.equal(f.writes,0)
            assert.equal(f.shown,(single?2:1)+Number(event==='normal'),'late marker after '+event)
            assert.equal(result.ok,event==='normal')
            assert.equal(f.updates.some(entry=>entry.phase==='pointed'),event==='normal')
            if(event==='normal') {
              assert.equal(f.monitor.isDestroyed(),false)
              assert.equal(f.updates.at(-1).verification,visible?'shown':'diagram')
              runtime.endDesktopTurn(id,f.run)
              assert.equal(f.monitor.isDestroyed(),false,'normal completion keeps the brief teaching marker')
              assert.equal(f.updates.at(-1).practice,'toggle')
            } else {
              assert.equal(f.monitor.isDestroyed(),true)
              assert.ok(!runtime.desktopTools(id)?.length)
              assert.equal(f.interrupts<=1,true)
            }
          } finally { identity.revision=revision }
        })
      }
      for(const end of ['pause','takeover']) await check(flow+' '+surface+' after visible '+end,async f=>{
        const id=await guide(f,visible,single)
        assert.ok((await highlight(f)).ok)
        assert.equal(f.shown,single?3:2)
        assert.equal(f.monitor.isDestroyed(),false)
        if(end==='pause')runtime.stopDesktopTurn(id)
        else await f.stop()
        assert.equal(f.monitor.isDestroyed(),true,'marker survives stop')
        runtime.endDesktopTurn(id,f.run)
        assert.equal(f.updates.at(-1).practice,undefined,'stopped guide cannot start a new practice')
        assert.equal(f.writes,0)
      })
      for(const end of ['normal','pause','takeover','expiry']) await check(flow+' '+surface+' while locating '+end,async f=>{
        const id=await guide(f,visible,single)
        const pending=deferred()
        f.point=()=>pending.promise
        const before=f.shown
        const result=highlight(f)
        if(end==='normal')runtime.endDesktopTurn(id,f.run)
        if(end==='pause')runtime.stopDesktopTurn(id)
        if(end==='takeover')await f.stop()
        if(end==='expiry')advance(600000,0)
        pending.resolve({x:1,y:2,width:10,height:12,visible})
        assert.equal((await result).ok,false)
        assert.equal(f.shown,before,'stale native location created a marker')
        assert.ok(!f.updates.some(e=>e.phase==='pointed'))
        assert.equal(f.writes,0)
      })
      await check(flow+' '+surface+' expiry while rendering',async f=>{
        await guide(f,visible,single)
        const before=f.shown
        f.loading=()=>advance(600000,0)
        const result=await highlight(f)
        assert.equal(f.shown,before,'deadline passed while marker was loading')
        assert.equal(result.ok,false)
        assert.equal(f.writes,0)
      })
      if(!single) await check(surface+' hidden second marker on normal end',async f=>{
        const id=await guide(f,visible,false)
        assert.ok((await highlight(f)).ok)
        const first=f.monitor
        const before=f.shown
        f.loading=()=>runtime.endDesktopTurn(id,f.run)
        const result=await runtime.runDesktopCall(f.meta,f.run,'gui_point',{ref:'1.1'},'next',undefined,()=>true)
        assert.equal(result.ok,false)
        assert.equal(f.shown,before)
        assert.ok(first.isDestroyed())
        assert.notEqual(f.monitor,first)
        assert.ok(f.monitor.isDestroyed(),'orphaned second indicator')
      })
      if(!single)await check(surface+' superseded timer cannot clear a new marker',async f=>{
        await guide(f,visible,false)
        const stale=await captureTimer(visible?2800:4800,async()=>assert.ok((await highlight(f)).ok))
        const first=f.monitor
        const result=await runtime.runDesktopCall(f.meta,f.run,'gui_point',{ref:'1.1'},'next',undefined,()=>true)
        assert.ok(result.ok)
        assert.ok(first.isDestroyed())
        assert.notEqual(first,f.monitor)
        stale()
        assert.equal(f.monitor.isDestroyed(),false,'earlier timer removed later marker')
      })
      for(const event of ['revoke','navigate','reopen']) await check(flow+' '+surface+' after completion and '+event,async f=>{
        const id=await guide(f,visible,single)
        assert.ok((await highlight(f)).ok)
        const marker=f.monitor
        runtime.endDesktopTurn(id,f.run)
        assert.equal(marker.isDestroyed(),false,'normal end must retain a visible marker briefly')
        if(event==='revoke')revoke()
        if(event==='navigate')f.owner.emit('did-start-navigation',{},'file://fixture',false,true)
        if(event==='reopen')await f.ipc('reopen',id)
        assert.ok(marker.isDestroyed(),'old teaching marker survives '+event)
        assert.equal(f.writes,0)
      })
    }
    for(const [kind,duration,delta,expected] of [
      ['near cutoff',599999,599999,true],['exact cutoff',600000,600000,false],
      ['elapsed cutoff, clock held',600000,0,false],['elapsed cutoff, clock back',600001,-60000,false],
      ['clock forward',2000,600000,false]
    ]) await check(flow+' mission '+kind,async f=>{
      const id=await f.start()
      advance(duration,delta)
      const result=await f.click().catch(()=>({ok:false}))
      assert.equal(f.writes,Number(expected),'expired mission dispatched')
      assert.equal(result.ok,expected)
      if(!expected)assert.deepEqual(runtime.desktopTools(id),[])
    },single)
    await check(flow+' mission cannot revive after expiry',async f=>{
      const id=await f.start()
      advance(1,600000)
      assert.deepEqual(runtime.desktopTools(id),[])
      advance(1,-599000)
      await f.click().catch(()=>null)
      assert.equal(f.writes,0,'wall clock rollback revived authorization')
    },single)
  }
  for(const [kind,duration,delta,expected] of [
    ['near cutoff',119999,119999,true],['exact cutoff',120000,120000,false],
    ['elapsed cutoff, clock held',120000,0,false],['elapsed cutoff, clock back',120001,-6000,false]
  ]) await check('shortcut '+kind,async f=>{
    const id=await f.start()
    runtime.endDesktopTurn(id,f.run)
    const reads=f.reads.length
    advance(duration,delta)
    const result=await f.ipc('reopen',id).catch(()=>undefined)
    assert.equal(f.reads.length-reads,Number(expected),'expired shortcut read window')
    assert.equal(!!result,expected)
    assert.equal(f.writes,0)
  })
  await check('a stale shortcut cannot revive by clock rollback',async f=>{
    const id=await f.start()
    runtime.endDesktopTurn(id,f.run)
    const reads=f.reads.length
    advance(1,120000)
    await assert.rejects(f.ipc('reopen',id))
    advance(1,-119900)
    await f.ipc('reopen',id).catch(()=>null)
    assert.equal(f.reads.length,reads)
  })
  await check('a replaced shortcut timer cannot clear a later session',async f=>{
    const first=await f.start()
    const stale=await captureTimer(120000,()=>runtime.endDesktopTurn(first,f.run))
    const view=await f.ipc('reopen',first)
    Object.assign(f.request,{target:view.target.key,revision:view.revision})
    const second=await f.start()
    assert.notEqual(first,second)
    runtime.endDesktopTurn(second,f.run)
    stale()
    assert.ok((await f.ipc('reopen',second)).controls.length)
    assert.equal(f.writes,0)
  })
  await check('another owner cannot stop or reopen an active turn',async f=>{
    const id=await f.start()
    const other=foreign()
    await assert.rejects(other('stop',id))
    await other('release')
    assert.equal(f.interrupts,0)
    assert.ok(runtime.desktopTools(id)?.length)
    runtime.endDesktopTurn(id,f.run)
    const prior=f.reads.length
    await assert.rejects(other('reopen',id))
    assert.equal(f.reads.length,prior)
    await f.ipc('reopen',id)
    assert.equal(f.reads.length,prior+1)
  })
  for (const [kind,duration,clock] of [['steady',120000,0],['wall',0,120000]]) await check('practice expired by '+kind,async f=>{
    const id=await guide(f,true,true)
    assert.ok((await highlight(f)).ok)
    runtime.endDesktopTurn(id,f.run)
    const workers=f.workers
    advance(duration,clock)
    assert.equal(await f.ipc('practice',id),'unavailable')
    assert.equal(f.workers,workers,'expired practice contacted the native bridge')
    assert.equal(f.writes,0)
  })
  for (const ending of ['pause','takeover','engine end']) await check('late native write remains uncertain after '+ending,async f=>{
    const id=await f.start()
    f.pending=deferred()
    const pending=f.click()
    assert.equal(f.writes,1)
    if(ending==='pause')runtime.stopDesktopTurn(id)
    if(ending==='takeover')await f.stop()
    runtime.endDesktopTurn(id,f.run)
    const final=f.updates.at(-1)
    f.pending.resolve({verified:'toggle',after:preview})
    assert.equal((await pending).ok,false)
    assert.equal(f.updates.at(-1),final)
    assert.equal(final.verification,'unconfirmed')
    await f.click(undefined,'another').catch(()=>undefined)
    assert.equal(f.writes,1)
  })
}
verify().then(()=>{
  const dir=path.join(root,'tmp/r404')
  fs.mkdirSync(dir,{recursive:true})
  const out=fs.mkdtempSync(path.join(dir,'desktop-pause-'))
  const failed=rows.filter(r=>!r.passed)
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({source:baseline?ref:'workspace',rows},null,2))
  console.log(JSON.stringify({out:path.relative(root,out),passed:rows.length-failed.length,total:rows.length,failed:failed.map(r=>r.name)}))
  if(failed.length)process.exitCode=1
}).catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{
  Date.now=wallNow
  if(originalNow)Object.defineProperty(performance,'now',originalNow)
  else delete performance.now
})
