const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const { openFixture } = require('./desktop-assist-fixture.cjs')
const { WindowsAssistBridge } = require('../src/main/desktop-assist/windows-bridge.ts')

async function test() {
  if(process.platform!=='win32') throw new Error('Native desktop acceptance requires Windows')
  const results=[]
  const started=performance.now()
  const fixture = await openFixture()
  let privateFixture
  const bridge = new WindowsAssistBridge()
  async function timed(name, fn) {
    const t=performance.now()
    const v=await fn()
    results.push([name,Math.round(performance.now()-t)])
    return v
  }
  try {
    const target=await timed('list',async()=> (await bridge.list()).find(w=>w.pid===fixture.pid && w.title===fixture.title))
    assert(target)
    await assert.rejects(bridge.observe({...target, pid:target.pid+1},true),{code:'target'})
    let view=await timed('observe',()=>bridge.observe(target,true))
    assert(view.preview?.startsWith('/9j/'))
    assert(!JSON.stringify(view.controls).includes('ORIGINAL_PRIVATE_VALUE'))
    assert(!view.controls.some(c=>c.label==='关闭'||c.label==='Close'))
    const key=label=>view.controls.find(c=>c.label===label).key
    const button=key('Save draft')
    const position=await timed('point',()=>bridge.point(target,view.version,button))
    assert(position.width>0 && position.height>0)
    await assert.rejects(bridge.act(target,view.version,button,'set','INVALID'),{code:'unsupported'})
    const old=view
    const value="样例 | 1+2 / 'quote' $draft"
    const write=await timed('set',()=>bridge.act(target,view.version,key('Project name'),'set',value))
    assert.equal(write.verified,'value')
    assert(!JSON.stringify(write).includes('样例'))
    view=write.after
    assert.notEqual(view.version,old.version)
    assert(!view.preview)
    await assert.rejects(bridge.act(target,old.version,button,'invoke'),{code:'changed'})
    assert.deepEqual(fixture.received,['ready'])
    const toggle=await timed('toggle',()=>bridge.act(target,view.version,key('Offline copy'),'toggle'))
    assert.equal(toggle.verified,'toggle')
    view=toggle.after
    const save=await timed('invoke',()=>bridge.act(target,view.version,key('Save draft'),'invoke'))
    assert.equal(save.verified,'changed')
    assert(save.after.controls.some(c=>c.label==='Saved 1'))
    assert.deepEqual(fixture.received,['ready','saved|1|'+value+'|True'])
    view=save.after
    privateFixture=await openFixture({secret:true})
    const second=(await bridge.list()).find(w=>w.pid===privateFixture.pid && w.title===privateFixture.title)
    assert(second)
    await assert.rejects(bridge.act(second,view.version,button,'invoke'),{code:'changed'})
    const masked=await bridge.observe(second,true)
    assert(!masked.preview)
    assert(!JSON.stringify(masked).includes('Password') && !JSON.stringify(masked).includes('FIXTURE_VALUE'))
    await assert.rejects(bridge.act(target,view.version,key('Change page'),'invoke'),{code:'unconfirmed'})
    await assert.rejects(bridge.observe(target,false),{code:'target'})
    assert.equal(fixture.received.filter(x=>x==='renamed').length,1)
    assert.deepEqual(privateFixture.received,['ready'])
    const p=bridge.observe(second,true)
    bridge.close()
    await assert.rejects(p,{code:'cancelled'})
    await assert.rejects(bridge.observe(second,true),{code:'unavailable'})
    console.log(JSON.stringify({scope:'Windows UIA / two owned WinForms windows',checks:'passed',timingsMs:results,
      saved:1,otherWindowWrites:0,staleRefRejected:true,passwordExcluded:true,renamedTargetRejected:true,totalMs:Math.round(performance.now()-started)},null,2))
  } finally {bridge.close();fixture.close();privateFixture?.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
