'use strict'
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),url=require('node:url')
const pp=require('node:module').createRequire(path.resolve('package.json'))('puppeteer-core')
const stage='extra'
if(stage!=='extra')throw Error('bad stage')
const out=path.join(__dirname,stage)
const pg=url.pathToFileURL(path.join(out,'chat.html')).href
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const data={stage,scope:'Renderer components with local mock state, no backend or real grants. No Electron.',rows:[],menus:[],screens:[],errors:[],warnings:[],blocked:0}
const targets={instructions:'.task-instructions > summary',route:'.routing-details > summary',thinking:'.thinking-block > summary',tool:'.tool-header',process:'.task-process > summary',runtime:'.workbench-runtime-info > summary'}
function save(){fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(data,null,2))}
function state(e){
  const isDetails=e.tagName==='SUMMARY'&&e.parentElement.tagName==='DETAILS'
  const open=isDetails?e.parentElement.open:e.getAttribute('aria-expanded')==='true'
  const content=isDetails?e.nextElementSibling:e.parentElement.querySelector('.tool-body')
  const cs=getComputedStyle(e),r=e.getBoundingClientRect()
  const desc=(el,pseudo)=>{
    const s=getComputedStyle(el,pseudo),box=el.getBoundingClientRect()
    const matrix=s.transform==='none'?new DOMMatrix():new DOMMatrix(s.transform)
    return {class:el.getAttribute('class'),html:el.tagName,width:s.width,height:s.height,display:s.display,content:s.content,rot:Math.round(Math.atan2(matrix.b,matrix.a)*180/Math.PI),rotate:s.rotate,transform:s.transform,mask:s.maskImage.slice(0,320),image:s.backgroundImage.slice(0,320),border:s.border,bt:s.borderTop,br:s.borderRight,bb:s.borderBottom,bl:s.borderLeft,visible:box.width>0&&box.height>0&&s.visibility!=='hidden'&&s.display!=='none',path:el.firstElementChild?.getAttribute('d')}
  }
  const icon=e.querySelector('.disclosure-chevron,svg.lucide-chevron-right,svg.lucide-chevron-down,.eg-disclosure-icon,.eg-disclosure-chevron')
  return {label:e.innerText.slice(0,65),isDetails,open,contentVisible:!!content?.checkVisibility({contentVisibilityAuto:true,visibilityProperty:true})&&(!isDetails||getComputedStyle(e.parentElement,"::details-content").contentVisibility!=="hidden"),detailsVisibility:isDetails?getComputedStyle(e.parentElement,"::details-content").contentVisibility:undefined,focus:document.activeElement===e,trigger:e.tagName,expanded:e.getAttribute('aria-expanded'),width:r.width,height:r.height,overflow:e.scrollWidth>e.clientWidth+1||r.left< -1||r.right>innerWidth+1,list:cs.listStyleType,display:cs.display,marker:getComputedStyle(e,'::marker').content,icon:icon?desc(icon,null):null,before:desc(e,'::before'),after:desc(e,'::after'),children:[...e.children].map(c=>[c.tagName,c.getAttribute('class')]),focusStyle:[cs.outlineStyle,cs.outlineWidth,cs.boxShadow],html:e.outerHTML.slice(0,700)}
}
function graphic(s){
  if(s.icon?.visible)return (s.icon.class.includes('chevron-down')?90:0)+s.icon.rot
  const p=[s.before,s.after].find(el=>el.visible&&el.content!=='none'&&el.content!=='normal')
  if(p)return p.rot+(parseFloat(p.rotate)||0)
  return null
}
async function run(){
const profile=fs.mkdtempSync(path.join(__dirname,'profile-'+stage+'-'))
const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--disable-default-apps','--disable-extensions','--no-default-browser-check','--disable-features=MediaRouter','--host-resolver-rules=MAP * ~NOTFOUND'],userDataDir:profile})
try{
 data.chrome=await browser.version()
 const page=await browser.newPage()
 await page.setRequestInterception(true)
 page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url())) r.continue().catch(()=>{});else{data.blocked++;r.abort().catch(()=>{})}})
 page.on('pageerror',e=>{data.errors.push(e.stack?.slice(0,500)||e.message);console.error(e.message)})
 page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type()))data.warnings.push(msg.text().slice(0,400))})
 page.setDefaultTimeout(3000)
 for(const [view,w,lang,theme] of [['main',360,'zh','light'],['task',360,'en','dark']]){
   const scope=[view,w,theme,lang].join('-')
   await page.setViewport({width:w,height:850,deviceScaleFactor:1})
   await page.goto(pg+'?view='+view+'&theme='+theme+'&lang='+lang+'&density=comfortable',{waitUntil:'load'})
   await page.waitForSelector('.composer-context-menu > summary',{visible:true})
   await page.evaluate(async()=>{await document.fonts.ready;window.mockLongResult()})
   const check=(key,ok,details)=>{data.rows.push({scope,key,ok:!!ok,details});if(!ok)console.error('FAIL',scope,key,JSON.stringify(details).slice(0,300))}
   const colors=await page.evaluate(()=>[...document.querySelectorAll('.thinking-block > summary,.tool-header > .disclosure-chevron')].map(e=>{let p=e,bg='rgba(0, 0, 0, 0)';while(p&&bg==='rgba(0, 0, 0, 0)'){bg=getComputedStyle(p).backgroundColor;p=p.parentElement}return {color:getComputedStyle(e).color,bg,kind:e.tagName}}))
   const lum=s=>s.match(/\d+/g).slice(0,3).map(n=>+n/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((a,c,i)=>a+c*[.2126,.7152,.0722][i],0)
   for(const c of colors){const a=lum(c.color),b=lum(c.bg);c.ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}
   check('thinking text and tool arrow contrast',colors.length===2&&colors.every(c=>c.ratio>=4.5),colors)
   await page.click('.tool-header')
   const btn='.tool-result button[aria-expanded]'
   await page.waitForSelector(btn,{visible:true})
   const output=()=>page.$eval(btn,b=>{const pre=b.parentElement.querySelector('pre'),icon=b.querySelector('svg.disclosure-chevron'),a=getComputedStyle(icon).transform,m=new DOMMatrix(a==='none'?undefined:a)
     return {label:b.innerText,n:pre.textContent.length,expanded:b.getAttribute('aria-expanded'),controls:b.getAttribute('aria-controls')===pre.id,focused:document.activeElement===b,angle:Math.round(Math.atan2(m.b,m.a)*180/Math.PI),fits:b.scrollWidth<=b.clientWidth+1&&b.getBoundingClientRect().right<=innerWidth+1}})
   const a=await output();check('preview',a.n===4000&&a.expanded==='false'&&a.controls&&a.angle===0&&a.fits,a)
   await page.click(btn);await sleep(215)
   const b=await output();check('show all',b.n===4351&&b.expanded==='true'&&b.angle===90&&b.focused&&b.controls&&b.fits&&b.label===(lang==='zh'?'收起输出':'Collapse output'),b)
   const file=scope+'-full-output.png'
   await page.screenshot({path:path.join(out,file)});data.screens.push(file)
   await page.keyboard.press('Space');await sleep(215)
   const c=await output();check('collapse again by keyboard',c.n===4000&&c.expanded==='false'&&c.angle===0&&c.focused&&c.label===a.label&&c.fits,c)
   await page.click('.tool-header')
   await page.evaluate(()=>window.viz())
   await page.waitForSelector('.inline-viz details > summary',{visible:true})
   const panels=await page.$$('.inline-viz details > summary')
   check('chart and map disclosure count',panels.length===3,panels.length)
   async function trial(p,i){
     const previous=await p.evaluate(state)
     await p.focus();await page.keyboard.press('Enter');await sleep(215)
     const expanded=await p.evaluate(state)
     await page.keyboard.press('Space');await sleep(215)
     const closed=await p.evaluate(state)
     check('chart disclosure '+i,previous.isDetails&&!previous.open&&graphic(previous)===0&&expanded.open&&expanded.contentVisible&&graphic(expanded)===90&&!closed.open&&!closed.contentVisible&&closed.focus&&graphic(closed)===0&&closed.height>=24,{label:closed.label,angles:[graphic(previous),graphic(expanded),graphic(closed)],focused:closed.focus})
   }
   for(const [i,p] of panels.entries())await trial(p,i)
   await page.evaluate(()=>window.mockInvalidViz())
   const invalid=await page.waitForSelector('.inline-viz-invalid > summary',{visible:true})
   await trial(invalid,'invalid')
   const sideEffects=await page.evaluate(()=>window.tape.filter(row=>row[0]!=='sync'))
   check('no events',!sideEffects.length,sideEffects)
   save()
 }
}catch(e){data.errors.push(e.stack);console.error(e.stack)}
finally{save();await browser.close()}
const summary={stage,rows:data.rows.length,ok:data.rows.filter(r=>r.ok).length,errors:data.errors.length,warnings:data.warnings.length,blocked:data.blocked,shots:data.screens.length}
console.log(JSON.stringify(summary));fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2))
if(summary.rows!==20||summary.ok!==summary.rows||summary.errors||summary.warnings||summary.blocked)process.exitCode=1
}
run().catch(e=>{console.error(e.stack);process.exitCode=1})
