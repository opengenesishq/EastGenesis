'use strict'
const assert=require('node:assert/strict')
const path=require('node:path')
const {element,click}=require('./session-restart-loopback-required.cjs')
const {openPanel,wait}=require('./desktop-assist-loopback-required.cjs')
const media=require('./desktop-practice-media.cjs')

async function openHandoff(page,fixture,result,mode,dir,{voice=false,consent=true,english=false}={}){
  if(english){
    await page.evaluate(()=>window.agentDesk.updateSettings({language:'en'}))
    await page.reload({waitUntil:'domcontentloaded'})
    await element(page,'[data-desktop-assist-open]')
    await page.evaluate(()=>{
      window.desktopUpdates=[]
      window.agentDesk.onDesktopAssist(e=>window.desktopUpdates.push(e))
    })
  }
  await openPanel(page,fixture,result,'guide',null,'DRAFT_MUST_STAY_LOCAL',false)
  await click(page,'[data-assist-mode=local]')
  result.stage='practice-start'
  await element(page,'[data-checklist-state=choose]')
  const options=await page.$$eval('[data-goal-ref]',list=>list.map(n=>({ref:n.dataset.goalRef,text:n.textContent})))
  assert.equal(options.length,2)
  for(const name of ['Offline copy','Show grid']){
    const ref=options.find(o=>o.text.includes(name)).ref
    await click(page,'[data-goal-ref="'+ref+'"] input')
  }
  if(voice)await media.install(page,'voice')
  await click(page,'[data-checklist-start]')
  await element(page,'[data-checklist-state=watching]')
  if(voice)await element(page,'[data-practice-audio][data-live=true]')
  assert.equal(result.posts.length,0)
  assert.deepEqual(fixture.received,['ready'])
  const take='[data-review-step="'+mode+'"]:not(:disabled)'
  await element(page,take)
  if(dir)await page.screenshot({path:path.join(dir,'practice.png')})
  result.stage='review-step'
  await click(page,take)
  await page.waitForFunction(()=>document.querySelector('[data-practice-review],.da-footer-status[role=alert]'),wait)
  const error=await page.evaluate(()=>document.querySelector('.da-footer-status[role=alert]')?.textContent)
  if(error)throw Error(error)
  const review=await page.$eval('.desktop-assist-shell',node=>({
    selected:node.querySelector('.da-single-target strong')?.textContent,
    instruction:node.querySelector('[data-practice-request]')?.textContent,
    blocked:!!node.querySelector('[data-assist-start]:disabled'),
    reviewed:node.querySelector('[data-assist-review]')?.checked,
    image:!!node.querySelector('img'),
    escape:!!node.querySelector('[data-assist-model] [data-extra],[data-assist-mode],[data-assist-refresh],[data-share-ref],[data-assist-instruction],[data-checklist-start],[data-assist-restrict],[data-assist-follow]'),
    leak:/DRAFT_MUST_STAY_LOCAL|PRIVATE|Save draft|Show grid|Project name/.test(node.textContent),
    overflow:node.scrollWidth>node.clientWidth+1
  }))
  result.review=review
  assert.equal(review.selected,'Offline copy')
  assert(review.blocked&&!review.reviewed&&!review.image&&!review.escape&&!review.leak&&!review.overflow)
  assert.match(review.instruction,mode==='guide'?/Point to|教我如何/:/批准后只操作一次|act once/)
  if(voice){
    await page.waitForFunction(()=>window.labVoice.track.readyState==='ended'&&!!window.labVoice.lastEnd,wait)
    result.audio=await media.estimate(page)
    assert.equal(result.audio.attempts,0)
    assert.deepEqual(result.audio.contexts,['closed'])
    assert(await page.evaluate(async()=>{
      const d=window.labVoice
      await d.generator.close()
      return window.agentDesk.desktopPracticeAudio({id:d.lastEnd,action:'command',pcm:new ArrayBuffer(32000)}).then(()=>false,()=>true)
    }))
  }
  assert.equal((await page.evaluate(()=>window.agentDesk.listSessions())).length,0)
  assert.deepEqual(fixture.received,['ready'])
  assert.equal(result.posts.length,0)
  if(dir)await page.screenshot({path:path.join(dir,'review.png')})
  if(consent){
    await click(page,'[data-assist-review]')
    await element(page,'[data-assist-start]:not(:disabled)')
    assert.equal(result.posts.length,0)
  }
}
module.exports={openHandoff}
