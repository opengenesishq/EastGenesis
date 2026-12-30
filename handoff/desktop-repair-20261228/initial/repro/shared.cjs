'use strict'
// All page navigation in the sample uses a key, pointer, or a wheel, without changing styles or document scroll offsets.
module.exports=function(c){
 const {page,delay,keys,snap,ready,result}=c
 const key=async(k,mod=null)=>{
   if(mod)await page.keyboard.down(mod)
   await page.keyboard.press(k)
   if(mod)await page.keyboard.up(mod)
   await delay(205)
 }
 const frame=async()=>page.evaluate(()=>{
   const h=document.querySelector('#eg-showcase-host'),r=document.querySelector('.eg-ds-root')
   const positions=[...document.querySelectorAll('#root *')].filter(e=>e.scrollTop).map(e=>[e.tagName,Math.round(e.scrollTop)])
   return {top:h.scrollTop,max:h.scrollHeight-h.clientHeight,dy:h.scrollHeight,dx:h.scrollWidth-h.clientWidth,screen:innerHeight,w:innerWidth,overflow:getComputedStyle(h).overflowY,body:getComputedStyle(document.body).overflow,documentY:document.scrollingElement.scrollTop,background:positions,theme:r.dataset.theme,density:r.dataset.density}
 })
 const where=async (s,i=0,rx=.5,ry=.5)=>page.evaluate((s,i,rx,ry)=>{
   const e=document.querySelectorAll(s)[i]
   if(!e)throw Error('No element '+s+' '+i)
   const b=e.getBoundingClientRect(),x=b.left+b.width*rx,y=b.top+b.height*ry
   const front=document.elementFromPoint(x,y)
   return {i,x,y,hit:e.contains(front),top:b.top,bottom:b.bottom,inside:b.top>=0&&b.bottom<=innerHeight&&b.left>=0&&b.right<=innerWidth,button:e.tagName==='BUTTON'?e.innerText:null,disabled:!!e.disabled,yMax:innerHeight,under:front?.tagName}
 },s,i,rx,ry)
 const wheel=async delta=>{
  const {screen,w}=await frame()
  await page.mouse.move(Math.floor(w*.43),Math.floor(screen*.45))
  await page.mouse.wheel({deltaY:Math.round(delta)})
  await delay(270)
  await page.mouse.move(3,4)
  return await frame()
 }
 const reach=async (s,i=0,fraction=.5,forceCenter=false)=>{
   let b=await where(s,i)
   for(let j=0;j<3&&(forceCenter||!b.hit||!b.inside);j++){
     const delta=b.y-b.yMax*fraction
     if(Math.abs(delta)<2)break
     await wheel(delta)
     let next=await where(s,i)
     if(Math.abs(next.y-b.y)<1){b=next;break}
     b=next
   }
   return b
 }
 const press=async(s,i=0,expected=null,after=215)=>{
   const pos=await reach(s,i)
   if(!pos.hit||!pos.inside||expected!==null&&pos.button!==expected)throw Error('No visible click target '+s+' '+JSON.stringify(pos))
   await page.mouse.click(pos.x,pos.y)
   await delay(after)
   return pos
 }
 const toggle=async()=>{await keys();await delay(120)}
 const open=async()=>{await toggle();await page.waitForSelector('.eg-ds-root .eg-approval');await delay(230)}
 const close=async()=>{if(await page.$('#eg-showcase-host'))await toggle();await page.waitForSelector('#eg-showcase-host',{hidden:true})}
 const reopen=async()=>{await close();await open()}
 const start=async()=>{
   if(!await ready())throw Error('No app')
   await page.waitForSelector('.first-launch-onboarding')
   await snap('cold')
   result.focusEmulation=true
   await page.emulateFocusedPage(true)
   await open();await snap('shortcutCold')
 }
 const diff='.eg-approval__actions button',reset='.eg-ds-root section:nth-of-type(5) > div:nth-last-child(2) button',deletion='.eg-ds-root section:nth-of-type(5) > div:last-child button'
 return {start,open,close,reopen,key,toggle,press,where,reach,frame,wheel,diff,reset,deletion}
}
