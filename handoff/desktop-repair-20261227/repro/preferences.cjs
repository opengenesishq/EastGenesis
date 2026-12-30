'use strict'
// Temporary instance only. Follows the product updateSettings API. The system theme is emulated by Chromium.
module.exports=async c=>{
 const {result,page,size,delay,save,keys,shot,snap,ready}=c
 const {press,open,close,reach}=require('./shared.cjs')(c)
 await page.emulateFocusedPage(true)
 if(!await ready())throw Error('no application')
 await page.waitForSelector('.first-launch-onboarding')
 result.boundary='Disposable preferences via updateSettings and page reload. System theme via emulated media query. Genuine computed styles. No user preferences or working tree changed.'
 result.samples=[]
 const update=async prefs=>{
   await close()
   await page.evaluate(p=>window.agentDesk.updateSettings(p).then(()=>true),prefs)
   await page.reload({waitUntil:'load',timeout:32000})
   if(!await ready())throw Error('window failed to reload')
   await delay(500)
 }
 const pick=async label=>{
   await page.mouse.move(2,2);await delay(435)
   const record=await page.evaluate(label=>{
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

   const root=document.documentElement,base=getComputedStyle(root),q=s=>document.querySelector(s),s=q('.eg-ds-root')
   const answer={label,baseTheme:root.dataset.theme,system:matchMedia('(prefers-color-scheme: light)').matches?'light':'dark',accent:base.getPropertyValue('--accent').trim(),background:base.getPropertyValue('--bg').trim(),font:base.getPropertyValue('--desktop-interface-font'),custom:root.dataset.customColors,egAccentRoot:base.getPropertyValue('--eg-accent').trim(),egFontRoot:base.getPropertyValue('--eg-font-sans').trim(),buttonFont:getComputedStyle(q('.first-launch-onboarding-cta')).fontFamily}
   if(s){
     answer.theme=s.dataset.theme
     answer.egFont=getComputedStyle(s.querySelector('.eg-btn--primary')).fontFamily
     answer.ratios=Object.fromEntries(Object.entries({main:'section .eg-btn--primary',danger:'section .eg-btn--danger',warn:'section .eg-btn--warn',gold:'.eg-badge--gold',ok:'.eg-field__hint.eg-ok',error:'.eg-field__hint.eg-err',path:'.eg-approval code',pending:'.eg-approval .eg-tag',decision:'.eg-approval .eg-btn--approve',star:'.eg-req'}).map(([k,sel])=>[k,contrastInfo(s.querySelector(sel))]))
   }
   return answer
   },label)
   result.samples.push(record);save();console.log(label,record.baseTheme,record.theme,record.accent,record.ratios?.error?.contrast)
 }
 const appearance=async mode=>{await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:mode}]);await page.waitForFunction(v=>document.documentElement.dataset.theme===v,{},mode);await delay(370)}
 const defaults={theme:'system',desktopFonts:{interfaceFamily:'system',codeFamily:'system'},desktopPersonalization:{colors:{light:{},dark:{}},profile:{displayName:'',avatarStyle:'initial',emoji:'🌱'}}}
 await update(defaults);await appearance('light');await pick('system-light');await open()
 await pick('light-dark')
 await press('.eg-ds-root header button',1,'浅色');await pick('light-light')
 await appearance('dark');await pick('dark-light')
 await press('.eg-ds-root header button',0,'深色');await pick('dark-dark')
 await close();await pick('system-dark')
 await update({...defaults,theme:'light',desktopFonts:{interfaceFamily:'Arial',codeFamily:'Consolas'},desktopPersonalization:{...defaults.desktopPersonalization,colors:{dark:{accent:'#a290ec'},light:{accent:'#604fbf'}}}})
 await pick('custom-root');await open();await pick('custom-sample-dark')
 await press('.eg-ds-root header button',1,'浅色');await pick('custom-sample-light')
 await close();await pick('custom-closed')
 await update(defaults);await appearance('light');await pick('restored-root')
 // A separate compatibility experiment after completing ordinary launches. Not used as primary startup evidence.
 const sentinel=await page.evaluateOnNewDocument(()=>{window.egShowcase=true})
 await page.reload({waitUntil:'load',timeout:32000});await ready();await page.removeScriptToEvaluateOnNewDocument(sentinel.identifier)
 await delay(750);await snap('diagnosticPreFlagOnly')
 await close();await snap('diagnosticClosed')
}
