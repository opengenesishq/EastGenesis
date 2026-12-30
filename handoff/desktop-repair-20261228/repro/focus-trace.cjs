'use strict'
// Observe transfer of focus, including temporary stops between the two document key handlers. No direct calls to element.focus().
module.exports=async c=>{
 const {page,result,save,delay}=c
 const {start,reach,press,key,diff,deletion}=require('./shared.cjs')(c)
 await start()
 result.boundary='Trusted key events. Document focusin/focusout capture and settled target. No attempt to run an approval.'
 await page.evaluate(()=>{
   window.__transfer=[]
   window.__where=e=>{
     const inside=e?.closest?.('.eg-dialog')?'sample dialog':e?.closest?.('.first-launch-onboarding')?'onboarding':e?.closest?.('.eg-ds-root')?'sample':e?.closest?.('.command-palette')?'command palette':'app'
     return [inside,e?.tagName,e?.getAttribute?.('aria-label')||e?.className||'']
   }
   for(const t of ['focusin','focusout','keydown']){
    document.addEventListener(t,e=>{if(t==='keydown'&&!['Tab','Escape'].includes(e.key))return
      window.__transfer.push([t,e.key||'',e.shiftKey||false,e.isTrusted,...window.__where(e.target)])
    },true)
   }
 })
 const track=async label=>{
   const obs=await page.evaluate(()=>({events:window.__transfer.splice(0),end:window.__where(document.activeElement),onboarding:!!document.querySelector('.first-launch-onboarding'),stored:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),modal:document.querySelector('.eg-dialog__title')?.innerText??null}))
   ;(result.timeline??={})[label]=obs;save()
   console.log(label,obs.events.filter(e=>e[0]==='focusin').map(e=>e[4]),obs.end[0])
 }
 await reach(deletion,0,.68,true);await press(deletion,0,'删除示例（独立弹窗）')
 await track('openConfirmation')
 for(let i=1;i<=3;i++){await key('Tab');await track('tab'+i)}
 await key('Tab','Shift');await track('reverse')
 await press('.eg-dialog__foot button',0,'取消');await track('cancel')
 await reach(diff,0,.45,true);await press(diff,0,'查看差异');await track('openDiff')
 await key('Tab');await track('diffTab');await key('Tab','Shift');await track('diffReverse')
 await key('Escape');await delay(300);await track('diffEsc')
}
