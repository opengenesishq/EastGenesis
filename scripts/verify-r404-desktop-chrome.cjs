'use strict'
// Exercise the production picker with simulated Windows UIA, IPC and delays.
// No Chromium, PowerShell worker, windows, screen capture or input devices.
const assert = require('node:assert/strict')
const { channel } = require('node:diagnostics_channel')
const {checkPreview,rows,preview,DesktopBridgeError,revoke}=require('./desktop-takeover-required.cjs')
const diagnostics=channel('eastgenesis.desktop-assist.chrome-preview')
const traces=[],timings=[]
const collect=trace=>traces.push(trace)
const wall=Date.now, original=Object.getOwnPropertyDescriptor(performance,'now')
let elapsed=0
Date.now=()=>1800000000000+elapsed
Object.defineProperty(performance,'now',{configurable:true,value:()=>elapsed})
const advance=ms=>{elapsed+=ms}
const pending=()=>{throw new DesktopBridgeError('browser-pending')}
async function test(name,body){
  await checkPreview(name,async f=>{
    elapsed=0
    traces.length=0
    f.pause=async delay=>advance(delay)
    await body(f)
    assert.equal(f.listed,1)
    assert.equal(traces.length,1)
    const [trace]=traces
    assert.deepEqual(Object.keys(trace).sort(),['elapsedMs','initiallyFocused','outcome','reads','replacementStarted'])
    assert.equal(typeof trace.initiallyFocused,'boolean')
    assert.equal(typeof trace.replacementStarted,'boolean')
    assert.equal(trace.reads.length,f.reads.length)
    assert(trace.reads.length<=3)
    assert.equal(trace.elapsedMs,elapsed)
    assert(!JSON.stringify(trace).includes('Example'))
    for(const read of trace.reads){
      assert.deepEqual(Object.keys(read).sort(),['atMs','durationMs','outcome'])
      assert(Number.isInteger(read.atMs)&&Number.isInteger(read.durationMs))
      assert(['ready','browser-pending','cancelled','changed','unsupported','target','timeout','unavailable','error'].includes(read.outcome))
    }
  })
}
async function run(){
  // Prior 500 ms wait and startup used to add. Only process startup may now
  // overlap. A third read must still wait for the original full delay.
  for(const [startup,work,success] of [[650,100,true],[1550,230,true],[2300,220,false]]){
    await test('same-target pending reads, startup '+startup+' ms',async f=>{
      f.read=(_target,_image,worker)=>{
        if(worker===1){advance(work);pending()}
        advance(Math.max(0,startup-(elapsed-f.workerStarted))+work)
        return preview
      }
      const outcome=await f.observe().then(()=> 'ready',error=>error.code)
      timings.push({startup,work,elapsed,outcome})
      assert.equal(outcome,success?'ready':'cancelled')
      assert.deepEqual(f.reads.map(r=>r.worker),[1,1,2])
      assert.equal(f.workerStarted,200+2*work)
      assert.equal(f.closed,success?1:2)
      const [trace]=traces
      assert.equal(trace.outcome,success?'ready':'timeout')
      assert.equal(trace.replacementStarted,true)
      assert.deepEqual(trace.reads.map(r=>r.atMs),[0,200+work,700+2*work])
      assert.deepEqual(trace.reads.map(r=>r.outcome),['browser-pending','browser-pending',success?'ready':'cancelled'])
    })
  }
  for(const reason of ['blur','hide','minimize','revoked','target','denied','timeout']){
    await test('no third read after '+reason+' during prewarm',async f=>{
      f.pause=async delay=>{
        advance(delay)
        if(delay===500){
          if(reason==='revoked')revoke()
          else if(reason==='target')f.native.pid++
          else if(reason==='denied')f.denied='gui_list_windows'
          else if(reason==='timeout')advance(1800)
          else f.window.emit(reason)
        }
      }
      await assert.rejects(f.observe())
      assert.deepEqual(f.reads.map(r=>r.worker),[1,1])
      assert.equal(f.workers,2)
      assert.equal(f.closed,2)
      assert.equal(traces[0].outcome,reason)
      assert.equal(traces[0].replacementStarted,true)
      await assert.rejects(f.observe())
    })
  }
  await test('second read loses focus before prewarm',async f=>{
    f.read=()=>{
      if(f.reads.length===1)pending()
      advance(116)
      f.window.emit('blur')
      return preview
    }
    await assert.rejects(f.observe(),{code:'cancelled'})
    assert.equal(f.workers,1)
    assert.equal(f.closed,1)
    assert.equal(traces[0].outcome,'blur')
    assert.deepEqual(traces[0].reads.map(r=>r.outcome),['browser-pending','cancelled'])
  })
  await test('unchanged first selection needs no extra worker',async f=>{
    f.read=()=>preview
    await f.observe()
    assert.equal(f.workers,1)
    assert.equal(traces[0].outcome,'ready')
    assert.equal(traces[0].replacementStarted,false)
    assert.equal(traces[0].reads.length,1)
  })
  await test('unknown worker failure cannot leak into diagnostics',async f=>{
    f.read=()=>{throw new DesktopBridgeError('private-window-label')}
    await assert.rejects(f.observe(),{code:'private-window-label'})
    assert.equal(traces[0].outcome,'error')
    assert.equal(traces[0].reads[0].outcome,'error')
    assert.equal(f.workers,1)
  })
  await test('8500 ms total ceiling also applies to a long first read',async f=>{
    f.read=()=>{advance(f.reads.length===1?8000:300);pending()}
    await assert.rejects(f.observe(),{code:'cancelled'})
    assert.equal(elapsed,8500)
    assert.equal(f.workers,1)
    assert.equal(f.closed,1)
    assert.equal(traces[0].outcome,'timeout')
  })
  await test('changed document does not trigger prewarm',async f=>{
    f.read=()=>{if(f.reads.length===1)pending();throw new DesktopBridgeError('changed')}
    await assert.rejects(f.observe(),{code:'changed'})
    assert.equal(f.workers,1)
    assert.equal(traces[0].outcome,'changed')
    assert.equal(traces[0].replacementStarted,false)
  })
  console.log(JSON.stringify({scope:'Simulated time and workers, no real browser',timings,
    passed:rows.filter(row=>row.passed).length,total:rows.length,rows},null,2))
}
diagnostics.subscribe(collect)
run().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{
  diagnostics.unsubscribe(collect)
  Date.now=wall
  if(original)Object.defineProperty(performance,'now',original)
  else delete performance.now
})
