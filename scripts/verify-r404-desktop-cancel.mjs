// Real renderer + preload + desktop IPC, fake native observations and windows.
// Two isolated pages of the same offline shell. No actual screenshots or input.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { join,relative } from 'node:path'
import { writeFileSync } from 'node:fs'
import { desktopTransport,reference } from './fixtures/r404-desktop-transport.mjs'

const baseline=process.argv.includes('--baseline')
const {fixture,root,run,plugin,report,attach,offlineRenderer}=await desktopTransport('desktop-cancel-ui-',baseline)
const {createWindow,handle,preview,changed,settings,provider,deferred,revoke}=fixture
report.source=baseline?reference:'workspace'
const allowed=new Set(['list','observe','poll','release'])
const active=[]
const connect=attach(allowed,async(action,payload,pane)=>{
  const test=active[pane]
  assert(test,'Unexpected call after teardown')
  test.calls.push(action)
  if(action==='release')test.releases.push(payload===null?'null':typeof payload)
  if(action==='poll')test.tokens.push(payload)
  if(action==='release' && typeof payload==='object' && payload)test.pauses.push(payload)
  try {
    const result=await test.ipc(action,payload)
    if(action==='poll' && test.kind==='transport'){
      test.entered.resolve()
      await test.gate.promise
    }
    return result
  } finally {
    if(action==='poll')test.returned.resolve()
  }
})
async function wait(promise,stage){
  let timer
  try {
    await Promise.race([promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timeout waiting for '+stage)),6500)
    })])
  } finally {clearTimeout(timer)}
}
const follow='[data-assist-follow]'
const render=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
async function key(page,selector,button='Enter'){
  await page.waitForSelector(selector,{visible:true,timeout:4000})
  await page.focus(selector)
  await page.keyboard.press(button)
  await render(page)
}
const state=page=>page.evaluate(()=>({
  on:document.querySelector('[data-assist-follow]')?.checked,
  waiting:document.querySelector('[data-assist-follow]')?.disabled,
  changed:!!document.querySelector('[data-assist-differences]'),
  reviewed:document.querySelector('[data-assist-review]')?.checked,
  canSend:!!document.querySelector('[data-assist-start]:enabled'),
  pins:document.querySelectorAll('[data-share-ref]:checked').length,
  review:!!document.querySelector('[data-assist-review]'),
  needsSelection:!!document.querySelector('[data-assist-recover]'),
  warn:!!document.querySelector('.da-footer-status[role=alert]'),
  closed:!document.querySelector('[data-assist-cancel]')
}))
const pending=()=>({entered:deferred(),gate:deferred(),returned:deferred()})
function otherPage(){
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false,send:()=>assert.fail('Unexpected IPC event')})
  return (action,data)=>handle({sender},action,data)
}
async function exercise(pages){
  for(const language of ['zh','en'])for(const kind of ['active','pause','hidden','image','transport','unchanged','close','paired']){
    const check=(name,ok)=>report.checks.push({language,kind,name,ok:Boolean(ok)})
    const f=createWindow()
    settings.language=language
    const mount=async(pane,scenario)=>{
      const page=pages[pane]
      const test=active[pane]={...pending(),kind:scenario,page,ipc:pane?otherPage():f.ipc,calls:[],tokens:[],pauses:[],releases:[]}
      await page.evaluate((lang,provider)=>window.link.mount(lang,provider),language,provider)
      await key(page,'[data-desktop-target]')
      await key(page,'[data-assist-restrict]','Space')
      await key(page,'[data-share-ref]','Space')
      await page.focus('[data-assist-instruction]')
      await page.keyboard.type('Review this control')
      await key(page,'[data-assist-review]','Space')
      test.worker=f.reads.at(-1).worker
      return test
    }
    const start=async t=>key(t.page,follow,'Space')
    const finish=async t=>{
      t.gate.resolve()
      await wait(t.returned.promise,'result')
      await render(t.page)
      return state(t.page)
    }
    try {
      const first=await mount(0,kind)
      const peer=kind==='paired'?await mount(1,'active'):null
      const page=first.page
      const reads=t=>f.reads.filter(item=>item.worker===t.worker).map(item=>item.image)
      const before=await state(page)
      check('user selected one control and reviewed the initial view',before.pins===1&&before.reviewed&&before.canSend)
      f.read=async(_target,image,worker)=>{
        const t=active.find(trial=>trial.worker===worker)
        assert(t,'Unknown worker')
        if(t.kind!=='transport'&&image===(t.kind==='image')){
          t.entered.resolve()
          await t.gate.promise
        }
        return t.kind==='unchanged'?preview:changed.after
      }
      await start(first)
      if(peer)await start(peer)
      await wait(first.entered.promise,'pending '+kind)
      if(peer)await wait(peer.entered.promise,'other page')
      const waiting=await state(page)
      check('follow clears consent and blocks submission',waiting.on&&!waiting.reviewed&&!waiting.canSend)
      check('first sample reads controls only',reads(first)[1]===false)
      const captures=reads(first).length
      if(kind==='hidden'){
        await page.evaluate(()=>{
          Object.defineProperty(document,'hidden',{value:true,configurable:true})
          document.dispatchEvent(new Event('visibilitychange'))
          delete document.hidden
        })
        await render(page)
      }else if(kind==='close')await key(page,'[data-assist-cancel]')
      else if(kind!=='active')await start(first)
      if(kind!=='active'&&kind!=='close'){
        const off=await state(page)
        check('pause is visible before the late response',off.on===false&&off.waiting&&!off.canSend)
        const token=first.tokens[0],cancel=first.pauses[0]
        check('pause references this read exactly once',first.pauses.length===1&&!!token.pollId&&cancel.pollId===token.pollId&&
          cancel.target===token.target&&cancel.revision===token.revision)
      }
      const after=await finish(first)
      check('no late consent or action',!after.reviewed&&!after.canSend&&!f.sent&&!f.writes)
      if(kind==='active'){
        check('changed active view updates and clears pins',after.changed&&after.on&&after.pins===0)
        check('active change triggers one image',reads(first).join()==='true,false,true'&&!first.pauses.length)
      }else if(kind==='close'){
        check('dismissal does not restore panel',after.closed&&reads(first).length===captures&&first.releases.includes('undefined'))
      }else if(kind==='unchanged'){
        check('stable paused selection retains pins without consent',after.pins===1&&!after.changed&&!after.waiting&&after.on===false)
        check('no image when stable',reads(first).join()==='true,false')
        Object.assign(first,pending(),{kind:'active'})
        await start(first)
        await wait(first.entered.promise,'resumed poll')
        await first.ipc('release',first.tokens[0])
        const updated=await finish(first)
        check('fresh identifier on explicit resume',!!first.tokens[1].pollId&&first.tokens[1].pollId!==first.tokens[0].pollId)
        check('late previous pause leaves new read active',updated.changed&&updated.on&&!updated.reviewed&&
          updated.pins===0&&reads(first).join()==='true,false,false,true')
      }else {
        check('no new pixels after pause',reads(first).length===captures)
        check('changed or late preview retired, a new selection is required',
          after.needsSelection&&after.warn&&!after.review&&!after.changed&&after.pins===0)
      }
      if(peer){
        const untouched=await finish(peer)
        check('other page remained active',untouched.on&&untouched.changed&&!untouched.reviewed&&!peer.pauses.length)
        check('only active page fetched an image',reads(first).join()==='true,false'&&reads(peer).join()==='true,false,true')
      }
      check('no model and no native action',!f.sent&&!f.writes&&active.every(t=>t.calls.every(a=>allowed.has(a))))
    } finally {
      for(const t of active){
        t.gate.resolve()
        await t.page.evaluate(()=>window.link.unmount())
        await render(t.page)
        report.transports.push({language,kind,worker:t.worker,calls:t.calls,scopedPauses:t.pauses.length,
          releases:t.releases,images:f.reads.filter(r=>r.worker===t.worker).map(r=>r.image)})
      }
      revoke()
      active.length=0
    }
  }
}
console.log('Evidence',relative(root,run))
try {
  report.environment=await offlineRenderer({entry:join(root,'scripts/fixtures/r404-desktop-link.jsx'),
    plugins:[plugin],panes:2,attach:connect},exercise)
  assert.deepEqual(report.unexpected,[])
  const failed=report.checks.filter(row=>!row.ok)
  console.log(JSON.stringify({passed:report.checks.length-failed.length,total:report.checks.length,...report.environment,failed}))
  if(failed.length)process.exitCode=1
} catch(error) {
  report.failure=String(error?.message).slice(0,300)
  throw error
} finally {writeFileSync(join(run,'result.json'),JSON.stringify(report,null,2),{flag:'wx'})}
