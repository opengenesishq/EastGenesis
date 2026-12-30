'use strict'
module.exports=async c=>{
 const {page,size,delay,result,shot,save}=c
 const {start,key,reach,press,frame,where,open,close,reopen,diff,reset,deletion}=require('./shared.cjs')(c)
 result.boundary='Normal shortcut, real pointer and wheel. Virtual window focus only. Fresh sample for each independent decision. State records include enabled action count. No real tools, deletion or approvals.'
 const state=async name=>{
  await delay(230)
  let z=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),a=q('.eg-approval'),d=q('.eg-dialog'),b=q('.first-launch-onboarding'),v=document.activeElement
    const buttons=a?[...a.querySelectorAll('button')]:[],body=d?.querySelector('.eg-dialog__body')
    let log=a?.nextElementSibling?.nextElementSibling?.querySelector('.muted')?.innerText
    return {width:innerWidth,height:innerHeight,y:q('#eg-showcase-host')?.scrollTop,theme:q('.eg-ds-root')?.dataset.theme,density:q('.eg-ds-root')?.dataset.density,
     onboarding:!!b,onboardingStored:localStorage.getItem('caogen.first-launch-provider-onboarding.v1'),palette:!!q('.command-palette'),activeInPalette:!!v.closest('.command-palette'),activeInIntro:!!b?.contains(v),activeInHost:!!v.closest('#eg-showcase-host'),activeInDialog:!!d?.contains(v),
     active:v.tagName==='BUTTON'?(v.getAttribute('aria-label')||v.innerText).slice(0,34):v.tagName,activeClass:v.className,hasFocus:document.hasFocus(),
     modal:d?{title:d.querySelector('h3').innerText,labelledby:d.getAttribute('aria-labelledby'),labelResolves:document.getElementById(d.getAttribute('aria-labelledby'))===d.querySelector('h3'),buttons:[...d.querySelectorAll('button')].map(e=>[e.type,e.getAttribute('aria-label')||e.innerText]),hasBeforeAfter:!!d.querySelector('pre')&&d.querySelector('pre').innerText.includes('- const')&&d.querySelector('pre').innerText.includes('+ const'),shadow:getComputedStyle(d).boxShadow,bodySize:[body.clientHeight,body.scrollHeight]}:null,
     status:a?.querySelector('.eg-tag')?.innerText,actions:buttons.map(e=>e.innerText),enabled:buttons.filter(e=>!e.disabled).map(e=>e.innerText),log,risk:a?.querySelector('.eg-card__head .eg-tag:last-child')?.innerText??null,impact:a?.querySelector('.eg-approval__impact')?.innerText}
  })
  ;(result.states??={})[name]=z;save()
  console.log(name,z.onboarding,z.modal?.title,z.active,z.status,z.enabled.length,z.palette)
  return z
 }
 const keys=async(prefix,n=1)=>{
  for(let i=1;i<=n;i++){await key('Tab');await state(prefix+'Tab'+(n>1?i:''))}
  await key('Tab','Shift');await state(prefix+'ShiftTab')
  await key('Escape');await state(prefix+'Escape')
 }
 const clickClose=async()=>{if(await page.$('.eg-dialog__close'))await press('.eg-dialog__close')}
 const diffOpen=async()=>{let pos=await press(diff,0,'查看差异');if(!pos.disabled)await page.waitForSelector('.eg-dialog');await delay(150)}
 await start();await state('withIntro')
 await reach(diff,0,.54,true);await diffOpen();await state('introDiff');await shot('intro-diff')
 await keys('intro');await shot('intro-esc')
 await clickClose();await state('afterIntroDialogClosed')
 await close()
 if(await page.$('.first-launch-onboarding')){
   result.skipManuallyForWorkbench=true
   await page.click('.first-launch-onboarding-skip');await delay(500)
 }
 await page.waitForSelector('.first-launch-onboarding',{hidden:true});await page.waitForSelector('.welcome-composer-input')
 await size(360,520);await open();await state('workbench')
 await diffOpen();await state('narrowDiff');await shot('narrow-diff')
 await keys('narrow');await shot('narrow-esc');await clickClose();await state('narrowClose')
 await press(deletion,0,'删除示例（独立弹窗）');await state('narrowDelete');await shot('narrow-delete')
 await keys('delete',3);await clickClose();await state('deleteClose')
 result.scrollDiagnostic=[]
 for(const [w,h] of [[360,520],[1320,860]]){
   await size(w,h);await reopen()
   const initial=await where(diff),at=await reach(diff,0,.57,true)
   const info={width:w,initial,originalWheel:{...at,...(await frame())}}
   result.scrollDiagnostic.push(info);await shot('approval-'+w)
   await diffOpen();await state('visibleDiff'+w);await shot('diff-'+w)
   await clickClose();await state('mouseClose'+w)
   await press(deletion,0,'删除示例（独立弹窗）');await state('visibleDelete'+w);await shot('delete-'+w)
   await press('.eg-dialog__foot button',0,'取消');await state('cancelDelete'+w)
   await reopen();await diffOpen();await delay(300)
   await page.mouse.click(4,6);await state('outsideDismiss'+w)
   await clickClose()
 }
 await reopen()
 const risk='.eg-ds-root section:nth-of-type(5) > div:nth-child(4) button'
 for(const [i,label] of ['无来源','低风险','中等','高风险','来源未知'].entries()){
   await reach(risk,i,.63,true);await press(risk,i,label)
   await state('risk'+i)
   if([0,3,4].includes(i))await shot('risk-'+i)
 }
 for(const [n,label] of [[2,'限时允许'],[3,'仅本次允许'],[4,'拒绝']]){
   await reopen();await reach(diff,n-1,.53,true);await press(diff,n-1,label)
   await state('decision'+n);if(n===3)await shot('approved')
   await press(reset,0,'重置审批');await delay(820);await state('reset'+n)
   if(n===3)await shot('reset')
   await press(diff,3,'拒绝');await state('secondAttempt'+n)
 }
 await close();await size(1320,860)
 await key('KeyK','Control');await delay(350)
 await state('paletteBase')
 if(await page.$('.command-palette')){
   await open();await press(deletion,0,'删除示例（独立弹窗）')
   await state('paletteDelete');await keys('palette',3);await clickClose()
   await close();await state('paletteAfterClose')
   if(await page.$('.command-palette'))await key('Escape')
 }
 await state('end')
}
