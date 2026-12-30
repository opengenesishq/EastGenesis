'use strict'
// Read only project sources. Use in a disposable project copy.
// Two separate tests. Check the delivered standalone HTML, then import React primitives in synthetic forms.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),url=require('node:url'),pp=require('puppeteer-core'),esbuild=require('esbuild')
const base=p.resolve(process.argv[2])
fs.mkdirSync(base,{recursive:false})
const log={scope:'Offline Chrome. control-showcase.html from source tree. React components use local esbuild fixture, no product IPC or provider.',errors:[],blocked:0}
const save=()=>fs.writeFileSync(p.join(base,'fixture.json'),JSON.stringify(log,null,2)+'\n')
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function main(){
 const userDataDir=fs.mkdtempSync(p.join(os.tmpdir(),'eg-audit-browser-'))
 const app=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir,args:['--disable-background-networking','--no-first-run','--disable-sync']})
 try{
  const page=await app.newPage()
  log.browser=await app.version()
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url()))r.continue().catch(()=>{});else {log.blocked++;r.abort().catch(()=>{})}})
  page.on('pageerror',err=>log.errors.push(err.name))
  await page.setViewport({width:1320,height:860})
  const open=async file=>{await page.goto(url.pathToFileURL(p.resolve(file)).href,{waitUntil:'load'});await delay(320)}
  await open('design-system/control-showcase.html')
  log.html={}
  const inspectHeader=async()=>page.evaluate(()=>[...document.querySelectorAll('.topbar button')].map(btn=>{
   const r=btn.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
   return {name:btn.textContent.trim(),inside:btn.contains(hit),hit:hit?.tagName,blockedByDrawer:!!hit?.closest('.drawer')}
  }))
  log.topbar=await inspectHeader()
  const drawerClose=await page.$('.drawer button')
  if(drawerClose)await drawerClose.click()
  log.drawerAfterClose=await page.evaluate(()=>{const el=document.querySelector('.drawer'),r=el?.getBoundingClientRect();return {visible:!!r?.width,x:r?.x,width:r?.width}})
  await page.screenshot({path:p.join(base,'static-top.png')})
  const readHtml=async name=>{
    log.html[name]=await page.evaluate(()=>{const el=document.documentElement,b=document.querySelector('#c-button .btn-primary');return {theme:el.dataset.theme,density:el.dataset.density,selected:document.querySelector('#densityToggle .active')?.textContent.trim()??null,buttonHeight:b.getBoundingClientRect().height,defaultHeight:getComputedStyle(el).getPropertyValue('--h-default').trim(),largeHeight:getComputedStyle(el).getPropertyValue('--h-large').trim(),egButtons:document.querySelectorAll('.eg-btn').length,legacyButtons:document.querySelectorAll('.btn').length,externalStyle:document.querySelectorAll('link[rel=stylesheet],script[src]').length}})
    save()
  }
  await readHtml('initial')
  await page.screenshot({path:p.join(base,'static.png')})
  for (const [target,value] of [['theme','dark'],['density','compact'],['density','comfortable'],['theme','light']]){
     await page.click('[data-'+target+'-btn="'+value+'"]');await delay(280);await readHtml(value)
     if(value==='compact')await page.screenshot({path:p.join(base,'static-density.png')})
  }
  for(const [target,value] of [['theme','dark'],['density','compact'],['density','comfortable'],['theme','light']]){
    const targetSelector='[data-'+target+'-btn="'+value+'"]'
    await page.$eval(targetSelector,button=>button.click())
    await delay(275);await readHtml('direct-'+value)
  }
  const draw=async(name,jsx)=>{
    await esbuild.build({stdin:{contents:jsx,resolveDir:process.cwd(),sourcefile:name+'.tsx',loader:'tsx'},bundle:true,platform:'browser',jsx:'automatic',minify:true,metafile:false,outfile:p.join(base,name+'.js'),define:{'process.env.NODE_ENV':'"production"'}})
    fs.writeFileSync(p.join(base,name+'.html'),'<!doctype html><html lang="zh-CN" data-theme="dark"><meta charset="utf-8"><link rel=stylesheet href="'+name+'.css"><body><div id="root"></div><script src="'+name+'.js"></script></body></html>')
    await open(p.join(base,name+'.html'))
  }
  const core="import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import './src/renderer/src/design-system/design-tokens.css';import './src/renderer/src/styles.css';"
  await draw('barrel',core+"import {EGButton} from './src/renderer/src/design-system';createRoot(document.getElementById('root')).render(<EGButton>Test</EGButton>);")
  log.barrel=await page.evaluate(()=>({includesShowcaseSetter:!!Object.getOwnPropertyDescriptor(globalThis,'egShowcase')?.set,buttonHeight:getComputedStyle(document.querySelector('.eg-btn')).height,host:!!document.querySelector('#eg-showcase-host')}))
  await draw('direct',core+"import {EGButton} from './src/renderer/src/design-system/components/Button';createRoot(document.getElementById('root')).render(<EGButton>Test</EGButton>);")
  log.direct=await page.evaluate(()=>({includesShowcaseSetter:!!Object.getOwnPropertyDescriptor(globalThis,'egShowcase')?.set,buttonHeight:getComputedStyle(document.querySelector('.eg-btn')).height,host:!!document.querySelector('#eg-showcase-host')}))
  await draw('fixture',core+[
  "import {EGInput, EGCheck,EGRadio,EGSelect,EGSwitch,EGContextBar,EGNotice,EGField,EGButton,EGApproval,EGCard,EGTag,EGBadge,EGModal} from './src/renderer/src/design-system';",
  "window.outcome={choices:[],explicit:[],callbacks:0,submits:0};",
  "function Test(){const [open,show]=useState(false);return <div style={{padding:32}}>",
  "<EGCheck label='A' name='basic'/><EGRadio name='r' label='R1'/><EGRadio name='r' label='R2'/>",
  "<EGCheck label='B' name='check' type='checkbox'/><EGRadio name='r2' type='radio' label='R3'/><EGRadio name='r2' type='radio' label='R4'/>",
  "<EGSelect<number> aria-label='number' options={[{label:'One',value:1},{label:'Two',value:2}]} onChange={t=>window.outcome.choices.push({type:typeof t,value:t})}/>",
  "<EGField label='Name' hint='details' className='qa-field' required><EGInput prefix='P' suffix='S' defaultValue='sample' /></EGField>",
  "<EGInput disabled/><EGSwitch className='qa-switch' disabled/><EGTag className='qa-tag'>Tag</EGTag><EGBadge className='qa-badge'>Badge</EGBadge><EGCard className='qa-card'>A</EGCard><EGNotice className='qa-notice' variant='info'>B</EGNotice>",
  "<EGContextBar className='qa-context' used={10} max={100} level='crit'/><EGContextBar used={99} max={100}/>",
  "<EGApproval toolName='test' objects={[]}/><EGApproval toolName='test callback' objects={[]} onAllow={()=>window.outcome.callbacks++} />",
  "<form onSubmit={e=>{e.preventDefault();window.outcome.submits++}}><EGButton id='modal' onClick={()=>show(true)}>Open</EGButton><EGModal open={open} onClose={()=>show(false)} title='Test' footer={<button type='button'>Continue</button>}><p>Hello</p></EGModal></form>",
  "</div>} createRoot(document.getElementById('root')).render(<Test/>);"
  ].join('\n'))
  await page.waitForSelector('.eg-approval')
  log.forms=await page.evaluate(()=>{
     const q=s=>document.querySelector(s),a=s=>Array.from(document.querySelectorAll(s)),info=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height),x:Math.round(r.left),y:Math.round(r.top),bg:s.backgroundColor,fg:s.color,display:s.display}}
     const input=q('.eg-input input'),outer=input.parentElement,rect=outer.getBoundingClientRect()
     return {typeDefault:a('.eg-check input,.eg-radio input').map(e=>e.type),formClassApplied:['field','switch','tag','badge','card','notice','context'].map(n=>[n,!!q('.qa-'+n)]),input:info(input),parent:info(outer),prefix:info(q('.affix--prefix')),suffix:info(q('.affix--suffix')),disabled:info(q('input:disabled')),defaultApproval:a('.eg-approval')[0].innerText,defaultApprovalDisabled:[...a('.eg-approval')[0].querySelectorAll('button')].map(b=>b.disabled),contextBars:a('.eg-ctx').map(el=>({cls:el.className,barColor:getComputedStyle(el.querySelector('.eg-ctx__bar span')).backgroundColor,level:el.lastElementChild.textContent})),rootTheme:document.documentElement.dataset.theme,egAccent:getComputedStyle(document.documentElement).getPropertyValue('--eg-accent').trim(),accent:getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),edge:{x:Math.round(rect.right-95),y:Math.round(rect.top+rect.height/2)}}
  })
  await page.mouse.click(log.forms.edge.x,log.forms.edge.y)
  log.forms.outerClickFocused=await page.evaluate(()=>document.activeElement===document.querySelector('.eg-input input'))
  await page.click('input[name=check]');await page.click('input[name=r2]');await page.click('.eg-radio:last-of-type input')
  log.forms.explicit=await page.evaluate(()=>[...document.querySelectorAll('input[name=check],input[name=r2]')].map(e=>({type:e.type,checked:e.checked})))
  await page.select('select','2')
  const hit=await page.$$('.eg-approval .eg-btn--gold')
  await hit[1].click({count:2})
  await page.click('#modal');await delay(220)
  log.forms.modalFocus=await page.evaluate(()=>document.querySelector('.eg-dialog').contains(document.activeElement))
  await page.keyboard.press('Escape');await delay(200)
  log.forms.singleEscClosed=await page.evaluate(()=>!document.querySelector('.eg-dialog'))
  await page.click('#modal');await delay(220);await page.click('.eg-dialog__close');await delay(220)
  log.forms.widgetEvents=await page.evaluate(()=>window.outcome)
  log.forms.themeOverrides=await page.evaluate(()=>{
     const el=document.documentElement
     el.style.setProperty('--accent','#604fbf');el.style.setProperty('--desktop-interface-font','Arial');el.setAttribute('data-custom-colors','true')
     const st=getComputedStyle(el)
     return {oldAccent:st.getPropertyValue('--accent'),egAccent:st.getPropertyValue('--eg-accent').trim(),font:st.getPropertyValue('--desktop-interface-font'),egFont:st.getPropertyValue('--eg-font-sans')}
  })
  console.log(JSON.stringify(log));save()
 }finally{await app.close()}
}
main().catch(e=>{save();console.error(e.stack);process.exitCode=1})

