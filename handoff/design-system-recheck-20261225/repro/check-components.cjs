'use strict'
// Use in a temporary copy. No IPC or actual operations. One intentionally malformed input tests runtime guards only.
const fs=require('node:fs'),os=require('node:os'),p=require('node:path'),url=require('node:url'),pp=require('puppeteer-core'),esbuild=require('esbuild')
const dir=p.resolve(process.argv[2]),sleep=ms=>new Promise(s=>setTimeout(s,ms))
fs.mkdirSync(dir,{recursive:false})
const result={scope:'Isolated Chrome using project component source, app CSS, React and local esbuild. Only synthetic component interactions. noCallback deliberately omits a TypeScript-required callback and is recorded separately.'}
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
  await mount('form',fs.readFileSync('component-cases.tsx','utf8'))
  await page.waitForSelector('#high');await page.evaluate(()=>document.querySelector('#extra').open=false)
  await snap('risk')
  await page.evaluate(()=>document.querySelector('#extra').open=true);await sleep(140)
  result.cards=await page.evaluate(()=>Object.fromEntries(Array.from(document.querySelectorAll('.eg-approval')).map(e=>[e.id,{text:e.innerText,activeActions:e.querySelectorAll('button:not(:disabled)').length}])))
  await page.click('#high button',{count:2,delay:28});await sleep(260)
  result.doubleClicks=await page.evaluate(()=>window.fixtureEvents.once);save()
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
      return list.map(el=>{const prop=el.dataset,st=getComputedStyle(el);return {type:prop.variant,size:prop.size,height:el.getBoundingClientRect().height,labelFits:el.scrollWidth<=el.clientWidth,ariaDisabled:el.getAttribute('aria-disabled'),bgComputed:st.backgroundColor,...contrastInfo(el)}})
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
  await center('#uc')
  const toggle=async id=>page.$eval('#'+id,e=>({checked:e.checked,switched:e.parentElement.classList.contains('eg-on')}))
  result.toggles={}
  for(const k of ['uc','dc','cc','blocked']){
    const states=[await toggle(k)];await click('#'+k);states.push(await toggle(k));await click('#'+k);states.push(await toggle(k))
    result.toggles[k]=states
  }
  await page.select('#num','2');await sleep(175)
  await click('label:has(#check) span');await click('label:has(#rb) span')
  result.feeds=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),field=id=>{const e=q(id);return {type:e.type,disabled:e.disabled,readOnly:e.readOnly,id:e.id,labelCount:e.labels?.length,star:!!e.closest('.eg-field')?.querySelector('.eg-req'),required:e.required,ariaInvalid:e.getAttribute('aria-invalid'),description:e.getAttribute('aria-describedby'),classOnWrapper:e.parentElement.className}}
    const el=q('#f'),rect=e=>{const b=e.getBoundingClientRect();return [b.left,b.right]}
    return {number:q('#num').value,radios:[q('#ra').checked,q('#rb').checked],check:q('#check').checked,override:q('#overrideType').type,fieldProps:['#f','#manual','#disabledInput','#readonlyInput'].map(field),prefix:rect(q('.affix--prefix')),input:rect(el),suffix:rect(q('.affix--suffix')),outer:rect(el.parentElement)}
  })
  result.userPrefs=await page.evaluate(()=>{
    const x=document.documentElement;x.style.setProperty('--accent','#604fbf');x.style.setProperty('--desktop-interface-font','Arial');x.setAttribute('data-custom-colors','true')
    const st=getComputedStyle(x),btn=getComputedStyle(document.querySelector('#passed'))
    return {plain:st.getPropertyValue('--accent'),customFont:st.getPropertyValue('--desktop-interface-font'),egAccent:st.getPropertyValue('--eg-accent').trim(),egFont:btn.fontFamily}
  })
  save()
  result.focus={}
  const record=async name=>{
     await sleep(250)
     result.focus[name]=await page.evaluate(()=>{
       const a=document.activeElement,dialogs=Array.from(document.querySelectorAll('.eg-dialog'))
       return {height:innerHeight,active:a.id||a.className||a.tagName,activeInTop:!!dialogs.at(-1)?.contains(a),hasFocus:document.hasFocus(),repeatedHeadingIds:document.querySelectorAll('#eg-dialog-title').length,modals:dialogs.map(d=>{const f=d.querySelector('.eg-dialog__foot'),r=d.getBoundingClientRect(),b=d.querySelector('.eg-dialog__body');return {title:d.querySelector('h3')?.textContent,hasName:!!(d.getAttribute('aria-label')||d.getAttribute('aria-labelledby')),top:r.top,bottom:r.bottom,body:[b.clientHeight,b.scrollHeight],footerBottom:f?.getBoundingClientRect().bottom,footerVisible:f?f.getBoundingClientRect().bottom<=innerHeight:null}})}
     });save()
  }
  await size(600,520);await center('#first');await click('#first');await record('simple');await page.keyboard.press('Escape');await record('escapeFirst');if(!(await page.$('.eg-dialog')))await click('#first')
  await page.mouse.click(3,4);await record('overlayDisabled')
  await page.keyboard.press('Escape');await record('simpleEscape')
  if(await page.$('.eg-dialog')){await click('.eg-dialog__close');await record('simpleClose')}
  await click('#first');await click('#second');await record('nestedOpen');await snap('nested')
  await page.keyboard.press('Escape');await record('nestedEscape')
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
