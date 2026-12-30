'use strict'
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),url=require('node:url')
const pp=require('node:module').createRequire(path.resolve('package.json'))('puppeteer-core')
const stage=process.argv[2]
if(!['before','after'].includes(stage))throw Error('bad stage')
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
 for(const [view,w,theme,lang] of [['main',360,'light','zh'],['task',360,'dark','zh'],['main',1320,'dark','en'],['task',600,'light','en']]){
  const scope=[view,w,theme,lang].join('-')
  await page.setViewport({width:w,height:w===360?824:876,deviceScaleFactor:1})
  await page.goto(pg+'?view='+view+'&lang='+lang+'&theme='+theme+'&density=comfortable',{waitUntil:'load'})
  await page.waitForSelector('.composer-context-menu > summary',{visible:true})
  await page.waitForSelector('.task-instructions > summary',{visible:true})
  await page.evaluate(async()=>{await document.fonts.ready;document.querySelector('.chat-scroll').scrollTop=0})
  const snap=async name=>{
    const file=scope+'-'+name+'.png'
    await page.mouse.move(2,2)
    await page.screenshot({path:path.join(out,file)})
    data.screens.push(file)
  }
  const read=selector=>page.$eval(selector,state)
  await sleep(110);await snap('closed')
  for(const [key,sel] of Object.entries(targets)){
    const initial=await read(sel)
    await page.click(sel);await sleep(210)
    const clicked=await read(sel)
    if((w===360&&['runtime','tool'].includes(key))||(view==='main'&&w===360&&key==='thinking'))await snap('open-'+key)
    await page.click(sel);await sleep(200)
    const closed=await read(sel)
    await page.focus(sel)
    await page.keyboard.press('Enter');await sleep(45)
    const enter=await read(sel)
    await page.keyboard.press('Space');await sleep(45)
    const space=await read(sel)
    const a=graphic(initial),b=graphic(clicked),c=graphic(closed)
    const marker=s=>s.display==='list-item'&&s.list!=='none'&&s.marker!=='none'&&s.marker!=='""'
    const behavior=[initial,clicked,closed,enter,space].every((s,i)=>s.open===(i%2===1)&&s.contentVisible===s.open&&(key==='tool'?s.trigger==='BUTTON'&&s.expanded===String(s.open):s.isDetails))&&enter.focus&&space.focus
    const geometry=[initial,clicked,closed].every(s=>!s.overflow)
    const direction=a!==null&&b!==null&&a===c&&((b-a+360)%360)===90&&!marker(initial)&&!marker(clicked)
    const row={scope,key,sel,behavior,direction,geometry,angle:[a,b,c],nativeMarker:marker(initial),initial,clicked,closed,keyboard:{enter:[enter.open,enter.focus,enter.contentVisible,enter.focusStyle],space:[space.open,space.focus,space.contentVisible,space.focusStyle]}}
    data.rows.push(row)
    if(!behavior||!geometry||(stage==='after'&&!direction))console.log('check',scope,key,behavior,direction,geometry,row.angle)
  }
  for(const key of ['permission','context']){
    const sel='.composer-'+key+'-menu > summary'
    const initial=await read(sel)
    await page.click(sel);await sleep(60)
    const open=await read(sel)
    await page.keyboard.press('Escape');await sleep(80)
    const closed=await read(sel)
    const ok=initial.isDetails&&!initial.open&&open.open&&!closed.open&&closed.focus&&graphic(initial)===null&&initial.children.filter(c=>c[0]==='svg').length===1
    data.menus.push({scope,key,ok,initial,open:open.open,closed:!closed.open,restored:closed.focus})
    if(!ok)console.log('menu',scope,key,ok,graphic(initial),initial.children)
  }
  await page.evaluate(()=>{document.querySelector('.chat-scroll').scrollTop=0})
  const x=await page.evaluate(()=>({width:innerWidth,body:document.documentElement.scrollWidth,chat:document.querySelector('.chat').scrollWidth,unexpected:window.tape.filter(a=>a[0]!=='sync')}))
  if(x.body>x.width+1||x.chat>x.width+1||x.unexpected.length)data.errors.push(x)
  save()
 }
}catch(e){data.errors.push(e.stack);console.error(e.stack)}
finally{save();await browser.close()}
const summary={stage,rows:data.rows.length,behavior:data.rows.filter(r=>r.behavior).length,geometry:data.rows.filter(r=>r.geometry).length,directions:data.rows.filter(r=>r.direction).length,nativeMarkers:data.rows.filter(r=>r.nativeMarker).length,menu:data.menus.filter(r=>r.ok).length,errors:data.errors.length,warnings:data.warnings.length,blocked:data.blocked,shots:data.screens.length}
console.log(JSON.stringify(summary));fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2))
if(summary.rows!==24||summary.behavior!==24||summary.geometry!==24||summary.menu!==8||summary.errors||summary.blocked||summary.warnings||stage==='after'&&summary.directions!==24)process.exitCode=1
}
run().catch(e=>{console.error(e.stack);process.exitCode=1})
