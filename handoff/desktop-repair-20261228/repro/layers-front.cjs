'use strict'
// Extra diagnostic. Run only in an isolated development copy with its own cache.
module.exports=async c=>{
 const {page,result,keys,size,ready,snap,shot,delay,save}=c
 const {reach,press,key,frame,open,close,diff,reset,deletion}=require('./shared.cjs')(c)
 if(!await ready())throw Error('app unavailable')
 result.note='Bring the test application to front after reload. No focus emulation for entry. Then isolate additional keyboard and background-scroll paths with renderer focus. No CSS edits, no sample bootstrap flag.'
 const foreground=async label=>{
  let status
  for(let i=0;i<9;i++){
    await page.bringToFront()
    await delay(310)
    status=await page.evaluate(()=>({visible:document.visibilityState,focused:document.hasFocus()}))
    if(status.visible==='visible'&&status.focused)break
  }
  ;(result.actualVisibility??={})[label]=status
 }
 const observe=async()=>page.evaluate(()=>{window.__dsKeyLog=[];window.addEventListener('keydown',e=>{if(e.code==='KeyD')window.__dsKeyLog.push([document.hasFocus(),e.isTrusted,e.ctrlKey,e.shiftKey,e.defaultPrevented])})})
 const events=async label=>{result[label]=await page.evaluate(()=>({events:window.__dsKeyLog,focus:document.hasFocus(),active:document.activeElement.tagName,visible:document.visibilityState}))}
 await foreground('cold');await observe();await snap('cold')
 await keys();await delay(320);await snap('shortcutCold');await events('first');await close()
 await page.reload({waitUntil:'load',timeout:32000});await ready()
 await foreground('reload');await observe();await snap('reload')
 await keys();await delay(320);await snap('shortcutAfterReload');await events('reloadObserved')
 for(const w of [1320,360]){
  await size(w,w===360?520:860)
  for(let i=1;i<=3;i++){
    await foreground(w+"-"+i);await keys();await snap('close'+w+'-'+i)
    await keys();await snap('open'+w+'-'+i)
  }
 }
 await events('afterLoops')
 await page.emulateFocusedPage(true)
 if(!(await page.$('.eg-approval')))await open()
 await page.waitForSelector('.first-launch-onboarding')
 const record=async name=>{
  await delay(320)
  const row=await page.evaluate(()=>{
   const q=x=>document.querySelector(x),v=document.activeElement,d=q('.eg-dialog')
   return {active:v.getAttribute('aria-label')||v.innerText?.slice(0,18)||v.tagName,inIntro:!!v.closest('.first-launch-onboarding'),inModal:!!d?.contains(v),backingScroll:q('#eg-showcase-host').scrollTop,allow:q('.eg-approval')?.querySelectorAll('button:enabled').length,modal:d?.querySelector('h3')?.innerText||null,stored:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),onboarding:!!q('.first-launch-onboarding')}
  })
  ;(result.actions??={})[name]=row;save()
 }
 await reach(deletion,0,.59,true);await press(deletion,0,'删除示例（独立弹窗）');await record('deleteBeforeDiff')
 for(let i=1;i<=3;i++){await key('Tab');await record('introTab'+i)}
 await key('Tab','Shift');await record('introBack')
 await page.mouse.move(290,390);await page.mouse.wheel({deltaY:430});await record('overlayWheel')
 await press('.eg-dialog__foot button',0,'取消');await record('cancelBeforeDiff')
 await reach(diff,0,.57,true);await press(diff,0,'查看差异')
 await record('beforeClose');await press('.eg-dialog__close');await delay(900);await record('mouseClose');await shot('after-close')
 await close()
 // Trigger the Vite watcher via mtime only. The temporary file's bytes must not change.
 const fs=require('fs'),p=require('path'),crypto=require('crypto')
 const f=p.resolve('src/renderer/src/design-system/showcase-mount.tsx')
 if(p.basename(process.cwd())!=='dev'||!fs.existsSync(f)||fs.lstatSync('src').isSymbolicLink())throw Error('Run in a disposable dev copy')
 const hash=()=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
 const before=hash()
 const nav=await page.evaluate(()=>performance.timeOrigin)
 await open();await snap('beforeWatch')
 const time=new Date()
 fs.utimesSync(f,time,time)
 await delay(3200);await ready()
 result.watch={sameDigest:before===hash(),newDocument:nav!==await page.evaluate(()=>performance.timeOrigin),listenerRegistered:await page.evaluate(()=>!!Object.getOwnPropertyDescriptor(window,'egShowcase')?.set)}
 await snap('afterWatch');await keys();await snap('afterWatchKey1');await keys();await snap('afterWatchKey2');await close()
}
