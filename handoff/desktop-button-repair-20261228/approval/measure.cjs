'use strict'
// Run from a built EastGenesis copy: node /path/to/measure.cjs /new/output
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'), {setTimeout:wait}=require('node:timers/promises')
const local=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const out=path.resolve(process.argv[2]||path.join(__dirname,'measurement-'+Date.now()))
fs.mkdirSync(out)
const temp=fs.mkdtempSync(path.join(path.dirname(out),'profile-'));Object.assign(process.env,{TEMP:temp,TMP:temp,PUPPETEER_TMP_DIR:temp})
const report={source:'Actual React controls in isolated headless Chrome with synthetic data. CSS from local production build. No decisions or side effects.',sha256:{},assets:[],records:[],screens:[],errors:[],warnings:[],blocked:[],forbidden:[]}
const save=()=>fs.writeFileSync(path.join(out,'measurement.json'),JSON.stringify(report,null,2)+'\n')
const input='src/renderer/src/',assets='out/renderer/assets/',hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const read=f=>fs.readFileSync(f,'utf8')
const main=async()=>{
 const source=path.join(__dirname,'view.tsx')
 report.sha256['view.tsx']=hash(source);report.sha256['measure.cjs']=hash(__filename)
 const bundle=await local('esbuild').build({stdin:{contents:read(source),loader:'tsx',resolveDir:process.cwd()},platform:'browser',jsx:'automatic',bundle:true,metafile:true,write:false,outfile:path.join(temp,'view.js'),define:{'process.env.NODE_ENV':'"development"'},loader:{'.png':'empty','.svg':'empty','.woff2':'empty'}})
 assert.ok(!Object.keys(bundle.metafile.inputs).some(x=>x.startsWith('src/main')))
 for(const f of Object.keys(bundle.metafile.inputs).filter(x=>x.startsWith(input)))report.sha256[f]=hash(f)
 for(const f of ['styles.css','theme.ts','design-system/design-tokens.css','design-system/components.css','components/conversation-layout.css','components/codex-desktop-shell.css','components/routines/routine-editor.css']) report.sha256[input+f]=hash(input+f)
 for(const entry of ['index','App','WorkbenchRoot']){
  const files=fs.readdirSync(assets).filter(f=>f.startsWith(entry+'-')&&f.endsWith('.css'))
  assert.equal(files.length,1,entry+' CSS bundle missing or ambiguous')
  const file=assets+files[0];report.sha256[file]=hash(file);report.assets.push(file)
 }
 const browser=await local('puppeteer-core').launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:path.join(temp,'browser'),args:['--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage()
  report.browser=await browser.version()
  page.setDefaultTimeout(2600)
  page.on('pageerror',e=>report.errors.push(e.message))
  page.on('console',e=>{if(['error','warn','warning'].includes(e.type()))report.warnings.push(e.text().slice(0,150))})
  await page.setOfflineMode(true);await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{});else{report.blocked.push(r.resourceType());r.abort().catch(()=>{})}})
  await page.setViewport({width:820,height:760})
  await page.setContent('<!doctype html><html lang="zh-CN"><meta charset=utf-8><body><div id=root></div></body></html>')
  await page.evaluate(()=>{for(const name of ['localStorage','sessionStorage'])Object.defineProperty(window,name,{value:{getItem:()=>null,setItem(){},removeItem(){}}})})
  for(const file of report.assets)await page.addStyleTag({content:read(file)})
  await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text})
  await page.evaluate(()=>{
   window.styleAt=(e,sources)=>{
    const c=getComputedStyle(e),r=e.getBoundingClientRect(),box=e.parentElement.getBoundingClientRect()
    const rect={width:r.width,height:r.height,gap:getComputedStyle(e.parentElement).gap,margin:c.margin,padding:c.padding,radius:c.borderRadius,font:c.fontSize,weight:c.fontWeight,line:c.lineHeight,fontFamily:c.fontFamily,color:c.color,bg:c.backgroundColor,border:c.border,shadow:c.boxShadow,outline:c.outline,offset:c.outlineOffset,opacity:c.opacity,cursor:c.cursor,focus:e.matches(':focus-visible'),hover:e.matches(':hover'),cut:e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1,parentOverflow:box.width<e.parentElement.scrollWidth-1,parentBg:getComputedStyle(e.parentElement).backgroundColor,tokens:{hmd:c.getPropertyValue('--eg-h-md'),hsm:c.getPropertyValue('--eg-h-sm'),border:c.getPropertyValue('--eg-border-strong'),legacyBorder:c.getPropertyValue('--border')}}
    if(sources){
     const rules=[]
     const search=(rs,i)=>{for(const rule of rs){
      if(rule.selectorText&&rule.style){try{if(e.matches(rule.selectorText)&&/(button|btn|focus-visible|permission|approval|dialog|\.modal|tool-workspace)/.test(rule.selectorText))rules.push({sheet:i,selector:rule.selectorText,style:rule.style.cssText})}catch{}}
      if(rule.cssRules&&!rule.selectorText&&(!rule.media||matchMedia(rule.media.mediaText).matches))search(rule.cssRules,i)
     }}
     Array.from(document.styleSheets).forEach((s,i)=>search(s.cssRules,i));rect.rules=rules
    }
    return rect
   }
   window.settle=async e=>{getComputedStyle(e).getPropertyValue('background');for(const a of e.getAnimations())if(a instanceof CSSTransition)a.finish(); await new Promise(r=>requestAnimationFrame(r))}
  })
  const cases={plan:'.task-plan-review .task-plan-actions button',chat:'.permission-actions button,.tool-workspace-diff',rewind:'.rewind-panel-head button,.modal-actions button',routine:'.modal-actions button',sample:'.eg-approval__actions button',delete:'.eg-dialog__foot button,.eg-dialog__close',reference:'.reference button'}
  for(const theme of ['light','dark'])for(const density of ['comfortable','compact'])for(const mode of Object.keys(cases)){
   await page.mouse.move(1,1)
   if(mode!=='delete'){
    await page.evaluate(x=>window.mount(x),{mode,theme,density})
    await page.waitForSelector('main[data-mode="'+mode+'"]')
    if(mode==='chat')await page.click('button.tool-header')
    if(mode==='sample')await page.evaluate(({theme,density})=>{
      const switches=[...document.querySelectorAll('.eg-ds-root header button')]
      for(const label of [theme==='light'?'浅色':'深色',density==='compact'?'紧凑':'舒适'])switches.find(b=>b.innerText===label).click()
    },{theme,density})
   }else await page.evaluate(()=>[...document.querySelectorAll('.eg-ds-root button')].find(b=>b.innerText==='删除示例（独立弹窗）').click())
   const selector=cases[mode]
   await page.waitForSelector(selector)
   await page.mouse.move(1,1);await wait(220)
   const controls=await page.$$(selector)
   const group=theme+'-'+density+'-'+mode
   for(const [i,b] of controls.entries()){
    await page.mouse.move(1,1)
    await b.evaluate(async e=>{document.activeElement.blur();e.scrollIntoView({block:'center',behavior:'instant'});await window.settle(e)})
    const meta=await b.evaluate(e=>({label:e.getAttribute('aria-label')||e.textContent.trim(),className:e.className,disabled:e.disabled,theme:e.closest('[data-theme]')?.dataset.theme,density:e.closest('[data-density]')?.dataset.density}))
    const row={mode,theme,density,i,...meta,default:await b.evaluate(e=>window.styleAt(e,true))}
    assert.equal(meta.theme,theme);assert.equal(meta.density,density)
    const pos=await b.boundingBox()
    await page.mouse.move(pos.x+pos.width/2,pos.y+pos.height/2)
    row.hover=await b.evaluate(async e=>{await window.settle(e);return window.styleAt(e,true)})
    if(theme==='light'&&density==='comfortable'&&((mode==='chat'&&i===3)||(mode==='rewind'&&i===2)||(mode==='routine'&&i===0)||(mode==='sample'&&i===0))){
     const file=group+'-hover.png'
     await page.screenshot({path:path.join(out,file)});report.screens.push(file)
    }
    if(row.hover.rules.some(x=>x.selector==='.btn:hover')){
     row.withoutLegacyBorder=await b.evaluate(async e=>{
      const rule=Array.from(document.styleSheets).flatMap(s=>[...s.cssRules]).find(x=>x.selectorText==='.btn:hover')
      const restore=rule.style.cssText
      try{
       rule.style.removeProperty('border-color');await window.settle(e)
       return getComputedStyle(e).border
      }finally{rule.style.cssText=restore;await window.settle(e)}
     })
    }
    await page.mouse.move(1,1)
    await page.keyboard.press('Shift')
    row.focus=await b.evaluate(async e=>{e.focus({preventScroll:true});await window.settle(e);return window.styleAt(e,true)})
    report.records.push(row)
    if((theme==='light'&&density==='comfortable'||theme==='dark'&&density==='compact')&&mode!=='reference'&&i===(mode==='chat'||mode==='plan'||mode==='delete'?1:0)){
     const file=group+'-focus.png'
     await page.screenshot({path:path.join(out,file)});report.screens.push(file)
    }
   }
   console.log(group,controls.length)
   report.forbidden=await page.evaluate(()=>window.forbidden)
   save()
  }
  // Compare the showcase with its host deliberately set to the opposite theme.
  // Only the read-only diff and close controls are activated, never a decision.
  report.narrow=[];report.languages=[]
  await page.setViewport({width:360,height:640})
  for(const theme of ['light','dark'])for(const density of ['comfortable','compact']){
    const host=theme==='light'?'dark':'light'
    await page.evaluate(x=>window.mount(x),{mode:'sample',theme:host,density})
    await page.waitForSelector('.eg-approval__actions')
    await page.evaluate(({theme,density})=>{
     const switches=[...document.querySelectorAll('.eg-ds-root header button')]
     for(const label of [theme==='light'?'浅色':'深色',density==='compact'?'紧凑':'舒适'])switches.find(b=>b.innerText===label).click()
     document.querySelector('.eg-approval__actions').scrollIntoView({block:'center'})
    },{theme,density})
    await wait(230)
    const group=await page.$eval('.eg-approval__actions',el=>{
      const actions=[...el.querySelectorAll('button')]
      return {theme:el.closest('[data-theme]').dataset.theme,host:document.documentElement.dataset.theme,density:el.closest('[data-density]').dataset.density,overflow:el.scrollWidth-el.clientWidth,
       labels:actions.map(b=>b.innerText),
       decisions:actions.filter(b=>b.classList.contains('eg-approval__decision')).map(b=>({text:b.innerText,style:window.styleAt(b,false),visible:b.contains(document.elementFromPoint(b.getBoundingClientRect().x+b.offsetWidth/2,b.getBoundingClientRect().y+b.offsetHeight/2)),clipped:b.firstElementChild.scrollWidth>b.firstElementChild.clientWidth+1}))}
    })
    const file=theme+'-'+density+'-360.png'
    await page.screenshot({path:path.join(out,file)});report.screens.push(file)
    const diff='.eg-approval__actions button:first-child'
    assert.equal(group.labels[0],'查看差异')
    await page.focus(diff)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.eg-dialog__close:focus')
    await wait(215)
    group.dialogTitle=await page.$eval('.eg-dialog__title',el=>el.innerText)
    group.dialogButtons=await page.$$eval('.eg-dialog button',list=>list.map(b=>b.getAttribute('aria-label')))
    if(theme==='light'&&density==='comfortable'){
     await page.screenshot({path:path.join(out,'diff-360.png')});report.screens.push('diff-360.png')
    }
    if(density==='comfortable')await page.keyboard.press('Escape');else await page.click('.eg-dialog__close')
    await page.waitForSelector('.eg-dialog',{hidden:true})
    group.after=await page.evaluate(()=>({status:document.querySelector('.eg-approval [role=status]')?.innerText,
      focus:document.activeElement.innerText,available:document.querySelectorAll('.eg-approval__decision:enabled').length}))
    report.narrow.push(group);save()
  }
  await page.setViewport({width:820,height:760})
  await page.evaluate(()=>window.rawApproval())
  await page.waitForSelector('#overridden .eg-approval__decision')
  await wait(200)
  report.defaultActions=await page.$$eval('.eg-approval__actions',list=>list.map(root=>[...root.querySelectorAll('button')].map(el=>({label:el.innerText,className:el.className,style:window.styleAt(el,false)}))))
  for(const input of [{documentLang:'zh-CN'},{documentLang:'en-US'},{documentLang:'zh',parentLanguage:'en-GB'},{documentLang:'en',language:'zh'},{documentLang:'zh',language:'en'}]){
   await page.evaluate(opts=>window.languageExample(opts),input)
   await page.waitForSelector('#open-modal')
   await page.focus('#open-modal')
   await page.keyboard.press('Enter')
   await page.waitForSelector('.eg-dialog__close:focus')
   await wait(200)
   const info=await page.$eval('.eg-dialog__close',e=>({label:e.getAttribute('aria-label'),icon:!!e.querySelector('svg'),type:e.type,css:e.className,style:window.styleAt(e,false)}))
   if(input.documentLang==='en-US'){
     await page.screenshot({path:path.join(out,'modal-en.png')});report.screens.push('modal-en.png')
   }
   await page.keyboard.press('Tab')
   info.tab=await page.$eval('.eg-dialog__close',e=>document.activeElement===e)
   await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift')
   info.shiftTab=await page.$eval('.eg-dialog__close',e=>document.activeElement===e)
   await page.keyboard.press('Enter')
   await page.waitForSelector('.eg-dialog',{hidden:true})
   info.returned=await page.$eval('#open-modal',e=>document.activeElement===e)
   report.languages.push({input,...info})
   save()
  }
  report.forbidden=await page.evaluate(()=>window.forbidden)
 }finally{await browser.close()}
 report.summary={count:report.records.length,missedHover:report.records.filter(r=>!r.hover.hover).length,missedFocus:report.records.filter(r=>!r.focus.focus).length,clips:report.records.filter(r=>r.default.cut).length}
 if(report.errors.length+report.warnings.length+report.blocked.length+report.forbidden.length)process.exitCode=2
 console.log(report.summary,report.errors,report.warnings,report.blocked,report.forbidden)
}
main().catch(e=>{report.errors.push(e.stack);console.error(e.stack);process.exitCode=1}).finally(save)
