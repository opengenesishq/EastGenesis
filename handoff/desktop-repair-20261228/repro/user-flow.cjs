'use strict'
module.exports=async c=>{
 const {page,result,keys,size,save,delay,shot,snap}=c
 const {start,reach,press,wheel,key,where,close,open,frame,reset,diff,deletion}=require('./shared.cjs')(c)
 const wide=process.argv[4]==='1320'
 result.boundary='Single unbroken interaction in the developer sample, actual viewport, no CSS or scroll patches. Native select values used on controls visible after wheel input. Disabled actions receive pointer clicks, no DOM injection. No real work.'
 await size(wide?1320:360,wide?860:520);await start()
 const measure=async name=>{
   await delay(220)
   const obs=await page.evaluate(()=>{
     const q=s=>document.querySelector(s),a=s=>[...document.querySelectorAll(s)],button=q('.eg-approval__actions button'),r=button?.getBoundingClientRect(),h=q('#eg-showcase-host')
     const check=s=>a(s).map(e=>e.checked),active=document.activeElement
     return {width:innerWidth,height:innerHeight,appTheme:document.documentElement.dataset.theme,theme:q('.eg-ds-root').dataset.theme,density:q('.eg-ds-root').dataset.density,overflow:getComputedStyle(h).overflowY,top:h.scrollTop,extra:h.scrollWidth-h.clientWidth,onboarding:!!q('.first-launch-onboarding'),onboardingState:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),checks:check('.eg-check input'),switches:check('.eg-switch input'),radio:check('.eg-radio input'),selected:a('.eg-ds-root select').map(e=>e.value),buttonY:r?Math.round(r.top+r.height/2):null,actions:a('.eg-approval button').map(e=>e.innerText),available:a('.eg-approval button:not(:disabled)').map(e=>e.innerText),status:q('.eg-approval .eg-tag').innerText,log:q('.eg-approval').nextElementSibling.nextElementSibling.querySelector('span.muted').innerText,dialog:q('.eg-dialog h3')?.innerText||null,focusInDialog:!!q('.eg-dialog')?.contains(active),active:active.tagName==='BUTTON'?(active.getAttribute('aria-label')||active.innerText):active.tagName}
   })
   ;(result.eventsByStep??={})[name]=obs;save()
   console.log(name,obs.onboarding,obs.top,obs.status,obs.available.length,obs.active);return obs
 }
 await press('.eg-ds-root header button',1,'浅色');await press('.eg-ds-root header button',3,'紧凑')
 await measure('start');await shot('header')
 const select='.eg-ds-root select'
 for(const [n,value] of ['gpt','3'].entries()){
   await reach(select,n,.42,true)
   if(!(await where(select,n)).hit)throw Error('select not reachable')
   await (await page.$$(select))[n].select(value);await delay(190)
 }
 for(const i of [0,1])await press('.eg-switch input',i)
 for(const i of [0,1])await press('.eg-check span',i)
 await press('.eg-radio span',1)
 await measure('requestedGpt3AndSecondRadio')
 await shot('choices')
 const center=async()=>{await reach(diff,0,.57,true);await page.mouse.move(4,4);await delay(220)}
 await center();await measure('card');await shot('approval')
 await press(diff,0,'查看差异');await measure('diff');await shot('difference')
 await key('Tab');await measure('tab')
 await key('Tab','Shift');await measure('shiftTab')
 await key('Escape');await measure('escape')
 if(await page.$('.eg-dialog__close'))await press('.eg-dialog__close')
 await measure('explicitClose');await shot('after-diff')
 const posAgain=await press(diff,0,'查看差异')
 await measure('diffSecond')
 if(await page.$('.eg-dialog__close'))await press('.eg-dialog__close')
 await measure('secondClose')
 result.secondDiffDisabled=posAgain.disabled
 await press(deletion,0,'删除示例（独立弹窗）');await measure('deletionExample');await shot('deletion')
 await press('.eg-dialog__foot button',0,'取消');await measure('cancel')
 result.attempts=[]
 for(const [n,label,id] of [[3,'拒绝','refusal'],[2,'仅本次允许','once'],[1,'限时允许','timed']]){
   const pos=await press(diff,n,label)
   const decision=await measure(id);await shot(id)
   await press(reset,0,'重置审批')
   await delay(900);await center();const after=await measure(id+'Reset')
   result.attempts.push({label,disabled:pos.disabled,afterClick:decision.status,afterReset:after.available.length})
   await shot(n===3?'after-reset':id+'-reset')
 }
 await close();await snap('closed');await open();await snap('reopened')
 await measure('afterReopen')
 await close();await snap('end')
}
