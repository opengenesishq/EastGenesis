'use strict'
// Use in a temporary copy. No IPC or actual operations. Incoming JS callers can provide an explicit native type. Callback is now optional in R4.
const fs=require('node:fs'),os=require('node:os'),p=require('node:path'),url=require('node:url'),pp=require('puppeteer-core'),esbuild=require('esbuild')
const dir=p.resolve(process.argv[2]),sleep=ms=>new Promise(s=>setTimeout(s,ms))
fs.mkdirSync(dir,{recursive:false})
const result={scope:'Isolated Chrome using project component source, app CSS, React and local esbuild. Only synthetic component interactions. noCallback tests omission of an optional callback. Input types are also checked at runtime.'}
const save=()=>fs.writeFileSync(p.join(dir,'result.json'),JSON.stringify(result,null,2)+'\n')
async function main(){
 const browser=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',userDataDir:fs.mkdtempSync(p.join(os.tmpdir(),'eg-controls-')),headless:true,args:['--disable-background-networking','--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage()
  result.browser=await browser.version()
  result.blocked=0;result.errors=[]
  page.on('pageerror',e=>result.errors.push(e.name))
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(?:file|about|data|blob):/.test(r.url()))r.continue().catch(()=>{});else{result.blocked++;r.abort().catch(()=>{})}})
  const size=async(width,height)=>{await page.setViewport({width,height,deviceScaleFactor:1});await sleep(220)}
  const click=async sel=>{await page.click(sel);await sleep(175)}
  const center=async sel=>{await page.$eval(sel,b=>b.scrollIntoView({block:'center'}));await sleep(175)}
  const snap=async name=>{await page.mouse.move(4,4);await sleep(160);await page.screenshot({path:p.join(dir,name+'.png')})}
  page.setDefaultTimeout(7000)
  const mount=async(name,source)=>{
    const built=await esbuild.build({stdin:{contents:source,resolveDir:process.cwd(),sourcefile:name+'.tsx',loader:'tsx'},bundle:true,platform:'browser',jsx:'automatic',minify:true,metafile:true,outfile:p.join(dir,name+'.js'),define:{'process.env.NODE_ENV':'"production"'}})
    fs.writeFileSync(p.join(dir,name+'.html'),'<!DOCTYPE html><html lang="zh-CN" data-theme="dark" data-density="comfortable"><meta charset="UTF-8"><link rel="stylesheet" href="'+name+'.css"><body><div id="root" style="height:auto"></div><script src="'+name+'.js"></script></body></html>')
    await page.goto(url.pathToFileURL(p.join(dir,name+'.html')).href,{waitUntil:'load'})
    await sleep(350)
    return Object.keys(built.metafile.inputs).filter(k=>k.includes('design-system')).map(f=>f.split('design-system/').at(-1))
  }
  const core="import React from 'react';import {createRoot} from 'react-dom/client';import './src/renderer/src/design-system/design-tokens.css';import './src/renderer/src/styles.css';"
  result.imports={}
  await size(1090,676)
  for(const name of ['barrel','direct','withStyle']){
    const mod="./src/renderer/src/design-system"+(name==='direct'?'/components/Button':'')
    const sources=await mount(name,core+(name==='withStyle'?"import './src/renderer/src/design-system/components.css';":"")+"import {EGButton} from '"+mod+"';createRoot(document.getElementById('root')).render(<EGButton variant='primary'>提交</EGButton>)")
    const check=await page.$eval('.eg-btn',e=>({height:e.getBoundingClientRect().height,background:getComputedStyle(e).backgroundColor,hasSetter:!!Object.getOwnPropertyDescriptor(window,'egShowcase')?.set,host:!!document.querySelector('#eg-showcase-host')}))
    result.imports[name]={sources,...check}
  }
  await mount('form',fs.readFileSync('fixture.tsx','utf8'))
  await page.waitForSelector('#high');await page.evaluate(()=>document.querySelector('#extra').open=false)
  await snap('risk')
  await page.evaluate(()=>document.querySelector('#extra').open=true);await sleep(140)
  result.cards=await page.evaluate(()=>Object.fromEntries(Array.from(document.querySelectorAll('.eg-approval')).map(e=>[e.id,{text:e.innerText,activeActions:e.querySelectorAll('button:not(:disabled)').length}])))
  await page.click('#high button',{count:2,delay:28});await sleep(260)
  result.doubleClicks=await page.evaluate(()=>window.fixtureEvents.once);save()

  const counts=async s=>page.$eval(s,e=>({total:e.querySelectorAll('button').length,enabled:e.querySelectorAll('button:not(:disabled)').length,status:e.querySelector('.eg-tag')?.innerText,buttons:[...e.querySelectorAll('button')].map(x=>[x.innerText,x.disabled])}))
  const probe=result.actionProbes={}
  probe.doubleWait=await counts('#high')
  await center('#dedup');probe.dedupBefore=await counts('#dedup')
  await click('#dedup button');await sleep(740);probe.dedupAfter=await counts('#dedup')
  await click('#dedup button:nth-child(2)')
  await center('#key-repeat');await page.focus('#key-repeat button')
  await page.keyboard.down('Enter');await page.keyboard.down('Enter');await page.keyboard.up('Enter')
  await sleep(205);probe.afterKeys=await counts('#key-repeat')
  await center('#delayed');await click('#delayed button')
  probe.waiting=await counts('#delayed')
  await sleep(900)
  probe.competitorPresent=!!(await page.$('#delayed button:nth-child(2)'))
  if(probe.competitorPresent)await click('#delayed button:nth-child(2)')
  probe.afterWait=await counts('#delayed')
  await center('#failure');await click('#failure button');probe.failed=await counts('#failure')
  await sleep(670);await click('#refresh');await sleep(520);probe.rechecked=await counts('#failure')
  await center('#next');await click('#next button');await click('#swap');await sleep(540);probe.swapped=await counts('#next')
  await center('#blank');await snap('blank-source')
  result.extraFields=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),field=q('#groupTest'),node=q('#firstItem')
    const from=e=>({tag:e.tagName,id:e.id,required:e.hasAttribute('required'),err:e.getAttribute('aria-invalid'),described:e.getAttribute('aria-describedby'),labels:e.labels?.length??null})
    return {wrapper:from(field),firstInGroup:from(node),child:from(q('#childid')),overrideRadio:q('#overrideRadio').type,overrideCheck:q('#overrideType').type}
  })
  save()
  result.matrix=[]
  await page.evaluate(()=>document.querySelector('#matrixTitle').scrollIntoView());await sleep(180)
  for(const theme of ['dark','light']) for(const density of ['comfortable','compact']){
    await page.evaluate((a,b)=>{document.documentElement.dataset.theme=a;document.documentElement.dataset.density=b},theme,density)
    await sleep(380)
    await page.mouse.move(2,3)
    const rows=await page.$$eval('#matrix > button',list=>{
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
      return list.map(el=>{const prop=el.dataset,st=getComputedStyle(el);return {type:prop.variant,size:prop.size,height:el.getBoundingClientRect().height,labelFits:el.scrollWidth<=el.clientWidth&&el.querySelector('.eg-btn__label').scrollWidth<=el.querySelector('.eg-btn__label').clientWidth,ariaDisabled:el.getAttribute('aria-disabled'),bgComputed:st.backgroundColor,...contrastInfo(el)}})
    })
    for(let i=0;i<rows.length;i++){
     const s='#matrix > button:nth-child('+(i+1)+')'
     const before=await page.evaluate(()=>window.fixtureEvents.normal)
     await page.click(s)
     rows[i].callbackCount=await page.evaluate(n=>window.fixtureEvents.normal-n,before)
    }
    result.matrix.push({theme,density,rows});save()
    if(density==='comfortable')await snap('matrix-'+theme)
  }
  await page.evaluate(()=>{document.documentElement.dataset.theme='dark';document.documentElement.dataset.density='comfortable'})
  await center('#aria')
  for(const key of ['locked','waiting','aria'])await click('#'+key)
  result.forwarding=await page.evaluate(()=>{
   const q=s=>document.querySelector(s)
   const props=['field','switch','tag','badge','card','notice','context','btn','input','area']
   const b=q('#passed')
   return {classes:Object.fromEntries(props.map(n=>[n,document.querySelectorAll('.qa-'+n).length])),refMatches:window.refBtn===b,buttonType:b.type,aria:b.getAttribute('aria-label'),buttons:['locked','waiting','aria','icontext','icononly','wide','long'].map(id=>{const e=q('#'+id),r=e.getBoundingClientRect();return {id,disabled:e.disabled,ariaDisabled:e.getAttribute('aria-disabled'),h:r.height,w:r.width,overflow:e.scrollWidth-e.clientWidth}}),contexts:Array.from(document.querySelectorAll('.eg-ctx')).map(e=>({id:e.id,cls:e.className,label:e.innerText,color:getComputedStyle(e.querySelector('.eg-ctx__bar > span')).backgroundColor,width:e.querySelector('.eg-ctx__bar > span').style.width}))}
  })
  result.longText=await page.$eval('#long',e=>{
    const t=e.querySelector('.eg-btn__label'),a=e.getBoundingClientRect(),b=t.getBoundingClientRect()
    return {buttonWidth:a.width,overflow:e.scrollWidth-e.clientWidth,labelWidth:b.width,leftOffset:Math.round(b.left-a.left),rightOffset:Math.round(b.right-a.right),labelClient:t.clientWidth,labelScroll:t.scrollWidth,labelOverflow:getComputedStyle(t).overflow,labelEllipsis:getComputedStyle(t).textOverflow,buttonOverflow:getComputedStyle(e).overflow,buttonEllipsis:getComputedStyle(e).textOverflow}
  })
  await snap('long-label')
  await center('#uc')
  const toggle=async id=>{await sleep(100);return page.$eval('#'+id,e=>({checked:e.checked,switched:e.parentElement.classList.contains('eg-on'),transform:getComputedStyle(e.parentElement.querySelector('i')).transform,bg:getComputedStyle(e.parentElement).backgroundColor}))}
  result.toggles={}
  for(const k of ['uc','dc','cc','blocked']){
    const states=[await toggle(k)];await click('#'+k);states.push(await toggle(k));if(k==='dc')await snap('native-switch');await click('#'+k);states.push(await toggle(k))
    result.toggles[k]=states
  }
  await page.select('#num','2');await sleep(175)
  await click('label:has(#check) span');await click('label:has(#rb) span')
  result.feeds=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),field=id=>{const e=q(id);return {type:e.type,disabled:e.disabled,readOnly:e.readOnly,id:e.id,labelCount:e.labels?.length,star:!!e.closest('.eg-field')?.querySelector('.eg-req'),required:e.required,ariaInvalid:e.getAttribute('aria-invalid'),description:e.getAttribute('aria-describedby'),classOnWrapper:e.parentElement.className}}
    const el=q('#f'),rect=e=>{const b=e.getBoundingClientRect();return [b.left,b.right]}
    return {number:q('#num').value,radios:[q('#ra').checked,q('#rb').checked],check:q('#check').checked,override:q('#overrideType').type,fieldProps:['#f','#manual','#disabledInput','#readonlyInput'].map(field),prefix:rect(q('.affix--prefix')),input:rect(el),suffix:rect(q('.affix--suffix')),outer:rect(el.parentElement)}
  })

  result.defaults=[]
  for(const theme of ['dark','light']){
   await page.evaluate(v=>{document.documentElement.dataset.theme=v},theme)
   await sleep(325)
   const sample=await page.evaluate(()=>{
     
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

     const get=id=>contrastInfo(document.querySelector('#'+id))
     return {theme:document.documentElement.dataset.theme,plain:get('plainControl'),iconText:get('icontext'),plainName:document.getElementById('plainControl').innerText}
   })
   result.defaults.push(sample)
  }
  await page.evaluate(()=>{document.documentElement.dataset.theme='dark'})
  await sleep(320)
  await center('#sampleIme')
  await click('#sampleIme')
  await page.evaluate(()=>{
    const e=document.querySelector('#sampleIme')
    window.exampleInputEvents=[]
    for(const n of ['compositionstart','compositionend','input'])e.addEventListener(n,v=>window.exampleInputEvents.push([v.type,!!v.isComposing]))
  })
  const sender=await page.createCDPSession()
  await sender.send('Input.imeSetComposition',{text:'ce',selectionStart:2,selectionEnd:2})
  await sender.send('Input.insertText',{text:'测试'})
  await sleep(215)
  result.syntheticComposition=await page.evaluate(()=>({events:window.exampleInputEvents,text:document.querySelector('#sampleIme').value,submits:window.fixtureEvents.submits}))
  await sender.detach()
  result.childRequired=await page.$eval('#childRequired',e=>({required:e.required,star:!!e.closest('.eg-field').querySelector('.eg-req')}))
  result.readOnly={}
  for(const k of ['disabledInput','readonlyInput']){
    await click('#'+k);await page.keyboard.type('x')
    result.readOnly[k]=await page.$eval('#'+k,e=>({changed:e.value!=='',active:e===document.activeElement,disabled:e.disabled,readOnly:e.readOnly}))
  }
  result.userPrefs=await page.evaluate(()=>{
    const x=document.documentElement;x.style.setProperty('--accent','#604fbf');x.style.setProperty('--desktop-interface-font','Arial');x.setAttribute('data-custom-colors','true')
    const st=getComputedStyle(x),btn=getComputedStyle(document.querySelector('#passed'))
    return {plain:st.getPropertyValue('--accent'),customFont:st.getPropertyValue('--desktop-interface-font'),egAccent:st.getPropertyValue('--eg-accent').trim(),egFont:btn.fontFamily,buttonBg:btn.backgroundColor}
  })
  save()
  result.focus={}
  const record=async name=>{
     await sleep(250)
     result.focus[name]=await page.evaluate(()=>{
       const a=document.activeElement,dialogs=Array.from(document.querySelectorAll('.eg-dialog'))
       return {height:innerHeight,active:a.id||a.className||a.tagName,activeInTop:!!dialogs.at(-1)?.contains(a),hasFocus:document.hasFocus(),ids:dialogs.map(d=>d.querySelector('h3').id),titlesBound:dialogs.every(d=>d.getAttribute('aria-labelledby')===d.querySelector('h3').id),modals:dialogs.map(d=>{const f=d.querySelector('.eg-dialog__foot'),r=d.getBoundingClientRect(),b=d.querySelector('.eg-dialog__body');return {title:d.querySelector('h3')?.textContent,hasName:!!(d.getAttribute('aria-label')||d.getAttribute('aria-labelledby')),top:r.top,bottom:r.bottom,body:[b.clientHeight,b.scrollHeight],bodyTop:b.scrollTop,footerBottom:f?.getBoundingClientRect().bottom,footerVisible:f?f.getBoundingClientRect().bottom<=innerHeight:null}})}
     });save()
  }
  await size(600,520);await center('#first');await click('#first');await record('simple');await page.keyboard.press('Escape');await record('escapeFirst');if(!(await page.$('.eg-dialog')))await click('#first')
  await page.mouse.click(3,4);await record('overlayDisabled')
  await page.keyboard.press('Tab');await record('simpleTabOne')
  await page.keyboard.press('Tab');await record('simpleTabTwo')
  await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift');await record('simpleBack')
  await page.keyboard.press('Escape');await record('simpleEscape')
  if(await page.$('.eg-dialog')){await click('.eg-dialog__close');await record('simpleClose')}
  await click('#first');await click('#second');await record('nestedOpen');await snap('nested')
  await page.keyboard.press('Tab');await record('nestedTab')
  await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift');await record('nestedBack')
  await page.keyboard.press('Escape');await record('nestedEscape');await snap('after-first-esc')
  await page.keyboard.press('Escape');await record('nestedEscapeAgain')
  for(let i=0;i<2;i++){if(!(await page.$('.eg-dialog__close')))break;const btns=await page.$$('.eg-dialog__close');await btns.at(-1).click();await sleep(220)}
  if(await page.$('.eg-dialog'))throw Error('Nested scenario did not reset')
  await click('#tall');await record('longOpen');await snap('long')
  await page.mouse.move(285,278);await page.mouse.wheel({deltaY:3500});await record('longWheel')
  await click('.eg-dialog__close');await record('longClose')
  result.events=await page.evaluate(()=>window.fixtureEvents)
  console.log(JSON.stringify({imports:result.imports,counts:result.events,classes:result.forwarding.classes,checked:result.matrix.map(s=>s.rows.length),foci:Object.keys(result.focus),blocked:result.blocked}))
  result.complete=true;save()
 }finally{save();await browser.close()}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
