'use strict'
// Local replay of the interval between a worker response and committing
// a renderer-visible Chrome preview. No browser, UI Automation or input.
const assert=require('node:assert/strict')
const {Module}=require('node:module')
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const {channel}=require('node:diagnostics_channel')
const {execFileSync}=require('node:child_process')
const {transformSync}=require('esbuild')
const {loadDesktopWindows}=require('./fixtures/r404-desktop-transport.mjs')
const root=path.resolve(__dirname,'..')
const ref='091be313908d6eb81d004e2fcabc113e40c7df8c'
const baseline=process.argv.includes('--baseline')
require('tsx/cjs')
const files=new Set(['src/main/ipc/desktop-assist-handlers.ts','src/main/desktop-assist/controls.ts'])
const loaded=new Set()
const normal=Module._extensions['.ts']
if(baseline)Module._extensions['.ts']=(mod,file)=>{
  const logical=path.relative(root,file).split(path.sep).join('/')
  if(!files.has(logical))return normal(mod,file)
  const source=execFileSync('git',['show',ref+':'+logical],{cwd:root,windowsHide:true,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}})
  loaded.add(logical)
  mod._compile(transformSync(source,{loader:'ts',format:'cjs',target:'node22'}).code,file)
}
const {createWindow,preview,revoke,DesktopBridgeError}=loadDesktopWindows()
Module._extensions['.ts']=normal
if(baseline)assert.deepEqual(loaded,files)
const diagnostics=channel('eastgenesis.desktop-assist.chrome-preview')
const rows=[],traces=[]
const collect=trace=>traces.push(trace)
const wallNow=Date.now,steadyNow=Object.getOwnPropertyDescriptor(performance,'now')
const uuid=crypto.randomUUID
let wall=0,steady=0
const advance=ms=>{wall+=ms;steady+=ms}
const clockBase=1800000000000
function checkTrace(trace){
  assert.deepEqual(Object.keys(trace).sort(),['elapsedMs','initiallyFocused','outcome','reads','replacementStarted'])
  for(const read of trace.reads)assert.deepEqual(Object.keys(read).sort(),['atMs','durationMs','outcome'])
  assert(!/Example|Local check|private|data:image|[A-F0-9]{64}/.test(JSON.stringify(trace)))
}
async function check(name,body){
  traces.length=0
  wall=steady=0
  const f=createWindow('chrome')
  f.pause=async ms=>advance(ms)
  const row={name,passed:false}
  try {
    const [choice]=await f.ipc('list')
    assert(choice)
    assert.deepEqual(Object.keys(choice).sort(),['app','key','title'])
    assert.equal(f.reads.length,0)
    await body(f,choice.key,row)
    assert.equal(traces.length,1)
    checkTrace(traces[0])
    assert(!f.writes&&!f.sent)
    assert.equal(f.listed,1)
    for(const event of ['blur','hide','minimize'])assert.equal(f.window.listenerCount(event),0)
    row.passed=true
  } catch(error){row.error=String(error.message).slice(0,390)}
  finally {
    crypto.randomUUID=uuid
    row.trace=traces[0]
    row.images=f.reads.map(r=>r.image)
    rows.push(row)
    revoke()
  }
}
const events={
  stable:'ready','focus event':'blur','silent focus loss':'blur',hide:'hide',minimize:'minimize',
  'owner navigation':'navigation','renderer gone':'renderer-gone',release:'released',revocation:'revoked',
  permission:'denied',stamp:'target',pid:'target',title:'target',app:'target',hwnd:'target',
  'wall expiry':'timeout','steady expiry':'timeout','clock rollback':'timeout','just within budget':'ready'
}
async function verify(){
  for(const readNumber of [1,2,3])for(const [event,outcome] of Object.entries(events)){
    await check('commit after read '+readNumber+' / '+event,async(f,key,row)=>{
      const deadline=readNumber===1?8500:2750
      f.read=()=>{
        if(f.reads.length<readNumber){
          advance(f.reads.length===1?250:95)
          throw new DesktopBridgeError('browser-pending')
        }
        advance(50)
        return preview
      }
      // Only the first projection mints a renderer revision. Hook that
      // boundary instead of sleeping or altering the native result.
      let revisions=0,release
      crypto.randomUUID=()=>{
        revisions++
        row.listenersAtCommit=f.window.listenerCount('blur')
        switch(event){
          case 'focus event':f.window.emit('blur');break
          case 'silent focus loss':f.window.isFocused=()=>false;break
          case 'hide':f.window.emit('hide');break
          case 'minimize':f.window.emit('minimize');break
          case 'owner navigation':f.owner.emit('did-start-navigation',{},'',false,true);break
          case 'renderer gone':f.owner.emit('render-process-gone');break
          case 'release':release=f.ipc('release',key);break
          case 'revocation':revoke();break
          case 'permission':f.denied='gui_list_windows';break
          case 'stamp':case 'title':case 'app':f.native[event]+='-changed';break
          case 'pid':case 'hwnd':f.native[event]++;break
          case 'wall expiry':wall=deadline;break
          case 'steady expiry':steady=deadline;break
          case 'clock rollback':wall=-1;break
          case 'just within budget':steady=wall=deadline-1;break
        }
        return uuid()
      }
      const [result]=await Promise.allSettled([f.ipc('observe',key)])
      await release
      crypto.randomUUID=uuid
      const trace=traces[0]
      row.delivered=result.status==='fulfilled'
      assert.equal(revisions,1)
      assert.equal(f.reads.length,readNumber)
      assert.equal(f.workers,readNumber===3?2:1)
      assert.deepEqual([row.delivered,trace.outcome],[outcome==='ready',outcome])
      assert.equal(trace.elapsedMs,steady)
      assert.equal(trace.reads.at(-1).outcome,'ready')
      if(row.delivered){
        assert.equal(result.value.controls.length,1)
        assert.equal(result.value.target.key,key)
      } else {
        await assert.rejects(f.ipc('observe',key))
        assert.equal(f.reads.length,readNumber)
      }
    })
  }
  const accepted=['valid','masked','truncated','empty document','read only','combined controls','null state']
  for(const kind of [...accepted,'bad rectangle','duplicate scope','bad version','array version','array scope',
    'array element key','unexpected role','array role','non-text label','non-text state','bad actions','unknown action',
    'duplicate action','excess actions','invalid truncation','null control']){
    await check('snapshot / '+kind,async(f,key,row)=>{
      const view=structuredClone(preview),control=view.controls[0]
      view.preview='/9j/AAAA'
      const allowed=accepted.includes(kind)
      switch(kind){
        case 'masked':control.label='password';break
        case 'truncated':view.truncated=true;break
        case 'empty document':view.controls=[];break
        case 'read only':control.role='Text';control.actions=[];break
        case 'combined controls':control.actions=['toggle','scroll'];break
        case 'null state':control.state=null;break
        case 'bad rectangle':control.y=-1;break
        case 'duplicate scope':view.controls.push({...control,key:'F'.repeat(64)});break
        case 'bad version':view.version='invalid';break
        case 'array version':view.version=[view.version];break
        case 'array scope':control.scope=[control.scope];break
        case 'array element key':control.key=[control.key];break
        case 'unexpected role':control.role='CheckBox!';break
        case 'array role':control.role=['CheckBox'];break
        case 'non-text label':control.label={};break
        case 'non-text state':control.state=123;break
        case 'bad actions':control.actions='toggle';break
        case 'unknown action':control.actions=['other'];break
        case 'duplicate action':control.actions=['toggle','toggle'];break
        case 'excess actions':control.actions=Array(6).fill('set');break
        case 'invalid truncation':view.truncated='false';break
        case 'null control':view.controls=[null];break
      }
      f.read=()=>view
      const [result]=await Promise.allSettled([f.ipc('observe',key)])
      row.delivered=result.status==='fulfilled'
      assert.deepEqual([row.delivered,traces[0].outcome],[allowed,allowed?'ready':'changed'])
      assert.equal(traces[0].reads[0].outcome,'ready')
      assert.equal(f.reads.length,1)
      if(!allowed)assert.equal(result.reason.code,'changed')
      if(kind==='truncated'||kind==='masked')assert.equal(result.value.preview,undefined)
      if(kind==='valid')assert.equal(result.value.controls.length,1)
    })
  }
}
async function main(){
  diagnostics.subscribe(collect)
  Date.now=()=>clockBase+wall
  Object.defineProperty(performance,'now',{configurable:true,value:()=>steady})
  try {await verify()}finally {
    Date.now=wallNow
    if(steadyNow)Object.defineProperty(performance,'now',steadyNow)
    else delete performance.now
    crypto.randomUUID=uuid
    diagnostics.unsubscribe(collect)
  }
  const base=path.join(root,'tmp/r404')
  fs.mkdirSync(base,{recursive:true})
  const out=fs.mkdtempSync(path.join(base,'desktop-snapshot-'))
  const failed=rows.filter(r=>!r.passed)
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({source:baseline?ref:'workspace',rows},null,2),{flag:'wx'})
  console.log(JSON.stringify({out:path.relative(root,out),passed:rows.length-failed.length,total:rows.length,failed:failed.map(r=>r.name)}))
  if(failed.length)process.exitCode=1
}
main().catch(error=>{console.error(error);process.exitCode=1})
