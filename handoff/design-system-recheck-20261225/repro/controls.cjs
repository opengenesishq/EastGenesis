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
 result.boundary='Native Vite development renderer. Test flag at startup and again after init. Header and geometry first measured without CSS overrides. Interaction experiment changes only host overflow-y until restored. Ratios use 8-bit sRGB compositing in normal, enabled, not-hovered states.'
 await openForDiagnostics(context)
 await page.emulateFocusedPage(true)
 const header='.eg-ds-root header button:nth-child'
 const sw='.eg-switch input'
 const top=async idx=>{await page.click(header+'('+idx+')');await delay(290);await page.mouse.move(2,2);await delay(200)}
 const frame=async (detail=false)=>{
  const data=await page.evaluate(detail=>{
   function contrastInfo(el) {
 const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
 const rgba=v=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=v;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data]}
 const mix=(front,back)=>front.slice(0,3).map((v,i)=>Math.round(v*front[3]/255+back[i]*(1-front[3]/255)))
 const lum=rgb=>rgb.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)
 const color=getComputedStyle(el).color
 const layers=[]
 let node=el
 while(node){
    let c=rgba(getComputedStyle(node).backgroundColor)
    layers.push(c)
    if(c[3]===255)break
    node=node.parentElement
 }
 let bg=layers.reverse().reduce((b,f)=>mix(f,b),[255,255,255])
 const fg=mix(rgba(color),bg), l1=lum(fg),l2=lum(bg)
 const hex=c=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase()
 return {fg:hex(fg),bg:hex(bg),contrast:Number(((Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)).toFixed(2))}
}
   const root=document.querySelector('.eg-ds-root'),host=root.parentElement,q=s=>root.querySelector(s),all=s=>Array.from(root.querySelectorAll(s)),box=e=>e.getBoundingClientRect(),r=n=>Math.round(n*10)/10
   const data={width:innerWidth,height:innerHeight,density:root.dataset.density,theme:root.dataset.theme,baseTheme:document.documentElement.dataset.theme,baseAccent:getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),hostOverflow:[host.scrollWidth-host.clientWidth,host.scrollHeight-host.clientHeight],rootOverflow:root.scrollWidth-root.clientWidth,documentOverflow:document.scrollingElement.scrollWidth-document.scrollingElement.clientWidth,menuHits:all('header button').map(b=>{const t=box(b);return b.contains(document.elementFromPoint(t.x+t.width/2,t.y+t.height/2))}),btnSizes:all('section:first-of-type .eg-btn--primary').slice(1,4).map(e=>[e.innerText,box(e).height]),firstGrid:getComputedStyle(q('.eg-grid-auto')).gridTemplateColumns,notices:all('.eg-notice').length,approvalCenter:Math.round(box(q('.eg-approval__actions button')).top+14)}
   if(detail){
    const ratios={}
    for(const [n,s] of Object.entries({primary:'section .eg-btn--primary',secondary:'section .eg-btn--secondary',danger:'.eg-btn--danger',text:'.eg-btn--text',allow:'.eg-approval .eg-btn--approve',warn:'.eg-btn--warn',object:'.eg-approval code',pending:'.eg-approval .eg-tag',brandTag:'.eg-tag--brand',brandGold:'.eg-badge--gold',okHint:'.eg-field__hint.eg-ok',errorHint:'.eg-field__hint.eg-err',regularInput:'.eg-input input',formCaption:'section p.muted'}))ratios[n]=contrastInfo(q(s))
    data.ratios=ratios
    data.fields=all('.eg-input input,.eg-textarea,.eg-select').map(e=>{
      const field=e.closest('.eg-field'),parent=e.parentElement,b=box(e),a=box(parent)
      return {id:e.id,kind:e.type,caption:field.querySelector('.eg-field__label').textContent,labels:e.labels?.length,star:!!field.querySelector('.eg-req'),required:e.required,invalid:e.getAttribute('aria-invalid'),described:e.getAttribute('aria-describedby'),hint:!!field.querySelector('.eg-field__hint'),nativeWidth:r(b.width),shellWidth:r(a.width),left:r(b.left),right:r(b.right),affix:[...parent.querySelectorAll('.affix')].map(s=>[s.className,r(box(s).left),r(box(s).right)]),nativeBackground:getComputedStyle(e).backgroundColor,fieldShadow:getComputedStyle(parent).boxShadow}
    })
    data.controls=all('.eg-check input,.eg-radio input,.eg-switch input').map(e=>({type:e.type,name:e.name,checked:e.checked,disabled:e.disabled,role:e.getAttribute('role'),dimensions:[box(e).width,box(e).height],labels:e.labels?.length}))
    data.icon=all('section button:has(.eg-btn__icon)').map(el=>({text:el.querySelector('.eg-btn__label')?.textContent??'',w:box(el).width,h:box(el).height,overflow:el.scrollWidth-el.clientWidth,ariaLabel:el.getAttribute('aria-label'),ariaLabelledby:el.getAttribute('aria-labelledby')}))
   }
   return data
  },detail)
  result.frames.push(data);save()
  console.log(data.width,data.theme,data.density,data.hostOverflow,data.menuHits.filter(Boolean).length)
 }
 result.frames=[]
 for(const [w,h] of [[1320,860],[1024,720],[800,600],[600,520],[360,520]]){
   await size(w,h);await top(1);await top(3);await frame(w===1320)
   await top(2);await frame(w===1320)
   if(w===360||w===1320)await shot('light-'+w)
   await top(4);await frame()
   if(w===360||w===1320)await shot('compact-'+w)
   await top(1);await frame()
 }
 await size(1320,860);await top(3)
 const btn='.eg-ds-root section .eg-btn--primary'
 await page.hover(btn);await delay(390)
 result.hover=await page.$eval(btn,el=>({button:getComputedStyle(el).backgroundColor,label:getComputedStyle(el.firstElementChild).backgroundColor,expected:getComputedStyle(el).getPropertyValue('--eg-accent-hover').trim()}))
 await page.mouse.move(2,2)
 await page.click('label[for=f-2]');await delay(235)
 result.searchLabel=await page.evaluate(()=>{const e=document.querySelector('#f-2');return {focused:document.activeElement===e,shadow:getComputedStyle(e.parentElement).boxShadow}})
 await page.keyboard.type('sample');await page.keyboard.sendCharacter('测试')
 result.entered=await page.$eval('#f-2',e=>e.value==='sample测试')
 await page.mouse.move(2,2)
 const aff=await page.$eval('.affix--prefix',e=>{const b=e.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})
 await page.mouse.click(aff.x,aff.y);await delay(180)
 result.prefixControl=await page.$eval('.has-prefix input',e=>({focused:e===document.activeElement,left:e.getBoundingClientRect().left,affixLeft:e.parentElement.querySelector('.affix').getBoundingClientRect().left}))
 const switches=[]
 for(const [n,f] of [[0,.75],[0,.14],[0,.50],[1,.50],[2,.50]]){
    const pos=await page.evaluate((n,f)=>{
     const sw=document.querySelectorAll('.eg-switch')[n],input=sw.querySelector('input'),b=sw.getBoundingClientRect(),x=b.left+f*b.width,y=b.top+b.height*.5
     return {n,f,x,y,hit:document.elementFromPoint(x,y)?.tagName,before:input.checked,disabled:input.disabled}
    },n,f)
    await page.mouse.click(pos.x,pos.y);await delay(240)
    pos.after=await page.$$eval(sw,(els,n)=>els[n].checked,n);switches.push(pos)
 }
 result.switches=switches
 await page.focus(sw);const before=await page.$eval(sw,e=>e.checked);await page.keyboard.press('Space');await delay(170)
 result.switchSpace={before,after:await page.$eval(sw,e=>e.checked)}
 const select='.eg-ds-root select'
 const allValues=async()=>page.$$eval(select,els=>els.map(e=>e.value))
 result.select={before:await allValues()}
 for(const [i,v] of [[0,'gpt'],[1,'3']]){
   const e=(await page.$$(select))[i];await e.select(v);await delay(200)
 }
 result.select.request=['gpt','3'];result.select.after=await allValues()
 await page.focus(select);await page.keyboard.press('ArrowDown');await delay(210);result.select.afterArrowDown=await allValues()
 await page.evaluate(()=>{document.querySelector('#eg-showcase-host').style.overflowY='auto'})
 const center=async sel=>{await page.$eval(sel,b=>b.scrollIntoView({block:'center'}));await delay(230)}
 await center('.eg-radio')
 const checkState=async label=>{(result.checked??={})[label]=await page.evaluate(()=>({checks:Array.from(document.querySelectorAll('.eg-check input')).map(e=>e.checked),radios:Array.from(document.querySelectorAll('.eg-radio input')).map(e=>e.checked),model:Array.from(document.querySelectorAll('.eg-ds-root select')).map(e=>e.value)}))}
 await checkState('start')
 for (const [label,s] of [['firstCheck','.eg-check:nth-child(1) span'],['secondCheck','.eg-check:nth-child(2) span'],['disabled','.eg-check:nth-child(3) span'],['secondRadio','.eg-radio:nth-child(2) span'],['thirdRadio','.eg-radio:nth-child(3) span']]){
   await page.click(s);await delay(160);await checkState(label)
 }
 await shot('selection-test')
 await page.focus('.eg-check:nth-child(2) input');await page.keyboard.press('Space');await delay(200);await checkState('secondSpace')
 await size(360,520)
 await center('.eg-radio');await shot('narrow-choices')
 await center('.eg-input.has-prefix');await shot('narrow-fields')
 await center('.eg-notice');await shot('narrow-feedback')
 await page.evaluate(()=>document.querySelector('#eg-showcase-host').style.removeProperty('overflow-y'))
 await page.evaluate(()=>{window.egShowcase=false})
 result.end=await page.evaluate(()=>({baseTheme:document.documentElement.dataset.theme,newHost:!!document.querySelector('#eg-showcase-host'),onboarding:!!document.querySelector('.first-launch-onboarding')}));save()
}
