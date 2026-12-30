'use strict'
module.exports=async c=>{
 const {delay,page,result,size,save,shot}=c
 const {start,close,open,key,press,reach,where,wheel,frame,diff}=require('./shared.cjs')(c)
 result.boundary='Developer renderer after normal cold shortcut. Each viewport starts with a new instance. Native wheel to the approval area and bottom and back to the top. Center hit test plus real click. No DOM activation or renderer style edits. Contrast uses 8 bit sRGB compositing at rest.'
 await start()
 const sw='.eg-switch input'
 const top=async idx=>{await press('.eg-ds-root header button',idx-1);await page.mouse.move(3,4);await delay(220)}
 const captureFrame=async (detail=false)=>{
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

   data.noticeExamples=all('.eg-notice').filter(e=>e.innerText.includes('示例')).length
   data.heightCard=q('section:last-of-type .eg-card')?.innerText
   data.unboundCaptions=all('.eg-field__label label').filter(e=>!e.control).map(e=>e.innerText)
   data.namedSwitches=all('.eg-switch input').filter(e=>e.labels?.length||e.hasAttribute('aria-label')||e.hasAttribute('aria-labelledby')).length
   const ar=q('.eg-approval__actions'),path=q('.eg-approval code')
   data.pathVisibleHorizontally=Array.from(path.getClientRects()).every(b=>b.right<=host.clientWidth&&b.left>=0)
   data.approvalOverflow=ar.parentElement.scrollWidth-ar.parentElement.clientWidth
   if(detail){
    const ratios={}
    for(const [n,s] of Object.entries({primary:'section .eg-btn--primary',secondary:'section .eg-btn--secondary',danger:'.eg-btn--danger',text:'.eg-btn--text',allow:'.eg-approval .eg-btn--approve',warn:'.eg-btn--warn',object:'.eg-approval code',pending:'.eg-approval .eg-tag',brandTag:'.eg-tag--brand',brandGold:'.eg-badge--gold',okHint:'.eg-field__hint.eg-ok',errorHint:'.eg-field__hint.eg-err',regularInput:'.eg-input input',formCaption:'section p.muted'}))ratios[n]=contrastInfo(q(s))
    data.ratios=ratios
    data.fields=all('.eg-input input,.eg-textarea,.eg-select').map(e=>{
      const field=e.closest('.eg-field'),parent=e.parentElement,b=box(e),a=box(parent)
      return {id:e.id,kind:e.type,caption:field.querySelector('.eg-field__label').textContent,labels:e.labels?.length,star:!!field.querySelector('.eg-req'),required:e.required,invalid:e.getAttribute('aria-invalid'),described:e.getAttribute('aria-describedby'),hint:!!field.querySelector('.eg-field__hint'),descriptionExists:!!document.getElementById(e.getAttribute('aria-describedby')),nativeWidth:r(b.width),shellWidth:r(a.width),left:r(b.left),right:r(b.right),affix:[...parent.querySelectorAll('.affix')].map(s=>[s.className,r(box(s).left),r(box(s).right)]),nativeBackground:getComputedStyle(e).backgroundColor,fieldShadow:getComputedStyle(parent).boxShadow}
    })
    data.typeCounts={check:all('.eg-check input').length,radio:all('.eg-radio input').length};data.controls=all('.eg-check input,.eg-radio input,.eg-switch input').map(e=>({type:e.type,name:e.name,checked:e.checked,disabled:e.disabled,role:e.getAttribute('role'),dimensions:[box(e).width,box(e).height],labels:e.labels?.length}))
    data.icon=all('section button:has(.eg-btn__icon)').map(el=>({text:el.querySelector('.eg-btn__label')?.textContent??'',w:box(el).width,h:box(el).height,overflow:el.scrollWidth-el.clientWidth,ariaLabel:el.getAttribute('aria-label'),ariaLabelledby:el.getAttribute('aria-labelledby')}))
   }
   return data
  },detail)
  result.frames.push(data);save()
  console.log(data.width,data.theme,data.density,data.hostOverflow,data.menuHits.filter(Boolean).length)
 }

 result.frames=[]
 for(const [w,h] of [[1320,860],[1024,720],[800,600],[600,520],[360,520]]){
  await size(w,h)
  for(const [theme,density] of [['dark','comfortable'],['light','comfortable'],['light','compact'],['dark','compact']]){
   await close();await open()
   if(theme==='light')await top(2)
   if(density==='compact')await top(4)
   await page.mouse.move(3,4);await delay(260)
   await captureFrame(w===1320||w===360)
   const row=result.frames.at(-1)
   if(row.theme!==theme||row.density!==density)throw Error('toggle wrong')
   row.start=await frame()
   if(density==='comfortable'&&theme==='dark')await shot('top-'+w)
   if(density==='compact'&&theme==='light'&&[360,1320].includes(w))await shot('light-compact-'+w)
   row.center=await reach(diff,0,.57,true)
   row.card=await frame()
   row.hits=await Promise.all([0,1,2,3].map(n=>where(diff,n)))
   if(density==='comfortable'&&theme==='dark')await shot('card-'+w)
   if(row.center.hit&&row.center.inside&&row.center.button==='查看差异'){
     await page.mouse.click(row.center.x,row.center.y);await delay(320)
     row.opened=await page.evaluate(()=>document.querySelector('.eg-dialog__title')?.innerText||'')
     if(await page.$('.eg-dialog__close'))await press('.eg-dialog__close')
   }
   row.bottom=await wheel(row.start.dy+300)
   if(w===360&&theme==='light'&&density==='compact')await shot('bottom-360')
   row.returned=await wheel(-row.start.dy-300)
   row.bgUnchanged=[row.card,row.bottom,row.returned].every(v=>v.documentY===row.start.documentY&&JSON.stringify(v.background)===JSON.stringify(row.start.background))
   save()
  }
 }
 await close();await size(1320,860);await open()
 const btn='.eg-ds-root section .eg-btn--primary'
 const startButton=await where(btn)
 await page.mouse.move(startButton.x,startButton.y);await delay(315)
 result.hover=await page.$eval(btn,el=>({button:getComputedStyle(el).backgroundColor,label:getComputedStyle(el.firstElementChild).backgroundColor,expected:getComputedStyle(el).getPropertyValue('--eg-accent-hover').trim()}))
 await page.mouse.move(2,2)
 await press('label[for=f-2]')
 result.searchLabel=await page.evaluate(()=>{const e=document.querySelector('#f-2');return {focused:document.activeElement===e,shadow:getComputedStyle(e.parentElement).boxShadow}})
 await page.keyboard.type('sample');await page.keyboard.sendCharacter('测试')
 result.entered=await page.$eval('#f-2',e=>e.value==='sample测试')
 await reach('.affix--prefix',0,.5,true)
 const aff=await where('.affix--prefix')
 await page.mouse.click(aff.x,aff.y);await delay(250)
 result.prefixControl=await page.$eval('.has-prefix input',e=>({focused:e===document.activeElement,left:e.getBoundingClientRect().left,affixLeft:e.parentElement.querySelector('.affix').getBoundingClientRect().left}))
 const suf=await where('.affix--suffix')
 await page.mouse.click(suf.x,suf.y);await delay(230)
 result.suffixControl=await page.$eval('.has-suffix input',e=>({focused:e===document.activeElement,right:e.getBoundingClientRect().right,affixLeft:e.parentElement.querySelector('.affix').getBoundingClientRect().left}))
 await reach(sw,0,.43,true)
 result.switches=[]
 for(const [n,f] of [[0,.75],[0,.14],[0,.50],[1,.50],[2,.50],[3,.50]]){
    const pos=await where('.eg-switch',n,f)
    const read=async()=>page.$$eval('.eg-switch', (els,n)=>({value:els[n].querySelector('input').checked,visible:els[n].classList.contains('eg-on'),disabled:els[n].querySelector('input').disabled}),n)
    const b=await read()
    if(!pos.hit)throw Error('Switch not reachable')
    await page.mouse.click(pos.x,pos.y);await delay(220)
    const a=await read()
    result.switches.push({n,f,before:b.value,after:a.value,visibleAfter:a.visible,disabled:b.disabled,hit:pos.under})
    if(n===0&&f===.50){
      const before=a.value;await key('Space')
      result.switchSpace={before,after:(await read()).value}
    }
 }
 const select='.eg-ds-root select',values=async()=>page.$$eval(select,es=>es.map(e=>e.value))
 result.select={before:await values(),request:['gpt','3']}
 for(const [i,value] of result.select.request.entries()){
   const h=await reach(select,i)
   if(!h.hit)throw Error('select hidden')
   const sel=(await page.$$(select))[i]
   await sel.select(value);await delay(180)
 }
 result.select.after=await values()
 const checkState=async label=>{(result.checked??={})[label]=await page.evaluate(()=>({checks:Array.from(document.querySelectorAll('.eg-check input')).map(e=>e.checked),radios:Array.from(document.querySelectorAll('.eg-radio input')).map(e=>e.checked),model:Array.from(document.querySelectorAll('.eg-ds-root select')).map(e=>e.value)}))}
 await checkState('start')
 for(const [label,s,n] of [['firstCheck','.eg-check span',0],['secondCheck','.eg-check span',1],['disabled','.eg-check span',2],['secondRadio','.eg-radio span',1],['thirdRadio','.eg-radio span',2],['firstRadio','.eg-radio span',0]]){
    await press(s,n);await checkState(label)
 }
 await press('.eg-check input',1);await checkState('beforeSpace');await key('Space');await checkState('secondSpace')
 await shot('selection-wide')
 await size(360,520)
 for(const [s,f,n] of [['.eg-radio',.6,'choices'],['.eg-input.has-prefix',.57,'fields'],['.eg-notice',.28,'notice']]){
    await reach(s,0,f,true);await shot(n)
 }
 await close()
 result.end=await page.evaluate(()=>({baseTheme:document.documentElement.dataset.theme,baseAccent:getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),newHost:!!document.querySelector('#eg-showcase-host'),onboarding:!!document.querySelector('.first-launch-onboarding')}));save()
}
