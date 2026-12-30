'use strict'
// Test normal startup before the separate diagnostic pre-document flag.
module.exports=async({delay,page,result,keys,size,snap,ready,log,save,shot})=>{
 const wait=ms=>delay(ms)
 if(!await ready())throw Error('Application not ready')
 await snap('cold')
 await keys(); await snap('shortcutCold')
 await page.evaluate(()=>{window.egShowcase=true});await wait(800)
 await snap('setTrueAfterLoad')
 await page.reload({waitUntil:'load'});await ready();await snap('reload')
 await keys();await snap('shortcutAfterReload');await shot('ordinary-shortcut')
 const early=await page.evaluateOnNewDocument(()=>{window.egShowcase=true})
 await page.reload({waitUntil:'load'});await ready()
 await page.removeScriptToEvaluateOnNewDocument(early.identifier)
 await wait(680)
 const positive=await snap('preDocumentFlagOnly')
 if(!positive.setter)throw Error('No setter even with diagnostic flag')
 await page.evaluate(()=>{window.__keySamples=[];for(const phase of [true,false])window.addEventListener('keydown',e=>{if(e.code==='KeyD')window.__keySamples.push({phase:phase?'capture':'bubble',key:e.key,ctrl:e.ctrlKey,shift:e.shiftKey,prevented:e.defaultPrevented,active:document.activeElement.tagName,original:e.isTrusted})},phase)})
 if(!positive.hosts){await keys();await wait(550)}
 const after=await snap('preDocumentFlagThenShortcut')
 if(!after.hosts){
   await page.evaluate(()=>{window.egShowcase=true});await wait(620)
   await snap('forcedSetterAfterPreDocumentFlag')
 }
 await page.waitForSelector('.eg-ds-root .eg-approval',{timeout:5000})
 for(let i=1;i<=3;i++){
   await keys();await snap('close'+i)
   await keys();await snap('open'+i)
 }
 result.hotkeySamples=await page.evaluate(()=>window.__keySamples)
 await page.evaluate(()=>{window.egShowcase=true;window.egShowcase=true});await wait(370);await snap('setTrueAgainAfterModule')
 await page.evaluate(()=>{window.egShowcase=false});await wait(220);await snap('setterOffAfterModule')
 await page.evaluate(()=>{window.egShowcase=true});await wait(430);await snap('setterOnAfterModule')
 await page.waitForSelector('.eg-ds-root .eg-approval')
 result.dims=[]
 async function dims(id){
  const row=await page.evaluate(id=>{
   const q=s=>document.querySelector(s),host=q('#eg-showcase-host'),root=q('.eg-ds-root')
   const box=e=>{const c=getComputedStyle(e),b=e.getBoundingClientRect()
    return {w:e.clientWidth,h:e.clientHeight,sw:e.scrollWidth,sh:e.scrollHeight,dx:e.scrollWidth-e.clientWidth,dy:e.scrollHeight-e.clientHeight,overflowY:c.overflowY,top:e.scrollTop,y:Math.round(b.top),below:Math.round(b.bottom-innerHeight)}}
   const hit=e=>{const b=e.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;return {x:Math.round(x),y:Math.round(y),inView:x>=0&&y>=0&&x<=innerWidth&&y<=innerHeight,hit:e.contains(document.elementFromPoint(x,y))}}
   const menu=[...root.querySelectorAll('header button')].map(e=>[e.textContent,hit(e)])
   const path=q('.eg-approval code'),r=path.getBoundingClientRect()
   return {id,width:innerWidth,height:innerHeight,density:root.dataset.density,theme:root.dataset.theme,host:box(host),root:box(root),document:box(document.scrollingElement),menu,approvalAction:hit(q('.eg-approval__actions button')),pathRight:Math.round(r.right),model:hit(q('.eg-select')),topButton:hit(q('.eg-ds-root section button')),visibility:document.visibilityState}
  },id)
  result.dims.push(row);save();console.log(id,'host',row.host.dx,row.host.dy,row.host.top,'path',row.pathRight,'diff y',row.approvalAction.y,row.approvalAction.hit)
 }
 for(const [w,h] of [[1320,860],[1024,720],[800,600],[600,520],[360,520]]){
  await size(w,h)
  await page.mouse.move(5,8)
  await dims('start-'+w)
  await shot('top-'+w)
  await page.mouse.move(w/2,h*.68);await page.mouse.wheel({deltaY:2400});await wait(540)
  await dims('wheel-'+w)
  if(w===360||w===1320)await shot('wheel-'+w)
  if(w===360||w===1320){
    await page.$eval('.eg-approval__actions button',b=>b.scrollIntoView({block:'center'}));await wait(270)
    await dims('scrollIntoView-'+w)
  }
 }
 await page.focus('.eg-approval__actions button');await wait(300);await dims('focus360');await shot('focus360')
 await keys();await snap('shortcutAtEnd');await page.evaluate(()=>{window.egShowcase=false});await snap('closed')
}
