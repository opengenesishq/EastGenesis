'use strict'
// Real IPC/mission/runtime, synthetic observers and a bridge recording calls.
// Neither a provider nor the user's desktop or Electron is loaded here.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {EventEmitter}=require('node:events')
const {loadDesktopWindows,reference:ref}=require('./fixtures/r404-desktop-transport.mjs')
const root=path.resolve(__dirname,'..')
const baseline=process.argv.includes('--baseline')
const {check,rows,preview,runtime,deferred,RecordingBridge,changed,mocks,revoke}=loadDesktopWindows(baseline)
const {DesktopIndicators}=require('../src/main/desktop-assist/indicators.ts')
const {handleDesktopAssistIpc}=require('../src/main/ipc/desktop-assist-handlers.ts')
const detached=()=>{throw Error('observer detached')}
function temporarily(object,key,replacement=detached){
  const prior=object[key]
  object[key]=replacement
  return ()=>{object[key]=prior}
}
function foreign(){
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false,send:detached})
  return (action,data)=>handleDesktopAssistIpc({sender},action,data)
}
async function verify(){
  await check('throwing interruption observer cannot abort shutdown',async()=>{
    const id='interruption-fixture'
    let halted=0,finished=0
    runtime.registerDesktopTurn(id,{messageId:id,mission:{mode:'guide',active:true,stop(){halted=1}},
      interrupted:detached,finish(){finished++}})
    try {
      runtime.stopDesktopTurn(id)
      runtime.stopDesktopTurn(id)
      assert.equal(halted,1)
      assert.deepEqual(runtime.desktopTools(id),[])
    } finally {runtime.endDesktopTurn(id)}
    assert.equal(finished,1)
  })
  for(const route of ['pause','takeover','revocation'])for(const fault of ['none','destroy','close','send','isDestroyed','bridge']){
    await check(route+': '+fault+' while writing',async f=>{
      const id=await f.start()
      f.pending=deferred()
      const result=f.click()
      assert.equal(f.writes,1)
      let restore=()=>{}
      switch(fault){
        case 'destroy': restore=temporarily(f.monitor,'destroy');break
        case 'close': restore=temporarily(DesktopIndicators.prototype,'close');break
        case 'send': restore=temporarily(f.owner,'send');break
        case 'isDestroyed': restore=temporarily(f.owner,'isDestroyed');break
        case 'bridge': restore=temporarily(RecordingBridge.prototype,'close');break
      }
      let failure
      try {
        if(route==='pause')runtime.stopDesktopTurn(id)
        else if(route==='takeover')await f.stop()
        else revoke()
      } catch(error){failure=error.message}
      finally {restore()}
      assert.deepEqual(runtime.desktopTools(id),[])
      assert.throws(()=>runtime.desktopRequest(id))
      await assert.rejects(f.click(undefined,'retry'))
      const immediate=f.updates.at(-1)
      f.pending.resolve(changed)
      assert.equal((await result).ok,false)
      runtime.endDesktopTurn(id,f.run)
      const end=f.updates.at(-1)
      const observed={failure,interrupts:f.interrupts,final:end.phase,verification:end.verification,ref:end.ref,writes:f.writes}
      if(!['send','isDestroyed'].includes(fault))observed.immediate=immediate.phase
      assert.deepEqual(observed,{failure:undefined,interrupts:route==='pause'?0:1,final:'stopped',
        verification:'unconfirmed',ref:'1.1',writes:1,...('immediate' in observed?{immediate:'stopped'}:{})})
      assert.equal(runtime.desktopTools(id),undefined)
    })
  }
  for(const fault of ['destroy','close','shortcut'])await check('completed guide releases all resources despite '+fault,async f=>{
    const shortcuts=mocks.electron.globalShortcut
    const restoreRegistration=temporarily(shortcuts,'register',()=>true)
    const restoreRemoval=temporarily(shortcuts,'unregister',fault==='shortcut'?detached:()=>{})
    let restore=()=>{}
    let error
    try {
      f.request.mode='guide'
      const id=await f.start()
      const strip=f.monitor
      f.point=async()=>({x:30,y:14,width:50,height:72,visible:true})
      assert((await runtime.runDesktopCall(f.meta,f.run,'gui_point',{ref:'1.1'},'point',undefined,()=>true)).ok)
      const marker=f.monitor
      if(fault==='destroy')restore=temporarily(marker,'destroy')
      if(fault==='close')restore=temporarily(DesktopIndicators.prototype,'close')
      try {await f.stop()}catch(e){error=e.message}
      restore()
      runtime.endDesktopTurn(id,f.run)
      assert.deepEqual({error,strip:strip.isDestroyed(),ended:f.updates.at(-1).phase,interrupts:f.interrupts},
        {error:undefined,strip:true,ended:'stopped',interrupts:1})
    } finally {restore();restoreRegistration();restoreRemoval()}
  })
  const view={...preview,version:'C'.repeat(64),controls:[{...preview.controls[0],state:'On'}]}
  const request=(f,id='selected-read')=>({target:f.request.target,revision:f.request.revision,pollId:id})
  for(const stage of ['control','image'])for(const reason of ['continue','pause','repeat','foreign page','old read',
      'other revision','other target','release','navigation','revocation','reselect']){
    await check('follow '+stage+': '+reason,async f=>{
      const token=request(f)
      const entered=deferred(),gate=deferred()
      f.read=async(_target,image)=>{
        if(image===(stage==='image')){entered.resolve();await gate.promise}
        return view
      }
      const result=f.ipc('poll',token)
      await Promise.race([entered.promise,result.then(()=>assert.fail('Poll finished before the test gate'))])
      const count=f.reads.length
      assert.equal(count,stage==='image'?3:2)
      switch(reason){
        case 'continue':break
        case 'repeat':await f.ipc('release',token)
          // Intentional duplicate cancellation, including the first one.
        case 'pause':await f.ipc('release',token);break
        case 'foreign page':await foreign()('release',token);break
        case 'old read':await f.ipc('release',request(f,'old-read'));break
        case 'other revision':await f.ipc('release',{...token,revision:'another'});break
        case 'other target':await f.ipc('release',{...token,target:'another'});break
        case 'release':await f.ipc('release',token.target);break
        case 'navigation':f.owner.emit('did-start-navigation',{},'',false,true);break
        case 'revocation':revoke();break
        case 'reselect':await f.ipc('list');break
      }
      gate.resolve()
      if(['pause','repeat','release','navigation','revocation','reselect'].includes(reason)){
        await assert.rejects(result)
        await assert.rejects(f.start())
        assert.equal(f.reads.length,count)
        if(['pause','repeat'].includes(reason)){
          const fresh=await f.ipc('observe',token.target)
          assert.notEqual(fresh.revision,token.revision)
          assert.equal(f.reads.length,count+1)
        }
      } else {
        const next=await result
        assert.notEqual(next.revision,token.revision)
        assert.deepEqual(f.reads.map(r=>r.image),[true,false,true])
      }
      assert(!f.sent&&!f.writes)
    })
  }
  await check('unchanged pause and resume, old cancellation cannot stop next poll',async f=>{
    const first=request(f,'first'),second=request(f,'second')
    const before=deferred()
    f.read=()=>before.promise
    const pending=f.ipc('poll',first)
    await f.ipc('release',first)
    before.resolve(preview)
    assert.equal(await pending,undefined)
    assert.deepEqual(f.reads.map(r=>r.image),[true,false])
    const now=Date.now
    try {
      Date.now=()=>now()+1350
      const after=deferred()
      f.read=()=>after.promise
      const resumed=f.ipc('poll',second)
      await f.ipc('release',first)
      after.resolve(view)
      assert.notEqual((await resumed).revision,first.revision)
      assert.deepEqual(f.reads.map(r=>r.image),[true,false,false,true])
      assert(!f.sent&&!f.writes)
    } finally {Date.now=now}
  })
  await check('simultaneous pages with the same read id stay independent',async f=>{
    const other=foreign()
    const [second]=await other('list')
    const selected=await other('observe',second.key)
    const one=request(f),two={target:second.key,revision:selected.revision,pollId:one.pollId}
    const gate=deferred()
    f.read=()=>gate.promise
    const a=f.ipc('poll',one),b=other('poll',two)
    await other('release',one)
    await f.ipc('release',one)
    gate.resolve(view)
    const [first,last]=await Promise.allSettled([a,b])
    assert.equal(first.status,'rejected')
    assert.equal(last.status,'fulfilled')
    assert.notEqual(last.value.revision,two.revision)
    assert.deepEqual(f.reads.map(r=>r.image),[true,true,false,false,true])
    assert(!f.sent&&!f.writes)
  })
  for(const pollId of ['',[],true,123,'x'.repeat(65),null])await check('invalid poll identifier '+JSON.stringify(pollId),async f=>{
    await assert.rejects(f.ipc('poll',request(f,pollId)))
    assert.equal(f.reads.length,1)
    assert(!f.sent&&!f.writes)
  })
  for(const fault of ['prior observer','other bridge','other indicators'])await check('revocation reaches both owners despite '+fault,async f=>{
    if(fault==='prior observer'){
      const id=await f.start()
      runtime.endDesktopTurn(id,f.run)
      assert(f.updates.at(-1).returnUntil)
    }
    const other=foreign()
    const [choice]=await other('list')
    const view=await other('observe',choice.key)
    const token={target:choice.key,revision:view.revision,pollId:'second'}
    const initial=f.reads.length
    const restore=fault==='prior observer'?temporarily(f.owner,'isDestroyed'):
      fault==='other indicators'?temporarily(DesktopIndicators.prototype,'close'):
      temporarily(RecordingBridge.prototype,'close')
    let error
    try {revoke()}catch(e){error=e.message}finally {restore()}
    const [poll]=await Promise.allSettled([other('poll',token)])
    assert.deepEqual({error,status:poll.status,extra:f.reads.length-initial},{error:undefined,status:'rejected',extra:0})
    assert(!f.writes)
  })
}
async function run(){
  const base=path.join(root,'tmp/r404')
  fs.mkdirSync(base,{recursive:true})
  const out=fs.mkdtempSync(path.join(base,'desktop-cancel-'))
  await verify()
  const failed=rows.filter(r=>!r.passed)
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({source:baseline?ref:'workspace',rows},null,2),{flag:'wx'})
  console.log(JSON.stringify({out:path.relative(root,out),total:rows.length,passed:rows.length-failed.length,failed:failed.map(r=>r.name)}))
}
run().catch(error=>{console.error(error);process.exitCode=1})
