'use strict'
const assert=require('node:assert/strict')
const path=require('node:path')
const {setTimeout:pause}=require('node:timers/promises')
const {click,element}=require('./session-restart-loopback-required.cjs')
const {WindowsAssistBridge}=require('tsx/cjs/api').require('../src/main/desktop-assist/windows-bridge.ts',__filename)

async function practiceTest(page,id,result,fixture,mode,dir){
  result.stage='practice'
  const before=result.posts.length
  assert.equal(before,2)
  assert.deepEqual(fixture.received,['ready'])
  await element(page,'[data-start-practice]')
  const badge=await page.evaluate(()=>window.desktopUpdates.at(-1).practice)
  assert.equal(badge,'toggle')
  assert.equal(await page.evaluate(()=>window.agentDesk.checkDesktopPractice('no-session')),'unavailable')
  const bridge=new WindowsAssistBridge()
  try{
    const target=(await bridge.list()).find(w=>w.pid===fixture.pid && w.title===fixture.title)
    assert(target)
    const original=await bridge.observe(target,false)
    const toggle=original.controls.find(c=>c.label==='Offline copy')
    const edit=original.controls.find(c=>c.label==='Project name')
    assert.equal(await bridge.practiceState(target,toggle.scope),'Off')
    await assert.rejects(bridge.practiceState(target,edit.scope))
    await assert.rejects(bridge.practiceState(target,'not-a-control'))
    if(dir)await page.screenshot({path:path.join(dir,'practice-ready.png')})
    await click(page,'[data-start-practice]')
    await element(page,'[data-stop-practice]')
    assert(await page.$eval('[data-assist-return]',button=>button.disabled))
    assert.equal(await page.evaluate(sid=>window.agentDesk.checkDesktopPractice(sid),id),'unavailable')
    let outcome
    if(mode==='guide-practice'){
      const typed=await bridge.act(target,original.version,edit.key,'set','Separate local fixture')
      assert.equal(typed.verified,'value')
      await pause(3300)
      assert(await page.$('[data-practice-state=watching]'),'Unrelated edit counted as a change')
      if(dir)await page.screenshot({path:path.join(dir,'practice-watching.png')})
      const check=typed.after.controls.find(c=>c.label==='Offline copy')
      const done=await bridge.act(target,typed.after.version,check.key,'toggle')
      assert.equal(done.verified,'toggle')
      outcome='on'
      assert.deepEqual(fixture.received,['ready','typed|Separate local fixture','toggled|True'])
    }else if(mode==='guide-cancel'){
      await click(page,'[data-stop-practice]')
      outcome='cancelled'
    }else if(mode==='guide-revoke'){
      await page.evaluate(()=>window.agentDesk.updateSettings({guiAutomationEnabled:false}))
      outcome='cancelled'
    }else if(mode==='guide-closed'){
      const move=original.controls.find(c=>c.label==='Change page')
      await assert.rejects(bridge.act(target,original.version,move.key,'invoke'),{code:'unconfirmed'})
      outcome='unavailable'
    }else outcome='timeout'
    await page.waitForFunction(value=>!!document.querySelector('[data-practice-state="'+value+'"]'),
      {timeout:outcome==='timeout'?36500:11000,polling:90},outcome)
    if(mode==='guide-revoke'){
      assert.equal(await page.$('[data-assist-return]'),null)
      assert.equal(await page.$('[data-start-practice]'),null)
      assert(await page.evaluate(async sid=>{
        try { await window.agentDesk.reopenDesktopTarget(sid);return false } catch {return true}
      },id))
      result.returnRevoked=true
    }
    if(dir)await page.screenshot({path:path.join(dir,'practice-ended.png')})
    assert.equal(await page.evaluate(sid=>window.agentDesk.checkDesktopPractice(sid),id),'unavailable')
    assert.equal(result.posts.length,before)
    assert(!fixture.received.some(x=>x.startsWith('saved|')))
    if(!['guide-practice','guide-closed'].includes(mode))assert.deepEqual(fixture.received,['ready'])
    const persisted=await page.evaluate(async sid=>{
      const text=JSON.stringify(await window.agentDesk.getTranscript(sid))
      return {containsEdit:text.includes('Separate local fixture'),containsOriginal:text.includes('ORIGINAL_PRIVATE_VALUE')}
    },id)
    assert.deepEqual(persisted,{containsEdit:false,containsOriginal:false})
    result.practice={outcome,requests:result.posts.length-before,scope:'one previously highlighted control',replayBlocked:true,
      testActor:mode==='guide-practice'?'separate native test process':'none',...persisted}
  }finally{bridge.close()}
}
module.exports={practiceTest}
