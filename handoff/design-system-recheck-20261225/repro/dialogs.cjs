'use strict'
async function openForDiagnostics({page,delay,ready,snap}) {
 if(!await ready())throw Error('Application not ready')
 const early=await page.evaluateOnNewDocument(()=>{window.egShowcase=true})
 await page.reload({waitUntil:'load'});await ready()
 await page.removeScriptToEvaluateOnNewDocument(early.identifier)
 await page.waitForFunction(()=>!!Object.getOwnPropertyDescriptor(window,'egShowcase')?.set)
 await snap('preDocumentFlag')
 await page.evaluate(()=>{window.egShowcase=true})
 await page.waitForSelector('.eg-ds-root .eg-approval');await delay(400);await snap('testSetter')
}

module.exports=async context=>{
 const {delay,page,result,size,save,shot}=context
 result.boundary='Opening for diagnostics requires setting the flag before the document and then again after init. Test renderer has focus emulation. No CSS changes except the section explicitly labelled scroll experiment. Keyboard activation first uses programmatic focus off screen. All decisions are local examples only.'
 await openForDiagnostics(context)
 const header='.eg-ds-root header button'
 const diff='.eg-approval__actions button:first-child',section='.eg-ds-root section:nth-of-type(5)',deleteDemo=section+' > div:last-child button'
 const triggerName=async s=>await page.$eval(s,e=>e.innerText.trim())
 if((await triggerName(diff))!=='查看差异'||!(await triggerName(deleteDemo)).includes('删除示例'))throw Error('Example targets changed')
 const state=async key=>{
   await delay(230)
   const obj=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),d=q('.eg-dialog'),bg=q('.first-launch-onboarding'),active=document.activeElement
    const bd=d?.getBoundingClientRect(),body=d?.querySelector('.eg-dialog__body'),a=q('.eg-approval')
    return {width:innerWidth,height:innerHeight,hostY:q('#eg-showcase-host')?.scrollTop,showcase:!!a,appTheme:document.documentElement.dataset.theme,theme:q('.eg-ds-root')?.dataset.theme,density:q('.eg-ds-root')?.dataset.density,onboarding:!!bg,onboardingStored:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),activeInOnboarding:!!bg?.contains(active),activeInDialog:!!d?.contains(active),active:active.tagName==='BUTTON'?(active.getAttribute('aria-label')||active.innerText).slice(0,34):active.tagName,modal:d?{title:d.querySelector('h3')?.textContent,labelledby:d.getAttribute('aria-labelledby'),label:d.getAttribute('aria-label'),buttons:[...d.querySelectorAll('button')].map(e=>[e.type,e.getAttribute('aria-label')||e.innerText]),hasBeforeAfter:!!d.querySelector('pre')&&d.querySelector('pre').innerText.includes('- const')&&d.querySelector('pre').innerText.includes('+ const'),bounds:[bd.x,bd.y,bd.width,bd.height],shadow:getComputedStyle(d).boxShadow,bodySize:[body.clientHeight,body.scrollHeight]}:null,status:a?.querySelector('.eg-tag')?.innerText,actions:a?[...a.querySelectorAll('button')].map(e=>e.innerText):[],log:a?.nextElementSibling?.querySelector('span.muted')?.textContent,choice2:q('.eg-check:nth-child(2) input')?.checked}
   })
   ;(result.states??={})[key]=obj;save()
   console.log(key,obj.onboarding,obj.modal?.title,obj.active,obj.status,obj.actions.length)
   return obj
 }
 const reset=async()=>{await page.evaluate(()=>{window.egShowcase=false;window.egShowcase=true});await page.waitForSelector('.eg-approval__actions');await delay(250)}
 const close=async()=>{if(await page.$('.eg-dialog__close')){await page.click('.eg-dialog__close');await delay(220)}}
 const key=async(k,shift=false)=>{if(shift)await page.keyboard.down('Shift');await page.keyboard.press(k);if(shift)await page.keyboard.up('Shift')}
 const activateOffScreen=async sel=>{
    const step={trigger:await triggerName(sel),before:await page.evaluate(()=>({docFocus:document.hasFocus(),hasIntro:!!document.querySelector('.first-launch-onboarding')}))}
    await page.focus(sel)
    step.focused=await page.$eval(sel,b=>b===document.activeElement)
    if(step.focused)await key('Enter')
    await delay(430);step.dialog=!!(await page.$('.eg-dialog'))
    if(!step.dialog){
       step.fallback='test DOM activation of unreachable button, not a physical click'
       await page.$eval(sel,e=>{e.focus();e.click()});await delay(450)
    }
    ;(result.triggers??=[]).push(step)
    save()
    await page.waitForSelector('.eg-dialog',{timeout:3000});await delay(150)
 }
 await page.emulateFocusedPage(true);await delay(450);await state('withIntro')
 await activateOffScreen(diff);await state('introDiff');await shot('intro-diff')
 await key('Tab');await state('introTab')
 await key('Tab',true);await state('introShiftTab')
 await key('Escape');await state('introEscape');await shot('intro-esc')
 await close();await state('afterIntroDialogClosed')
 if(await page.$('.first-launch-onboarding')){
   await page.evaluate(()=>{window.egShowcase=false});await delay(190)
   await page.click('.first-launch-onboarding-skip');await delay(400);await reset()
 }
 await size(360,520)
 await state('workbench')
 await activateOffScreen(diff);await state('narrowDiff');await shot('narrow-diff')
 await key('Tab');await state('narrowTab')
 await key('Tab',true);await state('narrowShiftTab')
 await key('Escape');await state('narrowEscape');await shot('narrow-esc')
 await close();await state('narrowClose')
 await activateOffScreen(deleteDemo);await state('narrowDelete');await shot('narrow-delete')
 await key('Tab');await state('deleteTab1')
 await key('Tab');await state('deleteTab2')
 await key('Tab');await state('deleteTab3')
 await key('Escape');await state('deleteEscape')
 await close();await state('deleteClose')
 // Isolate the obstructed scroll surface. Change one temporary inline property only, then revert.
 const scrollMode=async active=>page.evaluate(yes=>{const e=document.querySelector('#eg-showcase-host');if(yes)e.style.overflowY='auto';else e.style.removeProperty('overflow-y');return getComputedStyle(e).overflowY},active)
 const reach=async()=>await page.$eval('.eg-approval__actions > button',b=>{const h=document.querySelector('#eg-showcase-host'),r=b.getBoundingClientRect();return {client:h.clientWidth,width:h.scrollWidth,top:h.scrollTop,buttonY:Math.round(r.top+r.height/2),hit:b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),overflow:getComputedStyle(h).overflowY}})
 result.scrollDiagnostic=[]
 for(const [w,h] of [[360,520],[1320,860]]){
   await size(w,h);await reset()
   const e={width:w,initial:await reach()}
   await page.mouse.move(w/2,h*.70);await page.mouse.wheel({deltaY:e.initial.buttonY-h*.6});await delay(420)
   e.originalWheel=await reach()
   await scrollMode(true);await delay(220)
   const after=await reach()
   await page.mouse.wheel({deltaY:after.buttonY-h*.58});await delay(470)
   e.diagnosticWheel=await reach()
   if(!e.diagnosticWheel.hit){await page.$eval('.eg-approval__actions > button',el=>el.scrollIntoView({block:'center'}));await delay(250);e.center=await reach()}
   await page.mouse.move(3,5);await shot('scroll-test-'+w)
   await page.click(diff);await state('visibleDiff'+w);await shot('diff-'+w)
   await page.click('.eg-dialog__close');await state('mouseClose'+w)
   await page.click(deleteDemo);await state('visibleDelete'+w);await shot('delete-'+w)
   await page.click('.eg-dialog__foot button:first-child');await state('cancelDelete'+w)
   await page.click(diff);await delay(250);await page.mouse.click(3,6);await state('outsideDismiss'+w)
   await scrollMode(false);await delay(200);e.restored=await reach()
   result.scrollDiagnostic.push(e);save()
 }
 // These are explicitly synthetic showcase actions. No app IPC or OS permissions requested.
 for (const [n,expected] of [[2,'限时允许'],[3,'仅本次允许'],[4,'拒绝']]){
  await reset();await scrollMode(true)
  const s='.eg-approval__actions button:nth-child('+n+')'
  if((await triggerName(s))!==expected)throw Error('Decision labels changed')
  await page.$eval(s,b=>b.scrollIntoView({block:'center'}));await delay(240)
  await page.click(s);await state('decision'+n)
  if(n===3)await shot('synthetic-once')
  const resetBtn=section+' > div:nth-last-child(2) button'
  if((await triggerName(resetBtn))!=='重置审批')throw Error('Reset target changed')
  await page.click(resetBtn);await state('reset'+n)
  if(n===3)await shot('synthetic-reset')
  await scrollMode(false)
 }
 await page.evaluate(()=>{window.egShowcase=false});await state('end')
}
