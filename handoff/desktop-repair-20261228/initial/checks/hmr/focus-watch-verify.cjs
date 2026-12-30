'use strict'
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict')
module.exports=async c=>{
 const {page,result,keys,snap,ready,delay,save}=c
 if(p.basename(process.cwd())!=='dev'||p.basename(p.dirname(process.cwd()))!=='focus'||fs.lstatSync('src').isSymbolicLink())throw Error('Run in disposable copy')
 if(!await ready())throw Error('not ready')
 page.on('console',msg=>{if(/createRoot|vite.*hot|vite.*reload|vite.*invalidat/i.test(msg.text())){const where=msg.stackTrace().slice(0,8).map(frame=>[frame.url.split('/').slice(-2).join('/'),frame.lineNumber]);(result.console??=[]).push([msg.text().slice(0,260),where]);console.log(msg.text().slice(0,130))}})
 await page.emulateFocusedPage(true)
 await delay(440);await snap('cold')
 const input='.welcome-composer-input',draft='Test HMR unsent draft'
 const mark=async()=>page.evaluate(()=>{
   const $=s=>document.querySelector(s)
   window.__saved={app:$('#root .app'),compose:$('.welcome-composer-input'),focus:document.activeElement,overflow:document.body.style.overflow,listener:Object.getOwnPropertyDescriptor(window,'egShowcase')?.set}
   return {origin:performance.timeOrigin,focus:document.activeElement.className}
 })
 const check=async()=>page.evaluate(()=>{
   const $=s=>document.querySelector(s),v=window.__saved
   return {sameApp:!!v&&v.app===$('#root .app'),sameFocus:!!v&&v.focus===document.activeElement,sameInput:!!v?.compose&&v.compose===$('.welcome-composer-input'),draft:$('.welcome-composer-input')?.value,listenerRebound:!!v&&v.listener!==Object.getOwnPropertyDescriptor(window,'egShowcase')?.set,inert:$('#root').inert,overflowReset:!!v&&v.overflow===document.body.style.overflow,host:!!$('#eg-showcase-host'),focus:document.activeElement.className}
 })
 const touch=async f=>{
   const before=await page.evaluate(()=>performance.timeOrigin)
   const snapshot=fs.readFileSync(f),stamp=new Date()
   fs.utimesSync(f,stamp,stamp)
   await delay(2550)
   if(!await ready())throw Error('not ready after update')
   return {sameContent:snapshot.equals(fs.readFileSync(f)),newDocument:before!==await page.evaluate(()=>performance.timeOrigin),...await check()}
 }
 for(let i=1;i<=3;i++){
   if(i===3){
    await page.click('.first-launch-onboarding-skip')
    await page.waitForSelector(input,{visible:true})
    await page.click(input)
    await page.keyboard.type(draft)
    await delay(240)
   }
   const where=await mark()
   await keys();await snap('keyOpen'+i)
   await page.waitForSelector('.eg-approval')
   const row=await touch('src/renderer/src/design-system/showcase-mount.tsx')
   ;(result.watch??=[]).push({beforeFocus:where.focus,...row})
   await snap('afterWatch'+i)
   await keys();await snap('watch'+i+'Key1')
   await keys();await snap('watch'+i+'Key2')
   await page.evaluate(()=>window.egShowcase=false)
   await delay(240)
 }
 result.final=await check()
 await page.evaluate(()=>{window.egShowcase=true;window.egShowcase=true})
 await delay(310)
 await snap('setterOpen')
 await page.evaluate(()=>{window.egShowcase=false;window.egShowcase=false})
 await delay(310)
 await snap('setterClose')
 result.mainWatch=await touch('src/renderer/src/main.tsx')
 await snap('afterMainWatch')
 await keys();await snap('mainKey1')
 await keys();await snap('mainKey2')
 const boot=await page.evaluateOnNewDocument(()=>{window.egShowcase=true})
 await page.reload({waitUntil:'load',timeout:32000});await ready()
 await snap('bootTrue')
 await page.evaluate(()=>{window.egShowcase=false})
 await delay(270)
 await snap('bootFalse')
 await page.removeScriptToEvaluateOnNewDocument(boot.identifier)
 save()
 for(const [label,entry] of Object.entries(result.entry)) {
   const active=/^(?:keyOpen|watch\dKey1|setterOpen|mainKey1|bootTrue)/.test(label)
   assert.deepEqual([entry.app,entry.setter,entry.hasErrorOverlay,entry.flag,entry.hosts,entry.showcases],[true,true,false,active,+active,+active],label)
 }
 for(const w of result.watch){
   assert.equal(w.sameContent,true)
   assert.equal(w.newDocument,false)
   assert.equal(w.sameApp,true)
   assert.equal(w.listenerRebound,true)
   assert.equal(w.sameFocus,true)
   assert.equal(w.overflowReset,true)
   assert.equal(w.inert,false)
   assert.equal(w.host,false)
 }
 assert.equal(result.watch.at(-1).draft,draft)
 assert.equal(result.watch.at(-1).sameInput,true)
 assert.equal(result.final.draft,draft)
 assert.deepEqual(result.errors,[])
 assert.deepEqual(result.warnings,[])
}
