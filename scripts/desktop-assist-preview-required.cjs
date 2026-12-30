'use strict'
// Sample only the JPEG returned for a window this test created. No screen
// capture, external profile, real keystrokes or user data.
const {strict:assert}=require('node:assert')
const {decode}=require('jpeg-js')
const {openFixture}=require('./desktop-assist-fixture.cjs')
const {openBrowser}=require('./desktop-assist-browser.cjs')
const {WindowsAssistBridge}=require('../src/main/desktop-assist/windows-bridge.ts')
const {ControlMap,projectTarget,desktopPrompt}=require('../src/main/desktop-assist/controls.ts')

function checkPixels(view, browser) {
  assert(view.preview?.startsWith('/9j/'),'Missing preview')
  const frame=decode(Buffer.from(view.preview,'base64'),{maxResolutionInMP:3,maxMemoryUsageInMB:80})
  const input=view.controls.find(c=>c.role==='Edit' && c.label==='Project name')
  assert(input,'Missing edit control')
  const w=frame.width/view.width,h=frame.height/view.height
  let sampled=0,delta=0
  function sample(x,y) {
    const pos=(y*frame.width+x)*4
    delta=Math.max(delta,...[220,228,235].map((v,i)=>Math.abs(frame.data[pos+i]-v)))
    sampled++
  }
  for(let x=Math.ceil(input.x*w)+5;x<(input.x+input.width)*w-5;x++)
    for(let y=Math.ceil(input.y*h)+5;y<(input.y+input.height)*h-5;y++)sample(x,y)
  assert(sampled>500 && delta<12,'Expected opaque field mask. Pixels '+sampled+' max channel diff '+delta)
  const field=sampled
  if(browser) {
    for(let x=8;x<frame.width-8;x++)for(let y=3;y<12;y++)sample(x,y)
    assert(delta<12,'Browser top bar visible')
  }
  return {width:frame.width,height:frame.height,field,chrome:sampled-field,delta}
}
async function verify(browser) {
  const app=browser?await openBrowser():await openFixture()
  const bridge=new WindowsAssistBridge()
  try {
    const target=(await bridge.list()).find(w=>w.pid===app.pid && w.title===app.title)
    assert(target)
    const view=await bridge.observe(target,true)
    const before=checkPixels(view,browser)
    const active=view.controls.find(c=>c.role==='Edit'&&c.label==='Project name')
    const changed=await bridge.act(target,view.version,active.key,'set','ONLY_SYNTHETIC_INPUT_01')
    assert.equal(changed.verified,'value')
    const updated=await bridge.observe(target,true)
    const after=checkPixels(updated,browser)
    assert.notEqual(view.version,updated.version)
    const display=projectTarget(target)
    const first=new ControlMap(display,view)
    const second=new ControlMap(display,updated)
    const diff=second.compare(first)
    assert(diff.changes.items.some(c=>c.kind==='updated'))
    const prompt=desktopPrompt('Only locate','guide',second)
    assert(!/ONLY_SYNTHETIC|ORIGINAL_PRIVATE|preview|;base64|changes|updated/.test(prompt))
    assert(!JSON.stringify(diff.changes).includes('ONLY_SYNTHETIC'))
    assert.throws(()=>second.compare(new ControlMap(projectTarget(target),view)))
    console.log(JSON.stringify({app:browser?'Chrome':'WinForms',before,after,
      scopedChange:true,overlaidBeforeSerialization:true,modelReceivesNoChangesOrPixels:true}))
  } finally {
    bridge.close()
    await app.close()
  }
}
async function rejectedEdit(){
  const app=await openBrowser({rejectInput:true})
  const bridge=new WindowsAssistBridge()
  try {
    const target=(await bridge.list()).find(w=>w.pid===app.pid && w.title===app.title)
    const view=await bridge.observe(target,true)
    const edit=view.controls.find(c=>c.role==='Edit' && c.label==='Project name')
    await assert.rejects(bridge.act(target,view.version,edit.key,'set','SYNTHETIC_REJECTED'),{code:'unconfirmed'})
    const actual=await app.read()
    assert.equal(actual.value,'ORIGINAL_PRIVATE_VALUE')
    assert.equal(actual.status,'Edit blocked by form')
    assert.deepEqual(app.received,['ready','typed|SYNTHETIC_REJECTED'])
    const after=await bridge.observe(target,false)
    assert.notEqual(after.version,view.version)
    console.log(JSON.stringify({app:'Chrome',revertedByForm:true,neighbourChanged:true,
      unconfirmed:true,writeAttempts:1,saves:0}))
  } finally {bridge.close(); await app.close()}
}
(async()=>{await verify(false);await verify(true);await rejectedEdit()})().catch(error=>{console.error(error);process.exitCode=1})
