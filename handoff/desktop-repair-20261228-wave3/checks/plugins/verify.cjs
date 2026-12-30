
const path=require('path'),fs=require('fs'),assert=require('assert/strict'),req=require('module').createRequire(path.resolve('package.json'))
const puppeteer=req('puppeteer-core'),{build}=req('esbuild')
const output=__dirname,fixture=fs.readFileSync(path.join(output,'fixture.tsx'),'utf8')
const tick=page=>page.evaluate(()=>new Promise(res=>requestAnimationFrame(()=>requestAnimationFrame(()=>res()))))
async function renderChrome(){
 const {outputFiles}=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},bundle:true,write:false,jsx:'automatic',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl','.woff2':'dataurl'},define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:'probe.js',plugins:[{name:'isolate-missing-surfaces',setup(b){
  b.onLoad({filter:/[\\/]workbench[\\/](FilePanel|RefactorPanel|LocalSitesPanel|TerminalViewport|ResearchSearchPanel)\.tsx$/},()=>({contents:'export default function Placeholder(){return null}',loader:'tsx'}))
 }}]})
 const browser=await puppeteer.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']})
 const report={browser:await browser.version(),frames:[],interactions:[],errors:[],network:[]}
 try {
  const page=await browser.newPage();await page.setOfflineMode(true);page.setDefaultTimeout(3300)
  page.on('console',msg=>{if(['error','warning','warn'].includes(msg.type()))console.error(report.errors.push(msg.text()),msg.text().slice(0,200))})
  page.on('pageerror',err=>console.error(report.errors.push(err.message),err.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))report.network.push(r.url())})
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>')
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text})
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text})
  const start=async(mode,lang='zh',theme='light',width=0)=>{await page.evaluate(args=>window.start(...args),[mode,lang,theme,width]); await tick(page)}
  const check=(expr,desc)=>{assert.ok(expr,desc);report.interactions.push(desc)}
  const frame=async(kind,lang,theme,outer,inner)=>{
   await tick(page)
   const f=await page.evaluate(()=>{
    const pane=document.querySelector('#pane'), root=pane.firstElementChild, bounds=pane.getBoundingClientRect()
    const shown=el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0}
    const nodes=[...pane.querySelectorAll('button,select,input,textarea,button .eg-btn__label')].filter(shown)
    const outside=nodes.filter(el=>{const r=el.getBoundingClientRect();return r.left<bounds.left-1||r.right>bounds.right+1}).map(el=>[el.tagName,String(el.className).slice(0,48),el.innerText.slice(0,24),Math.round(el.getBoundingClientRect().right-bounds.right)])
    const clipped=nodes.filter(el=>el.tagName!=='INPUT'&&el.tagName!=='TEXTAREA'&&(el.scrollWidth-el.clientWidth>2||el.scrollHeight-el.clientHeight>3)).map(el=>[el.tagName,String(el.className).slice(0,48),el.innerText.slice(0,40),el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight])
    const unlabelled=nodes.filter(el=>el.matches('input,select,textarea,button')&&!el.getAttribute('aria-label')&&!el.getAttribute('aria-labelledby')&&!el.labels?.length&&!(el.matches('button')&&el.innerText.trim())).map(el=>[el.tagName,String(el.className).slice(0,64)])
    const native=nodes.filter(el=>el.matches('button,input,select,textarea')&&!/eg-/.test(String(el.className))).map(x=>x.tagName)
    const overflow=Math.max(pane.scrollWidth-pane.clientWidth,root.scrollWidth-root.clientWidth,...[...pane.querySelectorAll('.plugin-registry-body,.plugin-registry-list,.plugin-registry-status-panel,.plugin-catalog,.browser-site-controls-bar,.developer-panel-tabs,.debug-setup')].map(el=>el.scrollWidth-el.clientWidth))
    const metrics={width:Math.round(bounds.width),height:Math.round(root.getBoundingClientRect().height),controls:nodes.length,overflow,outside,clipped,unlabelled,native}
    if(root.classList.contains('plugin-registry-panel'))metrics.bodyStart=Math.round(pane.querySelector('.plugin-registry-body,.plugin-catalog')?.getBoundingClientRect().top)
    return metrics
   })
   Object.assign(f,{kind,lang,theme,outer,inner});report.frames.push(f)
   if(f.clipped.length||f.outside.length||f.overflow>1||f.unlabelled.length||f.native.length)console.log(JSON.stringify(f))
   if(inner===360&&(outer===360||kind==='plugin'&&lang==='zh')||inner===1320&&lang==='zh'&&['plugin','browser','catalog'].includes(kind))await page.screenshot({path:path.join(output,[kind,lang,theme,outer,inner].join('-')+'.png')})
  }
  for(const [lang,theme] of [['zh','light'],['en','dark']]) for(const mode of ['plugin','browser','embedded','debug','terminal','devserver','developer','test','sites']) {
   for(const [outer,inner] of [[1320,1320],[800,800],[600,600],[360,360],[1320,360]]) {
    await page.setViewport({width:outer,height:800});await start(mode,lang,theme,inner)
    if(mode==='sites')await page.click('.site-deployment-preview > details > summary');await frame(mode,lang,theme,outer,inner)
    if(mode==='embedded'){await page.click('.browser-assistant-toggle .eg-btn');await tick(page);await frame('notes',lang,theme,outer,inner)}
    if(mode==='plugin'){
     await page.click('[data-plugin-surface="catalog"]');await page.waitForSelector('[data-catalog-package]');await page.click('[data-catalog-sources] summary')
     await frame('catalog',lang,theme,outer,inner)
    }
   }
  }
  await page.setViewport({width:1320,height:850});await start('plugin','en','dark')
  const info=()=>page.evaluate(()=>({count:document.querySelectorAll('.plugin-registry-row').length,current:document.querySelector('.plugin-registry-selected-name')?.innerText,actions:document.querySelectorAll('.plugin-registry-use-selected').length,summary:document.querySelector('.plugin-registry-summary')?.innerText}))
  const choose=async(index,value)=>{const sels=await page.$$('.plugin-registry-toolbar select'); await sels[index].select(value);await tick(page)}
  const current=await info();check(current.count===5&&current.current==='Pencil','Default selection matches first of five')
  check(current.summary.includes('Needs approval 2')&&current.summary.includes('Invalid digest 1'),'Invalid digest counted separately from approvable items')
  await page.click('.plugin-registry-row:nth-child(2) .plugin-registry-row-main');await tick(page)
  check((await info()).current==='Previews','Selecting a result changes the detail')
  await choose(0,'agent');check((await info()).current==='Reports'&&(await info()).count===1,'Kind filter updates selection')
  await choose(1,'disabled');check((await info()).count===0&&(await info()).actions===0,'Empty result has no actionable detail')
  await choose(1,'all');await choose(0,'all');check((await info()).current==='Previews','Clearing filters restores selection')
  await choose(2,'project');check((await info()).count===1&&(await info()).current==='Ledger','Source filter works')
  await choose(2,'all');await page.type('.plugin-registry-search','Documents');await tick(page)
  check((await info()).count===1&&(await info()).current==='Documents','Search filters results and detail')
  await page.waitForSelector('[data-mcp-oauth-connect]');check(await page.$eval('[data-mcp-oauth-connect]',el=>el.disabled),'MCP Connect disabled without required ID')
  await page.type('[data-mcp-oauth] input[type="text"]','sample');check(await page.$eval('[data-mcp-oauth-connect]',el=>!el.disabled),'MCP Connect enabled by provided ID without connecting')
  await page.click('[data-plugin-surface="catalog"]');await page.waitForSelector('[data-catalog-install]')
  const waitEnabled=()=>page.$eval('[data-catalog-install]',el=>!el.disabled)
  check(!await waitEnabled(),'Install disabled until reviewed')
  await page.click('.plugin-catalog-check input')
  check(!await waitEnabled(),'Install disabled until overwrite acknowledged')
  await page.click('.plugin-catalog-check:nth-last-child(2) input')
  check(await waitEnabled(),'Install enabled only after both acknowledgements, no click')
  await page.select('[data-catalog-version]','1.1.0');await page.select('[data-catalog-version]','1.2.0')
  check(!await waitEnabled(),'Version change clears acknowledgement')
  await page.click('[data-catalog-sources] summary')
  const sourceName='[data-catalog-source-name]',sourceUrl='[data-catalog-source-url]'
  for(const action of ['enter','click']) {
    await page.type(sourceName,'Example');await page.type(sourceUrl,'https://example.invalid/catalog.json')
    if(action==='enter')await page.keyboard.press('Enter');else await page.click('[data-catalog-add-source]')
    await tick(page);check((await page.evaluate(()=>window.__calls.catalog.length))===(action==='enter'?1:2),'Catalog form '+action+' submits once')
  }
  await start('browser','en','dark',360)
  await page.waitForSelector('.browser-tab.is-active')
  for(const action of ['enter','click']) {
   const address='.workspace-browser-toolbar input'
   await page.focus(address);await page.keyboard.down('Control');await page.keyboard.press('A');await page.keyboard.up('Control');await page.keyboard.type('example.invalid/'+action)
   if(action==='enter')await page.keyboard.press('Enter');else await page.click('.workspace-browser-toolbar [type="submit"]')
   await tick(page)
   const calls=await page.evaluate(()=>window.__calls.navigate)
   check(calls.length===(action==='enter'?1:2)&&calls.at(-1).url==='https://example.invalid/'+action&&calls.at(-1).target.tabId==='tab','Address form '+action+' submits once for correct target')
  }
  await page.click('.browser-site-controls-bar button:first-child');await tick(page)
  check(await page.$eval('.browser-site-controls-bar button:first-child',el=>el.getAttribute('aria-expanded')==='true'),'Site rules open')
  await frame('site','en','dark',1320,360)
  await page.click('.browser-site-controls-bar button:first-child');check(await page.$eval('.browser-site-controls-bar button:first-child',el=>el.getAttribute('aria-expanded')==='false'),'Site rules close')
  await start('developer','zh','light',360);await page.focus('[data-developer-view="files"]');await page.keyboard.press('ArrowRight');await tick(page)
  check(await page.evaluate(()=>document.activeElement?.getAttribute('data-developer-view')==='tests'),'Developer tabs use ArrowRight')
  await page.keyboard.press('Home');await tick(page)
  check(await page.evaluate(()=>document.activeElement?.getAttribute('data-developer-view')==='files'),'Developer tabs use Home')
  await start('terminal','en','dark',360)
  for(const [state,expected] of [['absent','Not started'],['loading','Starting terminal…'],['ready','Terminal ready. Type a command and press Enter.'],['exit','Terminal exited'],['buffer','sample output']]){
   await page.evaluate(state=>window.terminalState(state),state);await tick(page)
   check((await page.$eval('.terminal-output',el=>el.innerText))===expected,'Terminal '+state+' content')
  }
  await start('sites','zh','light',360)
  await page.click('.site-deployment-preview > details > summary');await tick(page)
  check(await page.$$eval('.site-deployment-preview .eg-input-native',items=>items.length>=5&&items.every(el=>getComputedStyle(el).borderStyle==='solid'&&getComputedStyle(el).borderWidth==='1px')),'Local preview and dev controls have visible borders')
  await start('plugin','en','dark',360)
  check((await page.$$('.plugin-registry-row-actions')).length===1,'Only the selected plugin expands actions')
  check((await page.$$('.plugin-registry-row-trust')).length===3,'Three risk messages always visible')
  await page.click('.plugin-registry-row:nth-child(4) .plugin-registry-row-main');await tick(page)
  check(await page.$eval('.plugin-registry-row-active',el=>el.querySelectorAll('.eg-btn--secondary[disabled]').length===2&&!!el.querySelector('.eg-btn--approve')),'Changed agent cannot execute before reapproval')
  await frame('approval', 'en','dark',1320,360)
  await page.click('.plugin-registry-row:nth-child(2) .plugin-registry-row-main');await tick(page)
  check(await page.$eval('.plugin-registry-row-active',el=>!el.querySelector('.eg-btn--approve')),'Invalid plugin cannot be approved')
  report.calls=await page.evaluate(()=>window.__calls)
  console.log(JSON.stringify({frames:report.frames.length,interactions:report.interactions.length,errors:report.errors,network:report.network,calls:report.calls},null,2))
 }finally{
  await browser.close();fs.writeFileSync(path.join(output,'verify.json'),JSON.stringify(report,null,2))
 }
}
renderChrome().catch(e=>{console.error(e);process.exitCode=1})
