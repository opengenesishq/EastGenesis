'use strict'
// No bootstrap injection and no product changes. This profile has never run the app.
module.exports=async({delay,page,result,keys,size,snap,ready,save,shot})=>{
 if(!await ready())throw Error('Application not ready')
 await page.waitForSelector('.first-launch-onboarding')

 const listen=async()=>page.evaluate(()=>{
   window.__observedKeys=[]
   for(const capture of [true,false]) window.addEventListener('keydown',e=>{
    if(e.code==='KeyD') window.__observedKeys.push({capture,focus:document.hasFocus(),key:e.key,ctrl:e.ctrlKey,shift:e.shiftKey,prevented:e.defaultPrevented,active:document.activeElement.tagName,trusted:e.isTrusted})
   },capture)
 })
 const events=async name=>{(result.hotkeys??={})[name]=await page.evaluate(()=>window.__observedKeys)}
 await page.emulateFocusedPage(true);result.afterColdFocusEmulation=true
 await listen()
 const waitOpen=async()=>{await page.waitForSelector('.eg-ds-root .eg-approval',{timeout:5000}).catch(()=>{});await delay(300)}
 const focusInfo=async id=>{(result.focus??={})[id]=await page.evaluate(()=>{
   const active=document.activeElement,q=s=>document.querySelector(s)
   return {inIntro:!!active.closest('.first-launch-onboarding'),inShowcase:!!active.closest('#eg-showcase-host'),focus:active.getAttribute('aria-label')||active.className||active.tagName,body:document.body.style.overflow,onboardingState:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),hasFocus:document.hasFocus()}
 });save()}
 const reload=async()=>{await page.reload({waitUntil:'load',timeout:32000});if(!await ready())throw Error('reload not ready')}
 await snap('cold');await focusInfo('before');await shot('cold')
 await keys();await waitOpen();await snap('shortcutCold');await focusInfo('afterOpen')
 await shot('wide')
 await page.keyboard.press('Tab');await delay(280);await focusInfo('afterTab')
 await keys();await snap('closeCold');await focusInfo('afterClose')
 await events('coldAndClose');await reload();await listen();await snap('beforeSetter')
 await page.evaluate(()=>{window.egShowcase=true});await waitOpen();await snap('setTrueAfterLoad')
 await page.evaluate(()=>{window.egShowcase=false});await delay(210);await snap('setFalseAfterLoad')
 await reload();await listen();await snap('reload');await focusInfo('afterReload');await keys();await waitOpen();await snap('shortcutAfterReload')
 for(const [w,h] of [[1320,860],[360,520]]){
  await size(w,h)
  for(let i=1;i<=3;i++){
    const key=w===1320?i:'360-'+i
    await keys();await snap('close'+key)
    await keys();await waitOpen();await snap('open'+key)
  }
  await shot('open-'+w)
 }
 await page.evaluate(()=>{window.egShowcase=true;window.egShowcase=true})
 await delay(220);await snap('repeatedRequests')
 await page.evaluate(()=>{window.egShowcase=false;window.egShowcase=true;window.egShowcase=false});await delay(250);await snap('rapidClose')
 await keys();await snap('lastShortcut');await keys();await snap('closed');await focusInfo('end');await events('reloadAndLoops')
}
