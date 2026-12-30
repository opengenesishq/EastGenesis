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
module.exports=async c=>{
 const {page,result,size,keys,save,delay,shot,snap}=c
 result.boundary='Controlled experiment only. Use real Vite app with diagnostic flag. Both ordinary and constrained path recorded, then a reversible scroll-only style on the fixed host. No product files altered or real approvals.'
 await size(360,520);await page.emulateFocusedPage(true)
 await page.waitForSelector('.first-launch-onboarding')
 await page.evaluate(()=>{window.egShowcase=true});await delay(490);await keys();await snap('normalAfterSetterAndShortcut360')
 await openForDiagnostics(c)
 const sel1='.eg-ds-root select',approve='.eg-approval__actions > button',reset='.eg-ds-root section:nth-of-type(5) > div:nth-last-child(2) button'
 const measure=async k=>{
   await delay(250)
   const obj=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),a=s=>[...document.querySelectorAll(s)],button=q('.eg-approval__actions button'),r=button?.getBoundingClientRect(),h=q('#eg-showcase-host')
    return {width:innerWidth,height:innerHeight,appTheme:document.documentElement.dataset.theme,theme:q('.eg-ds-root').dataset.theme,density:q('.eg-ds-root').dataset.density,overflow:getComputedStyle(h).overflowY,top:h.scrollTop,extra:h.scrollWidth-h.clientWidth,onboarding:!!q('.first-launch-onboarding'),onboardingState:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),checks:a('.eg-check input').map(e=>e.checked),radio:a('.eg-radio input').map(e=>e.checked),selected:a('.eg-ds-root select').map(e=>e.value),buttonY:r?Math.round(r.top+r.height/2):null,actions:a('.eg-approval button').map(e=>e.innerText),status:q('.eg-approval .eg-tag').innerText,log:q('.eg-approval').nextElementSibling.querySelector('span.muted').innerText,dialog:q('.eg-dialog h3')?.innerText,focusInDialog:!!q('.eg-dialog')?.contains(document.activeElement),active:document.activeElement.tagName==='BUTTON'?document.activeElement.innerText:document.activeElement.tagName}
   })
   ;(result.eventsByStep??={})[k]=obj;save();console.log(k,obj.theme,obj.density,obj.buttonY,obj.active,obj.status)
 }
 const visible=async s=>{await page.$eval(s,e=>e.scrollIntoView({block:'center'}));await delay(180)}
 const click=async s=>{await visible(s);await page.click(s);await delay(210)}
 await click('.eg-ds-root header button:nth-child(2)');await click('.eg-ds-root header button:nth-child(4)')
 await measure('start');await page.mouse.move(157,359);await page.mouse.wheel({deltaY:2500});await measure('originalWheel');await shot('unscrolled')
 await page.evaluate(()=>{document.querySelector('#eg-showcase-host').style.overflowY='auto'})
 await click('.eg-check:nth-child(2) span');await click('.eg-radio:nth-child(2) span')
 const sels=await page.$$(sel1)
 await sels[0].select('gpt');await sels[1].select('3')
 await measure('requestedGpt3AndSecondRadio')
 const centerCard=async()=>{await page.$eval('.eg-approval',el=>{const host=document.querySelector('#eg-showcase-host');host.scrollTop+=el.getBoundingClientRect().top-17});await page.mouse.move(3,3);await delay(260)}
 await centerCard();await measure('card');await shot('approval')
 await page.click(approve);await measure('diff');await shot('difference')
 await page.keyboard.press('Tab');await measure('tab')
 await page.keyboard.press('Escape');await measure('escape')
 if(await page.$('.eg-dialog__close'))await page.click('.eg-dialog__close')
 await measure('explicitClose')
 const deletion='.eg-ds-root section:nth-of-type(5) > div:last-child button'
 if(!(await page.$eval(deletion,b=>b.innerText.includes('删除示例'))))throw Error('Delete demo missing')
 await centerCard();await page.click(deletion);await measure('deletionExample');await shot('deletion')
 await page.click('.eg-dialog__foot button:first-child');await measure('cancel')
 const deny=approve+':last-child'
 if(await page.$eval(deny,e=>e.innerText)!=='拒绝')throw Error('Refusal demo missing')
 await click(deny);await measure('refusal')
 if(await page.$eval(reset,b=>b.innerText)!=='重置审批')throw Error('Reset demo missing')
 await centerCard();await measure('beforeReset');await shot('refused')
 await page.click(reset);await centerCard();await measure('reset');await shot('after-reset')
 await page.evaluate(()=>document.querySelector('#eg-showcase-host').style.removeProperty('overflow-y'))
 await measure('revertedStyle')
 await keys();await snap('close360');await keys();await snap('open360');await keys();await snap('closeAgain360')
}
