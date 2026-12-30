'use strict'
const assert=require('node:assert/strict')
const path=require('node:path')
const {setTimeout:pause}=require('node:timers/promises')
const {click,element}=require('./session-restart-loopback-required.cjs')
const {WindowsAssistBridge}=require('tsx/cjs/api').require('../src/main/desktop-assist/windows-bridge.ts',__filename)

async function reviewTest(page,result,fixture,mode,dir) {
  if(mode==='layout')return layout(page,result,dir)
  result.stage='follow'
  const bridge=new WindowsAssistBridge()
  try{
    const target=(await bridge.list()).find(w=>w.pid===fixture.pid && w.title===fixture.title)
    assert(target)
    const original=await bridge.observe(target,false)
    const toggle=original.controls.find(c=>c.label==='Offline copy')
    assert.equal(toggle.state,'Off')
    await click(page,'[data-assist-restrict]')
    await click(page,'[data-assist-review]')
    await element(page,'[data-assist-start]:not(:disabled)')
    await click(page,'[data-assist-follow]')
    await element(page,'[data-follow-state=on]')
    assert(await page.$eval('[data-assist-start]',b=>b.disabled))
    assert(!await page.$eval('[data-assist-review]',b=>b.checked))
    await pause(1850)
    assert.equal(await page.$$eval('[data-share-ref]:checked',n=>n.length),1,'No-change tick lost the checked scope')
    if(mode==='moved'){
      const move=original.controls.find(c=>c.label==='Change page')
      await assert.rejects(bridge.act(target,original.version,move.key,'invoke'),{code:'unconfirmed'})
      await element(page,'.da-footer-status[role=alert]')
      assert(!await page.$('.da-picture img,[data-assist-start]'))
      result.staleViewCleared=true
      assert.deepEqual(fixture.received,['ready','renamed'])
    }else{
      const changed=await bridge.act(target,original.version,toggle.key,'toggle')
      assert.equal(changed.verified,'toggle')
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-assist-ref]'))
        .some(n=>n.innerText.includes('Offline copy')&&n.querySelector('small')?.textContent==='On'),{timeout:13000})
      assert.equal(await page.$$eval('[data-share-ref]:checked',n=>n.length),0)
      assert.equal(await page.$$eval('[data-assist-ref][aria-pressed=true]',n=>n.length),0)
      await element(page,'[data-assist-differences]')
      const tag='[data-control-change="state"]'
      assert.equal(await page.$eval(tag,node=>node.textContent),'Off → On')
      assert.equal(await page.$$eval('[data-difference="state"]',nodes=>nodes.length),1)
      await click(page,'[data-assist-only-changes]')
      assert.deepEqual(await page.$$eval('[data-assist-ref]',nodes=>nodes.map(n=>n.innerText.includes('Offline copy'))),[true])
      assert.equal(await page.$$eval('[data-share-ref]:checked',n=>n.length),0)
      if(dir)await page.screenshot({path:path.join(dir,'following.png')})
      await click(page,'[data-assist-only-changes]')
      const edit=changed.after.controls.find(c=>c.label==='Project name')
      const edited=await bridge.act(target,changed.after.version,edit.key,'set','LOCAL_CHANGE_NOT_IN_CONTROLS')
      assert.equal(edited.verified,'value')
      await element(page,'[data-control-change="updated"]')
      assert(!await page.$(tag))
      assert(!await page.$eval('.da-work',node=>node.innerText.includes('LOCAL_CHANGE_NOT_IN_CONTROLS')))
      assert.equal(await page.$$eval('[data-share-ref]:checked',n=>n.length),0)
      result.changes={toggle:'Off → On',edit:'updated',staleRemoved:true,filter:true,selectionUnchanged:true,previousValueNotInText:true}
      await click(page,'[data-assist-follow]')
      await element(page,'[data-follow-state=off]')
      await element(page,'[data-assist-review]:not(:disabled)')
      assert(!await page.$eval('[data-assist-review]',b=>b.checked))
      assert(await page.$eval('[data-assist-start]',b=>b.disabled))
      assert.deepEqual(fixture.received,['ready'])
      result.observation={unchangedTick:true,toggleRead:true,pinsCleared:true,reviewCleared:true}
    }
    assert.equal(result.posts.length,0)
  } finally {bridge.close()}
}
async function layout(page,result,dir){
  result.stage='layout'
  result.layouts=[]
  const item='[data-assist-ref="1.2"]'
  const image=await page.$('.da-picture img')
  const rect=await image.boundingBox()
  // Self-owned fixture at 150% Windows DPI. Select the edit via its preview.
  await page.mouse.click(rect.x+rect.width*.3,rect.y+rect.height*.34)
  assert.equal(await page.$eval(item,n=>n.getAttribute('aria-pressed')),'true')
  await page.focus(item)
  await page.keyboard.press('Space')
  assert.equal(await page.$eval(item,n=>n.getAttribute('aria-pressed')),'false')
  await page.keyboard.press('Enter')
  assert.equal(await page.$eval(item,n=>n.getAttribute('aria-pressed')),'true')
  result.previewKeyboard=true
  for(const [language,theme] of [['zh','light'],['en','dark'],['en','light'],['zh','dark']]){
    await page.evaluate(async settings=>{await window.agentDesk.updateSettings(settings)},{language,theme})
    await page.waitForFunction(({language,theme})=>document.documentElement.dataset.theme===theme &&
      document.querySelector('[data-assist-mode=guide]')?.innerText.includes(language==='zh'?'教我做':'Guide me'),
      {timeout:8000},{language,theme})
    for(const [width,height] of [[1320,880],[960,660],[760,710],[480,760],[344,680]]){
      await page.setViewport({width,height,deviceScaleFactor:1})
      await pause(115)
      const info=await page.evaluate(()=>{
        const q=s=>document.querySelector(s)
        const modal=q('.desktop-assist-shell .eg-dialog')
        const bounds=modal.getBoundingClientRect()
        const all=[...modal.querySelectorAll('button, input, textarea, select')].filter(n=>n.getBoundingClientRect().width>0)
        const overflow=all.filter(n=>{
          const b=n.getBoundingClientRect()
          return b.left<bounds.left-2||b.right>bounds.right+2
        }).map(n=>n.tagName+':'+(n.getAttribute('aria-label')||n.innerText||'field').slice(0,18))
        const body=q('.desktop-assist-shell .eg-dialog__body')
        const send=q('[data-assist-start]').getBoundingClientRect()
        const clipped= Math.max(0,body.scrollWidth-body.clientWidth,Math.ceil(bounds.right-innerWidth),Math.ceil(-bounds.left), Math.ceil(send.bottom-innerHeight))
        return {clipped,overflow,controls:all.length}
      })
      result.layouts.push({width,height,language,theme,...info})
      if(dir && [[1320,'zh','dark'],[480,'en','dark'],[960,'zh','light'],[344,'zh','dark']].some(([w,l,t])=>width===w&&language===l&&theme===t))
        await page.screenshot({path:path.join(dir,[language,theme,width].join('-')+'.png')})
    }
  }
  assert.equal(result.posts.length,0)
  assert(!result.layouts.some(row=>row.controls<10 || row.clipped>2 || row.overflow.length),'Control overflow')
}
module.exports={reviewTest}
