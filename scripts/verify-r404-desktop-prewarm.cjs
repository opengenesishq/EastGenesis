'use strict'
// No desktop processes, windows, compiler or model calls. The bridge uses
// in-memory streams and an isolated spawn substitute. Clocks are synthetic.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {Module}=require('node:module')
const {EventEmitter}=require('node:events')
const {channel}=require('node:diagnostics_channel')
const {execFileSync}=require('node:child_process')
const vm=require('node:vm')
const ts=require('typescript')
const {loadDesktopWindows}=require('./fixtures/r404-desktop-transport.mjs')
const root=path.resolve(__dirname,'..')
const reference='53ad340fe21763b0433f077eeeb06ffa2edb5350'
const baseline=process.argv.includes('--baseline')
function source(name){
  return baseline?execFileSync('git',['show',reference+':'+name],{cwd:root,windowsHide:true,encoding:'utf8',
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}}):fs.readFileSync(path.join(root,name),'utf8')
}
function compile(name){
  return ts.transpileModule(source(name),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
}
require('tsx/cjs')
const ipc='src/main/ipc/desktop-assist-handlers.ts'
const normal=Module._extensions['.ts']
let fromRef=false
if(baseline)Module._extensions['.ts']=(mod,file)=>{
  if(path.resolve(file)!==path.resolve(root,ipc))return normal(mod,file)
  fromRef=true
  mod._compile(compile(ipc),file)
}
const {check,checkPreview,rows,changed,deferred,preview,runtime,revoke,DesktopBridgeError}=loadDesktopWindows()
Module._extensions['.ts']=normal
assert.equal(fromRef,baseline)
const bridge='src/main/desktop-assist/windows-bridge.ts'
const program=new vm.Script(compile(bridge),{filename:bridge})
const trace=channel('eastgenesis.desktop-assist.chrome-preview')
const realWall=Date.now,realNow=Object.getOwnPropertyDescriptor(performance,'now')
let wall=0,steady=0
function elapsed(ms,clock='both'){
  if(clock!=='wall')steady+=ms
  if(clock!=='steady')wall+=ms
}
async function budget(){
  for(const clock of ['both','steady','wall'])for(const step of ['initial','retry','combined'])for(const left of [-1,0,1]){
    await checkPreview('remaining budget / '+clock+' / '+step+' / '+left,async f=>{
      const events=[],pauses=[]
      const collect=data=>events.push(data)
      trace.subscribe(collect)
      try {
        wall=steady=0
        f.pause=async ms=>{pauses.push(ms);elapsed(ms)}
        f.read=()=>{
          const n=f.reads.length
          if(n===1){
            if(step==='initial')elapsed(8300-left,clock)
            if(step==='combined')elapsed(7700,clock)
            throw new DesktopBridgeError('browser-pending')
          }
          if(n===2&&step!=='initial'){
            elapsed((step==='retry'?1800:100)-left,clock)
            throw new DesktopBridgeError('browser-pending')
          }
          return preview
        }
        const [result]=await Promise.allSettled([f.observe()])
        const ok=left>0,replacement=step!=='initial'&&ok
        const expectedReads=(step==='initial'?1:2)+Number(ok)
        const observed={workers:f.workers,waits:pauses,outcome:events[0]?.outcome,reads:f.reads.length,
          delivered:result.status==='fulfilled',replacement:events[0]?.replacementStarted}
        const waits=step==='initial'?[Math.min(200,200+left)]:[200,Math.min(500,500+left)]
        assert.deepEqual(observed,{workers:replacement?2:1,waits,
          outcome:ok?'ready':'timeout',reads:expectedReads,delivered:ok,replacement})
        if(!ok){
          assert.equal(Math.max(steady,wall),step==='retry'?2500:8500)
          assert.equal(result.reason.code,'cancelled')
          assert.equal(f.closed,1)
          await assert.rejects(f.observe())
          assert.equal(f.reads.length,expectedReads)
        }
      } finally {trace.unsubscribe(collect)}
    })
  }
  for(const reason of ['blur','revoked','released','renderer-gone']){
    await checkPreview('interrupted during final 499 ms / '+reason,async(f,target)=>{
      const events=[]
      const collect=data=>events.push(data)
      trace.subscribe(collect)
      try {
        wall=steady=0
        f.read=()=>{
          if(f.reads.length===2)elapsed(1801)
          throw new DesktopBridgeError('browser-pending')
        }
        f.pause=async ms=>{
          if(ms<=200)return elapsed(ms)
          elapsed(100)
          if(reason==='blur')f.window.emit('blur')
          if(reason==='released')await f.ipc('release',target.key)
          if(reason==='revoked')revoke()
          if(reason==='renderer-gone')f.owner.emit('render-process-gone')
        }
        await assert.rejects(f.observe(),{code:'cancelled'})
        assert.deepEqual([events[0].outcome,events[0].elapsedMs,f.reads.length,f.workers,f.closed],
          [reason,2101,2,1,1])
      } finally {trace.unsubscribe(collect)}
    })
  }
}

function processSubstitute(fault,mode){
  const events={source:0,commands:[],kills:0,destroyed:0}
  let child
  function spawn(_exe,args,options){
    assert(!child)
    assert.equal(options.windowsHide,true)
    assert.equal(options.stdio,'pipe')
    assert(args.includes('-NoProfile')&&args.includes('-NonInteractive'))
    assert.equal(args.at(-1).includes("WriteLine('uia-compiled')"),mode==='startup')
    child=Object.assign(new EventEmitter(),{killed:false,exitCode:null,signalCode:null})
    child.stderr=Object.assign(new EventEmitter(),{resume(){}})
    child.stdout=Object.assign(new EventEmitter(),{setEncoding(){return this}})
    child.stdin=Object.assign(new EventEmitter(),{
      write(input){
        if(!events.source){
          assert.equal(Buffer.from(input,'base64').toString('utf8'),'inert source')
          events.source++
        }else events.commands.push(JSON.parse(input).op)
        return true
      },
      destroy(){
        events.destroyed++
        if(fault==='stdin throws'||fault==='both throw')throw Error('closed pipe')
        if(fault==='reentrant close')child.emit('close')
        if(fault==='exit during close')child.signalCode='SIGTERM'
      }
    })
    child.kill=()=>{
      events.kills++
      if(fault==='kill throws'||fault==='both throw')throw Error('child disappeared')
      child.killed=true
      return true
    }
    return child
  }
  const modules={'node:child_process':{spawn},'node:path':path.win32,
    '../security/subprocess-environment':{buildMinimalSubprocessEnv:()=>({})},
    './windows-worker-source':{WINDOWS_WORKER_SOURCE:'inert source'}}
  const exports={}
  const timers=new Set()
  program.runInNewContext({exports,process:{platform:'win32',pid:17,env:{}},Buffer,AbortController,
    require(name){assert(Object.hasOwn(modules,name),name);return modules[name]},
    setTimeout(fn){timers.add(fn);return fn},clearTimeout(fn){timers.delete(fn)}})
  const transport=new exports.WindowsAssistBridge(mode==='startup'?{confirmCompilation:true}:undefined)
  return {transport,child,events,timers}
}
async function shutdown(){
  for(const mode of ['startup','read','write'])for(const fault of ['normal','stdin throws','kill throws','both throw',
    'reentrant close','normal exit','signal exit','already killed','exit during close']){
    const row={name:mode+' / '+fault,passed:false}
    try {
      const {transport,child,events,timers}=processSubstitute(fault,mode)
      const target={pid:19,hwnd:42,app:'chrome',title:'Test',stamp:'A'.repeat(64)}
      const pending=mode==='startup'?transport.compilation:mode==='read'?transport.observe(target,true):
        transport.act(target,preview.version,preview.controls[0].key,'toggle')
      const outcome=pending.then(v=>v,err=>err.code)
      if(fault==='normal exit')child.exitCode=0
      if(fault==='signal exit')child.signalCode='SIGTERM'
      if(fault==='already killed')child.killed=true
      let exception=false
      try {
        if(fault==='normal exit'||fault==='signal exit')child.emit('exit',child.exitCode,child.signalCode)
        else transport.close()
      } catch {exception=true}
      transport.close()
      child.stdout.emit('data','uia-compiled\r\n')
      child.stdout.emit('data',JSON.stringify({ok:true,result:changed})+'\n')
      child.emit('close')
      const disconnect=fault==='normal exit'||fault==='signal exit'
      const killed=disconnect||fault==='already killed'||fault==='exit during close'?0:1
      row.observed={exception,kills:events.kills,closed:events.destroyed,outcome:await outcome}
      assert.deepEqual(row.observed,{exception:false,kills:killed,closed:1,
        outcome:mode==='startup'?false:mode==='write'?'unconfirmed':disconnect?'unavailable':'cancelled'})
      assert.deepEqual(events.commands,mode==='startup'?[]:[mode==='read'?'observe':'toggle'])
      assert.equal(timers.size,0)
      await assert.rejects(transport.observe(target,true),{code:'unavailable'})
      row.passed=true
    } catch(error){row.error=String(error.message).slice(0,350)}
    rows.push(row)
  }
}
async function protocol(){
  for(const name of ['valid','element key','scope','version','unknown action','missing truncation','state','action type','duplicate']){
    await check('dispatch with malformed readback / '+name,async f=>{
      const id=await f.start()
      const reply=structuredClone(changed),control=reply.after.controls[0]
      switch(name){
        case 'element key':control.key=[control.key];break
        case 'scope':control.scope=[control.scope];break
        case 'version':reply.after.version=[reply.after.version];break
        case 'unknown action':control.actions=['other'];break
        case 'missing truncation':delete reply.after.truncated;break
        case 'state':control.state=42;break
        case 'action type':control.actions='toggle';break
        case 'duplicate':control.actions=['toggle','toggle'];break
      }
      f.pending=deferred()
      let dispatched=0,verified=0
      const result=f.click({dispatch(){dispatched++},observe(){verified++}})
      f.pending.resolve(reply)
      const valid=name==='valid'
      assert.deepEqual([(await result).ok,f.writes,dispatched,verified,f.updates.at(-1).phase],
        [valid,1,1,valid?1:0,valid?'acted':'unconfirmed'])
      if(!valid){
        assert.deepEqual(runtime.desktopTools(id),[])
        await assert.rejects(f.click(undefined,'blocked'))
        assert.equal(f.writes,1)
      }
    })
  }
}
async function main(){
  Date.now=()=>1800000000000+wall
  Object.defineProperty(performance,'now',{configurable:true,value:()=>steady})
  try {await budget()} finally {
    Date.now=realWall
    if(realNow)Object.defineProperty(performance,'now',realNow)
    else delete performance.now
  }
  await shutdown()
  await protocol()
  const base=path.join(root,'tmp/r404')
  fs.mkdirSync(base,{recursive:true})
  const out=fs.mkdtempSync(path.join(base,'desktop-prewarm-'))
  const failed=rows.filter(r=>!r.passed)
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({source:baseline?reference:'workspace',rows},null,2),{flag:'wx'})
  console.log(JSON.stringify({out:path.relative(root,out),passed:rows.length-failed.length,total:rows.length,failed:failed.map(r=>r.name)}))
  if(failed.length)process.exitCode=1
}
main().catch(error=>{console.error(error);process.exitCode=1})
